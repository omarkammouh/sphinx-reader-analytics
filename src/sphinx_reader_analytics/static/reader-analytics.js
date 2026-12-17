/**
 * Anonymous reader analytics for a Sphinx, Jupyter Book or TeachBooks book.
 * Sends page views and active reading time to the book owner's own Worker
 * (see the sphinx-reader-analytics README).
 *
 * Privacy boundary: this script reads only page/navigation metadata and a
 * short-lived session identifier from sessionStorage. It never reads the
 * book's progress, answers, code, or other localStorage data. It sets no
 * cookies and sends nothing when the reader asks not to be tracked.
 */
(function () {
  'use strict';

  var config = window.sphinxReaderAnalytics || {};
  var ENDPOINT = String(config.endpoint || '').replace(/\/$/, '');
  if (!/^https:\/\//.test(ENDPOINT)) return;

  // Count only the published book: the page must be under one of the book
  // addresses. Without addresses, everything except local previews counts.
  // Same rule as the Worker's parseBookUrls: compare the origin, and the
  // folder of the address as a path prefix.
  var bookUrls = Array.isArray(config.bookUrls) ? config.bookUrls : [];
  if (bookUrls.length) {
    var underBook = bookUrls.some(function (text) {
      var url;
      try { url = new URL(String(text)); } catch (_) { return false; }
      var prefix = url.pathname || '/';
      if (/\.[a-z0-9]+$/i.test(prefix)) prefix = prefix.replace(/[^/]*$/, '');
      else if (!/\/$/.test(prefix)) prefix += '/';
      var path = window.location.pathname;
      return window.location.origin === url.origin &&
        (path.indexOf(prefix) === 0 || path + '/' === prefix);
    });
    if (!underBook) return;
  } else if (!/^https?:$/.test(window.location.protocol) ||
             /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(window.location.hostname)) {
    return;
  }

  // Do Not Track and Global Privacy Control.
  if (config.respectDoNotTrack !== false &&
      (navigator.doNotTrack === '1' || window.doNotTrack === '1' ||
       navigator.globalPrivacyControl === true)) {
    return;
  }

  var SESSION_KEY = 'reader_analytics_session_v1';
  var IDLE_ROTATION_MS = 30 * 60 * 1000;
  var ACTIVE_WINDOW_MS = 60 * 1000;
  var FLUSH_INTERVAL_MS = 30 * 1000;
  var MAX_BATCH = 10;
  var MAX_QUEUE = 30;
  var RETRY_BASE_MS = 30 * 1000;
  var RETRY_MAX_MS = 10 * 60 * 1000;
  var volatileSession = null;

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); })
      .join('').replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  }

  function readSession(now) {
    try {
      var existing = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      if (existing && typeof existing.id === 'string' &&
          Number.isFinite(existing.lastSeen) && now - existing.lastSeen < IDLE_ROTATION_MS) {
        existing.lastSeen = now;
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(existing));
        return existing.id;
      }
    } catch (_) { /* Storage can be blocked; create an in-memory session. */ }

    if (volatileSession && now - volatileSession.lastSeen < IDLE_ROTATION_MS) {
      volatileSession.lastSeen = now;
      return volatileSession.id;
    }

    var created = { id: uuid(), lastSeen: now };
    volatileSession = created;
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(created)); } catch (_) {}
    return created.id;
  }

  function referrerHost() {
    if (!document.referrer) return null;
    try {
      var host = new URL(document.referrer).hostname.toLowerCase();
      return host === window.location.hostname.toLowerCase() ? null : host;
    } catch (_) { return null; }
  }

  var startedAt = Date.now();
  var lastTick = startedAt;
  var lastInteraction = startedAt;
  var lastSentDwell = 0;
  var pendingActiveSeconds = 0;
  var sessionId = readSession(startedAt);
  var pageViewId = uuid();
  var queue = [];
  var flushing = false;

  function baseEvent(type) {
    return {
      event_id: uuid(),
      type: type,
      session_id: sessionId,
      page_view_id: pageViewId,
      page_path: window.location.pathname,
      page_title: document.title.slice(0, 200),
      referrer_host: referrerHost()
    };
  }

  function isActive(now) {
    return document.visibilityState === 'visible' && document.hasFocus() &&
      now - lastInteraction <= ACTIVE_WINDOW_MS;
  }

  function tick() {
    var now = Date.now();
    var elapsed = Math.max(0, Math.min(now - lastTick, 2000));
    if (isActive(now)) pendingActiveSeconds += elapsed / 1000;
    lastTick = now;
  }

  function noteInteraction() {
    lastInteraction = Date.now();
    var nextSession = readSession(lastInteraction);
    if (nextSession !== sessionId) {
      sessionId = nextSession;
      pageViewId = uuid();
      startedAt = lastInteraction;
      lastSentDwell = 0;
      pendingActiveSeconds = 0;
      queuePageView();
      flush(false);
    }
  }

  function enqueue(event) {
    queue.push(event);
    // Never let an unreachable endpoint grow the queue without bound.
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  }

  function queuePageView() {
    var event = baseEvent('page_view');
    event.dwell_seconds = 0;
    event.active_seconds = 0;
    enqueue(event);
  }

  function queueEngagement(force) {
    tick();
    var dwell = Math.floor((Date.now() - startedAt) / 1000);
    var active = Math.floor(pendingActiveSeconds);
    // Idle or hidden tabs stay silent: periodic heartbeats are sent only when
    // the reader was actually active. Final dwell still goes out on
    // visibilitychange/pagehide (force).
    if (!force && active < 1) return;
    if (active < 1 && dwell === lastSentDwell) return;

    var event = baseEvent('engagement');
    event.active_seconds = Math.min(active, 120);
    event.dwell_seconds = Math.min(dwell, 86400);
    enqueue(event);
    pendingActiveSeconds -= active;
    lastSentDwell = dwell;
  }

  function payload(events) {
    return JSON.stringify({ schema_version: 1, events: events });
  }

  var retryDelay = 0;
  var retryAfter = 0;

  function requeue(events) {
    queue.unshift.apply(queue, events);
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  }

  function noteFailure() {
    // Exponential backoff: a rejected or failing endpoint (CORS, network,
    // rate limit, outage) must never be retried in a tight loop.
    retryDelay = retryDelay ? Math.min(retryDelay * 2, RETRY_MAX_MS) : RETRY_BASE_MS;
    retryAfter = Date.now() + retryDelay;
  }

  function flush(useBeacon) {
    if ((!useBeacon && flushing) || queue.length === 0) return;
    if (!useBeacon && Date.now() < retryAfter) return;
    var events = queue.splice(0, MAX_BATCH);
    var body = payload(events);

    if (useBeacon && navigator.sendBeacon) {
      var accepted = navigator.sendBeacon(
        ENDPOINT + '/api/v1/events',
        new Blob([body], { type: 'text/plain;charset=UTF-8' })
      );
      if (!accepted) requeue(events);
      return;
    }

    flushing = true;
    var succeeded = false;
    fetch(ENDPOINT + '/api/v1/events', {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: body
    }).then(function (response) {
      if (response.ok) {
        succeeded = true;
        retryDelay = 0;
        retryAfter = 0;
        return;
      }
      if (response.status >= 500) requeue(events);
      noteFailure();
    }).catch(function () {
      requeue(events);
      noteFailure();
    }).finally(function () {
      flushing = false;
      // Drain a backlog only after a confirmed success.
      if (succeeded && queue.length >= MAX_BATCH) flush(false);
    });
  }

  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(function (name) {
    window.addEventListener(name, noteInteraction, { passive: true });
  });
  window.addEventListener('focus', noteInteraction);
  document.addEventListener('visibilitychange', function () {
    tick();
    if (document.visibilityState === 'hidden') {
      queueEngagement(true);
      flush(true);
    } else {
      noteInteraction();
      lastTick = Date.now();
    }
  });
  window.addEventListener('pagehide', function () {
    queueEngagement(true);
    flush(true);
  });

  queuePageView();
  flush(false);
  window.setInterval(tick, 1000);
  window.setInterval(function () {
    queueEngagement(false);
    flush(false);
  }, FLUSH_INTERVAL_MS);
})();
