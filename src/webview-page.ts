// Self-contained HTML for a "View full email" page, served by src/worker.ts.
// Same no-external-assets constraint as the counter page.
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
<title>Cindermail</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background: #141210;
    color: #f1e6dc;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  main { max-width: 760px; margin: 0 auto; padding: 2rem 1rem 2.5rem; }
  .brand { color: #ff9d52; font-weight: 700; font-size: 0.95rem; letter-spacing: 0.02em; margin: 0 0 1rem 0.25rem; }
  .card {
    background: #1d1916; border: 1px solid #2f2822; border-radius: 16px; overflow: hidden;
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.35);
  }
  .head { padding: 1.25rem 1.4rem 1.1rem; }
  .subject { font-size: 1.3rem; line-height: 1.3; font-weight: 700; margin: 0 0 0.85rem; overflow-wrap: anywhere; }
  .meta { display: grid; grid-template-columns: 3.2rem 1fr; gap: 0.3rem 0.5rem; margin: 0; font-size: 0.9rem; }
  .meta dt { color: #8a7566; }
  .meta dd { margin: 0; color: #d9c8ba; overflow-wrap: anywhere; }
  .body { border-top: 1px solid #2f2822; background: #fff; }
  iframe { display: block; width: 100%; border: 0; background: #fff; }
  pre {
    margin: 0; padding: 1.25rem 1.4rem; white-space: pre-wrap; overflow-wrap: anywhere;
    font: 0.95rem/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; color: #eadfd5;
  }
  .plain { background: #1d1916; }
  .note { margin: 1.1rem 0.25rem 0; font-size: 0.8rem; line-height: 1.5; color: #7d6a5c; text-align: center; }
  .note code { color: #a8917f; }
  .status { padding: 3rem 1rem; text-align: center; color: #a8917f; }
  .status strong { display: block; color: #f1e6dc; font-size: 1.1rem; margin-bottom: 0.4rem; }
</style>
</head>
<body>
<main>
  <div class="brand">Cindermail</div>
  <div id="out" class="status">Decrypting…</div>
  <p class="note" id="footnote" hidden>
    Remote images and scripts are blocked, so opening this tells the sender nothing.
    Deleted automatically 7 days after it arrived, or now with <code>/webview off</code>.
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

  function render(mail) {
    out.className = "";
    out.innerHTML = "";

    var card = document.createElement("div");
    card.className = "card";

    var head = document.createElement("div");
    head.className = "head";
    var subject = document.createElement("p");
    subject.className = "subject";
    subject.textContent = mail.subject || "(no subject)";
    head.appendChild(subject);

    var meta = document.createElement("dl");
    meta.className = "meta";
    [["From", mail.from], ["To", mail.to]].forEach(function (pair) {
      var dt = document.createElement("dt");
      dt.textContent = pair[0];
      var dd = document.createElement("dd");
      dd.textContent = pair[1] || "";
      meta.appendChild(dt);
      meta.appendChild(dd);
    });
    head.appendChild(meta);
    card.appendChild(head);

    var body = document.createElement("div");
    body.className = "body";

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
      body.className = "body plain";
      var pre = document.createElement("pre");
      pre.textContent = mail.text || "(no readable content)";
      body.appendChild(pre);
    }

    card.appendChild(body);
    out.appendChild(card);
    document.getElementById("footnote").hidden = false;
  }
})();
</script>
</body>
</html>`;
}
