// Self-contained HTML for a "View full email" page, served by src/worker.ts.
// Same no-external-assets constraint as the counter page.
//
// Laid out like a mail client's reading view: a top bar, the subject as the
// heading, then one message with a sender avatar row above its body.
//
// Everything interesting happens in the browser. The Worker serves this
// shell to anyone who asks for a valid id; the shell takes the key out of
// the URL fragment (which never reached the Worker), fetches the sealed
// body, and decrypts it locally. A server-side render was never an option:
// the Worker has no key.
export function renderWebviewPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>Cindermail</title>
<style>
  :root {
    --page: #f6f8fc;
    --surface: #ffffff;
    --line: #e3e7ee;
    --text: #1f1f1f;
    --muted: #5f6368;
    --accent: #e8590c;
    --chip: #eef1f6;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --page: #161412;
      --surface: #1f1b18;
      --line: #342d28;
      --text: #f1e6dc;
      --muted: #a8917f;
      --accent: #ff9d52;
      --chip: #2a2420;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background: var(--page);
    color: var(--text);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .bar {
    display: flex; align-items: center; justify-content: space-between;
    height: 56px; padding: 0 1.25rem;
    background: var(--surface); border-bottom: 1px solid var(--line);
  }
  .brand { color: var(--accent); font-weight: 700; font-size: 1.05rem; letter-spacing: 0.01em; }
  .readonly { font-size: 0.8rem; color: var(--muted); }
  main { max-width: 900px; margin: 0 auto; padding: 1.5rem 1rem 2.5rem; }
  .subject-row { display: flex; align-items: center; gap: 0.75rem; margin: 0 0 1.1rem 0.25rem; }
  .subject { font-size: 1.45rem; line-height: 1.3; font-weight: 500; margin: 0; overflow-wrap: anywhere; }
  .chip {
    flex: none; font-size: 0.72rem; padding: 0.15rem 0.5rem; border-radius: 6px;
    background: var(--chip); color: var(--muted);
  }
  .msg { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  .msg-head { display: flex; align-items: center; gap: 0.85rem; padding: 1rem 1.25rem; }
  .avatar {
    flex: none; width: 40px; height: 40px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    color: #fff; font-weight: 600; font-size: 1.05rem; text-transform: uppercase;
  }
  .who { min-width: 0; line-height: 1.35; }
  .from { font-weight: 600; font-size: 0.95rem; overflow-wrap: anywhere; }
  .to { font-size: 0.82rem; color: var(--muted); overflow-wrap: anywhere; }
  .msg-body { border-top: 1px solid var(--line); background: #fff; }
  iframe { display: block; width: 100%; border: 0; background: #fff; }
  pre {
    margin: 0; padding: 1.25rem; white-space: pre-wrap; overflow-wrap: anywhere;
    font: 0.95rem/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: var(--text); background: var(--surface);
  }
  .note { margin: 1.1rem 0.25rem 0; font-size: 0.8rem; line-height: 1.5; color: var(--muted); }
  .note code { color: var(--text); }
  .status { padding: 3rem 1rem; text-align: center; color: var(--muted); }
  .status strong { display: block; color: var(--text); font-size: 1.1rem; margin-bottom: 0.4rem; }
  @media (max-width: 600px) {
    main { padding: 1rem 0.5rem 2rem; }
    .subject { font-size: 1.2rem; }
    .msg { border-radius: 10px; }
  }
</style>
</head>
<body>
<div class="bar">
  <div class="brand">Cindermail</div>
  <div class="readonly">Read only</div>
</div>
<main>
  <div id="out" class="status">Decrypting…</div>
  <p class="note" id="footnote" hidden>
    Remote images and scripts are blocked, so opening this tells the sender nothing.
    This copy is encrypted and deleted automatically 7 days after it arrived, or now with <code>/webview off</code>.
  </p>
</main>
<script>
(function () {
  var out = document.getElementById("out");

  function fail(title, detail) {
    out.className = "status";
    out.innerHTML = "";
    var strong = document.createElement("strong");
    strong.textContent = title;
    out.appendChild(strong);
    out.appendChild(document.createTextNode(detail));
  }

  function unb64(value) {
    var padded = value.replace(/-/g, "+").replace(/_/g, "/");
    var binary = atob(padded);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) { bytes[i] = binary.charCodeAt(i); }
    return bytes;
  }

  // A stable color per sender, so the same address always gets the same
  // avatar without anything being stored.
  function avatarColor(text) {
    var hash = 0;
    for (var i = 0; i < text.length; i++) { hash = (hash * 31 + text.charCodeAt(i)) % 360; }
    return "hsl(" + hash + ", 45%, 42%)";
  }

  // The fragment is the key. It is never sent to the server, so this is the
  // only place in the system where both halves exist at once.
  var keyValue = location.hash.slice(1);
  if (!keyValue) {
    fail("This link is incomplete.", "Everything after the # is the decryption key. Copy the whole link from the message.");
    return;
  }

  fetch(location.pathname + "/data", { cache: "no-store" })
    .then(function (response) {
      if (response.status === 404 || response.status === 410) {
        return Promise.reject("gone");
      }
      if (!response.ok) { return Promise.reject("http " + response.status); }
      return response.json();
    })
    .then(function (sealed) {
      return crypto.subtle
        .importKey("raw", unb64(keyValue), "AES-GCM", false, ["decrypt"])
        .then(function (key) {
          return crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.iv) }, key, unb64(sealed.ct));
        });
    })
    .then(function (plain) {
      render(JSON.parse(new TextDecoder().decode(plain)));
    })
    .catch(function (err) {
      if (err === "gone") {
        fail("This email is no longer available.", "Webview copies are deleted 7 days after the email arrived. The message in your chat still has it.");
      } else {
        fail("Could not decrypt this email.", "The key in the link does not match this message, or the link was altered.");
      }
    });

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) { node.className = className; }
    if (text !== undefined) { node.textContent = text; }
    return node;
  }

  function render(mail) {
    out.className = "";
    out.innerHTML = "";
    var subjectText = mail.subject || "(no subject)";
    document.title = subjectText + " - Cindermail";

    var subjectRow = el("div", "subject-row");
    subjectRow.appendChild(el("h1", "subject", subjectText));
    subjectRow.appendChild(el("span", "chip", "Inbox"));
    out.appendChild(subjectRow);

    var msg = el("div", "msg");

    var head = el("div", "msg-head");
    var sender = mail.from || "unknown";
    var avatar = el("div", "avatar", sender.charAt(0));
    avatar.style.background = avatarColor(sender);
    head.appendChild(avatar);
    var who = el("div", "who");
    who.appendChild(el("div", "from", sender));
    who.appendChild(el("div", "to", "to " + (mail.to || "")));
    head.appendChild(who);
    msg.appendChild(head);

    var body = el("div", "msg-body");

    if (mail.html) {
      // Scripts, forms and top-level navigation stay off, so nothing in the
      // email can run or act. Two tokens are allowed on purpose:
      // allow-same-origin so the height can be measured below (an opaque
      // origin forbids it), and allow-popups so a link the reader clicks,
      // which is what a verification email is for, opens in a new tab. That
      // tab is the destination's own page with its own origin
      // (allow-popups-to-escape-sandbox), not an extension of this one. The
      // page's own CSP is inherited in here too, which is what stops
      // remote images from loading and reporting the open back to the
      // sender.
      var frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-same-origin allow-popups allow-popups-to-escape-sandbox");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("title", "Email body");
      frame.srcdoc = mail.html;
      frame.addEventListener("load", function () {
        try {
          var doc = frame.contentDocument;
          // Every link opens in a new tab and sends no referrer, so the
          // destination learns nothing about this page or its address.
          var base = doc.createElement("base");
          base.target = "_blank";
          doc.head.appendChild(base);
          doc.querySelectorAll("a[href]").forEach(function (a) {
            a.setAttribute("rel", "noopener noreferrer");
            a.setAttribute("referrerpolicy", "no-referrer");
          });
          var height = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight);
          frame.style.height = Math.min(Math.max(height, 160), 20000) + "px";
        } catch (e) {
          frame.style.height = "70vh";
        }
      });
      body.appendChild(frame);
    } else {
      body.appendChild(el("pre", "", mail.text || "(no readable content)"));
    }

    msg.appendChild(body);
    out.appendChild(msg);
    document.getElementById("footnote").hidden = false;
  }
})();
</script>
</body>
</html>`;
}
