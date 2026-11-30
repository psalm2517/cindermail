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
    background: #120a06;
    color: #ffe8d6;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main { max-width: 820px; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
  .brand { color: #ff9d52; font-weight: 700; letter-spacing: 0.02em; margin-bottom: 1.25rem; }
  .card { background: #1c120c; border: 1px solid #3a2013; border-radius: 14px; overflow: hidden; }
  .head { padding: 1rem 1.15rem; border-bottom: 1px solid #3a2013; }
  .subject { font-size: 1.15rem; font-weight: 700; margin: 0 0 0.6rem; overflow-wrap: anywhere; }
  .meta { display: grid; grid-template-columns: auto 1fr; gap: 0.2rem 0.6rem; font-size: 0.9rem; color: #c99b7a; }
  .meta dt { color: #a8785a; }
  .meta dd { margin: 0; overflow-wrap: anywhere; }
  .body { padding: 0.25rem 0; background: #fff; }
  iframe { display: block; width: 100%; border: 0; background: #fff; }
  pre {
    margin: 0; padding: 1.15rem; white-space: pre-wrap; overflow-wrap: anywhere;
    font: 0.95rem/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; color: #ffe8d6;
  }
  .plain { background: #120a06; }
  .note { margin: 1rem 0 0; font-size: 0.85rem; color: #a8785a; }
  .note code { color: #c99b7a; }
  .status { padding: 2.5rem 1rem; text-align: center; color: #c99b7a; }
  .status strong { display: block; color: #ffe8d6; font-size: 1.1rem; margin-bottom: 0.4rem; }
</style>
</head>
<body>
<main>
  <div class="brand">Cindermail</div>
  <div id="out" class="status">Decrypting…</div>
  <p class="note" id="footnote" hidden>
    Remote images and scripts in this email are blocked, so opening it tells the sender nothing.
    This copy is deleted automatically 7 days after it arrived. <code>/webview off</code> deletes it now.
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
      // allow-same-origin and nothing else. Scripts, forms, popups and
      // top-level navigation all stay off, so nothing in the email can run
      // or act; the one thing the token buys is being able to measure the
      // rendered height below, which an opaque origin forbids. The page's
      // own CSP is inherited in here too, which is what stops remote
      // images from loading and reporting the open back to the sender.
      var frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-same-origin");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("title", "Email body");
      frame.srcdoc = mail.html;
      frame.addEventListener("load", function () {
        try {
          var doc = frame.contentDocument;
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
