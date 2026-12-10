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

- **Turing Patterns** (`pages/reaction.html`) — Gray-Scott reaction-diffusion on the GPU; presets for coral, mitosis, mazes and more; paint chemical in with the mouse.
- **Night Drive** (`pages/nightdrive.html`) — synthwave road with a striped sun and neon mountains; steer with arrows or mouse; a generated synth band plays along.
- **A Map of Worlds** (`pages/julia.html`) — the Mandelbrot set beside the Julia set for whatever point you hover; zoom, pin, or walk the edge.
- **Murmuration** (`pages/murmuration.html`) — thousands of 3D boids at dusk; the cursor (or an automatic falcon) scatters them.
- **Powder Box** (`pages/powder.html`) — falling-sand sandbox: sand, water, wall, wood, fire, plant, oil, lava, seeds.
- **Ride a Sunbeam** (`pages/lightspeed.html`) — travel outward from the Sun at light speed in real time (or faster), past every planet to Proxima Centauri.
- **Wind Ink** (`pages/flowfield.html`) — particles tracing a Perlin-noise wind; stir a whirlpool with the cursor, save as PNG.
- **Terms and Conditions** (`pages/gravity.html`) — a dull legal page whose words fall, pile up and can be thrown once you flip the gravity switch.
- **Circles All the Way Down** (`pages/epicycles.html`) — draw a loop and a Fourier series of spinning circles redraws it.
- **Stare** (`pages/stare.html`) — four illusions: spiral motion aftereffect, phantom colour afterimage, lilac chaser, Troxler fading.
- **Harmonograph** (`pages/harmonograph.html`) — damped-pendulum drawings that glow as they draw; Listen plays the same ratios as a chord.
- **Ripple Tank** (`pages/ripple.html`) — 2D wave simulation: drops, two-source interference, double slit, and drawable walls.
- **Three Doors** (`pages/montyhall.html`) — the Monty Hall problem with 3 or 100 doors and a 2,000-game simulation chart.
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
