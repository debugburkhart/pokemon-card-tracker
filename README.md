# Card Tracker

Track Pokémon TCG cards: search by name or browse every set, add cards (one at a time or in bulk), sort them into binders, and see prices with all-time highs, lows and a trend chart. A Wall Street style ticker at the top shows your favorite cards and the market's biggest daily, weekly and monthly movers (customize it on #/ticker).

Static site on GitHub Pages (plain ES modules, no build step).

## Where the data comes from
- **Cards, images and today's prices**: [TCGdex](https://tcgdex.dev) (free, open source, no key). Read live in the browser.
- **Price history** (TCGplayer market price, daily since Feb 8 2024): [TCGCSV](https://tcgcsv.com)'s daily archives. The **Price history** workflow (`.github/workflows/prices.yml` → `scripts/prices.mjs`) runs every day at 21:30 UTC, adds the new day to `data/history/`, and commits it. Its first run fills in everything since Feb 2024 over a few chained runs (about an hour).
- **Your collection and binders**: saved in your browser (localStorage). Use *Back up or restore* on the Collection page to export a file.

## Files
- `index.html`: page shell
- `assets/app.js`: pages (#/search, #/sets, #/sets/{id}, #/collection, #/binders, #/card/{id}, #/ticker)
- `assets/ticker.js`: the ticker (favorites + movers from `data/movers.json`, written nightly)
- `assets/tcgdex.js`: TCGdex API (search, card, prices)
- `assets/store.js`: collection + binders (localStorage)
- `assets/history.js`, `assets/history-core.js`: price history files (format described in history-core.js)
- `assets/chart.js`: trend chart (SVG)
- `scripts/prices.mjs`: nightly history job (Node 22 + 7z, run by GitHub Actions)
- `assets/cardmap.js`: TCGdex card -> TCGplayer product id map, kept in `data/cardmap.json` by the workflow
- `data/history/`: written only by the workflow (1,000 files, `productId % 1000`)
- `data/sets/{setId}.json`: written nightly; every card's price + 1/7/30-day change for the set pages (a day old;
  Collection and Binders show today's live price and only take the earlier prices from here)
