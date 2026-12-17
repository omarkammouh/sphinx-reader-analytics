/**
 * The small pages around the dashboard: first-visit setup, sign-in and
 * settings. Every value written into the HTML is escaped.
 */

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] as string
  ));
}

const STYLE = `
  :root { --ink:#1d2433; --muted:#5b6477; --line:#e3e6ec; --bg:#f7f8fa; --card:#fff; --accent:#2f6fd6; --bad:#b42318; --code:#f1f3f7; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#e8ebf1; --muted:#a3abbb; --line:#2c3340; --bg:#141820; --card:#1c212b; --accent:#6ea0f0; --bad:#f97066; --code:#232a36; }
  }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); background:var(--bg); }
  main { max-width:680px; margin:0 auto; padding:32px 20px 56px; }
  h1 { font-size:24px; margin:0 0 8px; }
  h2 { font-size:18px; margin:28px 0 8px; }
  p { margin:0 0 12px; }
  .muted { color:var(--muted); font-size:14px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:20px; margin:16px 0; }
  label { display:block; font-weight:600; margin:16px 0 4px; }
  label.check { display:flex; gap:8px; align-items:center; }
  .hint { color:var(--muted); font-size:14px; margin:0 0 6px; font-weight:400; }
  input[type=text], input[type=url], input[type=password] { width:100%; font:inherit; padding:10px 12px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--ink); }
  button, .button { display:inline-block; font:inherit; font-weight:600; padding:10px 18px; border:0; border-radius:8px; background:var(--accent); color:#fff; cursor:pointer; text-decoration:none; margin-top:18px; }
  .secondary { background:transparent; color:var(--accent); border:1px solid var(--line); padding:6px 12px; margin:0; font-size:14px; }
  .error { color:var(--bad); font-weight:600; }
  .step { display:flex; gap:12px; align-items:baseline; }
  .step b { flex:none; width:26px; height:26px; border-radius:50%; background:var(--accent); color:#fff; display:inline-flex; align-items:center; justify-content:center; font-size:14px; }
  pre { background:var(--code); border-radius:8px; padding:12px 14px; white-space:pre-wrap; word-break:break-all; font-size:14px; margin:8px 0; }
  .copyrow { display:flex; justify-content:space-between; align-items:center; margin-top:12px; }
  nav { display:flex; gap:16px; font-size:14px; margin-bottom:20px; }
  nav a { color:var(--accent); }
`;

const COPY_SCRIPT = `
  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      var text = document.getElementById(button.getAttribute('data-copy')).textContent;
      navigator.clipboard.writeText(text).then(function () {
        button.textContent = 'Copied';
        setTimeout(function () { button.textContent = 'Copy'; }, 1500);
      });
    });
  });
`;

export function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style></head>
<body><main>${body}</main><script>${COPY_SCRIPT}</script></body></html>`;
}

export function setupPage(error = ''): string {
  return page('Set up your book analytics', `
    <h1>Set up your book analytics</h1>
    <p>Your analytics Worker is running. Choose a password for your dashboard to finish the setup. You only do this once.</p>
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
    <form method="post" action="/setup" class="card">
      <label for="password">Choose a password for your dashboard</label>
      <p class="hint">At least 10 characters. You need it to see your figures. Keep it in your password manager.</p>
      <input type="password" id="password" name="password" required minlength="10" autocomplete="new-password" autofocus>
      <label for="password2">Type the password again</label>
      <input type="password" id="password2" name="password2" required minlength="10" autocomplete="new-password">
      <button type="submit">Finish setup</button>
    </form>
    <p class="muted">Only the first person to fill in this page can set up this Worker. After that, the page is locked.</p>`);
}

export function loginPage(error = '', demoPassword = ''): string {
  return page('Sign in: book analytics', `
    <h1>Book analytics</h1>
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
    ${demoPassword ? `<div class="card"><p><b>This is a demo.</b> Sign in with the password <code>${escapeHtml(demoPassword)}</code> to see this book's reader statistics. In your own book, only you know the password.</p></div>` : ''}
    <form method="post" action="/login" class="card">
      <label for="password">Dashboard password</label>
      <input type="password" id="password" name="password" required autocomplete="current-password" autofocus>
      <button type="submit">Sign in</button>
    </form>`);
}

/** The lines the author copies into the book, with the Worker address filled in. */
function bookLines(workerOrigin: string): string {
  const requirements = 'sphinx-reader-analytics @ git+https://github.com/omarkammouh/sphinx-reader-analytics';
  const config = [
    'sphinx:',
    '  extra_extensions:',
    '    - sphinx_reader_analytics',
    '  config:',
    `    reader_analytics_endpoint: ${workerOrigin}`,
  ].join('\n');
  return `
    <div class="card">
      <div class="step"><b>1</b><div>Open the file <code>_config.yml</code> of your book and add these lines. If it already has a <code>sphinx:</code> part, add only the lines that are missing under it.</div></div>
      <pre id="cfg">${escapeHtml(config)}</pre>
      <div class="copyrow"><span class="muted"></span><button type="button" class="secondary" data-copy="cfg">Copy</button></div>
    </div>
    <div class="card">
      <div class="step"><b>2</b><div>Open the file <code>requirements.txt</code> of your book and add this line at the end. Skip this step if your book already has the extension.</div></div>
      <pre id="req">${escapeHtml(requirements)}</pre>
      <div class="copyrow"><span class="muted"></span><button type="button" class="secondary" data-copy="req">Copy</button></div>
    </div>
    <div class="card">
      <div class="step"><b>3</b><div>Save both files and publish your book again, as you always do. The first reader visit connects these statistics to your book.</div></div>
    </div>`;
}

export function setupDonePage(workerOrigin: string): string {
  return page('Setup finished', `
    <h1>Setup finished</h1>
    <p>Now add the analytics to your book. The text below already contains your own Worker address, so you only copy and paste it.</p>
    ${bookLines(workerOrigin)}
    <h2>Your dashboard</h2>
    <p>Your figures are at <a href="/dashboard">${escapeHtml(workerOrigin)}/dashboard</a>. In your book, the chart icon at the top of each page also opens it. You can find these steps again under Settings in the dashboard.</p>
    <a class="button" href="/dashboard">Open my dashboard</a>`);
}

export function settingsPage(workerOrigin: string, bookUrls: string, publicDashboard: boolean, message = '', error = ''): string {
  const connected = bookUrls.trim();
  return page('Settings: book analytics', `
    <nav><a href="/dashboard">Back to the dashboard</a></nav>
    <h1>Settings</h1>
    ${message ? `<p>${escapeHtml(message)}</p>` : ''}
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
    <h2>Your book</h2>
    <div class="card">${connected
      ? `<p>These statistics count readers of <b>${escapeHtml(connected)}</b>. Check that this is your book.</p>`
      : '<p>Not connected to a book yet. Publish your book with the lines below and open one of its pages: that first visit connects it.</p>'}</div>
    <h2>Add the analytics to your book</h2>
    ${bookLines(workerOrigin)}
    <h2>Change your settings</h2>
    <form method="post" action="/settings" class="card">
      <label for="book_url">Web address of your book</label>
      <p class="hint">Only change this if the address above is wrong. Separate several addresses with commas.</p>
      <input type="text" id="book_url" name="book_url" value="${escapeHtml(connected)}" placeholder="https://example.org/my-book/">
      <label class="check"><input type="checkbox" name="public_dashboard" value="1"${publicDashboard ? ' checked' : ''}> Anyone can see the dashboard</label>
      <p class="hint">Readers who click <b>Analytics</b> in your book then see the figures without a password. Only you can change these settings.</p>
      <label for="password">New password</label>
      <p class="hint">Leave empty to keep your password.</p>
      <input type="password" id="password" name="password" minlength="10" autocomplete="new-password">
      <button type="submit">Save</button>
    </form>
    <form method="post" action="/logout"><button type="submit" class="secondary">Sign out</button></form>`);
}
