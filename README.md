# Curiosity Cabinet

A tiny static website that collects cool and interesting pages, one idea per page.
No build step and no server needed — open `index.html` in a browser.

## Layout

```
index.html          home page: one tile per wing, then everything
studio.html, lab.html, arcade.html, stories.html
                    wing pages: each lists the exhibits in that wing
assets/pages.js     the registry: wings and pages (the only lists you edit)
assets/site.js      shared top bar + wing tiles, gallery, search and tag filters
assets/site.css     shared look
assets/studio.js    Studio kit: control-panel builder (UI) and file export (Export)
assets/studio.css   Studio layout: stage on the left, control panel on the right
assets/tweaks.js    fold-out Settings drawer for full-screen exhibits (styles in site.css)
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
  wing: "studio",            // studio | lab | arcade | stories
  exports: ["png", "svg"],   // optional: what visitors can save (shown on the card)
  title: "Page title",
  blurb: "One or two sentences for the card.",
  tags: ["math", "interactive"],
  added: "2026-12-10",
  accent: "#7cc4ff",         // card highlight colour
},
```

The home page, its wing page, the tag filter, search, "Random" and "Next in …" links all pick it up automatically.

## Wings

The site is split into four wings, listed in `window.WINGS` in `assets/pages.js`:

- **Studio**: make something and save it (PNG, SVG, WAV, text). Built on `assets/studio.js`.
- **Lab**: simulations to poke at.
- **Arcade**: games and toys.
- **Stories**: explainers about scale, time, probability and perception.

To build a Studio page, load `assets/studio.css` and `assets/studio.js`, put a canvas in `.studio-stage`
and controls in `.studio-panel` with `UI.slider`, `UI.choice`, `UI.select`, `UI.swatches`, `UI.color` and `UI.toggle`
(`UI.section(panel, title, { fold: true })` makes a group that folds), and finish
with `UI.exporter`, whose buttons call `Export.render` (PNG at any size), `Export.svg`, `Export.wav` or `Export.text`.
`pages/spirograph.html` is a compact example.

Full-screen exhibits get extra knobs from `assets/tweaks.js`: `Tweaks.make(stage)` adds a "Settings" button and a
drawer, filled with `tw.section`, `tw.slider`, `tw.toggle`, `tw.choice`, `tw.color` and `tw.buttons`.
Pass `{ top, bottom }` to keep it clear of a page's own title or controls, or `{ inline: true }` to place it in a side panel.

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

### Studio (make and export)

- **Pixel Alchemy** (`pages/shaders.html`): a no-code shader builder. 12 flat and 5 ray-marched 3D patterns, kaleidoscope, polar, twist and fisheye space, palettes or your own colours, feedback trails, bloom, neon edges, posterize and scanlines; your camera or a picture as a pattern, layer or warp; pointer effects; "movers" that animate any slider from LFOs, the pointer or the microphone; 16 recipes, Surprise and Mutate; PNG up to 4K, WebM clips, and a link that holds every setting.
- **Gear Garden** (`pages/spirograph.html`): layered spirograph rosettes; PNG up to 4096² and SVG for plotters.
- **Mirror Paint** (`pages/kaleidoscope.html`): draw with 1–24-fold mirror symmetry; PNG or transparent PNG.
- **Tile Loom** (`pages/truchet.html`): Truchet tiles in five styles; click to turn tiles; PNG and SVG.
- **Imaginary Islands** (`pages/contours.html`): procedural topographic maps with hill shading; raise and dig; PNG and contour-line SVG.
- **Grammar Garden** (`pages/lsystem.html`): L-system plants swaying in the wind, four seasons; PNG and SVG.
- **Sprite Forge** (`pages/sprites.html`): random symmetric pixel critters, ships and runes; single, 2-frame strip or sheet PNG.
- **Loop Machine** (`pages/loopmaker.html`): 16-step drum and melody sequencer; WAV rendered offline; the link encodes the loop.
- **Stained Glass** (`pages/stainedglass.html`): Voronoi glass lit by the cursor, from a palette or your photo; PNG and SVG.
- **Wallpaper Weather** (`pages/wallpaper.html`): mesh gradients, auroras and dunes at phone, desktop, 4K or your screen size.
- **Type Mirror** (`pages/ascii.html`): ASCII art from a photo, your camera or a spinning planet; PNG, TXT, HTML.

### Earlier exhibits

Turing Patterns, A Map of Worlds, Murmuration, Wind Ink, Circles All the Way Down, Harmonograph, Ripple Tank,
Strange Attractors, Sand Song, The Butterfly Machine and Powder Box each have a ⚙ Settings drawer that exposes
the simulation's own constants: feed and kill rates, the three flocking rules, gravity and masses, wave speed, fire spread and more.

- **Turing Patterns** (`pages/reaction.html`) — Gray-Scott reaction-diffusion on the GPU; presets for coral, mitosis, mazes and more; paint chemical in with the mouse.
- **Night Drive** (`pages/nightdrive.html`) — synthwave road with a striped sun and neon mountains; steer with arrows or mouse; a generated synth band plays along.
- **A Map of Worlds** (`pages/julia.html`) — the Mandelbrot set beside the Julia set for whatever point you hover; zoom, pin, or walk the edge.
- **Murmuration** (`pages/murmuration.html`) — thousands of 3D boids at dusk; the cursor (or an automatic falcon) scatters them.
- **Gigawatt** (`pages/reactor.html`, code in `pages/reactor/`) — a Gen III+ passive PWR modelled on the AP1000, simulated from physics: point kinetics, xenon, decay heat, boiling, steam generators, turbine, passive safety systems, fuel damage, hydrogen and containment. Fly around the plant in 3D, run the controls, inject 40 faults or let random ones happen. Three.js 0.170.0 (MIT) is bundled in `assets/vendor/three/`; a page opened straight from disk falls back to the jsdelivr CDN, because browsers block module imports over file://.
- **The Quantum Drawer** (`pages/quantum.html`) — eight quantum exhibits in tabs: hydrogen orbitals as 3D clouds of detections, quantum jumps and the hydrogen spectrum, the double slit one particle at a time (with which-slit detectors), a live Schrödinger solver for tunneling, boxes and springs, the uncertainty principle, Stern–Gerlach spin, a Bell/CHSH entanglement test, and the Standard Model particle zoo. Each tab is linkable (`quantum.html#bell`).
- **Powder Box** (`pages/powder.html`) — falling-sand sandbox with 30 materials (sand, salt, snow, gunpowder, water, acid, honey, nitro, concrete, lava, gas, ice, metal, glass, fuse, cloner, void and more); spouts that stream material forever; zoom, pan and box sizes up to 4× the screen.
- **Ride a Sunbeam** (`pages/lightspeed.html`) — travel outward from the Sun at light speed in real time (or faster), past every planet to Proxima Centauri.
- **Wind Ink** (`pages/flowfield.html`) — particles tracing a Perlin-noise wind; stir a whirlpool with the cursor, save as PNG.
- **Ground Zero** (`pages/nuke.html`, code in `pages/nuke/`) — a nuclear weapons effects simulator on real cities: 14 historical weapons or any yield from 1 t to 100 Mt, fission or thermonuclear, airburst, ground or custom height, bomber drop or ICBM. The map shows blast, thermal, radiation and fallout rings with a death toll; the 3D view loads the real city (OpenStreetMap building footprints and heights from OpenFreeMap vector tiles, terrain from the AWS Terrain Tiles, water, parks, fields and trees) and plays the double flash, fireball, shock front, buildings that collapse or break into tumbling pieces, crater and mushroom cloud in slow motion or frame by frame. Every effect is a pure function of time computed on the GPU, so scrubbing costs nothing. Physics notes are in `pages/nuke/physics.js`.
- **Terms and Conditions** (`pages/gravity.html`) — a dull legal page whose words fall, pile up and can be thrown once you flip the gravity switch.
- **Circles All the Way Down** (`pages/epicycles.html`) — draw a loop and a Fourier series of spinning circles redraws it.
- **Stare** (`pages/stare.html`) — four illusions: spiral motion aftereffect, phantom colour afterimage, lilac chaser, Troxler fading.
- **Harmonograph** (`pages/harmonograph.html`) — damped-pendulum drawings that glow as they draw; Listen plays the same ratios as a chord.
- **Ripple Tank** (`pages/ripple.html`) — 2D wave simulation: drops, two-source interference, double slit, and drawable walls.
- **Three Doors** (`pages/montyhall.html`) — the Monty Hall problem with 3 or 100 doors and a 2,000-game simulation chart.
- **Do Not Press** (`pages/donotpress.html`) — a big red button; every press breaks the page a little more, with sound, until the end.
- **Slingshot** (`pages/slingshot.html`) — gravity-assist game: pull back to launch a probe past planets (and a moving moon) into the portal, six levels.
- **Ballistics Range** (`pages/ballistics.html`, code in `pages/ballistics/`) — exterior ballistics (drag tables, standard atmosphere, curved Earth, wind, Coriolis, spin drift, relativistic speeds, ablation) for guns from air rifles to artillery, orbital rods and asteroids; then a terminal-ballistics grid against armour, vehicles and bunkers with slow motion, frame stepping, x-ray and thermal views, and an aftermath map up to planet-scale destruction.
- **Orbit Sequencer** (`pages/orbits.html`) — generative music: beads on spinning rings play when they cross the top line; drift makes the rings phase apart.
- **Strange Attractors** (`pages/attractors.html`) — de Jong attractors rendered from tens of millions of points; presets, random, palettes, drag to bend, save as PNG.
- **The Birthday Room** (`pages/birthday.html`) — the birthday paradox on a 365-day ring, with the probability curve and a 10,000-room simulation.
- **Earth in a Year** (`pages/deeptime.html`) — scroll story mapping Earth's history onto one calendar year, with a live clock.
- **256 Little Universes** (`pages/rules.html`) — elementary cellular automata on a paper-and-ink sheet; click the rule tiles to rewrite the rule (`?rule=30` to link one).
- **The Oracle** (`pages/oracle.html`) — press F/J randomly while a pattern-matching predictor guesses each press before you make it.
- **Sand Song** (`pages/chladni.html`) — Chladni plate: sand gathers on the nodal lines of a vibrating plate, with optional tone.
- **The Butterfly Machine** (`pages/butterfly.html`) — hundreds of double pendulums started a billionth of a radian apart, showing chaos and exponential divergence live.
