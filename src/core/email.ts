import PostalMime, { type RawEmail } from "postal-mime";
import { getAddress, getWebviewPreference, incrementReceivedCounter, storeWebviewMessage } from "./db.ts";
import type { Dispatcher } from "./dispatch.ts";
import type { SqlExecutor } from "./storage.ts";
import type { OwnerRef, ParsedMail } from "./types.ts";
import {
  MAX_WEBVIEW_BYTES,
  sealWebviewPayload,
  WEBVIEW_RETENTION_SECONDS,
  webviewLink,
} from "./webview.ts";

// Deliberately not Cloudflare's ForwardableEmailMessage: postal-mime accepts
// every raw format either mode hands it (a ReadableStream from Email Routing,
// a string from mail.tm's API), so this is the only shape core needs.
export interface InboundMessage {
  to: string;
  from: string;
  raw: RawEmail;
}

function oneLine(value: string): string {
  return value.replace(/[\r\n\u0085\u2028\u2029]+/g, " ");
}

// Attachment names are sender-controlled and shown by the chat client. Bidi
// overrides and control characters can disguise an extension, and path
// separators have no business in a bare name.
function safeFilename(name: string | null | undefined): string {
  const cleaned = (name ?? "")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "")
    .replace(/[\\/]+/g, "_")
    .trim()
    .slice(0, 120);
  return cleaned === "" ? "attachment" : cleaned;
}

// Present only when the deployment set PUBLIC_URL, since a link needs a
// hostname to point at and the email() handler has no incoming request to
// infer one from. Absent means no webview anywhere on this deployment, no
// matter what anyone has turned on.
export interface WebviewContext {
  baseUrl: string;
}

// Seals the body and stores it, returning the link to put in the chat
// message. Everything here is best effort: the mail is already accepted and
// about to be delivered, so a webview that can't be stored (a database
// predating migration 0009, a body over the cap) costs the link and nothing
// else.
async function prepareWebviewLink(
  db: SqlExecutor,
  owner: OwnerRef,
  mail: ParsedMail,
  webview: WebviewContext
): Promise<string | undefined> {
  try {
    if (!(await getWebviewPreference(db, owner))) {
      return undefined;
    }
    const payload = {
      from: mail.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    };
    // Measured on what actually gets stored rather than on the raw message,
    // since the parts dropped here (attachments) are the big ones.
    if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > MAX_WEBVIEW_BYTES) {
      return undefined;
    }
    const sealed = await sealWebviewPayload(payload);
    await storeWebviewMessage(db, owner, sealed.id, sealed, WEBVIEW_RETENTION_SECONDS);
    return webviewLink(webview.baseUrl, sealed);
  } catch (err) {
    // Never the message content or the owner id, same as every other log
    // in this file.
    console.warn(`webview link skipped: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

export async function handleInboundEmail(
  message: InboundMessage,
  db: SqlExecutor,
  dispatcher: Dispatcher,
  webview?: WebviewContext
): Promise<void> {
  const recipient = message.to.toLowerCase();
  const row = await getAddress(db, recipient);

  const now = Math.floor(Date.now() / 1000);
  if (!row || row.revoked !== 0 || (row.permanent !== 1 && row.expires_at <= now)) {
    return;
  }

  const owner: OwnerRef = { type: row.owner_type, id: row.owner_id };

  const parsed = await PostalMime.parse(message.raw, { attachmentEncoding: "arraybuffer" });
  // Counted only once the message actually parsed, so a message that can't
  // be (and gets retried, or bounced) doesn't inflate the public counter.
  await incrementReceivedCounter(db);
  const mail: ParsedMail = {
    // Decoded header values can contain line breaks (RFC 2047), which would
    // let a sender forge extra From:/To: lines in every adapter's header.
    from: oneLine(parsed.from?.address ?? message.from),
    to: row.address,
    subject: oneLine(parsed.subject ?? "(no subject)"),
    text: parsed.text ?? "",
    html: parsed.html,
    attachments: parsed.attachments.map((a) => ({
      filename: safeFilename(a.filename),
      contentType: a.mimeType,
      size: a.content instanceof ArrayBuffer ? a.content.byteLength : 0,
      content: a.content as ArrayBuffer,
    })),
  };

  if (webview) {
    mail.webviewUrl = await prepareWebviewLink(db, owner, mail, webview);
  }

  const result = await dispatcher.deliverMail(owner, mail);

  // A failed delivery (most often the recipient having DMs closed) must not
  // throw. The mail is already accepted at this point and retrying would
  // just redeliver. But failing silently makes it impossible to tell a
  // broken adapter from an empty inbox, so record that it happened. Only the
  // adapter type and error are logged: never message content, addresses, or
  // owner ids.
  if (!result.success) {
    console.warn(`delivery failed via adapter "${owner.type}": ${result.error ?? "unknown error"}`);
  }
}
