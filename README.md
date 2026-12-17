# sphinx-reader-analytics

This extension shows you how readers use your online book. It works with Jupyter Book 1, TeachBooks (which builds with Jupyter Book 1) and plain Sphinx.

It counts page views, visits and active reading time per page. It also records the reader's country, device type and the site they came from. The data goes to your own free Cloudflare account, and only you can see it on a private dashboard. Nobody else runs a server for you or sees your readers' data.

The extension does not use cookies. It does not store IP addresses and does not follow readers across sites. It sends nothing when a reader's browser asks not to be tracked.

## How it works

There are two parts, and both are in this repository:

1. **The extension.** You add it to your book. It puts a chart icon at the top of every page, next to the other icons. Before you set it up, it says **Set up analytics**, shows only on your own preview (never to readers) and opens a setup guide that comes with the extension. After setup, every published page counts its readers, and the icon opens your dashboard. The dashboard needs your password, unless you make it public under **Settings**.
2. **The analytics Worker.** This is a small program that runs in your own free Cloudflare account. It serves the counting script, stores the events in a Cloudflare D1 database, adds them up every night and shows your dashboard.

## Set up (about 10 minutes, once)

First install the extension. Add this line to your book's `requirements.txt`:

```
sphinx-reader-analytics @ git+https://github.com/omarkammouh/sphinx-reader-analytics
```

and add it to `extra_extensions` in your book's `_config.yml`:

```yaml
sphinx:
  extra_extensions:
    - sphinx_reader_analytics
```

Then build a preview of your book and click **Set up analytics** at the top of a page. The guide that opens shows every screen with a picture. In short:

1. You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a free [GitHub account](https://github.com/signup).
2. Click this button, click **New GitHub connection** (first time only), then click **Deploy**:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/omarkammouh/sphinx-reader-analytics)

3. Open the address Cloudflare shows, which ends in `workers.dev`, and choose a password.
4. Copy the line `reader_analytics_endpoint` it shows into your book's `_config.yml`, and publish your book.
5. Click the chart icon at the top of your book and sign in. The first visit to your published book connects the statistics to it.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `reader_analytics_endpoint` | empty | The address of your Worker. The setup page gives you this line. When it is empty, readers see nothing and nothing is counted. |

Only the published book is counted. The extension takes its address from `html_baseurl`, which most books already set, so local previews are not counted.

To change your password, to check which book is connected, or to let your readers see the dashboard, open **Settings** in your dashboard. The [example book](https://omarkammouh.github.io/sphinx-reader-analytics-example/main/) shows a set-up book; its sign-in page gives a demo password. If you prefer, set `DASHBOARD_PASSWORD` (and optionally `BOOK_URL`) as variables of your Worker in Cloudflare; they then take the place of the setup page.

## What the dashboard shows

You can filter the figures by period, country and device. The dashboard shows:

- the number of visits, page views and engaged visits, and the total active reading time;
- a bar chart of visits per day;
- every page with its views, visits, entries and average active reading time;
- visits by country, by device and by the site readers came from.

A visit ends after 30 minutes without activity. An engaged visit has at least two page views, or at least 10 seconds of active reading. Days run in UTC. Finished days are added up every night at 00:20 UTC. Today's figures are brought up to date when the dashboard opens: within a minute of new visits while today has fewer than 2,000 events, and at most every 15 minutes after that.

## Privacy text for your book

You are responsible for your readers' data, so tell readers about it. You can copy this paragraph into your book's privacy page:

> This book counts its readers anonymously. When you open a page, your browser sends the page address, the page title, the site you came from, and how long you actively read the page. Your country is derived from your connection, and your device type (computer, tablet or phone) from your browser. The book sets no cookies and does not store your IP address. A random visit number is kept in your browser's session storage and removed when you close the tab. The data is stored in the book author's Cloudflare account. Raw records are deleted after 90 days, and only daily totals are kept. If your browser sends Do Not Track or Global Privacy Control, nothing is sent.

## Limits of the free Cloudflare plan

The Workers Free plan allows 100,000 requests per day. D1 Free allows 100,000 written rows and 5 million read rows per day, and 500 MB per database (see the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and the [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)).

The figures below were measured in Cloudflare's local runtime:

- **Writing.** Each event writes one row when it arrives, and one more row when it is deleted after 90 days. A visit sends one event when a page opens, and one more for every 30 seconds of active reading. A 20-minute reading visit therefore sends about 40 events. Over time the free plan carries about 50,000 events per day, or roughly 1,200 such visits per day.
- **Reading.** With 1,000 events so far today, bringing today up to date read about 22,000 rows, and opening the dashboard again without new visits read about 600 rows. Reads grow with the number of events of the day. Opening the dashboard a few times a day stays far below the limit. A public dashboard that people reload all day while new readers keep arriving can come close to it: at 1,000 events, one update a minute for a whole day would read about 31 million rows. Keep the dashboard private for busy books, or switch to the paid plan.

When a limit is reached, new events are lost until midnight UTC, and the book itself keeps working. For more readers, switch to the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/). It costs at least 5 US dollars per month for the account and includes much higher D1 limits.

## Updates

Your copy of the Worker does not update itself. To get a newer version, copy the changes from this repository into your own copy. Your copy is the repository that Cloudflare created in your GitHub or GitLab account, and Cloudflare deploys it again each time you push to its main branch. To update the extension, rebuild your book: the `requirements.txt` line always installs the latest version. To keep one version, add a commit id to the end of that line, for example `@a1b2c3d`.

## Development

You need Node.js 20 or later.

```bash
npm ci
npm run dev                      # local Worker with a local D1 database; open it to see the setup page
npm test                         # Worker tests against SQLite
npm run typecheck
```

The tests run the Worker's SQL on Node's built-in SQLite. D1 is SQLite, so the SQL is the same.

## License

MIT. See [LICENSE](LICENSE).
