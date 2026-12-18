# sphinx-reader-analytics

See how people read your online book. This extension works with Jupyter Book 1, TeachBooks, and plain Sphinx. It shows how many people visit, which pages they open, how long they read, and where they come from.

![The dashboard with visits, page views, reading time, and a chart of visits per day](docs/images/dashboard.png)

Try it in the [demo book](https://omarkammouh.github.io/sphinx-reader-analytics-example/main/). Click the chart icon at the top and sign in with the demo password `demo-reader`.

The statistics are anonymous. They are stored in your own free Cloudflare account, and only you can see them.

## Set up (about 10 minutes, once)

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a free [GitHub account](https://github.com/signup).

### 1. Add the extension to your book

Add this line to your book's `requirements.txt`:

```
sphinx-reader-analytics @ git+https://github.com/omarkammouh/sphinx-reader-analytics
```

Add the extension to your book's `_config.yml`:

```yaml
sphinx:
  extra_extensions:
    - sphinx_reader_analytics
```

### 2. Open your book and click "Set up analytics"

Build a preview of your book as you always do. A **Set up analytics** button appears at the top of each page. Only you see it, because it never shows on the published book. Click it to open a guide with a picture of every screen. The steps below follow the same guide.

![The Set up analytics button at the top of a page](docs/images/set-up-analytics-button.png)

### 3. Click Deploy on Cloudflare

Click this button. On Cloudflare's page, click **New GitHub connection** the first time, then click **Deploy**. You can leave all the other fields as they are.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/omarkammouh/sphinx-reader-analytics)

<img src="src/sphinx_reader_analytics/static/reader-analytics-setup/step1-cloudflare-deploy.png" alt="Cloudflare's setup page with New GitHub connection and Deploy marked" width="420">

When Cloudflare has finished, click the address it shows. The address ends in `workers.dev`.

### 4. Choose a password

Type a password twice and click **Finish setup**.

<img src="src/sphinx_reader_analytics/static/reader-analytics-setup/step2-choose-password.png" alt="The setup page with the two password fields" width="420">

### 5. Copy one line into your book

The next page shows the text for your book, with your own address already filled in. Click **Copy**, paste it into `_config.yml`, and publish your book. The only new line is `reader_analytics_endpoint`.

<img src="src/sphinx_reader_analytics/static/reader-analytics-setup/step3-copy-lines.png" alt="The page with the text to copy and the Copy buttons" width="420">

### 6. Click the chart icon

Open your published book and click the chart icon at the top. Then sign in with your password. Your first visit connects the statistics to your book, and from then on every reader is counted.

![The chart icon among the other icons at the top of a page](docs/images/chart-icon.png)

## What the dashboard shows

The dashboard shows the number of visits, page views, and engaged visits, and the total reading time. It has a chart of visits per day, a table of pages, and tables of countries, devices, and the sites readers came from. You can filter the figures by period, country, and device.

A visit ends after 30 minutes without activity. An engaged visit has at least two page views or at least 10 seconds of reading. Under **Settings** in the dashboard you can change your password, check which book is connected, and let readers see the dashboard without a password.

## Privacy

You are responsible for your readers' data, so tell your readers about it. You can copy this paragraph into your book's privacy page:

> This book counts its readers anonymously. When you open a page, your browser sends the page address, the page title, the site you came from, and how long you actively read the page. Your country is derived from your connection, and your device type (computer, tablet or phone) from your browser. The book sets no cookies and does not store your IP address. A random visit number is kept in your browser's session storage and removed when you close the tab. The data is stored in the book author's Cloudflare account. Raw records are deleted after 90 days, and only daily totals are kept. If your browser sends Do Not Track or Global Privacy Control, nothing is sent.

## Limits of the free plan

The free Cloudflare plan counts about 1,200 reading visits of 20 minutes per day. Above that, new visits are lost until midnight UTC, and the book itself keeps working. For more readers, switch to the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/), which costs at least 5 US dollars per month.

Each day, the free plan allows 100,000 requests, 100,000 written database rows, and 5 million read rows. Each database can hold 500 MB ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)). Each event writes one row when it arrives and one when it is deleted after 90 days. A visit sends one event when a page opens and one for every 30 seconds of reading. A public dashboard that many people reload all day can reach the read limit, so keep the dashboard private for a busy book.

## Settings

| Setting | What it does |
| --- | --- |
| `reader_analytics_endpoint` | The address of your analytics. The setup page gives you this line. While it is empty, readers see nothing and nothing is counted. |

The extension counts only your published book. It takes the book's address from `html_baseurl`, so local previews are never counted.

## Updates

To update the extension, rebuild your book. To keep one version, add a commit id to the end of the `requirements.txt` line, for example `@a1b2c3d`.

Your analytics does not update itself. Cloudflare made a copy of this repository in your GitHub account, and it deploys that copy again each time you push to its main branch. To get a newer version, copy the changes from this repository into your copy.

## Development

You need Node.js 20 or later.

```bash
npm ci
npm run dev         # the analytics with a local database (open it to see the setup page)
npm test            # tests that run the database code on SQLite
npm run typecheck
```

## Licence

MIT. See [LICENSE](LICENSE).
