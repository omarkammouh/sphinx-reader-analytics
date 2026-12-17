"""Anonymous reader analytics for books built with Sphinx.

Adds an **Analytics** button to the page header. Before the book is set up,
the button shows only on the author's own preview (localhost or an opened
file) and opens a short guided setup. After setup it opens the author's
password-protected dashboard, and every published page counts its readers.

Enable it like any Sphinx extension (in Jupyter Book / TeachBooks:
``sphinx.extra_extensions: [sphinx_reader_analytics]``). Settings:

- ``reader_analytics_endpoint`` (str, ""): the address of your analytics
  Worker, for example ``https://book-analytics.your-name.workers.dev``. The
  guided setup gives you this line. Empty means not set up: readers see
  nothing and nothing is counted.
- ``reader_analytics_setup_url`` (str): the guided setup page the button
  opens before setup.

The extension counts only the published book: it takes the book's address
from ``html_baseurl`` when it is set, so local previews are never counted.
"""

import json
from pathlib import Path

__version__ = "0.2.0"

_STATIC = Path(__file__).resolve().parent / "static"
_CONFIG_JS = "sphinx-reader-analytics-config.js"
_SETUP_URL = "https://omarkammouh.github.io/sphinx-reader-analytics-example/main/set_up.html"


def _on_builder_inited(app):
    """Register the scripts once the builder (and config) is ready."""
    if app.builder.format != "html":
        return
    # Jupyter Book / TeachBooks can fire this event more than once.
    if getattr(app, "_sra_assets_registered", False):
        return
    app._sra_assets_registered = True

    from sphinx.util import logging

    logger = logging.getLogger(__name__)
    config = app.config
    endpoint = (config.reader_analytics_endpoint or "").strip().rstrip("/")
    if endpoint and not endpoint.startswith("https://"):
        logger.warning(
            "sphinx_reader_analytics: reader_analytics_endpoint must start with "
            "https://; analytics is off."
        )
        endpoint = ""
    if not endpoint:
        logger.info(
            "sphinx_reader_analytics: reader statistics are not set up yet. "
            "Open your book's preview and click Analytics, or go to %s",
            config.reader_analytics_setup_url,
        )

    book_url = (getattr(config, "html_baseurl", "") or "").strip()
    runtime = {
        "endpoint": endpoint,
        "bookUrls": [book_url] if book_url else [],
        "setupUrl": config.reader_analytics_setup_url,
    }
    # A named file, not an inline script: the Jupyter Book / TeachBooks stack
    # can duplicate inline scripts in the page head.
    generated = Path(app.doctreedir) / "sphinx_reader_analytics_static"
    generated.mkdir(parents=True, exist_ok=True)
    (generated / _CONFIG_JS).write_text(
        f"window.sphinxReaderAnalytics = {json.dumps(runtime)};\n",
        encoding="utf-8",
    )
    config.html_static_path.append(str(_STATIC))
    config.html_static_path.append(str(generated))
    # Low priority so the settings load before the other scripts.
    app.add_js_file(_CONFIG_JS, priority=200)
    app.add_js_file("reader-analytics-button.js", defer="defer")
    app.add_css_file("reader-analytics-button.css")
    if endpoint:
        # The Worker serves the tracker, so it stays up to date with the Worker.
        app.add_js_file(f"{endpoint}/tracker.js", defer="defer")


def setup(app):
    app.add_config_value("reader_analytics_endpoint", "", "html")
    app.add_config_value("reader_analytics_setup_url", _SETUP_URL, "html")
    app.connect("builder-inited", _on_builder_inited)
    return {
        "version": __version__,
        "parallel_read_safe": True,
        "parallel_write_safe": True,
    }
