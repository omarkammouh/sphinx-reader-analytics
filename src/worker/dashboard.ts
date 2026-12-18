/**
 * The dashboard page. It loads its figures from /api/v1/report with the same
 * sign-in. Page titles and paths come from readers' browsers and are not
 * trusted: they are only ever set with textContent, never as HTML.
 */
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Book analytics</title>
<style>
  :root { --ink:#1d2433; --muted:#5b6477; --line:#e3e6ec; --bg:#f7f8fa; --card:#fff; --bar:#2f6fd6; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#e8ebf1; --muted:#a3abbb; --line:#2c3340; --bg:#141820; --card:#1c212b; --bar:#6ea0f0; }
  }
  * { box-sizing: border-box; }
  body { margin:0; font:15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); background:var(--bg); }
  main { max-width:1100px; margin:0 auto; padding:24px 20px 48px; }
  h1 { font-size:22px; margin:0 0 4px; }
  h2 { font-size:16px; margin:0 0 12px; }
  .note { color:var(--muted); font-size:13px; margin:0 0 20px; }
  .filters { display:flex; flex-wrap:wrap; gap:12px; margin-bottom:20px; }
  label { font-size:13px; color:var(--muted); display:flex; flex-direction:column; gap:4px; }
  select { font:inherit; padding:6px 8px; border:1px solid var(--line); border-radius:6px; background:var(--card); color:var(--ink); min-width:150px; }
  .tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:12px; margin-bottom:20px; }
  .tile, .card { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:14px 16px; }
  .tile .label { color:var(--muted); font-size:13px; }
  .tile .value { font-size:26px; font-weight:600; font-variant-numeric:tabular-nums; }
  .card { margin-bottom:16px; overflow-x:auto; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:16px; }
  .grid .card { margin-bottom:0; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { color:var(--muted); font-weight:500; font-size:13px; }
  td.n, th.n { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .path { color:var(--muted); font-size:12px; word-break:break-all; }
  .chart { display:flex; align-items:flex-end; gap:2px; height:160px; padding-top:8px; }
  .chart div { flex:1; background:var(--bar); min-height:1px; border-radius:2px 2px 0 0; }
  .axis { display:flex; justify-content:space-between; color:var(--muted); font-size:12px; margin-top:6px; }
  .empty { color:var(--muted); font-size:14px; }
  #status { color:var(--muted); font-size:13px; min-height:18px; }
  .notice { background:var(--card); border:1px solid var(--line); border-left:4px solid var(--bar); border-radius:6px; padding:10px 12px; font-size:14px; margin:0 0 16px; }
  .top { display:flex; justify-content:space-between; align-items:baseline; flex-wrap:wrap; gap:8px; }
  .links { display:flex; gap:14px; align-items:baseline; font-size:14px; }
  .links a, .links button { color:var(--bar); }
  .links button { background:none; border:0; padding:0; font:inherit; cursor:pointer; text-decoration:underline; }
  .links form { margin:0; }
  [hidden] { display:none !important; }
</style>
</head>
<body>
<main>
  <div class="top"><h1>Book analytics</h1>
    <div class="links" id="author-links" hidden><a href="/settings">Settings and set-up lines</a>
      <form method="post" action="/logout"><button type="submit">Sign out</button></form></div>
    <div class="links" id="visitor-links" hidden><a href="/login">Sign in (author)</a></div>
    <div class="links" id="demo-links" hidden><span>Demo</span>
      <form method="post" action="/logout"><button type="submit">Sign out</button></form></div></div>
  <p class="note">Anonymous reader figures. Days run in UTC. Finished days are added up each night; today is brought up to date when this page opens, within a minute for most books.</p>
  <div class="filters">
    <label>Period
      <select id="period">
        <option value="7">Last 7 days</option>
        <option value="30" selected>Last 30 days</option>
        <option value="90">Last 90 days</option>
        <option value="365">Last 12 months</option>
        <option value="all">All time</option>
      </select>
    </label>
    <label>Country <select id="country"><option value="">All countries</option></select></label>
    <label>Device <select id="device"><option value="">All devices</option></select></label>
  </div>
  <p class="notice" id="notice" hidden></p>
  <div id="status"></div>
  <div class="tiles">
    <div class="tile"><div class="label">Visits</div><div class="value" id="t-visits">-</div></div>
    <div class="tile"><div class="label">Page views</div><div class="value" id="t-views">-</div></div>
    <div class="tile"><div class="label">Engaged visits</div><div class="value" id="t-engaged">-</div></div>
    <div class="tile"><div class="label">Active reading time</div><div class="value" id="t-time">-</div></div>
  </div>
  <div class="card"><h2>Visits per day</h2><div id="chart"></div></div>
  <div class="card"><h2>Pages</h2><div id="pages"></div></div>
  <div class="grid">
    <div class="card"><h2>Countries</h2><div id="countries"></div></div>
    <div class="card"><h2>Devices</h2><div id="devices"></div></div>
    <div class="card"><h2>Coming from</h2><div id="referrers"></div></div>
  </div>
</main>
<script>
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var regionNames = (window.Intl && Intl.DisplayNames) ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
  var number = new Intl.NumberFormat('en');

  function countryName(code) {
    if (code === 'ZZ' || !code) return 'Unknown';
    try { return regionNames ? regionNames.of(code) + ' (' + code + ')' : code; } catch (_) { return code; }
  }
  function duration(seconds) {
    seconds = Math.round(Number(seconds) || 0);
    if (seconds < 60) return seconds + ' s';
    var minutes = Math.round(seconds / 60);
    if (minutes < 120) return minutes + ' min';
    return number.format(Math.round(minutes / 6) / 10) + ' h';
  }
  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function day(offset) {
    var date = new Date(Date.now() + offset * 86400000);
    return date.toISOString().slice(0, 10);
  }
  function table(target, columns, rows) {
    var box = $(target);
    box.textContent = '';
    if (!rows.length) { box.appendChild(el('p', 'No readers in this period.', 'empty')); return; }
    var t = el('table'), head = el('tr');
    columns.forEach(function (c) { head.appendChild(el('th', c.label, c.n ? 'n' : '')); });
    var thead = el('thead'); thead.appendChild(head); t.appendChild(thead);
    var body = el('tbody');
    rows.forEach(function (row) {
      var tr = el('tr');
      columns.forEach(function (c) {
        var td = el('td', null, c.n ? 'n' : '');
        var value = c.value(row);
        if (value instanceof Node) td.appendChild(value); else td.textContent = value;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    t.appendChild(body);
    box.appendChild(t);
  }
  function fillOptions(select, values, label) {
    var current = select.value;
    select.textContent = '';
    select.appendChild(el('option', label)).value = '';
    values.forEach(function (v) {
      var option = el('option', select.id === 'country' ? countryName(v) : v.charAt(0).toUpperCase() + v.slice(1));
      option.value = v;
      select.appendChild(option);
    });
    select.value = values.indexOf(current) >= 0 ? current : '';
  }
  function chart(rows, from, to) {
    var box = $('chart');
    box.textContent = '';
    var counts = {};
    rows.forEach(function (r) { counts[r.day] = Number(r.visits) || 0; });
    var days = [];
    for (var d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 86400000)) {
      days.push(d.toISOString().slice(0, 10));
      if (days.length > 400) break;
    }
    if (!rows.length) { box.appendChild(el('p', 'No readers in this period.', 'empty')); return; }
    var max = Math.max.apply(null, days.map(function (k) { return counts[k] || 0; }).concat([1]));
    var bars = el('div', null, 'chart');
    days.forEach(function (k) {
      var bar = el('div');
      bar.style.height = Math.round(((counts[k] || 0) / max) * 100) + '%';
      bar.title = k + ': ' + (counts[k] || 0) + ' visits';
      bars.appendChild(bar);
    });
    box.appendChild(bars);
    var axis = el('div', null, 'axis');
    axis.appendChild(el('span', days[0]));
    axis.appendChild(el('span', days[days.length - 1]));
    box.appendChild(axis);
  }

  function load() {
    var period = $('period').value;
    var to = day(0);
    var from = period === 'all' ? '2000-01-01' : day(1 - Number(period));
    var query = new URLSearchParams({ from: from, to: to, country: $('country').value, device: $('device').value });
    $('status').textContent = 'Loading...';
    // location.origin never carries a user name or password, so this also
    // works when the page was opened as https://user:password@host/dashboard.
    fetch(location.origin + '/api/v1/report?' + query.toString(), { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        if (response.status === 401) { location.href = '/login'; throw new Error('Please sign in again.'); }
        if (!response.ok) throw new Error('The report could not be loaded (' + response.status + ').');
        return response.json();
      })
      .then(function (data) {
        $('notice').textContent = data.notice || '';
        $('notice').hidden = !data.notice;
        $('author-links').hidden = !data.signed_in;
        $('demo-links').hidden = !data.demo;
        $('visitor-links').hidden = Boolean(data.signed_in || data.demo);
        $('status').textContent = data.today_updated_at ? 'Today counted up to ' + new Date(data.today_updated_at).toLocaleTimeString() + '.' : '';
        var t = data.totals || {};
        $('t-visits').textContent = number.format(t.visits || 0);
        $('t-views').textContent = number.format(t.page_views || 0);
        $('t-engaged').textContent = number.format(t.engaged_sessions || 0);
        $('t-time').textContent = duration(t.active_seconds || 0);
        fillOptions($('country'), data.options.countries, 'All countries');
        fillOptions($('device'), data.options.devices, 'All devices');
        var first = period === 'all' && data.by_day.length ? data.by_day[0].day : from;
        chart(data.by_day, first, to);
        table('pages', [
          { label: 'Page', value: function (r) {
              var box = el('div'); box.appendChild(el('div', r.page_title || r.page_path));
              box.appendChild(el('div', r.page_path, 'path')); return box; } },
          { label: 'Views', n: true, value: function (r) { return number.format(r.page_views); } },
          { label: 'Visits', n: true, value: function (r) { return number.format(r.visits); } },
          { label: 'Entries', n: true, value: function (r) { return number.format(r.entries); } },
          { label: 'Avg. active time', n: true, value: function (r) {
              return duration(r.page_views ? r.active_seconds / r.page_views : 0); } }
        ], data.pages);
        var simple = function (nameLabel, format) {
          return [
            { label: nameLabel, value: function (r) { return format(r.name); } },
            { label: 'Visits', n: true, value: function (r) { return number.format(r.visits); } },
            { label: 'Page views', n: true, value: function (r) { return number.format(r.page_views); } }
          ];
        };
        table('countries', simple('Country', countryName), data.countries);
        table('devices', simple('Device', function (v) { return v.charAt(0).toUpperCase() + v.slice(1); }), data.devices);
        table('referrers', simple('Site', function (v) { return v || 'Direct or unknown'; }), data.referrers);
      })
      .catch(function (error) { $('status').textContent = error.message; });
  }

  ['period', 'country', 'device'].forEach(function (id) { $(id).addEventListener('change', load); });
  load();
}());
</script>
</body>
</html>`;
