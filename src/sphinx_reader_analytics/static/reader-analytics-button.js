/**
 * The Analytics button in the page header.
 *
 * Set up (reader_analytics_endpoint given): shown on every page; opens the
 * author's dashboard, which asks for the password. Readers who click it see
 * only the sign-in page.
 *
 * Not set up: shown only on the author's own preview (localhost or an opened
 * file), never on the published book; opens the guided setup.
 */
(function () {
  'use strict';

  var config = window.sphinxReaderAnalytics || {};
  var endpoint = String(config.endpoint || '');
  var loc = window.location;
  var preview = loc.protocol === 'file:' ||
    /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(loc.hostname);

  if (!endpoint && !preview) return;

  var target;
  var label;
  if (endpoint) {
    target = endpoint + '/dashboard';
    label = 'Reader statistics (for the author)';
  } else {
    var setup = String(config.setupUrl || '');
    var book = (config.bookUrls || [])[0];
    target = setup + (book ? (setup.indexOf('?') < 0 ? '?' : '&') + 'book=' + encodeURIComponent(book) : '');
    label = 'Set up reader statistics for this book';
  }

  function build() {
    var link = document.createElement('a');
    link.className = 'btn btn-sm reader-analytics-btn' + (endpoint ? '' : ' reader-analytics-btn--setup');
    link.href = target;
    link.target = '_blank';
    link.rel = 'noopener';
    link.title = label;
    link.setAttribute('aria-label', label);
    link.innerHTML = '<span class="btn__icon-container"><i class="fa-solid fa-chart-column"></i></span>' +
      '<span class="reader-analytics-btn__text">' + (endpoint ? 'Analytics' : 'Set up analytics') + '</span>';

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
