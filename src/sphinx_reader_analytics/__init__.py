"""Anonymous reader analytics for books built with Sphinx.

Adds a small script to every page that sends page views and active reading
time to the book owner's own analytics Worker on Cloudflare. The Worker,
its database and its dashboard come from the same repository and are set up
with one "Deploy to Cloudflare" button (see the README).

Enable it like any Sphinx extension (in Jupyter Book / TeachBooks:
``sphinx.extra_extensions: [sphinx_reader_analytics]``) and set:

- ``reader_analytics_endpoint`` (str, ""): the address of your Worker, for
  example ``https://book-analytics.your-name.workers.dev``. Empty means off:
  no script is added to the pages.
- ``reader_analytics_book_urls`` (list[str], []): the web addresses of your
  published book. Pages are counted only under these addresses, so local
  previews and copies elsewhere are not counted. Empty means every address
  except localhost. Use the same addresses as ``BOOK_URL`` in the Worker.
- ``reader_analytics_respect_do_not_track`` (bool, True): send nothing for
  readers whose browser asks not to be tracked (Do Not Track or Global
  Privacy Control).
"""

import json
from pathlib import Path

__version__ = "0.1.0"

_STATIC = Path(__file__).resolve().parent / "static"
_CONFIG_JS = "sphinx-reader-analytics-config.js"
_TRACKER_JS = "reader-analytics.js"


def _on_builder_inited(app):
    """Register the scripts once the builder (and config) is ready."""
    if app.builder.format != "html":
        return
    # Jupyter Book / TeachBooks can fire this event more than once.
    if getattr(app, "_sra_assets_registered", False):
        return
    app._sra_assets_registered = True

    config = app.config
    endpoint = (config.reader_analytics_endpoint or "").strip()
    if not endpoint:
        return
    if not endpoint.startswith("https://"):
        from sphinx.util import logging

        logging.getLogger(__name__).warning(
            "sphinx_reader_analytics: reader_analytics_endpoint must start with "
            "https://; analytics is off."
        )
        return

    book_urls = config.reader_analytics_book_urls
    if isinstance(book_urls, str):
        book_urls = [part.strip() for part in book_urls.split(",")]
    runtime = {
        "endpoint": endpoint.rstrip("/"),
        "bookUrls": [url for url in book_urls if url],
        "respectDoNotTrack": bool(config.reader_analytics_respect_do_not_track),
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
    # Low priority so the settings load before the tracker.
    app.add_js_file(_CONFIG_JS, priority=200)
    app.add_js_file(_TRACKER_JS, defer="defer")


def setup(app):
    app.add_config_value("reader_analytics_endpoint", "", "html")
    app.add_config_value("reader_analytics_book_urls", [], "html")
    app.add_config_value("reader_analytics_respect_do_not_track", True, "html")
    app.connect("builder-inited", _on_builder_inited)
    return {
        "version": __version__,
        "parallel_read_safe": True,
        "parallel_write_safe": True,
    }
