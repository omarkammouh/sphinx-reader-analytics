# sphinx-reader-analytics

This extension shows you how readers use your online book. It works with Jupyter Book 1, TeachBooks (which builds with Jupyter Book 1) and plain Sphinx.

It counts page views, visits and active reading time per page. It also records the reader's country, device type and the site they came from. The data goes to your own free Cloudflare account, and only you can see it on a private dashboard. Nobody else runs a server for you or sees your readers' data.

The extension does not use cookies. It does not store IP addresses and does not follow readers across sites. It sends nothing when a reader's browser asks not to be tracked.

## How it works

There are two parts, and both are in this repository:

1. **The extension.** You add it to your book. It puts a small script on every page. The script sends a page view when a page opens, and the seconds of active reading while the reader scrolls, clicks or types.
2. **The analytics Worker.** This is a small program that runs on Cloudflare. It receives the events, stores them in a Cloudflare D1 database and adds them up every night. It also serves your dashboard at `/dashboard`.

You set up the Worker once with the button below. Cloudflare copies this repository into your own GitHub or GitLab account and creates the Worker and its database there.

## Set up (about 10 minutes, once)

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a free GitHub or GitLab.com account. Create them first if you do not have them.

**1. Click this button.**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/omarkammouh/sphinx-reader-analytics)

Sign in to Cloudflare if it asks.

**2. Connect GitHub.** Under **Git account**, click **New GitHub connection** (or **New GitLab connection**) and allow Cloudflare access. Cloudflare puts your own copy of this project there.

**3. Click Deploy.** You can keep everything else on the page as it is. Wait until Cloudflare says it is finished, then click the address of your Worker. It looks like `https://book-analytics.your-name.workers.dev`.

**4. Answer two questions.** Your Worker opens a setup page. Type the web address of your book and choose a password for your dashboard. Only the first person who fills in this page can set up the Worker, so do this straight after step 3.

**5. Copy two pieces of text into your book.** The next page shows a line for your book's `requirements.txt` and some lines for its `_config.yml`, with your own addresses already filled in. Click **Copy**, paste them into the files, and publish your book again. Readers are counted from then on.

**6. Open your dashboard** at your Worker address followed by `/dashboard`, and sign in with your password. Save it as a bookmark.

For a plain Sphinx project without Jupyter Book, add `"sphinx_reader_analytics"` to `extensions` in `conf.py` and set the two values from the `_config.yml` lines there.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `reader_analytics_endpoint` | empty | The address of your Worker. When it is empty, the extension adds nothing to your pages. |
| `reader_analytics_book_urls` | empty | The addresses of your published book. Pages are only counted under these addresses, so local previews and copies elsewhere are not counted. When it is empty, every address except `localhost` is counted. |
| `reader_analytics_respect_do_not_track` | `true` | Send nothing for readers whose browser has Do Not Track or Global Privacy Control switched on. |

To change the address of your book or your password later, open **Settings** in your dashboard. The Settings page also shows the lines for your book again.

If you prefer to keep these values in Cloudflare, set the variables `BOOK_URL` and `DASHBOARD_PASSWORD` on your Worker (**Workers & Pages**, your Worker, **Settings**, **Variables and Secrets**). They then take the place of the setup page.

## What the dashboard shows

You can filter the figures by period, country and device. The dashboard shows:

- the number of visits, page views and engaged visits, and the total active reading time;
- a bar chart of visits per day;
- every page with its views, visits, entries and average active reading time;
- visits by country, by device and by the site readers came from.

A visit ends after 30 minutes without activity. An engaged visit has at least two page views, or at least 10 seconds of active reading. Days run in UTC. Finished days are added up every night at 00:20 UTC. Today's figures are brought up to date when you open the dashboard, at most once every 15 minutes.

## Privacy text for your book

You are responsible for your readers' data, so tell readers about it. You can copy this paragraph into your book's privacy page:

> This book counts its readers anonymously. When you open a page, your browser sends the page address, the page title, the site you came from, and how long you actively read the page. Your country is derived from your connection, and your device type (computer, tablet or phone) from your browser. The book sets no cookies and does not store your IP address. A random visit number is kept in your browser's session storage and removed when you close the tab. The data is stored in the book author's Cloudflare account. Raw records are deleted after 90 days, and only daily totals are kept. If your browser sends Do Not Track or Global Privacy Control, nothing is sent.

## Limits of the free Cloudflare plan

The Workers Free plan allows 100,000 requests per day. D1 Free allows 100,000 written rows and 5 million read rows per day, and 500 MB per database (see the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and the [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)).

The figures below were measured in Cloudflare's local runtime:

- **Writing.** Each event writes one row when it arrives, and one more row when it is deleted after 90 days. A visit sends one event when a page opens, and one more for every 30 seconds of active reading. A 20-minute reading visit therefore sends about 40 events. Over time the free plan carries about 50,000 events per day, or roughly 1,200 such visits per day.
- **Reading.** With 1,000 events so far today, bringing today up to date read about 22,000 rows. Opening the dashboard again within 15 minutes read about 600 rows. Reads grow with the number of events of the day. Opening the dashboard a few times a day stays far below the limit. Reloading it every 15 minutes for a whole day, at 1,000 events, would read about 2.1 million rows.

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
