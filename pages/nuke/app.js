// Ground Zero: the page. Controls, the map overlay, the casualty estimate, the timeline and sound.
// The 3D view is optional: the map, the rings and the death toll all work before (or without) Three.js.
(() => {
  const P = window.GZPhys, D = window.GZData, M = window.GZMap;
  const $ = (id) => document.getElementById(id);
  const clamp = P.clamp, smooth = P.smooth;

  // ---------- formatting ----------
  const fmtYield = (kt) => kt < 1 ? `${+(kt * 1000).toPrecision(3)} t` : kt < 1000 ? `${+kt.toPrecision(3)} kt` : `${+(kt / 1000).toPrecision(3)} Mt`;
  const fmtDist = (m) => m < 1000 ? `${Math.round(m)} m` : m < 10000 ? `${(m / 1000).toFixed(2)} km` : `${(m / 1000).toFixed(1)} km`;
  const fmtArea = (m) => { const a = Math.PI * m * m / 1e6; return a < 1 ? `${a.toFixed(2)} km²` : a < 100 ? `${a.toFixed(1)} km²` : `${Math.round(a).toLocaleString()} km²`; };
  const fmtPeople = (n) => { if (n < 1) return "0"; const p = n < 1000 ? Math.round(n) : Math.round(n / 10 ** (Math.floor(Math.log10(n)) - 2)) * 10 ** (Math.floor(Math.log10(n)) - 2); return p.toLocaleString(); };
  const fmtT = (t) => {
    const a = Math.abs(t), s = t < 0 ? "−" : "";
    if (a < 1e-3) return `${s}${(a * 1e6).toFixed(a < 1e-5 ? 2 : 0)} µs`;
    if (a < 1) return `${s}${(a * 1e3).toFixed(a < 0.01 ? 2 : a < 0.1 ? 1 : 0)} ms`;
    if (a < 60) return `${s}${a.toFixed(2)} s`;
    return `${s}${Math.floor(a / 60)}:${String(Math.floor(a % 60)).padStart(2, "0")} min`;
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ---------- state ----------
  const S = {
    lat: 40.7549, lon: -73.984, place: "New York", kt: 15, ff: 1, kind: "fission", preset: 1,
    burst: "air", hob: 0, delivery: "plane", windDeg: 90, windKmh: 24, humid: true, flash: "real", sound: true,
    quality: "medium", autoSlow: true,
  };
  // Your last settings come back on the next visit; a shared link (#...) wins over them.
  if (window.Prefs) Prefs.auto = false;
  const savePrefs = window.Prefs ? Prefs.state(S) : () => {};
  let fx = null;          // effects for the current settings
  let shot = null;        // the last detonation: { fx, cas, lat, lon, events }
  let t = 0, tPrev = 0, playing = false, speed = 1, dirty = true;
  let view = "map";
  let scene = null, THREE = null;

  function hobFor() {
    if (S.burst === "surface") return 0;
    if (S.burst === "air") return 240 * Math.cbrt(S.kt);
    return S.hob;
  }
  function recompute() {
    fx = P.make({ kt: S.kt, ff: S.ff, hob: hobFor(), windKmh: S.windKmh, windDeg: S.windDeg });
    return fx;
  }

  // ---------- controls ----------
  const citySel = $("city");
  citySel.innerHTML = D.cities.map((c, i) => `<option value="${i}">${esc(c.name)}, ${esc(c.country)}</option>`).join("") + `<option value="-1" hidden>Custom target</option>`;
  const presetSel = $("preset");
  presetSel.innerHTML = `<option value="-1">Custom</option>` + D.weapons.map((w, i) => `<option value="${i}">${esc(w.name)} · ${fmtYield(w.kt)}</option>`).join("");

  const ySlider = $("yield"); // log10(kt) from -3 (1 t) to 5 (100 Mt)
  const hSlider = $("hob");   // sqrt-scaled 0..40 km
  function seg(id, key, onSet) {
    const el = $(id);
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]"); if (!b) return;
      S[key] = b.dataset.v; onSet && onSet(); syncUI(); changed();
    });
  }
  seg("kindSeg", "kind", () => { S.ff = S.kind === "fission" ? 1 : 0.5; S.preset = -1; });
  seg("burstSeg", "burst", () => { if (S.burst === "custom" && !S.hob) S.hob = Math.round(240 * Math.cbrt(S.kt)); });
  seg("delivSeg", "delivery");
  seg("flashSeg", "flash");

  citySel.addEventListener("change", () => {
    const c = D.cities[+citySel.value]; if (!c) return;
    S.lat = c.lat; S.lon = c.lon; S.place = c.name;
    changed(); fitMap();
  });
  presetSel.addEventListener("change", () => {
    const w = D.weapons[+presetSel.value];
    S.preset = +presetSel.value;
    if (w) { S.kt = w.kt; S.ff = w.ff; S.kind = w.kind; }
    syncUI(); changed(); fitMap();
  });
  ySlider.addEventListener("input", () => { S.kt = +Math.pow(10, +ySlider.value).toPrecision(3); S.preset = -1; syncUI(); changed(); });
  ySlider.addEventListener("change", fitMap);
  $("ff").addEventListener("input", (e) => { S.ff = +e.target.value / 100; S.preset = -1; syncUI(); changed(); });
  hSlider.addEventListener("input", () => { S.burst = "custom"; S.hob = Math.round(Math.pow(+hSlider.value, 2)); syncUI(); changed(); });
  $("windDir").addEventListener("input", (e) => { S.windDeg = +e.target.value; syncUI(); changed(); });
  $("windSpd").addEventListener("input", (e) => { S.windKmh = +e.target.value; syncUI(); changed(); });
  $("humid").addEventListener("change", (e) => { S.humid = e.target.checked; changed(); });
  $("sound").addEventListener("change", (e) => { S.sound = e.target.checked; saveHash(); });
  $("autoSlow").addEventListener("change", (e) => { S.autoSlow = e.target.checked; savePrefs(); });
  $("quality").addEventListener("change", (e) => { S.quality = e.target.value; saveHash(); if (THREE) { rebuildScene(); if (shot) detonate(true); } });

  function syncUI() {
    const w = D.weapons[S.preset];
    presetSel.value = String(S.preset);
    ySlider.value = Math.log10(S.kt);
    $("yieldOut").textContent = fmtYield(S.kt);
    for (const [id, key] of [["kindSeg", "kind"], ["burstSeg", "burst"], ["delivSeg", "delivery"], ["flashSeg", "flash"]])
      for (const b of $(id).querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === S[key]);
    $("ffRow").hidden = S.kind !== "thermonuclear";
    $("ff").value = Math.round(S.ff * 100);
    $("ffOut").textContent = `${Math.round(S.ff * 100)}% fission`;
    const h = hobFor();
    hSlider.value = Math.sqrt(h);
    const f = fx || recompute();
    $("hobOut").textContent = h === 0 ? "ground" : fmtDist(h) + (S.burst === "air" ? " (optimum)" : "");
    $("hobNote").textContent = h > 0 && h < f.RfbAir ? "The fireball touches the ground: crater and heavy fallout." : h === 0 ? "Contact burst: crater, dirty cloud, heavy fallout downwind." : h > f.hOpt * 3 ? "Very high: less blast on the ground, almost no local fallout." : "Air burst: widest blast damage, little local fallout.";
    $("windDirOut").textContent = `toward ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(S.windDeg / 45) % 8]} (${S.windDeg}°)`;
    $("windSpdOut").textContent = `${S.windKmh} km/h`;
    $("humid").checked = S.humid; $("sound").checked = S.sound; $("quality").value = S.quality; $("autoSlow").checked = S.autoSlow;
    $("weaponNote").textContent = w ? w.note : S.kind === "fission" && S.kt > 500 ? "No pure-fission bomb above 500 kt has ever been built: fission alone gets unwieldy." : S.kind === "fission" ? "Atomic bomb: all of its energy from splitting uranium or plutonium." : "Hydrogen bomb: a fission primary ignites a fusion secondary.";
    const ci = D.cities.findIndex((c) => c.lat === S.lat && c.lon === S.lon);
    citySel.value = String(ci);
    $("placeOut").textContent = ci >= 0 ? "" : `${S.place}`;
  }

  // ---------- URL hash: every setting, so a shot can be shared ----------
  function saveHash() {
    const ci = D.cities.findIndex((c) => c.lat === S.lat && c.lon === S.lon);
    const q = new URLSearchParams({
      ...(ci >= 0 ? { c: D.cities[ci].id } : { ll: `${S.lat.toFixed(4)},${S.lon.toFixed(4)}` }),
      kt: S.kt, ff: S.ff, b: S.burst, ...(S.burst === "custom" ? { h: S.hob } : {}), d: S.delivery, w: `${S.windDeg},${S.windKmh}`,
      ...(S.preset >= 0 ? { p: S.preset } : {}), ...(S.quality !== "medium" ? { q: S.quality } : {}),
    });
    history.replaceState(null, "", "#" + q.toString());
    savePrefs();
  }
  function loadHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    const c = D.cities.find((x) => x.id === q.get("c"));
    if (c) { S.lat = c.lat; S.lon = c.lon; S.place = c.name; }
    else if (q.get("ll")) { const [a, b] = q.get("ll").split(",").map(Number); if (isFinite(a) && isFinite(b)) { S.lat = a; S.lon = b; S.place = `${a.toFixed(3)}, ${b.toFixed(3)}`; } }
    if (q.get("kt")) S.kt = clamp(+q.get("kt") || 15, 0.001, 100000);
    if (q.get("ff")) S.ff = clamp(+q.get("ff"), 0, 1);
    S.kind = S.ff >= 0.999 ? "fission" : "thermonuclear";
    if (["air", "surface", "custom"].includes(q.get("b"))) S.burst = q.get("b");
    if (q.get("h")) S.hob = clamp(+q.get("h") || 0, 0, 40000);
    if (["plane", "icbm"].includes(q.get("d"))) S.delivery = q.get("d");
    if (q.get("w")) { const [a, b] = q.get("w").split(",").map(Number); if (isFinite(a)) S.windDeg = clamp(a, 0, 359); if (isFinite(b)) S.windKmh = clamp(b, 0, 150); }
    S.preset = q.get("p") != null ? clamp(+q.get("p"), -1, D.weapons.length - 1) : (D.weapons.findIndex((w) => w.kt === S.kt && w.ff === S.ff));
    if (["low", "medium", "high"].includes(q.get("q"))) S.quality = q.get("q");
  }

  function changed() {
    recompute();
    saveHash();
    if (shot) $("stale").hidden = false;
    renderLegend(shot && !$("stale").hidden ? null : shot);
    map.invalidate();
  }

  // ---------- the map ----------
  const map = M.create($("map"), { lat: S.lat, lon: S.lon, z: 11, onPick(lat, lon) {
    S.lat = lat; S.lon = lon; S.place = `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
    syncUI(); changed();
  } });
  function fitMap() { const f = fx || recompute(); map.fit(S.lat, S.lon, Math.max(f.rings.psi1, f.rings.burn1) * 1.08); }

  const RINGS = [
    { key: "psi1", name: "Light blast damage (1 psi)", color: "#7fa7c4", note: "Windows shatter; flying glass injures people indoors." },
    { key: "burn1", name: "First-degree burns", color: "#ffd88a", dash: true, note: "Sunburn-like burns on exposed skin." },
    { key: "burn3", name: "Third-degree burns", color: "#ff9b3d", note: "Full-thickness burns on exposed skin, often fatal; fires start." },
    { key: "psi5", name: "Moderate blast damage (5 psi)", color: "#b3b8c2", note: "Most houses collapse; injuries universal, deaths widespread." },
    { key: "rad500", name: "Radiation, 500 rem", color: "#6be36b", note: "Without care, about half of those exposed die within weeks." },
    { key: "psi20", name: "Heavy blast damage (20 psi)", color: "#e0e0e0", note: "Even concrete buildings are destroyed; deaths near 100%." },
    { key: "fireball", name: "Fireball", color: "#ffcf40", note: "Anything inside is vaporized." },
    { key: "crater", name: "Crater", color: "#a07850", note: "Ground and everything on it is thrown out." },
  ];
  const FALLOUT_COL = { 1000: "#ff3b6b", 300: "#ff6f4d", 100: "#ffa04a", 30: "#e6c84c", 10: "#b9cf5a", 1: "#7fae6a" };

  function plumePts(f, c) {
    const th = S.windDeg * Math.PI / 180, se = Math.sin(th), co = Math.cos(th);
    return f.plume(c).map(([x, y]) => [x * se + y * co, x * co - y * se]); // [east, north] metres
  }
  map.setOverlay((ctx, m) => {
    const f = fx; if (!f) return;
    const [cx, cy] = m.toScreen(S.lat, S.lon);
    const kx = 111320 * Math.cos(S.lat * Math.PI / 180);
    // fallout, outermost first
    const fo = f.falloutContours();
    for (let i = fo.length - 1; i >= 0; i--) {
      const c = fo[i], pts = plumePts(f, c);
      ctx.beginPath();
      pts.forEach(([e, n], j) => { const [x, y] = m.toScreen(S.lat + n / 110570, S.lon + e / kx); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.fillStyle = FALLOUT_COL[c.rate] + "22"; ctx.fill();
      ctx.strokeStyle = FALLOUT_COL[c.rate] + "aa"; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const r of RINGS) {
      const rad = f.rings[r.key]; if (!rad) continue;
      const px = m.metersToPx(rad); if (px < 0.8) continue;
      ctx.beginPath(); ctx.arc(cx, cy, px, 0, Math.PI * 2);
      ctx.fillStyle = r.color + (r.key === "fireball" ? "66" : r.dash ? "08" : "26"); ctx.fill();
      ctx.strokeStyle = r.color; ctx.lineWidth = 1.5; ctx.setLineDash(r.dash ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
    }
    // the shock front and fireball, live, during playback
    if (shot && t > 0) {
      const rs = Math.sqrt(Math.max(0, shot.fx.shockR(t) ** 2 - shot.fx.hob ** 2));
      if (rs > 0) {
        ctx.beginPath(); ctx.arc(cx, cy, m.metersToPx(rs), 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 2.5; ctx.stroke();
      }
    }
    // crosshair
    ctx.strokeStyle = "#ff4d4d"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx - 9, cy); ctx.lineTo(cx + 9, cy); ctx.moveTo(cx, cy - 9); ctx.lineTo(cx, cy + 9); ctx.stroke();
    // wind arrow
    const th = S.windDeg * Math.PI / 180;
    ctx.save(); ctx.translate(m.st.w - 44, 44); ctx.rotate(th);
    ctx.fillStyle = "rgba(12,15,22,.8)"; ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#cfe6ff"; ctx.fillStyle = "#cfe6ff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 15); ctx.lineTo(0, -12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(-6, -7); ctx.lineTo(6, -7); ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#cfe6ff"; ctx.font = "10px system-ui"; ctx.textAlign = "center"; ctx.fillText("wind", m.st.w - 44, 84);
  });

  // ---------- casualties ----------
  // A 240×240 grid over the damage area; water cells (from the map tiles) hold no one.
  function casualties(f, lat0, lon0, reg) {
    const rr = f.rings;
    const Rc = Math.max(rr.psi1, rr.burn1, rr.rad100, rr.fireball, 200) * 1.05;
    const H = 1024, hd = new Float32Array(H), hi = new Float32Array(H);
    for (let i = 0; i < H; i++) { const [d, j] = P.harm(f, (i + 0.5) / H * Rc); hd[i] = d; hi[i] = j; }
    const NB = 300, binD = new Float64Array(NB), binR = new Float64Array(NB);
    for (let i = 0; i < NB; i++) binR[i] = (i + 0.5) / NB * Rc;
    const Mg = 240, cell = 2 * Rc / Mg, area = (cell / 1000) ** 2;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180);
    let pix = null;
    if (reg && reg.ok && reg.clean) pix = reg.ctx.getImageData(0, 0, reg.size, reg.size).data;
    const pop = new Float32Array(Mg * Mg), water = new Uint8Array(Mg * Mg);
    let land = 0, all = 0;
    for (let j = 0; j < Mg; j++) for (let i = 0; i < Mg; i++) {
      const e = -Rc + (i + 0.5) * cell, n = Rc - (j + 0.5) * cell;
      if (e * e + n * n > Rc * Rc) continue;
      all++;
      const k = j * Mg + i;
      if (pix) {
        const px = Math.floor(e / reg.mpp + reg.size / 2), py = Math.floor(-n / reg.mpp + reg.size / 2);
        if (px >= 0 && py >= 0 && px < reg.size && py < reg.size) {
          const o = (py * reg.size + px) * 4;
          if (M.classify(pix[o], pix[o + 1], pix[o + 2]) === 1) { water[k] = 1; continue; }
        }
      }
      land++;
      pop[k] = D.density(lat0 + n / 110570, lon0 + e / kx) * area;
    }
    const boost = pix && land < all ? 1 / Math.max(land / all, 0.5) : 1;
    let dead = 0, inj = 0, total = 0;
    for (let j = 0; j < Mg; j++) for (let i = 0; i < Mg; i++) {
      const k = j * Mg + i, p = pop[k] * boost; if (!p) continue;
      const e = -Rc + (i + 0.5) * cell, n = Rc - (j + 0.5) * cell, r = Math.hypot(e, n);
      const h = Math.min(H - 1, Math.floor(r / Rc * H));
      dead += p * hd[h]; inj += p * hi[h]; total += p;
      binD[Math.min(NB - 1, Math.floor(r / Rc * NB))] += p * hd[h];
    }
    // people under the heaviest fallout (not counted as immediate deaths)
    let fall100 = 0, fall1000 = 0;
    const th = S.windDeg * Math.PI / 180, se = Math.sin(th), co = Math.cos(th);
    for (const c of f.falloutContours()) {
      if (c.rate !== 100 && c.rate !== 1000) continue;
      const nx = 90, ny = 24, total = c.len + c.up, dx = total / nx, dy = c.wid / ny;
      let sum = 0;
      for (let a = 0; a < nx; a++) {
        const u = (a + 0.5) / nx, x = -c.up + u * total;
        const hw = c.wid / 2 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62)), 0.85);
        for (let b = 0; b < ny; b++) {
          const y = -c.wid / 2 + (b + 0.5) * dy; if (Math.abs(y) > hw) continue;
          if (Math.hypot(x, y) < rr.psi5) continue; // already counted in the blast zone
          const e = x * se + y * co, n = x * co - y * se;
          sum += D.density(lat0 + n / 110570, lon0 + e / kx) * dx * dy / 1e6;
        }
      }
      if (c.rate === 100) fall100 = sum; else fall1000 = sum;
    }
    // deaths so far, as the shock passes each ring
    const arr = binR.map((r) => f.arrivalGround(r));
    const deathsAt = (tt) => { let s = 0; for (let i = 0; i < NB; i++) if (arr[i] <= tt) s += binD[i]; return s; };
    return { dead, inj, total, fall100, fall1000, masked: !!pix, deathsAt };
  }

  function renderLegend(s) {
    const f = s ? s.fx : fx;
    const rows = RINGS.filter((r) => f.rings[r.key] > 0).map((r) => `
      <div class="ring"><i style="background:${r.color}${r.dash ? ";opacity:.6" : ""}"></i>
        <div><b>${r.name}</b><span class="mono">${fmtDist(f.rings[r.key])} · ${fmtArea(f.rings[r.key])}</span><small>${r.note}</small></div></div>`).join("");
    const fo = f.falloutContours();
    const foTxt = fo.length ? fo.filter((c) => [1000, 100, 1].includes(c.rate)).map((c) => `<span style="color:${FALLOUT_COL[c.rate]}">${c.rate} rad/h: ${fmtDist(c.len)} long, ${fmtDist(c.wid)} wide</span>`).join("<br>") : "Negligible local fallout: the fireball never touches the ground, so it carries little soil.";
    const cas = s && s.cas;
    $("results").innerHTML = `
      ${cas ? `<div class="toll">
        <div><b class="dead">${fmtPeople(cas.dead)}</b><span>deaths</span></div>
        <div><b class="inj">${fmtPeople(cas.inj)}</b><span>injuries</span></div></div>
        <p class="tiny">${fmtPeople(cas.total)} people lived within the 1 psi ring.${cas.fall1000 > 50 ? ` A further ${fmtPeople(cas.fall1000)} live under the ≥1,000 rad/h fallout plume and ${fmtPeople(cas.fall100)} under ≥100 rad/h: deadly within hours outdoors.` : cas.fall100 > 50 ? ` ${fmtPeople(cas.fall100)} more live under the ≥100 rad/h fallout plume.` : ""}${cas.masked ? "" : " (Water could not be read from the map, so no water was masked.)"}</p>` : `<p class="tiny">Press <b>Detonate</b> for the death toll.</p>`}
      <div class="facts mono">
        <span>Fireball</span><b>${fmtDist(f.Rfb)} radius</b>
        <span>Cloud top</span><b>${fmtDist(f.top)}</b>
        <span>Burst height</span><b>${f.hob ? fmtDist(f.hob) : "surface"}</b>
        <span>Yield split</span><b>${fmtYield(f.fissionKt)} fission${f.fusionKt > 0.001 ? ` + ${fmtYield(f.fusionKt)} fusion` : ""}</b>
        ${f.craterR > 1 ? `<span>Crater</span><b>${fmtDist(2 * f.craterR)} wide, ${fmtDist(f.craterD)} deep</b>` : ""}
        <span>Thermal pulse</span><b>peaks at ${fmtT(f.tMax)}</b>
      </div>
      ${rows}
      <div class="ring"><i style="background:linear-gradient(#ff3b6b,#7fae6a)"></i><div><b>Fallout (dose rate 1 h after)</b><small>${foTxt}</small></div></div>`;
  }

  // ---------- detonation ----------
  async function detonate(keepTime) {
    recompute();
    const f = fx, lat0 = S.lat, lon0 = S.lon;
    $("stale").hidden = true;
    const myShot = shot = { fx: f, lat: lat0, lon: lon0, cas: null, events: events(f) };
    renderLegend(shot);
    $("detonate").disabled = true;
    $("toll").textContent = "Counting…";
    const rr = f.rings;
    const Rc = Math.max(rr.psi1, rr.burn1, rr.rad100, rr.fireball, 200) * 1.05;
    const analysis = M.region(lat0, lon0, Rc, 512);
    let world = null;
    if (scene) {
      setView3d(true);
      $("loading3d").hidden = false;
      world = loadWorld(f, lat0, lon0, () => shot === myShot);
    }
    const reg = await analysis;
    if (shot !== myShot) return;
    shot.cas = casualties(f, lat0, lon0, reg);
    renderLegend(shot);
    if (scene) {
      const w = await world;
      if (shot !== myShot) return;
      loadMsg("Building the city…");
      await new Promise((r) => setTimeout(r, 30)); // let the message paint
      const kx = 111320 * Math.cos(lat0 * Math.PI / 180);
      const t0b = performance.now();
      scene.setup(f, {
        lat: lat0, lon: lon0, ...w, delivery: S.delivery, windDeg: S.windDeg, windKmh: S.windKmh, humid: S.humid,
        density: (e, n) => D.density(lat0 + n / 110570, lon0 + e / kx),
      });
      shot.buildMs = performance.now() - t0b;
      shot.world = scene.stats();
      $("worldNote").textContent = worldNote(shot.world, w);
      $("loading3d").hidden = true;
      shot.events = events(f, S.delivery === "plane" ? -scene.deliveryStart - 6 : 0);
      if (!keepTime) { t = tPrev = scene.deliveryStart; playing = true; boomed = false; }
    } else if (!keepTime) { t = tPrev = 0; playing = true; boomed = false; }
    $("detonate").disabled = false;
    updatePlayBtn();
    dirty = true;
  }
  $("detonate").addEventListener("click", () => { audio(); detonate(false); });

  // Everything the 3D city needs, fetched in parallel: map rasters (near and wide), elevation (near and
  // wide) and real OSM buildings. Any piece that fails is left out and the city is built without it.
  const loadMsg = (s) => { $("loading3d").firstElementChild.textContent = s; };
  async function loadWorld(f, lat, lon, alive) {
    const Q = scene.quality, { G, Gw } = GZCity.extent(f);
    const parts = { map: "…", terrain: "…", buildings: "…" };
    const show = () => alive() && loadMsg(`Loading the real city · map ${parts.map} · terrain ${parts.terrain} · buildings ${parts.buildings}`);
    show();
    const timeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
    const region = M.region(lat, lon, G, Q.groundPx).then((r) => { parts.map = "✓"; show(); return r; });
    const wide = M.region(lat, lon, Gw, Q.widePx);
    const terr = GZWorld.terrain(lat, lon, G * 1.02, Q.terrPx).catch(() => null);
    const terrW = terr.then((t) => GZWorld.terrain(lat, lon, Gw, 256, t ? t.h0 : undefined)).catch(() => null)
      .then((t) => { parts.terrain = t ? "✓" : "none"; show(); return t; });
    const real = timeout(GZWorld.buildings(lat, lon, Math.min(G, Q.realR), Q.buildings, (d, n) => { parts.buildings = `${d}/${n} tiles`; show(); }).catch((e) => { console.warn(e); return null; }), 25000)
      .then((r) => { parts.buildings = r ? `${r.list.length.toLocaleString()}` : "unavailable"; show(); return r; });
    const [a, b, c, d, e] = await Promise.all([region, wide, terr, terrW, real]);
    return { region: a, wide: b, terr: c, terrW: d, real: e };
  }
  function worldNote(st, w) {
    const parts = [];
    if (st.real) parts.push(`${st.real.toLocaleString()} real buildings from OpenStreetMap${st.covered < Infinity && w.real ? ` within ${fmtDist(st.covered)}` : ""}`);
    if (st.filler) parts.push(`${st.filler.toLocaleString()} generated beyond that`);
    parts.push(`${st.pieces.toLocaleString()} breakable pieces`, `${st.trees.toLocaleString()} trees`);
    if (!w.terr) parts.push("flat ground (elevation unavailable)");
    return parts.join(" · ") + ".";
  }

  // Narration: what is happening at each moment.
  function events(f, fall) {
    const r = f.rings, E = [];
    const deliv = S.delivery === "icbm" ? "A re-entry vehicle falls at 3.4 km/s (about Mach 10), diving at 24°." : `Bomb released from ${fmtDist(Math.max(9450, f.hob + 1500))}${fall ? `. It falls for ${Math.round(fall)} s, while the bomber turns away` : ""}.`;
    E.push([-1e9, deliv]);
    E.push([0, "Detonation. In under a microsecond the energy leaves as X-rays and heats the air to tens of millions of degrees."]);
    E.push([f.t1 * 0.5, "First flash: the X-ray-heated air glows brighter than the Sun's surface."]);
    E.push([f.tMin * 0.7, "The dip: the shock front turns opaque and hides the hot core. This double flash is how satellites spot nuclear tests."]);
    E.push([f.tMin * 1.6, `Second maximum: the thermal pulse. About a third of the energy arrives as heat; skin burns out to ${fmtDist(r.burn1)}.`]);
    E.push([f.tMax * 3, `The fireball reaches ${fmtDist(f.Rfb)}. ${f.contact > 0 ? "It touches the ground, vaporizing it and scooping out a crater." : "It never touches the ground."}`]);
    if (r.psi20) E.push([f.arrivalGround(r.psi20), `The shock passes ${fmtDist(r.psi20)}: 20 psi. Reinforced concrete buildings are destroyed.`]);
    E.push([f.arrivalGround(r.psi5), `Shock at ${fmtDist(r.psi5)}: 5 psi, winds of ~260 km/h. Most buildings collapse.`]);
    E.push([f.arrivalGround(r.psi3), `Shock at ${fmtDist(r.psi3)}: 3 psi. Houses torn apart; debris flies outward.`]);
    E.push([f.arrivalGround(r.psi1), `Shock at ${fmtDist(r.psi1)}: 1 psi. Windows shatter; glass injures people indoors.`]);
    E.push([Math.max(f.arrivalGround(r.psi1) + 2, 12 * f.tMax), "The fireball cools, rises and rolls into a glowing torus. Afterwinds suck dust up into the stem."]);
    E.push([0.6 * f.riseTau, `The cloud climbs at ~100 m/s. Fires spread through the burn zone.`]);
    E.push([2.5 * f.riseTau, `Mushroom cloud nears its top at ${fmtDist(f.top)}${f.top > 12000 ? ", well into the stratosphere" : ""}.`]);
    E.push([4 * f.riseTau, f.Wf > 0.01 ? "The cloud stabilizes and drifts downwind. Fallout begins to rain out over the next hours." : "The cloud stabilizes and drifts downwind. With no ground in it, little fallout comes down nearby."]);
    return E.sort((a, b) => a[0] - b[0]);
  }

  // ---------- timeline ----------
  const SPEEDS = [0.001, 0.01, 0.1, 0.25, 1, 4, 20, 100];
  const speedSel = $("speed");
  speedSel.innerHTML = SPEEDS.map((s) => `<option value="${s}">${s < 1 ? `${s}× slow-mo` : `${s}×`}</option>`).join("");
  speedSel.value = "1";
  speedSel.addEventListener("change", () => { speed = +speedSel.value; });
  const scrub = $("scrub");
  const t0 = () => (scene && shot ? scene.deliveryStart : 0);
  const tEnd = () => (shot ? shot.fx.endT : 300);
  function u2t(u) {
    const a = t0();
    if (u < 100 && a < 0) return a + (u / 100) * -a;
    if (u <= 100) return 0;
    return 1e-5 * Math.pow(tEnd() / 1e-5, (u - 100) / 900);
  }
  function t2u(tt) {
    const a = t0();
    if (tt < 0) return a < 0 ? 100 * (tt - a) / -a : 0;
    if (tt < 1e-5) return 100;
    return 100 + 900 * Math.log(tt / 1e-5) / Math.log(tEnd() / 1e-5);
  }
  scrub.addEventListener("input", () => { if (!shot) return; t = tPrev = u2t(+scrub.value); playing = false; updatePlayBtn(); dirty = true; boomed = t > 0; });
  function updatePlayBtn() { $("play").textContent = playing ? "❚❚" : "▶"; $("play").title = playing ? "Pause (space)" : "Play (space)"; }
  $("play").addEventListener("click", () => { if (!shot) return detonate(false); if (t >= tEnd()) t = tPrev = t0(); playing = !playing; audio(); updatePlayBtn(); });
  const stepBy = (dir) => { if (!shot) return; playing = false; updatePlayBtn(); tPrev = t; t = clamp(t + dir * speed / 60 * rateAt(t), t0(), tEnd()); dirty = true; };
  $("stepB").addEventListener("click", () => stepBy(-1));
  $("stepF").addEventListener("click", () => stepBy(1));
  $("replay").addEventListener("click", () => { if (!shot) return; t = tPrev = t0(); playing = true; boomed = false; updatePlayBtn(); dirty = true; });
  $("skip").addEventListener("click", () => { if (!shot) return; t = tPrev = -0.4; playing = true; boomed = false; updatePlayBtn(); dirty = true; });
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.code === "Space") { e.preventDefault(); $("play").click(); }
    else if (e.key === "," || e.key === "ArrowLeft") stepBy(-1);
    else if (e.key === "." || e.key === "ArrowRight") stepBy(1);
  });

  // Auto slow-motion: the first instants play slowly, easing back to real time.
  function rateAt(tt) {
    if (!S.autoSlow || !shot || tt < 0) return 1;
    const f = shot.fx, Ts = Math.min(6 * f.tMax, 3);
    return clamp((tt + Ts * 0.02) / Ts, 0.02, 1);
  }

  // ---------- sound: the blast arrives distance / speed-of-sound after the flash ----------
  let actx = null, boomed = false;
  function audio() { if (!actx && S.sound) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; } } if (actx && actx.state === "suspended") actx.resume(); }
  function boom(psi) {
    if (!actx || !S.sound) return;
    const dur = 7, sr = actx.sampleRate, buf = actx.createBuffer(1, dur * sr, sr), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      const tt = i / sr;
      b = 0.985 * b + 0.015 * (Math.random() * 2 - 1); // brown-ish noise
      const env = (tt < 0.012 ? tt / 0.012 : Math.exp(-(tt - 0.012) * 0.9)) + 0.35 * Math.exp(-Math.pow((tt - 1.8) / 1.2, 2));
      d[i] = b * env * 9 + (tt < 0.05 ? (Math.random() * 2 - 1) * (1 - tt / 0.05) * 0.6 : 0);
    }
    const src = actx.createBufferSource(); src.buffer = buf;
    const lp = actx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = clamp(250 + psi * 120, 250, 2200);
    const g = actx.createGain(); g.gain.value = clamp(0.25 + Math.log10(1 + psi) * 0.45, 0.2, 0.95);
    src.connect(lp); lp.connect(g); g.connect(actx.destination);
    src.start();
  }

  // ---------- views ----------
  function setView3d(on) {
    view = on && scene ? "3d" : "map";
    $("map").hidden = view !== "map";
    $("view3d").hidden = view !== "3d";
    for (const b of document.querySelectorAll("#viewTabs button")) b.classList.toggle("on", b.dataset.v === view);
    if (view === "map") { map.resize(); map.invalidate(); } else { scene.resize(); }
    dirty = true;
  }
  $("viewTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setView3d(b.dataset.v === "3d"); });
  $("camBtns").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-cam]"); if (!b || !scene) return;
    scene.setView(b.dataset.cam); markCam(b.dataset.cam); dirty = true;
  });
  function markCam(v) { for (const b of document.querySelectorAll("#camBtns button")) b.classList.toggle("on", b.dataset.cam === v); }

  // ---------- frame loop (renders only when something changed) ----------
  let last = performance.now(), hudT = 0, flashLevel = 0, fpsAcc = 0, fpsN = 0, fps = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dtR = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && shot) {
      tPrev = t;
      t += dtR * speed * rateAt(t);
      if (tPrev < 0 && t > 0 && S.autoSlow) t = 1e-6;     // never skip the first flash
      if (t >= tEnd()) { t = tEnd(); playing = false; updatePlayBtn(); }
      dirty = true;
    }
    if (view === "map") {
      if (dirty) map.invalidate();
      map.draw();
    } else if (scene && (dirty || scene.free || dragging)) {
      scene.update(t);
      scene.render();
      fpsAcc += dtR; fpsN++; if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = fpsN = 0; }
    }
    // flash: the brightest moment within this frame, so a sub-millisecond spike still shows at real time
    if (shot && view === "3d" && scene) {
      const f = shot.fx;
      let peak = 0;
      if (t > 0) {
        const a = Math.max(tPrev, 1e-7), b = t;
        for (let i = 0; i <= 10; i++) peak = Math.max(peak, f.power(a * Math.pow(b / a, i / 10)));
        if (f.t1 > a && f.t1 < b) peak = Math.max(peak, f.power(f.t1));
      }
      const cs = scene.cameraState();
      const dkm = Math.max(cs ? cs.R / 1000 : 5, 0.3);
      // eye saturation: strongest at the peaks of the pulse, so it reads as a flash, not a fog
      let lvl = 1 - Math.exp(-1.2 * peak * peak * f.W / (dkm * dkm));
      if (S.flash === "gentle") lvl *= 0.3;
      flashLevel = playing ? Math.max(lvl, flashLevel * Math.exp(-dtR / (S.flash === "gentle" ? 0.6 : 0.22))) : lvl;
      const fl = $("flash");
      fl.style.opacity = flashLevel.toFixed(3);
      fl.style.background = S.flash === "gentle" ? "#ffe9c2" : "#fff";
      // sound when the shock reaches the camera
      if (cs && !boomed && t >= cs.arrival && tPrev < cs.arrival && playing) {
        boomed = true;
        const rate = speed * rateAt(t);
        if (rate > 0.2 && rate < 5) boom(cs.psi);
      }
    }
    dirty = false;
    if (now - hudT > 90) { hudT = now; hud(); }
  }
  let dragging = false;
  $("view3d").addEventListener("pointerdown", () => { dragging = true; });
  window.addEventListener("pointerup", () => { dragging = false; });

  function hud() {
    $("hudL").hidden = !shot;
    if (!shot) { $("tOut").textContent = "—"; $("caption").textContent = "Pick a target and a weapon, then press Detonate."; $("toll").textContent = ""; return; }
    $("tOut").textContent = "t = " + fmtT(t);
    if (document.activeElement !== scrub) scrub.value = t2u(t);
    let cap = "";
    for (const [et, txt] of shot.events) if (t >= et) cap = txt;
    $("caption").textContent = cap;
    $("skip").hidden = !(t < -1);
    if (shot.cas) {
      const d = t > 0 ? shot.cas.deathsAt(t) : 0;
      $("toll").innerHTML = `<b>${fmtPeople(d)}</b> dead${t > 0 && d < shot.cas.dead * 0.999 ? " so far" : ""}`;
    }
    const cs = scene && view === "3d" ? scene.cameraState() : null;
    $("camInfo").textContent = cs ? (t < cs.arrival ? `Camera ${fmtDist(cs.R)} away · blast arrives in ${fmtT(cs.arrival - t)} at ${cs.psi.toFixed(cs.psi < 1 ? 2 : 1)} psi` : `Camera ${fmtDist(cs.R)} away · blast passed (${cs.psi.toFixed(cs.psi < 1 ? 2 : 1)} psi)`) : "";
    if (scene && $("perf").open) { const s = scene.stats(); $("perfOut").textContent = `${fps.toFixed(0)} fps · ${s.calls} draw calls · ${(s.tris / 1000).toFixed(0)}k triangles · ${s.buildings.toLocaleString()} buildings in ${s.pieces.toLocaleString()} pieces · ${s.trees.toLocaleString()} trees · ${s.cloud.toLocaleString()} cloud puffs${shot && shot.buildMs ? ` · city built in ${Math.round(shot.buildMs)} ms` : ""}`; }
  }

  $("benchBtn").addEventListener("click", () => {
    const ms = window.GZApp.bench(40);
    $("benchOut").textContent = ms == null ? "Open the 3D view first." : `${ms.toFixed(2)} ms per frame (≈${Math.round(1000 / ms)} fps possible)`;
  });

  // ---------- 3D ----------
  function rebuildScene() {
    if (scene) scene.dispose();
    scene = window.GZScene.create(THREE, $("view3d"), S.quality);
    scene.onUser = () => { markCam(""); dirty = true; };
  }
  window.GZApp = {
    start3D(three) {
      THREE = three;
      try { rebuildScene(); } catch (e) { $("tab3d").title = "3D unavailable: " + e.message; $("tab3d").disabled = true; return; }
      $("tab3d").disabled = false;
      markCam("street");
      if (shot) detonate(true);
    },
    // Render n frames back to back and wait for the GPU each time: real cost per frame, whatever the display does.
    bench(n = 30) {
      if (!scene) return null;
      const gl = scene.renderer.getContext(), px = new Uint8Array(4);
      scene.update(t); scene.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const a = performance.now();
      for (let i = 0; i < n; i++) { scene.update(t + i * 1e-3); scene.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const ms = (performance.now() - a) / n;
      dirty = true;
      return ms;
    },
    seek(tt, play = false) { t = tPrev = tt; playing = play; boomed = tt > 0; updatePlayBtn(); dirty = true; },
    fail3D(msg) { $("tab3d").disabled = true; $("tab3d").title = msg; $("loading3d").hidden = true; },
  };

  // ---------- go ----------
  loadHash();
  recompute();
  syncUI();
  renderLegend(null);
  window.addEventListener("resize", () => { map.resize(); dirty = true; });
  requestAnimationFrame(() => { map.resize(); fitMap(); requestAnimationFrame(frame); });
})();
