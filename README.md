# ESCP Students for Finance – Turin Campus

This is the code for our society's website, [escpstudentsforfinance.vercel.app](https://escpstudentsforfinance.vercel.app). It has our articles, research, team page, a news page and a small stock ticker that updates every day.

It's a React app built with Vite and Tailwind, and it's hosted on Vercel.

## Running it locally

You need Git and Node.js (20.19 or newer, we use 22).

```bash
git clone https://github.com/ESCP-Students-for-Finance/new-escp-finance.git
cd new-escp-finance
npm install
npm run dev
```

Then open http://localhost:5173.

Other commands:

- `npm run build` builds the site into `dist/` and then runs `scripts/prerender.js`, which creates a page for every article and research project so links shared on LinkedIn/WhatsApp get the right title and image.
- `npm run preview` serves the built site so you can check it before pushing.
- `npm run lint` runs ESLint.

## How it gets deployed

Vercel is connected to this repo. Whatever is on `main` is what's live, and every push to `main` triggers a new deploy (takes a minute or two). Pull requests also get their own Vercel preview link, which is the easiest way to check something before merging.

So the normal flow is: make a branch, open a PR, check the preview, merge.

Please don't work from a fork's `main` branch. We had an article go live with the wrong cover image because of a messy merge between a fork and this repo. Branches in this repo avoid that.

The old GitHub Pages setup (`deploy.sh` and `.github/workflows/deploy.yml.disabled`) isn't used anymore.

## Adding an article

### Option 1: Using the Article Publisher Portal (`/publish`) — Recommended for the Articles / Marketing Team

Non-technical team members can publish directly at **`/publish`** (e.g. `https://escpstudentsforfinance.vercel.app/publish`) without touching code or Git:

1. Enter the shared team passphrase (`PUBLISHER_PASSWORD`).
2. Drop the Word document (`.docx`) — headings, paragraphs, tables, embedded charts, author byline, and references are parsed automatically using Gemini.
3. Review the live website preview and let AI generate a matching editorial cover image (or upload your own).
4. Click **Submit to Website (Open PR)** — this commits a clean JSON article file (`src/content/articles/<slug>.json`) and optimized images (`public/articles/<slug>/...`) to a new branch and opens a GitHub Pull Request with an automatic Vercel Preview link. Merge the PR to go live!

**One-time Vercel setup for `/publish`** (add in Vercel Project → Settings → Environment Variables):
- `PUBLISHER_PASSWORD` – shared team passphrase for `/publish`
- `GITHUB_TOKEN` – GitHub Fine-Grained Personal Access Token with **Contents (Read & Write)** and **Pull Requests (Read & Write)** scoped to this repository
- `GEMINI_API_KEY` – already used by `/api/gemini` (powers document parsing + AI cover generation)

### Option 2: Adding an article manually (JSON format)

Drop a JSON file into `src/content/articles/<slug>.json` and place its images in `public/articles/<slug>/`. Vite (`src/data/articlesRegistry.js`) and `scripts/prerender.js` pick it up automatically — no edits to `siteData.js` or `ArticleDetailPage.jsx` needed!

*(Legacy articles still live in `src/data/siteData.js` and `src/pages/ArticleDetailPage.jsx` and remain fully supported.)*

Research projects work the same way, with `researchProjects` in `siteData.js` and `ResearchDetailPage.jsx`.

## Stock ticker

The prices in the ticker come from `src/data/stockData.json`. A GitHub Action (`.github/workflows/update-stocks.yml`) runs every morning at 9:00 UTC, gets fresh numbers using `scripts/updateStocksGemini.js`, and commits them to `main`. That's why you'll see a lot of "Update stock prices" commits. Pull before you start working so you don't get conflicts with them.

Bitcoin is fetched live in the browser from CoinGecko.

## Search

The search bar looks through our articles, team members and pages, and can also ask Gemini for an answer. The Gemini call goes through a small serverless function in `api/gemini.js` so the API key never reaches the browser.

It needs these environment variables (see `.env.example`):

- `GEMINI_API_KEY` – set in Vercel, and as a repo secret for the stock update Action.
- `ALLOWED_ORIGINS` – optional, extra sites allowed to call `/api/gemini`.

Never commit a real key.

## Where things are

```
src/
  pages/          one file per page (Home, Articles, ArticleDetail, Research, Team, News, About, Contact)
  components/     header, footer, hero, ticker, search, etc.
    articles/     layout pieces shared by all article pages
    ui/           building blocks used inside articles (tables, stat cards, quotes...)
  data/
    siteData.js   articles, research projects and the team list
    stockData.json  ticker prices (updated by the Action)
public/           images, team photos, the hero video, favicons
api/gemini.js     serverless function for AI search
scripts/          prerender + stock update scripts
```

There's also a small easter egg hidden somewhere. Press S then L on any page.

## Contact

Questions about the site go to the Tech team. For anything else: escpstudentsforfinance@gmail.com, or find us on [LinkedIn](https://www.linkedin.com/company/escp-studenst-for-finance/) and [Instagram](https://www.instagram.com/escpstudentsforfinance/).

© ESCP Students for Finance – Turin Campus
