# Curiosity Cabinet

A tiny static website that collects cool and interesting pages, one idea per page.
No build step and no server needed — open `index.html` in a browser.

## Layout

```
index.html          home page; builds its gallery from the registry
assets/pages.js     the page registry (the only list you edit)
assets/site.js      shared top bar + gallery, search and tag filters
assets/site.css     shared look
assets/version.js   release stamp ("dev" locally; rewritten on deploy)
.github/workflows/release.yml  deploys to GitHub Pages when a release is published
pages/_template.html  starting point for a new page
pages/<slug>.html   one file per exhibit
```

## Adding a page

1. Copy `pages/_template.html` to `pages/<slug>.html` and build something.
2. Add an entry to `window.PAGES` in `assets/pages.js`:

```js
{
  slug: "<slug>",            // file name without .html
  title: "Page title",
  blurb: "One or two sentences for the card.",
  tags: ["math", "interactive"],
  added: "2026-12-10",
  accent: "#7cc4ff",         // card highlight colour
},
```

The home page card, tag filter, search, "Surprise me" link and "Next" links all pick it up automatically.

## Releasing

The live site is https://spicydennis.github.io/curiosity-cabinet/ and it only changes when you publish a release.
Pushing to `main` does not deploy anything. Publishing a release runs
`.github/workflows/release.yml`, which stamps the release tag into `assets/version.js` (shown as a badge
in the top bar) and deploys to GitHub Pages.

```sh
git push
gh release create v1.1.0 --generate-notes
```

You can also publish one from the repo's **Releases** page, or re-run the deploy from the **Actions** tab.

## Exhibits

- **Do Not Press** (`pages/donotpress.html`) — a big red button; every press breaks the page a little more, with sound, until the end.
- **Slingshot** (`pages/slingshot.html`) — gravity-assist game: pull back to launch a probe past planets (and a moving moon) into the portal, six levels.
- **Orbit Sequencer** (`pages/orbits.html`) — generative music: beads on spinning rings play when they cross the top line; drift makes the rings phase apart.
- **Strange Attractors** (`pages/attractors.html`) — de Jong attractors rendered from tens of millions of points; presets, random, palettes, drag to bend, save as PNG.
- **The Birthday Room** (`pages/birthday.html`) — the birthday paradox on a 365-day ring, with the probability curve and a 10,000-room simulation.
- **Earth in a Year** (`pages/deeptime.html`) — scroll story mapping Earth's history onto one calendar year, with a live clock.
- **256 Little Universes** (`pages/rules.html`) — elementary cellular automata on a paper-and-ink sheet; click the rule tiles to rewrite the rule (`?rule=30` to link one).
- **The Oracle** (`pages/oracle.html`) — press F/J randomly while a pattern-matching predictor guesses each press before you make it.
- **Sand Song** (`pages/chladni.html`) — Chladni plate: sand gathers on the nodal lines of a vibrating plate, with optional tone.
- **The Butterfly Machine** (`pages/butterfly.html`) — hundreds of double pendulums started a billionth of a radian apart, showing chaos and exponential divergence live.
