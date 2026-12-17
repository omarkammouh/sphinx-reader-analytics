/**
 * The Analytics button in the page header.
 *
 * Set up (reader_analytics_endpoint given): shown on every page; opens the
 * dashboard. It asks for the author's password unless the author made the
 * dashboard public in its Settings.
 *
 * Not set up: shown only on the author's own preview (localhost or an opened
 * file), never on the published book; opens the setup guide that ships with
 * the extension (_static/reader-analytics-setup.html).
 */
(function () {
  'use strict';

  var config = window.sphinxReaderAnalytics || {};
  // The setup guide ships with the extension, next to this script in _static/.
  var here = document.currentScript && document.currentScript.src;
  var endpoint = String(config.endpoint || '');
  var loc = window.location;
  var preview = loc.protocol === 'file:' ||
    /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(loc.hostname);

  if (!endpoint && !preview) return;

  var target;
  var label;
  var newTab = Boolean(endpoint);
  if (endpoint) {
    target = endpoint + '/dashboard';
    label = 'Reader statistics';
  } else {
    target = here ? new URL('reader-analytics-setup.html', here).href : 'reader-analytics-setup.html';
    label = 'Set up reader statistics for this book';
  }

  function build() {
    var link = document.createElement('a');
    link.className = 'btn btn-sm reader-analytics-btn' + (endpoint ? '' : ' reader-analytics-btn--setup');
    link.href = target;
    if (newTab) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    link.title = label;
    link.setAttribute('aria-label', label);
    // After setup: an icon like the other header buttons. Before setup (only on
    // the author's preview): the icon with a short text, as an invitation.
    link.innerHTML = '<span class="btn__icon-container"><i class="fa-solid fa-chart-column"></i></span>' +
      (endpoint ? '' : '<span class="reader-analytics-btn__text">Set up analytics</span>');

    var header = document.querySelector('.article-header-buttons');
    if (header) {
      header.prepend(link);
    } else {
      link.classList.add('reader-analytics-btn--floating');
      document.body.appendChild(link);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
}());
