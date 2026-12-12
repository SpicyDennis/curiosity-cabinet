// Ballistics Range: the page. Builds the control panel, runs a shot (flight -> impact -> aftermath),
// and drives playback (slow motion, frame stepping, rewind) and drawing.
(function (B) {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const PI = Math.PI, C = B.C, D2R = PI / 180;
  const ACCENT = "#ff8a3d";

  // ------------------------------------------------------------------ state
  const DEF = {
    w: "m256", r: "m829a3", t: "mbtside", D: 1500, el: 0, aim: "direct", autoAim: 1, muzzle: 2.0, azim: 90,
    v: 0, mass: 0, dia: 0, alt: 0, dv: 0, ang: 0,
    dz: 0, slope: 0, thick: 1, plateMat: "rha", plateT: 25, era: 0, lateral: 0,
    planet: "earth", h0: 0, dT: 0, wind: 0, windDir: 90, cor: 1, lat: 45, spin: 1, air: 1, ablate: 1, heatProof: 0,
    zoom: 1, grid: 512, after: 25, seed: 7, follow: 1, cam: 1, chart: 1,
  };
  const S = Object.assign({}, DEF);
  // Your last settings come back on the next visit; a shared link (#...) wins over them.
  if (window.Prefs) Prefs.auto = false;
  const savePrefs = window.Prefs ? Prefs.state(S, Object.keys(DEF)) : () => {};
  if (location.hash.length > 1) Object.assign(S, DEF);
  try {
    const q = new URLSearchParams(location.hash.slice(1));
    for (const [k, v] of q) if (k in DEF) S[k] = typeof DEF[k] === "number" ? +v : v;
  } catch (e) { /* ignore a bad link */ }

  const weapon = () => B.WEAPONS.find((w) => w.id === S.w) || B.WEAPONS[0];
  const round = () => { const w = weapon(); return w.rounds.find((r) => r.id === S.r) || w.rounds[0]; };
  const target = () => B.TARGETS.find((t) => t.id === S.t) || B.TARGETS[0];
  const planet = () => B.PLANETS[S.planet] || B.PLANETS.earth;
  const launchOf = (r) => r.launch || "gun";
  // The round as fired: overrides applied, form factor resolved
  function shot() {
    const r0 = round(), r = Object.assign({}, r0);
    if (S.mass > 0) r.m = S.mass;
    if (S.dia > 0) r.d = S.dia / 1000;
    if (S.v > 0) r.v = S.v;
    if (r0.launch === "orbit") { r.alt = S.alt > 0 ? S.alt * 1000 : r0.alt; r.dv = S.dv > 0 ? S.dv : r0.dv; }
    if (r0.launch === "entry") { r.alt = r0.alt; r.ang = S.ang > 0 ? S.ang : r0.ang; }
    const sdLb = (r.m / 0.45359237) / Math.pow(r.d / 0.0254, 2);
    r.iff = r.i || (r.bc ? sdLb / r.bc : 1);
    if (S.mass > 0 && !r0.i && r0.bc) r.iff = ((r0.m / 0.45359237) / Math.pow(r0.d / 0.0254, 2)) / r0.bc; // keep the shape
    if (r.pel) { r.pm = r.m; }
    return r;
  }

  // A round as listed in the menu: name, muzzle (or launch) speed and mass.
  function roundOpt(r) {
    const mass = r.pel ? `${r.pel} × ${B.fmtMass(r.m)}` : B.fmtMass(r.m);
    const how = r.launch === "orbit" ? `from ${B.fmtLen(r.alt)} up` : r.v > 0 ? B.fmtSpeed(r.v) : "";
    return [r.id, [r.n, how, mass].filter(Boolean).join(" · ")];
  }

  // ------------------------------------------------------------------ UI builders
  const panel = $("bx-panel");
  function section(title, open = true) {
    const d = el("details", "bx-sec"); d.open = open;
    d.appendChild(el("summary", null, title));
    const body = el("div", "bx-body"); d.appendChild(body); panel.appendChild(d);
    return body;
  }
  function row(parent, label, ctl, valEl) {
    const r = el("div", "bx-row");
    const l = el("div", "bx-lab"); l.appendChild(el("span", null, label)); if (valEl) l.appendChild(valEl);
    r.appendChild(l); r.appendChild(ctl); parent.appendChild(r); return r;
  }
  function select(parent, label, opts, get, set) {
    const s = el("select", "bx-sel");
    const fill = (list) => { s.innerHTML = ""; for (const o of list) { if (o.group) { const g = el("optgroup"); g.label = o.group; for (const x of o.items) { const op = el("option", null, x[1]); op.value = x[0]; g.appendChild(op); } s.appendChild(g); } else { const op = el("option", null, o[1]); op.value = o[0]; s.appendChild(op); } } s.value = get(); };
    fill(opts);
    s.addEventListener("change", () => set(s.value));
    const r = row(parent, label, s);
    return { s, r, fill, sync: () => (s.value = get()) };
  }
  function slider(parent, label, o, get, set) {
    const val = el("span", "bx-val");
    const inp = el("input"); inp.type = "range"; inp.min = 0; inp.max = 1000; inp.step = 1;
    const toU = o.toU || ((v) => (v - o.min) / (o.max - o.min)), fromU = o.fromU || ((u) => o.min + u * (o.max - o.min));
    const sync = () => { inp.value = Math.round(toU(get()) * 1000); val.textContent = o.fmt(get()); };
    inp.addEventListener("input", () => { let v = fromU(inp.value / 1000); if (o.round) v = o.round(v); set(v); val.textContent = o.fmt(get()); });
    if (o.edit) { val.classList.add("edit"); val.title = "Click to type a value"; val.addEventListener("click", () => { const t = prompt(label + (o.unit ? ` (${o.unit})` : ""), o.edit(get())); if (t == null) return; const v = parseFloat(t); if (isFinite(v)) { set(o.unedit ? o.unedit(v) : v); sync(); } }); }
    sync();
    const r = row(parent, label, inp, val);
    return { inp, r, sync };
  }
  const logU = (lo, hi) => ({ toU: (v) => Math.log(Math.max(v, lo) / lo) / Math.log(hi / lo), fromU: (u) => lo * Math.pow(hi / lo, u) });
  function toggle(parent, label, get, set) {
    const lab = el("label", "bx-tog"); const c = el("input"); c.type = "checkbox"; c.checked = !!get();
    c.addEventListener("change", () => set(c.checked ? 1 : 0));
    lab.appendChild(c); lab.appendChild(el("span", null, label)); parent.appendChild(lab);
    return { c, r: lab, sync: () => (c.checked = !!get()) };
  }
  function seg(parent, label, opts, get, set) {
    const box = el("div", "bx-seg");
    const btns = opts.map(([v, t]) => { const b = el("button", null, t); b.type = "button"; b.dataset.v = v; b.addEventListener("click", () => { set(v); sync(); }); box.appendChild(b); return b; });
    const sync = () => btns.forEach((b) => b.classList.toggle("on", b.dataset.v === String(get())));
    sync();
    const r = label ? row(parent, label, box) : (parent.appendChild(box), box);
    return { r, sync };
  }
  const changed = () => { dirtyCfg = true; writeHash(); };

  // speed slider maps: velocity across 1 m/s .. 0.99999999 c
  const VLO = 1, VMID = 0.1 * C;
  const vToU = (v) => v <= VMID ? 0.8 * Math.log(Math.max(v, VLO)) / Math.log(VMID) : 0.8 + 0.2 * Math.log(0.9 / Math.max(1 - v / C, 1e-8)) / Math.log(0.9 / 1e-8);
  const uToV = (u) => u <= 0.8 ? Math.pow(VMID, u / 0.8) : C * (1 - 0.9 * Math.pow(1e-8 / 0.9, (u - 0.8) / 0.2));

  // ------------------------------------------------------------------ panel
  const fireBox = el("div", "bx-firebox");
  const fireBtn = el("button", "bx-fire", "FIRE <small>F</small>"); fireBtn.type = "button";
  const replayBtn = el("button", "bx-btn", "Replay"); replayBtn.type = "button";
  const linkBtn = el("button", "bx-btn", "Copy link"); linkBtn.type = "button";
  fireBox.append(fireBtn, replayBtn, linkBtn);
  panel.appendChild(fireBox);
  const status = el("div", "bx-status"); panel.appendChild(status);

  // Weapon
  const sw = section("Weapon and round");
  const catOf = (wid) => (B.WEAPONS.find((w) => w.id === wid) || {}).cat;
  const wSel = select(sw, "Weapon", B.CATS.map(([c, name]) => ({ group: name, items: B.WEAPONS.filter((w) => w.cat === c).map((w) => [w.id, w.name]) })), () => S.w, (v) => { S.w = v; S.r = weapon().rounds[0].id; S.v = 0; S.mass = 0; S.dia = 0; S.alt = 0; S.dv = 0; S.ang = 0; rSel.fill(weapon().rounds.map(roundOpt)); onRound(); });
  const rSel = select(sw, "Round", weapon().rounds.map(roundOpt), () => S.r, (v) => { S.r = v; S.v = 0; S.mass = 0; S.dia = 0; S.alt = 0; S.dv = 0; S.ang = 0; onRound(); });
  const card = el("div", "bx-card"); sw.appendChild(card);

  // Shot
  const ss = section("Shot");
  const vS = slider(ss, "Speed", { toU: vToU, fromU: uToV, fmt: (v) => B.fmtSpeed(v) + (v > 0.01 * C ? `  γ ${B.sig(B.gammaOf(v), 4)}` : ""), edit: (v) => v, unedit: (v) => v, unit: "m/s, or a fraction of c below 1" }, () => shot().v, (v) => { S.v = v < 1 && v > 0 ? v * C : v; changed(); cardFill(); });
  vS.inp.title = "1 m/s to 0.99999999 c";
  const mS = slider(ss, "Projectile mass", { ...logU(1e-5, 1e24), fmt: (v) => B.fmtMass(v), edit: (v) => v, unit: "kg" }, () => shot().m, (v) => { S.mass = v; changed(); cardFill(); });
  const dS = slider(ss, "Diameter", { ...logU(0.5, 4e9), fmt: (v) => B.fmtLen(v / 1000), edit: (v) => v, unit: "mm" }, () => shot().d * 1000, (v) => { S.dia = v; changed(); cardFill(); });
  const resetOv = el("button", "bx-btn small", "Reset to the round's own values"); resetOv.type = "button";
  resetOv.addEventListener("click", () => { S.v = 0; S.mass = 0; S.dia = 0; S.alt = 0; S.dv = 0; S.ang = 0; syncAll(); changed(); });
  ss.appendChild(resetOv);
  const gunBox = el("div"); ss.appendChild(gunBox);
  const aimT = toggle(gunBox, "Auto-aim at the target when firing", () => S.autoAim, (v) => { S.autoAim = v; changed(); });
  const aimSeg = seg(gunBox, "Trajectory", [["direct", "Direct (flat)"], ["lofted", "Lofted (high)"]], () => S.aim, (v) => { S.aim = v; changed(); });
  const elS = slider(gunBox, "Elevation", { min: -20, max: 90, fmt: (v) => v.toFixed(3) + "°", edit: (v) => v, round: (v) => Math.round(v * 100) / 100 }, () => S.el, (v) => { S.el = v; S.autoAim = 0; aimT.sync(); changed(); });
  const muzS = slider(gunBox, "Muzzle height", { min: 0, max: 30, fmt: (v) => B.fmtLen(v), round: (v) => Math.round(v * 10) / 10 }, () => S.muzzle, (v) => { S.muzzle = v; changed(); });
  const spaceBox = el("div"); ss.appendChild(spaceBox);
  const altS = slider(spaceBox, "Orbit altitude", { ...logU(150, 400000), fmt: (v) => B.fmtLen(v * 1000), edit: (v) => v, unit: "km" }, () => shot().alt / 1000, (v) => { S.alt = v; changed(); });
  const dvS = slider(spaceBox, "De-orbit burn (Δv)", { min: 0, max: 8000, fmt: (v) => Math.round(v) + " m/s", round: Math.round }, () => shot().dv || 0, (v) => { S.dv = Math.max(1, v); changed(); });
  const angS = slider(spaceBox, "Entry angle (below horizon)", { min: 5, max: 90, fmt: (v) => Math.round(v) + "°", round: Math.round }, () => shot().ang || 45, (v) => { S.ang = v; changed(); });

  // Target
  const st = section("Target");
  const tSel = select(st, "Target", B.TCATS.map(([c, name]) => ({ group: name, items: B.TARGETS.filter((t) => t.cat === c).map((t) => [t.id, t.name]) })), () => S.t, (v) => { S.t = v; onTarget(); changed(); });
  const tCard = el("div", "bx-card small"); st.appendChild(tCard);
  const distS = slider(st, "Distance", { ...logU(1, 4e7), fmt: (v) => B.fmtLen(v), edit: (v) => v, unit: "m" }, () => S.D, (v) => { S.D = Math.round(v * 10) / 10; changed(); });
  const dzS = slider(st, "Target height difference", { min: -2000, max: 2000, fmt: (v) => (v >= 0 ? "+" : "") + B.fmtLen(v), round: Math.round, edit: (v) => v }, () => S.dz, (v) => { S.dz = v; changed(); });
  const latS = slider(st, "Aim point offset", { min: -1, max: 1, fmt: (v) => (v >= 0 ? "+" : "") + B.fmtLen(v), round: (v) => Math.round(v * 100) / 100 }, () => S.lateral, (v) => { S.lateral = v; changed(); });
  const slopeS = slider(st, "Extra armour slope", { min: -60, max: 75, fmt: (v) => Math.round(v) + "°", round: Math.round }, () => S.slope, (v) => { S.slope = v; changed(); });
  const thickS = slider(st, "Thickness scale", { ...logU(0.1, 20), fmt: (v) => "×" + B.sig(v, 2), round: (v) => Math.round(v * 100) / 100 }, () => S.thick, (v) => { S.thick = v; changed(); });
  const plateBox = el("div"); st.appendChild(plateBox);
  const plateSel = select(plateBox, "Plate material", ["rha", "hhs", "mild", "kc", "alu", "ti", "cer", "b4c", "du", "conc", "wood", "glass", "ice"].map((k) => [k, B.MAT[B.MID[k]].name]), () => S.plateMat, (v) => { S.plateMat = v; changed(); });
  const plateS = slider(plateBox, "Plate thickness", { ...logU(0.5, 3000), fmt: (v) => B.fmtLen(v / 1000), edit: (v) => v, unit: "mm" }, () => S.plateT, (v) => { S.plateT = Math.round(v * 10) / 10; changed(); });
  const eraT = toggle(st, "Add explosive reactive armour (ERA)", () => S.era, (v) => { S.era = v; changed(); });

  // Environment
  const se = section("World and weather", false);
  const pSel = select(se, "Planet", Object.entries(B.PLANETS).map(([k, p]) => [k, p.name]), () => S.planet, (v) => { S.planet = v; changed(); });
  const h0S = slider(se, "Firing site altitude", { min: -400, max: 6000, fmt: (v) => B.fmtLen(v), round: Math.round }, () => S.h0, (v) => { S.h0 = v; changed(); });
  const dTS = slider(se, "Temperature vs standard day", { min: -50, max: 50, fmt: (v) => (v >= 0 ? "+" : "") + Math.round(v) + " °C", round: Math.round }, () => S.dT, (v) => { S.dT = v; changed(); });
  const airS = slider(se, "Air density", { ...logU(0.001, 100), fmt: (v) => v <= 0.0011 ? "vacuum" : "×" + B.sig(v, 2), round: (v) => v <= 0.0011 ? 0 : Math.round(v * 1000) / 1000 }, () => Math.max(S.air, 0.001), (v) => { S.air = v; changed(); });
  const windS = slider(se, "Wind", { min: 0, max: 60, fmt: (v) => Math.round(v) + " m/s", round: Math.round }, () => S.wind, (v) => { S.wind = v; changed(); });
  const wdS = slider(se, "Wind from", { min: 0, max: 359, fmt: (v) => Math.round(v) + "° " + (["ahead", "front-left", "left", "behind-left", "behind", "behind-right", "right", "front-right"][Math.round(v / 45) % 8]), round: Math.round }, () => S.windDir, (v) => { S.windDir = v; changed(); });
  const corT = toggle(se, "Earth's rotation (Coriolis)", () => S.cor, (v) => { S.cor = v; changed(); });
  const latiS = slider(se, "Latitude", { min: -90, max: 90, fmt: (v) => Math.round(v) + "°", round: Math.round }, () => S.lat, (v) => { S.lat = v; changed(); });
  const azS = slider(se, "Firing bearing", { min: 0, max: 359, fmt: (v) => Math.round(v) + "° " + (["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(v / 45) % 8]), round: Math.round }, () => S.azim, (v) => { S.azim = v; changed(); });
  const spinT = toggle(se, "Spin drift (rifled small arms)", () => S.spin, (v) => { S.spin = v; changed(); });
  const ablT = toggle(se, "Ablation and break-up at hypersonic speed", () => S.ablate, (v) => { S.ablate = v; changed(); });
  const hpT = toggle(se, "Heat-proof round: no heating or melting in flight (drag still slows it)", () => S.heatProof, (v) => { S.heatProof = v; changed(); });

  // Display
  const sd = section("View", false);
  const zoomS = slider(sd, "Detailed simulation area", { ...logU(0.1, 50), fmt: (v) => v < 1 ? "×" + B.sig(1 / v, 2) + " closer" : v > 1 ? "×" + B.sig(v, 2) + " wider" : "auto", round: (v) => Math.abs(Math.log(v)) < 0.08 ? 1 : Math.round(v * 100) / 100 }, () => S.zoom, (v) => { S.zoom = v; changed(); });
  const gridSel = select(sd, "Simulation grid (more cells = finer detail, slower)", [[512, "512 × 288 (fast)"], [768, "768 × 432"], [1024, "1024 × 576"], [1536, "1536 × 864 (slow)"], [2048, "2048 × 1152 (very slow, lots of memory)"]], () => S.grid, (v) => { S.grid = +v; changed(); });
  const afterSel = select(sd, "Aftermath length (heat, melt and falling debris)", [[25, "25 s"], [60, "1 minute"], [300, "5 minutes"], [1800, "30 minutes"]], () => S.after, (v) => { S.after = +v; changed(); });
  const followT = toggle(sd, "Follow the shot: flight → impact → aftermath", () => S.follow, (v) => { S.follow = v; writeHash(); });
  const camT = toggle(sd, "Bullet cam", () => S.cam, (v) => { S.cam = v; writeHash(); layout(); });
  const chartT = toggle(sd, "Speed and height chart", () => S.chart, (v) => { S.chart = v; writeHash(); layout(); });
  const seedS = slider(sd, "Random seed", { min: 1, max: 999, fmt: (v) => String(Math.round(v)), round: Math.round }, () => S.seed, (v) => { S.seed = v; changed(); });

  const all = [wSel, rSel, vS, mS, dS, aimT, aimSeg, elS, muzS, altS, dvS, angS, tSel, distS, dzS, latS, slopeS, thickS, plateSel, plateS, eraT, pSel, h0S, dTS, airS, windS, wdS, corT, latiS, azS, spinT, ablT, hpT, zoomS, gridSel, afterSel, followT, camT, chartT, seedS];
  function syncAll() { for (const c of all) c.sync && c.sync(); onVisibility(); cardFill(); }
  function onRound() { syncAll(); changed(); }
  function onTarget() { onVisibility(); }
  function onVisibility() {
    const r = round(), l = launchOf(r), t = target();
    gunBox.style.display = l === "gun" ? "" : "none";
    spaceBox.style.display = l === "gun" ? "none" : "";
    altS.r.style.display = dvS.r.style.display = l === "orbit" ? "" : "none";
    angS.r.style.display = l === "entry" ? "" : "none";
    distS.r.style.display = dzS.r.style.display = l === "gun" && t.kind !== "area" ? "" : "none";
    latS.r.style.display = l === "gun" && t.kind === "side" ? "" : "none";
    slopeS.r.style.display = t.kind === "side" ? "" : "none";
    plateBox.style.display = t.plate ? "" : "none";
    eraT.r.style.display = t.era ? "" : "none";
    const tl = (t.info ? t.info + " " : "") + layersText(t);
    tCard.innerHTML = tl;
  }
  function layersText(t) {
    const L = t.plate ? [[S.plateMat, S.plateT / 1000]] : t.layers;
    return "<span class='bx-layers'>" + L.filter((l) => l[0] !== "air").map((l) => `${B.MAT[B.MID[l[0]]].name} ${l[1] > 1e8 ? "(bedrock)" : B.fmtLen(l[1] * (t.plate ? 1 : S.thick))}`).join(" · ") + "</span>";
  }
  function cardFill() {
    const r = shot(), r0 = round(), l = launchOf(r);
    const ke = B.ke(r.m, r.v || 0);
    const bits = [];
    bits.push(`<b>${r0.n}</b>`);
    if (r0.info) bits.push(`<div class="bx-info">${r0.info}</div>`);
    const kv = [["Mass", B.fmtMass(r.m) + (r.pel ? ` × ${r.pel}` : "")], ["Diameter", B.fmtLen(r.d)]];
    if (l === "gun") kv.push(["Muzzle speed", B.fmtSpeed(r.v)]); else if (l === "entry") kv.push(["Entry speed", B.fmtSpeed(r.v)]);
    if (r.v) kv.push(["Energy", `${B.fmtE(ke * (r.pel || 1))} <span class="dim">(${B.fmtTNT(ke * (r.pel || 1))})</span>`]);
    if (r.bc) kv.push(["Drag", `${r.drag} BC ${r.bc}`]); else kv.push(["Drag", r.drag === "S" ? "sphere" : `${r.drag} i ${B.sig(r.iff, 2)}`]);
    if (r0.pen && l === "gun") kv.push(["Penetration", `${B.sig(B.penetration(r, r.v, r.m) * 1000)} mm RHA (muzzle)`]);
    if (r0.jet) kv.push(["Shaped charge", `${r0.jet} mm RHA${r0.tandem ? " (tandem)" : ""}`]);
    if (r0.he) kv.push(["Explosive", B.fmtMass(r0.he) + " TNT eq · " + ({ pd: "impact fuze", delay: "delay fuze", prox: "proximity fuze" }[r0.fz] || "")]);
    if (r0.nuke) kv.push(["Yield", B.fmtTNT(r0.nuke * 4.184e12)]);
    if (r0.inc) kv.push(["Incendiary", "yes"]);
    if (r0.str) kv.push(["Strength", B.fmtP(r0.str)]);
    bits.push("<dl>" + kv.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + "</dl>");
    card.innerHTML = bits.join("");
  }

  // ------------------------------------------------------------------ stage, tabs, transport
  const cv = $("bx-cv"), ctx = cv.getContext("2d");
  const cam = $("bx-cam"), camCtx = cam.getContext("2d");
  const chart = $("bx-chart"), chartCtx = chart.getContext("2d");
  let hudOn = window.innerWidth > 1100;
  const hud = $("bx-hud"), logBox = $("bx-log"), tip = $("bx-tip"), note = $("bx-note");
  let tab = "flight";
  const tabBtns = [...document.querySelectorAll(".bx-tabs button[data-tab]")];
  tabBtns.forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
  function setTab(t) { tab = t; tabBtns.forEach((b) => b.classList.toggle("on", b.dataset.tab === t)); layout(); dirty = true; if (t === "aftermath") aT = 0; }
  let view = { mode: "normal", cavity: true, trace: false };
  const modeSeg = seg($("bx-modes"), null, [["normal", "Normal"], ["xray", "X-ray"], ["thermal", "Thermal"]], () => view.mode, (v) => { view.mode = v; dirty = true; });
  const cavT = toggle($("bx-modes"), "Cavity", () => view.cavity, (v) => { view.cavity = !!v; dirty = true; });
  const trT = toggle($("bx-modes"), "Path", () => view.trace, (v) => { view.trace = !!v; dirty = true; });
  const playBtn = $("bx-play"), backBtn = $("bx-back"), fwdBtn = $("bx-fwd"), startBtn = $("bx-start"), endBtn = $("bx-end");
  const speedIn = $("bx-speed"), speedVal = $("bx-speedval"), scrub = $("bx-scrub"), timeVal = $("bx-time");
  let playing = true, speed = 1;
  speedIn.addEventListener("input", () => { speed = Math.pow(2, +speedIn.value); speedVal.textContent = speed >= 1 ? "×" + B.sig(speed, 2) : "×1/" + B.sig(1 / speed, 2); });
  $("bx-rt").addEventListener("click", () => { realTime = !realTime; $("bx-rt").classList.toggle("on", realTime); });
  let realTime = false;
  playBtn.addEventListener("click", () => setPlaying(!playing));
  function setPlaying(p) { playing = p; playBtn.textContent = p ? "❚❚" : "▶"; playBtn.title = p ? "Pause (space)" : "Play (space)"; }
  backBtn.addEventListener("click", () => stepFrame(-1));
  fwdBtn.addEventListener("click", () => stepFrame(1));
  startBtn.addEventListener("click", () => { if (tab === "impact" && imp) { imp.seek(0, speed); } else fT = 0; dirty = true; });
  endBtn.addEventListener("click", () => { if (tab === "impact" && imp) { imp.seek(imp.s.frame + 100000, speed); } else if (fl) fT = fl.hit.t; dirty = true; });
  scrub.addEventListener("input", () => {
    setPlaying(false);
    if (tab === "impact" && imp) imp.seek(Math.round(+scrub.value / 1000 * imp.maxFrame()), speed);
    else if (fl) fT = fl.hit.t * (+scrub.value / 1000);
    dirty = true;
  });
  function stepFrame(d) {
    setPlaying(false);
    if (tab === "impact" && imp) { if (d > 0) imp.frame(speed); else imp.seek(imp.s.frame - 1, speed); }
    else if (fl) fT = Math.max(0, Math.min(fl.hit.t, fT + d * flightRate() / 30));
    dirty = true;
  }

  // ------------------------------------------------------------------ sizing
  const dpr = () => Math.min(2, window.devicePixelRatio || 1);
  let CW = 0, CH = 0;
  function layout() {
    const stage = $("bx-stage");
    chart.style.display = tab === "flight" && S.chart ? "" : "none";
    cam.style.display = tab === "flight" && S.cam ? "" : "none";
    $("bx-modes").style.visibility = tab === "impact" ? "visible" : "hidden";
    logBox.style.display = tab === "impact" && logBox.innerHTML ? "" : "none";
    hud.style.display = hudOn ? "" : "none";
    $("bx-hudbtn").classList.toggle("on", hudOn);
    $("bx-followbtn").style.display = tab === "flight" ? "" : "none";
    $("bx-fit").style.display = tab === "aftermath" ? "none" : "";
    $("bx-whole").style.display = tab === "impact" ? "" : "none";
    const r = stage.getBoundingClientRect();
    CW = Math.max(200, r.width); CH = Math.max(200, r.height);
    const k = dpr();
    cv.width = Math.round(CW * k); cv.height = Math.round(CH * k); cv.style.width = CW + "px"; cv.style.height = CH + "px";
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const cr = cam.getBoundingClientRect(); cam.width = Math.round(cr.width * k); cam.height = Math.round(cr.height * k); camCtx.setTransform(k, 0, 0, k, 0, 0);
    const hr = chart.getBoundingClientRect(); chart.width = Math.round(hr.width * k); chart.height = Math.round(hr.height * k); chartCtx.setTransform(k, 0, 0, k, 0, 0);
    if (fl && !camUser) camF = B.fitCamera(fl, CW, CH, flOpts());
    dirty = true;
  }
  window.addEventListener("resize", layout);

  // ------------------------------------------------------------------ the shot
  let fl = null, imp = new B.Impact(), fx = null, cfgUsed = null, scen = null;
  let fT = 0, aT = 0, dirty = true, dirtyCfg = true, camF = null, camUser = false, followedImpact = false, followedAfter = false, impReady = false, msg = "";
  function flOpts() { const r = shot(), t = target(); return { planet: planet(), target: cfgUsed ? cfgUsed.target : null, launch: launchOf(r), elev: cfgUsed ? cfgUsed.elev : 0, muzzle: S.muzzle, accent: ACCENT, h0: S.h0 }; }
  function buildCfg() {
    const r = shot(), t = target(), P = planet();
    const l = launchOf(r);
    const tg = { D: S.D, kind: t.kind, h: t.h || 0, w: t.w || 1, len: t.len || 1, dz: S.dz, aimH: t.kind === "side" ? (t.h / 2 + S.lateral) : 0 };
    const pm = (B.projKind && B.PROJ[B.projKind(r)]) || {};
    return {
      cp: pm.cp, melt: pm.melt, Lf: pm.Lf, heatProof: !!S.heatProof, L: r.L || (r.cls === "sphere" ? r.d : 3 * r.d),
      planet: P, m: r.m, d: r.d, i: r.iff, drag: r.drag, v0: r.v, rp: r.rp, str: r.str, CH: r.cls === "rock" ? 0.1 : 0.02,
      elev: S.el * D2R, yaw: 0, muzzle: S.muzzle, h0: S.h0, dT: S.dT, airScale: S.air, wind: S.wind, windDir: S.windDir,
      coriolis: !!S.cor, lat: S.lat, azim: S.azim, spinDrift: !!S.spin && r.d < 0.016 && (r.cls === "soft" || r.cls === "ball" || r.cls === "ap") && weapon().twist > 0,
      ablate: !!S.ablate, launch: l, alt: r.alt, dv: r.dv, ang: r.ang, target: tg,
      prox: r.fz === "prox" && !r.nuke ? r.hob : r.fz === "prox" && r.nuke ? r.hob : 0,
    };
  }

  function fire() {
    probeT = null;
    const t0 = performance.now();
    const r = shot(), t = target(), P = planet();
    const cfg = buildCfg();
    msg = "";
    if (cfg.launch === "gun" && t.kind !== "area" && S.autoAim) {
      const sol = B.solve(cfg, S.aim === "lofted");
      if (sol) { cfg.elev = sol.elev; cfg.yaw = sol.yaw; S.el = Math.round(sol.elev / D2R * 1000) / 1000; elS.sync(); }
      else msg = `Out of reach at ${B.fmtLen(S.D)} with this round: fired at ${S.el.toFixed(2)}° instead.`;
    }
    cfgUsed = cfg;
    fl = B.fly(Object.assign({}, cfg, { recEvery: 1 }));
    const tFly = performance.now() - t0;
    const h = fl.hit;
    // what the impact sim gets
    let tgt = t, hitType = h.type, angle = h.angle;
    if (h.type === "ground") { tgt = B.TARGETS.find((x) => x.id === "ground"); msg = msg || `Missed: landed ${B.fmtLen(Math.abs(h.s - S.D))} ${h.s < S.D ? "short" : "beyond"}${Math.abs(h.z) > 0.5 ? ", " + B.fmtLen(Math.abs(h.z)) + " to the " + (h.z > 0 ? "right" : "left") : ""}.`; }
    if (h.type === "face" && Math.abs(h.z) > t.w / 2) hitType = "ground";
    if (cfg.launch !== "gun" && t.kind === "side") tgt = Object.assign({}, t, { kind: "top" });
    const E = h.ke * (r.pel || 1);
    const heE = (r.he || 0) * B.TNT, nukeE = r.nuke ? r.nuke * 4.184e12 : 0;
    // large-scale effects
    let fxIn;
    const ground = (tgt.layers[0] && ["water", "ice", "rock"].includes(tgt.layers[0][0])) ? tgt.layers[0][0] : "soil";
    if (h.type === "air") fxIn = { E: fl.KE0, hb: h.burstAlt, surface: false, planet: P };
    else if (h.type === "escape" || h.type === "timeout") fxIn = null;
    else if (r.nuke) fxIn = { E: nukeE, hb: h.type === "prox" ? (r.hob || 0) : 0, surface: h.type !== "prox", nuke: true, ground, planet: P };
    else if (r.he && E < heE * 3) fxIn = { E: heE + E, hb: h.type === "prox" ? (r.hob || 0) : 0, surface: h.type !== "face" && h.type !== "prox", he: true, ground, planet: P };
    else fxIn = { E: E + heE, hb: 0, surface: h.type !== "face" || E > 1e12, ground, imp: { rho: r.rp || 3000, L: h.d || r.d, v: B.vEq(h.m, h.v), angle: h.angle }, planet: P };
    fx = fxIn ? B.effects(fxIn) : null;
    // where was the target relative to ground zero?
    let miss = 0;
    if (cfg.launch === "gun" && t.kind !== "area") miss = Math.abs((h.type === "air" ? h.s : h.s) - S.D);
    if (fx) {
      const hb = fx.hb, dist = miss, rs = Math.sqrt(dist * dist + hb * hb);
      const Wkg = fx.E / B.TNT, Wb = Wkg * (fxIn.nuke ? 0.5 : fxIn.he ? 1 : 0.5) * (hb < 2 * Math.cbrt(Wkg) ? 1.8 : 1);
      fx.pAt = B.kinney(Math.max(rs, 0.5) / Math.cbrt(Wb));
      const eta = fxIn.nuke ? 0.35 : hb > 1000 ? 0.1 : 0.003;
      fx.fluence = eta * fx.E * Math.exp(-rs / 40000) / (4 * PI * Math.max(rs, 1) ** 2);
      const fb = fx.rings.find((x) => x.label === "Fireball");
      fx.inFire = fb && rs < fb.r;
      fx.dist = dist; fx.missDist = miss;
    }
    // impact scenario
    impReady = false;
    scen = null;
    if (h.type !== "escape" && h.type !== "timeout") {
      const lat = (h.type === "face" ? (h.alt - (S.dz || 0) - t.h / 2) : 0);
      scen = {
        round: r, target: tgt, planet: P, v: h.type === "air" ? 0 : h.v, m: h.m, d: h.d, angle: Math.max(-1.5, Math.min(1.55, angle)), hitType: hitType === "air" ? "air" : hitType === "prox" ? "prox" : "hit",
        lateral: lat, seed: S.seed, fx, Tk: h.T, opts: { era: S.era, thick: S.thick, slope: S.slope, plateMat: S.plateMat, plateT: S.plateT / 1000, zoom: S.zoom, grid: S.grid, after: S.after },
        pellets: r.pel ? { n: r.pel, R: Math.max(0.004, (r.spr || 0.01) * Math.max(h.s, 1) + 0.01) } : null,
      };
      if (h.type === "air") scen.v = 1;
      const t1 = performance.now();
      imp.setup(scen);
      view.cam = null;
      impReady = true;
      msg = msg || "";
      perf.impactSetup = performance.now() - t1;
    }
    perf.flight = tFly; perf.steps = fl.steps;
    fT = 0; aT = 0; followedImpact = false; followedAfter = false; camUser = false;
    camF = B.fitCamera(fl, CW, CH, flOpts());
    setPlaying(true); setTab("flight");
    dirtyCfg = false;
    updateStatus();
    logBox.innerHTML = "";
    lastLog = -1;
  }
  const perf = {};
  function updateStatus() {
    const h = fl && fl.hit;
    const parts = [];
    if (msg) parts.push(`<div class="bx-warn">${msg}</div>`);
    if (h) {
      const kind = { face: "Hit", roof: "Hit from above", area: "Impact", ground: "Missed", air: h.melted ? "Melted away in flight" : "Disintegrated in the air", prox: "Air burst (proximity fuze)", escape: "Escaped into space", timeout: "Still in orbit" }[h.type];
      parts.push(`<b>${kind}</b> after ${B.fmtTime(h.t)}`);
    }
    if (dirtyCfg && fl) parts.push(`<span class="dim">Settings changed: press Fire</span>`);
    parts.push(`<span class="dim small">trajectory ${perf.steps || 0} steps in ${B.sig(perf.flight || 0, 2)} ms${perf.impactSetup ? ` · impact grid ${B.sig(perf.impactSetup, 2)} ms` : ""}</span>`);
    status.innerHTML = parts.join("<br>");
  }

  // ------------------------------------------------------------------ HUD
  function flightRate() { if (!fl) return 1; const T = fl.hit.t; return realTime ? 1 : Math.max(T / 5, 1e-7); }
  // Sitting at its melting point while the air still heats it: the round is melting there.
  const meltingAt = (p) => fl && fl.meltStart && p.t >= fl.meltStart.t && Math.abs(p.T - fl.Tmelt) < 0.5;
  const fmtC = (K) => (K >= 10000 ? B.sig(K - 273.15, 3) : Math.round(K - 273.15)) + " °C";
  function kv(list) { return "<dl>" + list.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + "</dl>"; }
  function hudFlight() {
    if (!fl) return "";
    const r = shot(), h = fl.hit, p = B.posAt(fl.track, fT);
    const atm = B.atmosphere(planet(), p.alt, S.dT);
    const g = B.gammaOf(Math.min(p.v, C * 0.999999999999));
    const list = [
      ["Time", B.fmtTime(Math.min(fT, h.t)) + " / " + B.fmtTime(h.t)],
      ["Speed", B.fmtSpeed(p.v) + (atm.rho > 1e-9 ? ` · Mach ${B.sig(p.mach, 3)}` : "")],
      ["Height", B.fmtLen(p.alt)],
      ["Downrange", B.fmtLen(p.s)],
      Math.abs(p.z) > 0.001 ? ["Drift", B.fmtLen(Math.abs(p.z)) + (p.z > 0 ? " right" : " left")] : null,
      ["Energy", B.fmtE(B.ke(p.m, p.v))],
      ["Temperature", fmtC(p.T) + (meltingAt(p) ? " · melting" : "")],
      g > 1.001 ? ["Lorentz γ", B.sig(g, 5) + ` · onboard clock ${B.fmtTime(fT / g)}`] : null,
      p.m < r.m * 0.999 ? ["Mass left", Math.round(p.m / r.m * 1000) / 10 + "%"] : null,
      cfgUsed && cfgUsed.launch === "gun" ? ["Elevation", (cfgUsed.elev / D2R).toFixed(3) + "°" + (Math.abs(cfgUsed.yaw) > 1e-6 ? ` · aim ${Math.abs(cfgUsed.yaw / D2R * 60).toFixed(1)}′ ${cfgUsed.yaw > 0 ? "R" : "L"}` : "")] : null,
    ];
    const end = [
      ["Apex", B.fmtLen(fl.apexAlt)],
      ["Impact speed", B.fmtSpeed(h.v)],
      ["Impact energy", `${B.fmtE(h.ke)} (${B.fmtTNT(h.ke)})`],
      ["Descent angle", B.sig(h.angle / D2R, 3) + "°"],
      fl.maxG > 1 ? ["Peak drag", B.sig(fl.maxG, 3) + " g"] : null,
      fl.maxTstag > 400 ? ["Air at the nose", fmtC(fl.maxTstag) + " (peak)"] : null,
      ["Round got to", fmtC(fl.maxTbody) + (S.heatProof ? " (heat-proof)" : fl.meltLoss > 0 ? " (its melting point)" : ` (melts at ${fmtC(fl.Tmelt)})`)],
      fl.meltLoss > 0 ? ["Melted off", `${B.fmtMass(fl.meltLoss)} (${B.sig(fl.meltLoss / shot().m * 100, 3)}%), from ${B.fmtTime(fl.meltStart.t)} on`] : null,
      fl.hit.airFrac > 0.005 ? ["Lost to air", Math.round(fl.hit.airFrac * 100) + "% of energy"] : null,
      fl.transT > 0 ? ["Went subsonic", "at " + B.fmtTime(fl.transT)] : null,
    ];
    return `<h3>In flight</h3>${kv(list)}<h3>Shot summary</h3>${kv(end)}`;
  }
  function hudImpact() {
    if (!impReady) return `<h3>No impact</h3><p>${fl && fl.hit.type === "escape" ? "The round escaped the planet's gravity." : "The round is still in orbit."}</p>`;
    const s = imp.s, r = imp.sc.round;
    const modeT = { pen: "Penetration", crater: "Hypervelocity crater", wave: "Blast wave from the air burst", nuke: "Nuclear detonation", prox: "Proximity burst" }[s.mode];
    const rate = imp.lastRate || 0;
    const list = [
      ["Mode", modeT],
      ["Time", B.fmtTime(s.t)],
      ["Playback", rate > 0 ? (rate < 1 ? "1/" + B.sig(1 / rate, 3).replace(/\.0+$/, "") + " speed" : "×" + B.sig(rate, 3)) + (imp.limited ? " (CPU-limited)" : "") : "paused"],
      s.mode === "pen" ? ["Strike speed", B.fmtSpeed(imp.sc.v)] : null,
      s.mode === "pen" || s.mode === "crater" ? ["Obliquity", Math.round(s.obliq / D2R) + "°"] : null,
      s.mode === "pen" ? ["Can defeat", r.jet ? `${r.jet} mm RHA (jet)` : B.sig(s.P0 * 1000, 3) + " mm RHA"] : null,
      s.p && s.p.on ? ["Remaining", Math.round(Math.max(0, s.p.f) * 100) + "% · " + B.fmtSpeed(s.p.v)] : null,
      s.jet && s.jet.on ? ["Jet", Math.round(s.jet.f * 100) + "% left"] : null,
      s.deep > 0.005 ? ["Below the surface", B.fmtLen(s.deep) + " at the deepest point"] : null,
      s.cont ? ["Beyond the view", s.cont.stop ? "stops after another " + B.fmtLen(s.cont.dist) : "flies on at " + B.fmtSpeed(s.cont.v)] : null,
      s.Thot > 313 ? ["Hottest material", fmtT(s.Thot)] : null,
      s.molten ? ["Molten now", fmtArea(s.molten * imp.cs * imp.cs) + (s.flowing ? " · flowing" : "")] : null,
      s.recast ? ["Frozen melt", fmtArea(s.recast * imp.cs * imp.cs)] : null,
      s.nfall ? ["Falling now", s.nfall + (s.nfall === 1 ? " piece" : " pieces")] : null,
      s.landed ? ["Pieces fallen", String(s.landed)] : null,
      ["Cell size", B.fmtLen(imp.cs)],
    ];
    const sm = imp.summary();
    const people = new Set((imp.people || []).map((p) => p.name));
    const tags = sm.tags.filter((t) => t.cells > 0).map((t) => {
      const dmg = t.hit + t.burned, frac = Math.min(1, dmg / t.cells);
      const st = t.inj > 0 || t.hit > 0 ? (t.ammoW && s.cook && Object.values(s.cook).some((c) => c.done) ? "detonated" : frac > 0.5 ? "destroyed" : frac > 0.05 ? "badly damaged" : t.inj ? "injured" : "hit") : t.burned ? "burning" : "untouched";
      const cls = st === "untouched" ? "ok" : st === "hit" || st === "injured" ? "warn" : "bad";
      return `<li class="${cls}"><span>${t.name}</span><b>${st}</b></li>`;
    });
    const uniq = [...new Map(tags.map((x) => [x, x])).values()].filter((x) => !people.has(x.replace(/^.*<span>(.*?)<\/span>.*$/, "$1")));
    return `<h3>Impact</h3>${kv(list)}${projHud()}${casualties()}${uniq.length ? `<h3>Damage</h3><ul class="bx-tags">${uniq.join("")}</ul>` : ""}`;
  }
  // People: what state each one is in, the blood they have lost, and what was hit
  function casualties() {
    const bodies = imp.s.bodies || [], ppl = imp.people || [];
    if (!bodies.length) return "";
    const hurt = bodies.map((b, k) => [b, ppl[k]]).filter(([b]) => b.st !== "Unhurt");
    if (!hurt.length) return `<h3>People</h3><p>${bodies.length === 1 ? ppl[0].name + ": unhurt" : bodies.length + " people, all unhurt"}</p>`;
    const L = (v) => v < 0.1 ? Math.round(v * 1000) + " mL" : B.sig(v, 2) + " L";
    const rows = hurt.slice(0, 6).map(([b, pe]) => {
      const cls = b.dead || /Unconscious|Killed|destroyed|Paralysed/.test(b.st) ? "bad" : /Wounded|Bleeding|shock|Knocked/i.test(b.st) ? "warn" : "ok";
      const lost = b.lost / pe.blood0;
      const info = [
        ["Blood lost", `${L(b.lost)} of ${B.sig(pe.blood0, 2)} L (${Math.round(lost * 100)}%)`],
        b.rate > 1e-5 ? ["Bleeding", B.sig(b.rate * 60, 2) + " L/min"] : null,
        b.hit.length ? ["Hit", b.hit.slice(0, 4).map(([n, f]) => `${n.toLowerCase()} ${f >= 0.995 ? "destroyed" : Math.max(1, Math.round(f * 100)) + "%"}`).join(", ")] : null,
        !b.dead && b.fatal > 0 && b.fatal < 3600 ? ["Without treatment", "half the blood gone in ~" + B.fmtTime(b.fatal)] : null,
        b.rag ? ["Body", b.rag.sleep ? "lying still" : "falling limp"] : null,
      ];
      return `<li class="${cls}"><span>${pe.name}</span><b>${b.st}</b></li>${kv(info)}`;
    });
    const more = hurt.length > 6 ? `<p>and ${hurt.length - 6} more hurt</p>` : "";
    return `<h3>Casualties</h3><ul class="bx-tags">${rows.join("")}</ul>${more}`;
  }
  // What the impact did to the projectile itself
  function projHud() {
    const s = imp.s, p = s.p, r = imp.sc.round;
    if (!p || p.m0 == null || r.jet) return "";
    const k = B.PROJ[p.pk], gone = p.phase === "vap" || p.det || s.mode === "wave" || s.mode === "nuke" || s.mode === "prox";
    const list = [
      ["State", imp.projState()],
      ["Material", k.name],
      !gone ? ["Mass left", `${B.fmtMass(p.mass)} (${Math.round(p.mass / p.m0 * 100)}%)`] : null,
      !gone && Math.abs(p.dv / p.d0 - 1) > 0.02 ? ["Diameter", `${B.fmtLen(p.dv)} (${B.sig(p.dv / p.d0, 2)}× calibre)`] : null,
      !gone && Math.abs(p.L / p.L0 - 1) > 0.02 ? ["Length", `${B.fmtLen(p.L)} of ${B.fmtLen(p.L0)}`] : null,
      ["Temperature", fmtT(p.Tk) + (p.Tmax > p.Tk + 5 ? " · peak " + fmtT(p.Tmax) : "")],
      p.sigMax > 0 ? ["Peak nose stress", B.sig(p.sigMax / 1e9, 2) + " GPa"] : null,
      p.nfr > 0 && !gone ? ["Pieces shed", String(p.nfr)] : null,
    ];
    return `<h3>Projectile</h3>${B.projSketch(imp)}${kv(list)}`;
  }
  // area of a patch of the cross-section
  function fmtArea(a) { return a < 1e-4 ? B.sig(a * 1e6, 2) + " mm²" : a < 1 ? B.sig(a * 1e4, 2) + " cm²" : B.sig(a, 2) + " m²"; }
  function fmtT(K) { return K > 1e6 ? B.sig(K, 2) + " K" : Math.round(K - 273.15) + " °C"; }
  function hudAfter() {
    if (!fx) return "<h3>Aftermath</h3><p>Nothing reached the ground.</p>";
    const list = [
      ["Energy released", `${B.fmtE(fx.E)} · ${B.fmtTNT(fx.E)}`],
      ["Compare", `${B.sig(fx.compare.ratio, 2)}× ${fx.compare.name}`],
      fx.hb > 1 ? ["Burst height", B.fmtLen(fx.hb)] : null,
      fx.crater ? ["Crater", `${B.fmtLen(fx.crater.D)} wide, ${B.fmtLen(fx.crater.depth)} deep`] : null,
      fx.seismic ? ["Earthquake", "magnitude " + fx.seismic.toFixed(1)] : null,
      fx.missDist > 0 ? ["Target", B.fmtLen(fx.missDist) + " from ground zero"] : null,
      fx.pAt ? ["At the target", B.fmtP(fx.pAt) + " overpressure"] : null,
    ];
    const rings = fx.rings.map((r) => `<li><i style="background:${r.col}"></i><span><b>${r.label}</b> ${B.fmtLen(r.r)}<br><small>${r.desc}</small></span></li>`).join("");
    const glob = fx.global.length ? `<h3>Global</h3><ul class="bx-glob">${fx.global.map((g) => `<li>${g}</li>`).join("")}</ul>` : "";
    const small = fx.E < 1e6 ? "<p class='dim'>Too little energy for area effects: the story is in the Impact tab.</p>" : "";
    return `<h3>Aftermath</h3>${kv(list)}${small}${fx.notes.length ? "<p>" + fx.notes.join("<br>") + "</p>" : ""}<ul class="bx-rings">${rings}</ul>${glob}`;
  }
  $("bx-hudbtn").addEventListener("click", () => { hudOn = !hudOn; layout(); });
  let lastLog = -1;
  function updateLog() {
    if (!impReady) return;
    const ev = imp.s.events;
    if (ev.length === lastLog) return;
    lastLog = ev.length;
    logBox.innerHTML = ev.slice(-14).map((e) => `<div><span>${B.fmtTime(e.t)}</span> ${e.text}</div>`).join("");
    logBox.scrollTop = logBox.scrollHeight;
  }

  // ------------------------------------------------------------------ interaction on the stage
  let drag = null;
  // ---- probe: grab any point on the flight path and slide it along to read the round there ----
  let probeT = null, probing = false;
  const PROBE_PX = 14;
  function nearestOnTrack(mx, my) {
    const tr = fl.track, k = camF.k;
    const X = (x) => CW / 2 + (x - camF.x) * k, Y = (y) => CH / 2 - (y - camF.y) * k;
    const n = tr.n, stride = Math.max(1, Math.ceil(n / 20000));
    let best = Infinity, bestT = 0, ax = X(tr.x[0]), ay = Y(tr.y[0]), at = tr.t[0];
    for (let q = Math.min(stride, n - 1); n > 1; q = Math.min(q + stride, n - 1)) {
      const bx = X(tr.x[q]), by = Y(tr.y[q]), bt = tr.t[q], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const u = L2 > 0 ? Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / L2)) : 0;
      const ex = ax + u * dx - mx, ey = ay + u * dy - my, d2 = ex * ex + ey * ey;
      if (d2 < best) { best = d2; bestT = at + u * (bt - at); }
      ax = bx; ay = by; at = bt;
      if (q === n - 1) break;
    }
    return { t: bestT, d: Math.sqrt(best) };
  }
  const localXY = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const probeBox = el("div", "bx-probe");
  tip.after(probeBox);
  function drawProbe() {
    if (probeT == null || !fl || tab !== "flight") { probeBox.style.display = "none"; return; }
    const p = B.posAt(fl.track, probeT), r0 = shot();
    const sx = CW / 2 + (p.x - camF.x) * camF.k, sy = CH / 2 - (p.y - camF.y) * camF.k;
    ctx.save();
    ctx.strokeStyle = "#7fe0ff"; ctx.lineWidth = 2; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, CH); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = "#05070b"; ctx.beginPath(); ctx.arc(sx, sy, 7, 0, 2 * PI); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#7fe0ff"; ctx.beginPath(); ctx.arc(sx, sy, 3, 0, 2 * PI); ctx.fill();
    ctx.restore();
    const atm = B.atmosphere(planet(), p.alt, S.dT), m0 = r0.m;
    const rows = [
      ["Time", B.fmtTime(p.t)],
      ["Speed", B.fmtSpeed(p.v) + (atm.rho > 1e-9 ? ` · Mach ${B.sig(p.mach, 3)}` : "")],
      ["Mass", B.fmtMass(p.m) + (p.m < m0 * 0.999 ? ` (${B.sig(p.m / m0 * 100, 3)}% left)` : "")],
      ["Temperature", fmtC(p.T) + (meltingAt(p) ? " · melting" : "")],
      ["Height", B.fmtLen(p.alt)],
      ["Downrange", B.fmtLen(p.s)],
      ["Energy", B.fmtE(B.ke(p.m, p.v))],
    ];
    probeBox.innerHTML = rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join("");
    probeBox.style.display = "grid";
    const bw = probeBox.offsetWidth, bh = probeBox.offsetHeight;
    probeBox.style.left = Math.max(6, Math.min(CW - bw - 6, sx + 16)) + "px";
    probeBox.style.top = Math.max(6, Math.min(CH - bh - 6, sy - bh - 14)) + "px";
  }
  // Impact view camera: zoom about the cursor, drag to pan
  function impCam() { if (!view.cam) view.cam = { x: imp.W / 2, y: imp.H / 2, z: 1 }; return view.cam; }
  function wholeStructure() {
    if (!impReady) return;
    const [d0, d1, l0, l1] = imp.extent();
    const pts = [imp.toGrid(d0, l0), imp.toGrid(d1, l0), imp.toGrid(d0, l1), imp.toGrid(d1, l1), [0, 0], [imp.W, imp.H]];
    if (imp.s.cont) pts.push([imp.s.cont.x, imp.s.cont.y]);
    let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const sc0 = Math.min(CW / imp.W, CH / imp.H);
    view.cam = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.min(4, 0.9 * Math.min(CW / ((x1 - x0) * sc0), CH / ((y1 - y0) * sc0))) };
    dirty = true;
  }
  $("bx-whole").addEventListener("click", wholeStructure);
  cv.addEventListener("dblclick", () => { if (tab === "impact") { view.cam = null; dirty = true; } });
  cv.addEventListener("wheel", (e) => {
    if (tab === "impact" && impReady && lastGeo) {
      e.preventDefault();
      const c = impCam(), r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const gx = (mx - lastGeo.ox) / lastGeo.sc, gy = (my - lastGeo.oy) / lastGeo.sc;
      c.z = Math.max(1e-4, Math.min(400, c.z * Math.exp(-e.deltaY * 0.0015)));
      const sc = Math.min(CW / imp.W, CH / imp.H) * c.z;
      c.x = gx - (mx - CW / 2) / sc; c.y = gy - (my - CH / 2) / sc; dirty = true;
      return;
    }
    if (tab !== "flight" || !camF) return;
    e.preventDefault();
    const f = Math.exp(-e.deltaY * 0.0015), r = cv.getBoundingClientRect();
    const mx = e.clientX - r.left - CW / 2, my = e.clientY - r.top - CH / 2;
    const wx = camF.x + mx / camF.k, wy = camF.y - my / camF.k;
    camF.k *= f; camF.x = wx - mx / camF.k; camF.y = wy + my / camF.k; camUser = true; dirty = true;
  }, { passive: false });
  cv.addEventListener("pointerdown", (e) => {
    if (tab === "flight" && camF) {
      cv.setPointerCapture(e.pointerId);
      const [mx, my] = localXY(e), hit = fl ? nearestOnTrack(mx, my) : null;
      if (hit && hit.d < PROBE_PX) { probing = true; probeT = hit.t; cv.style.cursor = "grabbing"; dirty = true; return; }
      drag = { x: e.clientX, y: e.clientY, cx: camF.x, cy: camF.y };
    }
    else if (tab === "impact" && impReady && lastGeo) { const c = impCam(); drag = { imp: 1, x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, sc: lastGeo.sc }; cv.setPointerCapture(e.pointerId); }
  });
  cv.addEventListener("pointermove", (e) => {
    if (drag && drag.imp) { view.cam.x = drag.cx - (e.clientX - drag.x) / drag.sc; view.cam.y = drag.cy - (e.clientY - drag.y) / drag.sc; tip.style.display = "none"; dirty = true; return; }
    if (probing && fl) { const [mx, my] = localXY(e); probeT = nearestOnTrack(mx, my).t; dirty = true; return; }
    if (drag) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) drag.moved = true;
      camF.x = drag.cx - (e.clientX - drag.x) / camF.k; camF.y = drag.cy + (e.clientY - drag.y) / camF.k; camUser = true; dirty = true; return;
    }
    if (tab === "flight" && fl && camF) { const [mx, my] = localXY(e); cv.style.cursor = nearestOnTrack(mx, my).d < PROBE_PX ? "grab" : ""; }
    if (tab === "impact" && impReady && lastGeo) {
      const r = cv.getBoundingClientRect();
      const gx = Math.floor((e.clientX - r.left - lastGeo.ox) / lastGeo.sc), gy = Math.floor((e.clientY - r.top - lastGeo.oy) / lastGeo.sc);
      if (gx >= 0 && gy >= 0 && gx < imp.W && gy < imp.H) {
        const i = gy * imp.W + gx, o = imp.orig[i], m = imp.mat[i], f = imp.flag[i], F = B.FLAGS;
        if (!o && !m) { tip.style.display = "none"; return; }
        const name = B.MAT[m || o].name + (m && m !== o && o ? ` (was ${B.MAT[o].name})` : m && !o ? "" : "");
        const ph = imp.ph[i], mf = imp.mf[i], Tc = imp.T[i];
        const melt = m && imp.fid[i] ? "falling" : m && ph & 8 ? "loose rubble" : m && ph & 1 ? "molten" : m && mf > 0 ? (B.MAT[m].key === "water" ? `boiling (${Math.round(mf * 100)}% gone to steam)` : `melting (${Math.round(mf * 100)}%)`) : m && ph & 2 ? "re-solidified melt" : "";
        const why = !m ? (f & F.F_PATH ? "punched out by the projectile" : f & F.F_SPALL ? "knocked out by fragments" : f & F.F_MELT ? "melted or vaporised" : f & F.F_BLAST ? "blown away by blast" : f & F.F_CHAR ? "burned away" : "gone") : melt || (f & F.F_BURN ? "burning" : f & F.F_CRACK ? "cracked" : f & F.F_BRUISE ? "bruised / burned" : "intact");
        const tg = imp.tag[i] ? imp.tags[imp.tag[i] - 1].name + " · " : "";
        tip.innerHTML = `${tg}<b>${name}</b><br>${why}${Math.abs(Tc - 293) > 2 ? ` · ${Math.round(Tc - 273.15)} °C` : ""}`;
        tip.style.display = "block"; tip.style.left = (e.clientX - r.left + 14) + "px"; tip.style.top = (e.clientY - r.top + 10) + "px";
      } else tip.style.display = "none";
    }
  });
  cv.addEventListener("pointerup", () => {
    // a click off the path (no drag) puts the probe away
    if (drag && !drag.imp && !drag.moved && probeT != null) { probeT = null; dirty = true; }
    if (probing) { probing = false; cv.style.cursor = "grab"; }
    drag = null;
  });
  cv.addEventListener("pointerleave", () => { tip.style.display = "none"; });
  $("bx-fit").addEventListener("click", () => { if (tab === "impact") { view.cam = null; dirty = true; return; } if (fl) { camF = B.fitCamera(fl, CW, CH, flOpts()); camUser = false; followShot = false; $("bx-followbtn").classList.remove("on"); dirty = true; } });
  let followShot = false;
  $("bx-followbtn").addEventListener("click", () => { followShot = !followShot; $("bx-followbtn").classList.toggle("on", followShot); if (followShot && camF) camF.k = Math.max(camF.k, CW / 300); dirty = true; });

  fireBtn.addEventListener("click", fire);
  replayBtn.addEventListener("click", () => { if (!fl) return fire(); fT = 0; if (impReady) imp.seek(0, speed); followedImpact = followedAfter = false; setPlaying(true); setTab("flight"); });
  linkBtn.addEventListener("click", () => { writeHash(); navigator.clipboard && navigator.clipboard.writeText(location.href).then(() => { linkBtn.textContent = "Copied"; setTimeout(() => (linkBtn.textContent = "Copy link"), 1200); }); });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, select, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === " ") { e.preventDefault(); setPlaying(!playing); }
    else if (k === "f") fire();
    else if (k === "arrowright") stepFrame(1);
    else if (k === "arrowleft") stepFrame(-1);
    else if (k === "x") { view.mode = view.mode === "xray" ? "normal" : "xray"; modeSeg.sync(); dirty = true; }
    else if (k === "t") { view.mode = view.mode === "thermal" ? "normal" : "thermal"; modeSeg.sync(); dirty = true; }
    else if (k === "1") setTab("flight"); else if (k === "2") setTab("impact"); else if (k === "3") setTab("aftermath");
    else if (k === "r") replayBtn.click();
    else if (k === "h") { hudOn = !hudOn; layout(); }
    else if (k === "w" && tab === "impact") { if (view.cam) { view.cam = null; dirty = true; } else wholeStructure(); }
  });

  function writeHash() {
    const q = new URLSearchParams();
    for (const k in DEF) if (S[k] !== DEF[k]) q.set(k, S[k]);
    history.replaceState(null, "", "#" + q.toString());
    savePrefs();
  }

  // ------------------------------------------------------------------ loop
  let last = performance.now(), hudTick = 0, lastGeo = null;
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (fl) {
      if (tab === "flight") {
        if (playing && fT < fl.hit.t) { fT = Math.min(fl.hit.t, fT + dt * flightRate() * speed); dirty = true; }
        if (fT >= fl.hit.t && S.follow && !followedImpact && playing) { followedImpact = true; setTimeout(() => { if (probeT != null || probing) return; if (tab === "flight" && impReady) setTab("impact"); else if (tab === "flight" && fx) setTab("aftermath"); }, 450); }
      } else if (tab === "impact" && impReady) {
        if (playing && !imp.s.done) {
          const want = realTime ? dt : null;
          const before = imp.s.t;
          if (want) { let g = 0; const target = imp.s.t + dt * speed; while (imp.s.t < target && !imp.s.done && g++ < 4) imp.frame(Math.max(1, (target - imp.s.t) / (imp.s.slow ? 1 / 30 : imp.s.baseFrame))); }
          else imp.frame(speed);
          imp.lastRate = (imp.s.t - before) / Math.max(dt, 1e-3);
          dirty = true;
        } else imp.lastRate = 0;
        if (imp.s.done && S.follow && !followedAfter && playing && fx && (fx.E > 1e8 || imp.s.mode !== "pen")) { followedAfter = true; setTimeout(() => { if (tab === "impact") setTab("aftermath"); }, 900); }
      } else if (tab === "aftermath") { aT += dt; dirty = true; }
    }
    if (dirty) { draw(); dirty = false; }
    hudTick += dt;
    if (hudTick > 0.1) { hudTick = 0; hud.innerHTML = tab === "flight" ? hudFlight() : tab === "impact" ? hudImpact() : hudAfter(); if (tab === "impact") updateLog(); syncScrub(); }
    requestAnimationFrame(loop);
  }
  function syncScrub() {
    if (document.activeElement === scrub) return;
    if (tab === "impact" && impReady) { const mf = Math.max(1, imp.maxFrame()); scrub.value = Math.round(imp.s.frame / mf * 1000); timeVal.textContent = B.fmtTime(imp.s.t) + (imp.s.done ? " · done" : imp.s.slow ? " · aftermath" : ""); }
    else if (fl) { scrub.value = Math.round(fT / Math.max(fl.hit.t, 1e-12) * 1000); timeVal.textContent = B.fmtTime(fT); }
  }
  function draw() {
    if (!fl) { ctx.fillStyle = "#05070b"; ctx.fillRect(0, 0, CW, CH); return; }
    note.style.display = "none";
    if (tab !== "flight") probeBox.style.display = "none";
    if (tab === "flight") {
      const o = flOpts();
      if (followShot) { const p = B.posAt(fl.track, fT); camF.x = p.x; camF.y = p.y; }
      const pos = B.drawFlight(ctx, CW, CH, fl, camF, fT, o);
      drawProbe();
      if (S.chart) { const r = chart.getBoundingClientRect(); B.drawChart(chartCtx, r.width, r.height, fl, fT, ACCENT, o.launch !== "gun" || fl.hit.t > 600); }
      if (S.cam && pos) {
        const r = cam.getBoundingClientRect(), atm = B.atmosphere(planet(), pos.alt, S.dT);
        const sh = shot(), idx = pos.i, spr = 1;
        B.drawCam(camCtx, r.width, r.height, sh, { v: pos.v, v0: sh.v, mach: atm.rho > 1e-9 ? pos.mach : 0, rho: atm.rho * S.air, T: atm.T, gam: B.gammaOf(Math.min(pos.v, C * 0.9999999999)), spread: spr }, performance.now() / 1000);
      }
    } else if (tab === "impact") {
      if (impReady) lastGeo = B.drawImpact(ctx, imp, view, CW, CH);
      else { ctx.fillStyle = "#05070b"; ctx.fillRect(0, 0, CW, CH); note.style.display = "block"; note.textContent = "Nothing to show: the round never came down."; }
    } else {
      B.drawAftermath(ctx, CW, CH, fx, { planet: planet(), missDist: fx ? fx.missDist : 0 }, aT);
      if (fx && fx.E < 1e6) { note.style.display = "block"; note.textContent = "Too little energy for area effects at this scale. See the Impact tab."; }
    }
  }

  // ------------------------------------------------------------------ go
  syncAll();
  layout();
  fire();
  requestAnimationFrame(loop);
  setInterval(() => { if (dirtyCfg) updateStatus(); }, 500);
})(window.BAL);
