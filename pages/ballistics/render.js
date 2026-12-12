// Ballistics Range: drawing. Impact grid (normal, x-ray, thermal), the flight view with true
// planetary curvature, the bullet cam, charts, and the aftermath map or globe.
window.BAL = window.BAL || {};
(function (B) {
  "use strict";
  const PI = Math.PI;
  const F = () => B.FLAGS;
  const pack = (r, g, b) => (255 << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Colour tables
  const NM = B.MAT.length;
  const MR = new Uint8Array(NM), MG = new Uint8Array(NM), MB = new Uint8Array(NM), XG = new Uint8Array(NM);
  B.MAT.forEach((m, i) => { MR[i] = m.col[0]; MG[i] = m.col[1]; MB[i] = m.col[2]; XG[i] = i ? clamp(Math.round(40 + 200 * Math.log10(Math.max(m.rho, 50) / 50) / Math.log10(19000 / 50)), 30, 250) : 0; });
  const BBR = new Uint8Array(256), BBG = new Uint8Array(256), BBB = new Uint8Array(256); // black-body-ish glow
  const INR = new Uint8Array(256), ING = new Uint8Array(256), INB = new Uint8Array(256); // thermal camera palette
  for (let h = 0; h < 256; h++) {
    const t = h / 255;
    BBR[h] = clamp(255 * Math.min(1, t * 2.2), 0, 255); BBG[h] = clamp(255 * Math.max(0, t * 1.8 - 0.55), 0, 255); BBB[h] = clamp(255 * Math.max(0, t * 2.4 - 1.6), 0, 255);
    INR[h] = clamp(255 * Math.min(1, t * 1.7), 0, 255); ING[h] = clamp(255 * Math.max(0, t * 1.6 - 0.45), 0, 255); INB[h] = clamp(255 * (t < 0.35 ? t * 2.2 : Math.max(0, 0.77 - (t - 0.35) * 2) + Math.max(0, t - 0.85) * 5), 0, 255);
  }

  // ---------------------------------------------------------------------------
  // Impact view
  // ---------------------------------------------------------------------------
  let offCanvas = null, offCtx = null, img = null, buf = null;
  // Radius of the temporary cavity at one point of the track, `age` seconds after the bullet passed:
  // it opens to its widest in about a millisecond, collapses, then pulses a few times, smaller each time.
  function cavR(rmax, age) {
    const Tc = 0.002 + rmax * 0.05, ph = age / Tc;
    if (ph <= 0) return 0;
    if (ph < 1) return rmax * Math.sin(PI * ph);
    if (ph < 5) return rmax * 0.35 * Math.exp(-(ph - 1) * 0.9) * Math.abs(Math.sin(PI * (ph - 1) / 0.7));
    return 0;
  }
  // Tissue is close to incompressible, so in the slice the ring that was at distance r from the track
  // is pushed out to sqrt(r^2 + R^2) while the cavity is R wide. Each pixel shows the tissue that has
  // moved to it; organs bulge and shift with the surge, and the hole itself is drawn dark.
  let wM = null, wX = null, wY = null;
  function warpCavity(imp, buf, t, mode, showCav) {
    const W = imp.W, H = imp.H, N = W * H, cs = imp.cs, cav = imp.s.p.cav, mat = imp.mat;
    const { SOFT, HARD } = B.LUT;
    if (!wM || wM.length !== N) { wM = new Float32Array(N); wX = new Float32Array(N); wY = new Float32Array(N); }
    const act = [];
    let bx0 = W, by0 = H, bx1 = -1, by1 = -1;
    for (let k = 0; k < cav.length; k += 4) {
      const R = cavR(cav[k + 2], t - cav[k + 3]) / cs;
      if (R < 0.6) continue;
      const cx = cav[k], cy = cav[k + 1], reach = R * 3 + 2;
      act.push(cx, cy, R);
      bx0 = Math.min(bx0, cx - reach); by0 = Math.min(by0, cy - reach); bx1 = Math.max(bx1, cx + reach); by1 = Math.max(by1, cy + reach);
    }
    if (!act.length) return;
    bx0 = Math.max(0, Math.floor(bx0)); by0 = Math.max(0, Math.floor(by0)); bx1 = Math.min(W - 1, Math.ceil(bx1)); by1 = Math.min(H - 1, Math.ceil(by1));
    if (bx1 < bx0 || by1 < by0) return;
    for (let y = by0; y <= by1; y++) wM.fill(0, y * W + bx0, y * W + bx1 + 1);
    for (let k = 0; k < act.length; k += 3) {
      const cx = act[k], cy = act[k + 1], R = act[k + 2], R2 = R * R, reach = R * 3 + 2;
      const x0 = Math.max(bx0, Math.floor(cx - reach)), x1 = Math.min(bx1, Math.ceil(cx + reach)), y0 = Math.max(by0, Math.floor(cy - reach)), y1 = Math.min(by1, Math.ceil(cy + reach));
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0, i = y * W + x0; x <= x1; x++, i++) {
          const dx = x + 0.5 - cx, r2 = dx * dx + dy * dy;
          if (r2 <= R2) { wM[i] = 1e9; continue; }
          const r = Math.sqrt(r2), u = r - Math.sqrt(r2 - R2);
          if (u > wM[i]) { wM[i] = u; wX[i] = dx / r * u; wY[i] = dy / r * u; }
        }
      }
    }
    const bw = bx1 - bx0 + 1, src = new Uint32Array(bw * (by1 - by0 + 1));
    for (let y = by0; y <= by1; y++) src.set(buf.subarray(y * W + bx0, y * W + bx1 + 1), (y - by0) * bw);
    const hole = mode === "xray" ? (showCav ? 0xff5a3a28 : 0xff202020) : mode === "thermal" ? 0xff200a06 : (showCav ? 0xff0a0406 : 0xff120a0a);
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0, i = y * W + bx0; x <= bx1; x++, i++) {
        const u = wM[i];
        if (u < 0.3) continue;
        const m = mat[i];
        if (HARD[m]) continue;
        if (u >= 1e9) { if (SOFT[m]) buf[i] = hole; continue; }
        const sx = Math.round(x - wX[i]), sy = Math.round(y - wY[i]);
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
        const si = sy * W + sx, ms = mat[si];
        if (HARD[ms] || !(SOFT[m] || SOFT[ms])) continue;
        buf[i] = sx >= bx0 && sx <= bx1 && sy >= by0 && sy <= by1 ? src[(sy - by0) * bw + (sx - bx0)] : buf[si];
      }
    }
  }
  B.drawImpact = function (ctx, imp, view, cw, ch) {
    const W = imp.W, H = imp.H, N = W * H;
    if (!offCanvas || offCanvas.width !== W || offCanvas.height !== H) { offCanvas = document.createElement("canvas"); offCanvas.width = W; offCanvas.height = H; offCtx = offCanvas.getContext("2d"); img = offCtx.createImageData(W, H); buf = new Uint32Array(img.data.buffer); }
    const { mat, orig, flag, heat, hp, noise, T, ph } = imp;
    const { F_PATH, F_CHAR, F_SPALL, F_CRACK, F_BURN, F_BRUISE, F_MELT, F_BLAST } = F();
    const mode = view.mode, t = imp.s.t;
    const flick = (t * 9000) | 0;
    for (let y = 0; y < H; y++) {
      const skyR = 14 + y * 0.04, skyG = 17 + y * 0.05, skyB = 26 + y * 0.06;
      for (let x = 0; x < W; x++) {
        const i = y * W + x, m = mat[i], f = flag[i], h = heat[i];
        let r, g, b;
        if (mode === "xray") {
          if (m) {
            const v = XG[m] * (0.55 + 0.45 * hp[i] / 255) + ((noise[i] - 128) >> 5);
            r = g = b = v;
            if (f & F_CRACK) { r += 40; g += 30; b -= 30; }
            if (f & F_BRUISE) { r += 70; g -= 20; b += 60; }
            if (f & F_BURN) { r += 60; g += 20; }
          } else if (orig[i]) {
            if (f & F_PATH) { r = 255; g = 70; b = 70; }
            else if (f & F_SPALL) { r = 255; g = 160; b = 40; }
            else if (f & F_MELT) { r = 255; g = 240; b = 200; }
            else if (f & F_BLAST) { r = 70; g = 200; b = 255; }
            else if (f & F_CHAR) { r = 150; g = 80; b = 30; }
            else { r = 40; g = 40; b = 60; }
            const dim = 0.35 + 0.25 * XG[orig[i]] / 255; r *= dim; g *= dim; b *= dim;
          } else { r = 6; g = 8; b = 14; }
        } else if (mode === "thermal") {
          const base = m ? ((MR[m] + MG[m] + MB[m]) / 12) | 0 : 6;
          r = g = b = base;
          if (h) { const a = Math.min(1, h / 60); r = r * (1 - a) + INR[h] * a; g = g * (1 - a) + ING[h] * a; b = b * (1 - a) + INB[h] * a; }
        } else {
          if (m) {
            const k = (0.82 + (noise[i] - 128) / 900) * (0.45 + 0.55 * hp[i] / 255);
            r = MR[m] * k; g = MG[m] * k; b = MB[m] * k;
            if (f & F_CHAR) { r *= 0.35; g *= 0.3; b *= 0.28; }
            if (f & F_CRACK) { r *= 0.72; g *= 0.72; b *= 0.72; }
            if (f & F_BRUISE) { r = r * 0.75 + 50; g *= 0.55; b *= 0.6; }
          } else if (orig[i]) {
            r = 6; g = 6; b = 9;
            if (f & F_CHAR) { r = 20; g = 14; b = 10; }
          } else { r = skyR; g = skyG; b = skyB; }
          if (m && ph) {
            const q = ph[i];
            // molten: a liquid sheen that shimmers; re-solidified melt: a darker glassy skin with glints
            if (q & 1) { const sh = ((noise[i] + flick * 3) & 31) / 31; r = r * 0.8 + 40 + 30 * sh; g = g * 0.8 + 38 + 30 * sh; b = b * 0.8 + 44 + 34 * sh; }
            else if (q & 2) { r = r * 0.7 + 10; g = g * 0.7 + 10; b = b * 0.72 + 14; if ((noise[i] & 15) === 0) { r += 50; g += 50; b += 55; } }
          }
          // incandescence starts near 450 °C (a dull red) and runs to white
          const tk = T ? T[i] : 293 + 9 * h;
          if (tk > 720) {
            const hb = Math.min(255, (tk - 293) / 9) | 0, a = Math.min(0.95, (tk - 720) / 1400);
            r += (BBR[hb] - r) * a; g += (BBG[hb] - g) * a; b += (BBB[hb] - b) * a;
          }
          if (f & F_BURN) { const fl = ((noise[i] + flick) & 63) / 63; r = 255; g = 120 + fl * 110; b = 30 + fl * 30; }
        }
        buf[i] = pack(clamp(r, 0, 255) | 0, clamp(g, 0, 255) | 0, clamp(b, 0, 255) | 0);
      }
    }
    // the temporary cavity pushes soft tissue aside and lets it swing back
    if (imp.s.p && imp.s.p.cav && imp.s.p.cav.length) warpCavity(imp, buf, t, mode, view.cavity);
    // slow, cell-sized particles go straight into the buffer
    const K = B.PK, np = imp.np;
    for (let p = 0; p < np; p++) {
      const k = imp.kind[p];
      if (k !== K.DEBRIS && k !== K.EJECTA && k !== K.SMOKE) continue;
      const x = imp.px[p] | 0, y = imp.py[p] | 0;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const m = imp.pm[p];
      if (k === K.SMOKE) { const i = y * W + x, c = buf[i]; const a = 0.5; buf[i] = pack(((c & 255) * a + 90 * (1 - a)) | 0, (((c >> 8) & 255) * a + 90 * (1 - a)) | 0, (((c >> 16) & 255) * a + 95 * (1 - a)) | 0); }
      else buf[y * W + x] = mode === "xray" ? pack(XG[m], XG[m], XG[m]) : pack(MR[m], MG[m], MB[m]);
    }
    offCtx.putImageData(img, 0, 0);
    // camera: fit the simulated grid, or a free zoom/pan (view.cam: grid-cell centre and zoom factor)
    const sc0 = Math.min(cw / W, ch / H), cam = view.cam;
    const sc = cam ? sc0 * cam.z : sc0;
    const ox = cam ? cw / 2 - cam.x * sc : (cw - W * sc) / 2, oy = cam ? ch / 2 - cam.y * sc : (ch - H * sc) / 2;
    const tx = (x) => ox + x * sc, ty = (y) => oy + y * sc;
    const s = imp.s, cs = imp.cs, p = s.p, xr = mode === "xray";
    ctx.fillStyle = "#05070b"; ctx.fillRect(0, 0, cw, ch);
    const outside = ox > 0.5 || oy > 0.5 || ox + W * sc < cw - 0.5 || oy + H * sc < ch - 0.5;
    if (outside) drawOverview(ctx, imp, tx, ty, ox, oy, sc, cw, ch, mode);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(offCanvas, ox, oy, W * sc, H * sc);
    if (outside && (W * sc < cw * 0.9 || H * sc < ch * 0.9)) {
      ctx.strokeStyle = "rgba(255,255,255,0.35)"; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
      ctx.strokeRect(ox - 0.5, oy - 0.5, W * sc + 1, H * sc + 1); ctx.setLineDash([]);
      if (W * sc > 70) { ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.font = "11px Consolas, monospace"; ctx.fillText("detailed simulation", ox + 3, oy - 4); }
    }
    ground(ctx, imp, tx, ty, ox, oy, sc, cw, ch, xr);

    ctx.save();
    // temporary cavity (soft tissue / gel)
    if (false) { // replaced by warpCavity
      ctx.fillStyle = xr ? "rgba(90,220,255,0.18)" : "rgba(10,4,6,0.55)";
      ctx.beginPath();
      for (let k = 0; k < p.cav.length; k += 4) {
        const rmax = p.cav[k + 2], tp = p.cav[k + 3], Tc = 0.002 + rmax * 0.05, age = t - tp;
        if (age <= 0 || age > Tc * 1.6) continue;
        const ph = age / Tc, rr = rmax * (ph < 1 ? Math.sin(PI * Math.min(1, ph * 1.6) / 2) * (ph < 0.62 ? 1 : 1 - (ph - 0.62) * 1.1) : 0.25 * Math.sin(PI * (ph - 1) / 0.6));
        if (rr <= 0) continue;
        const R = rr / cs * sc;
        ctx.moveTo(tx(p.cav[k]) + R, ty(p.cav[k + 1])); ctx.arc(tx(p.cav[k]), ty(p.cav[k + 1]), R, 0, 2 * PI);
      }
      ctx.fill();
    }
    // path trace (x-ray)
    if ((xr || view.trace) && p.trail.length > 3) {
      ctx.strokeStyle = xr ? "rgba(255,90,90,0.85)" : "rgba(255,210,120,0.45)"; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(tx(p.trail[0]), ty(p.trail[1]));
      for (let k = 2; k < p.trail.length; k += 2) ctx.lineTo(tx(p.trail[k]), ty(p.trail[k + 1]));
      if (p.on) ctx.lineTo(tx(p.x), ty(p.y));
      ctx.stroke(); ctx.setLineDash([]);
    }
    // blast fronts
    for (const b of s.blasts) {
      if (b.done) continue;
      ctx.strokeStyle = xr ? "rgba(80,210,255,0.8)" : "rgba(255,255,255,0.45)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(tx(b.cx), ty(b.cy), b.R / cs * sc, 0, 2 * PI); ctx.stroke();
    }
    if (s.wave && !s.wave.done) {
      const w = s.wave; ctx.strokeStyle = "rgba(255,255,255,0.5)"; ctx.lineWidth = 3;
      const L = Math.hypot(W, H);
      const ax = w.ux > 0 ? 0 : W, ay = w.uy > 0 ? 0 : H;
      const cx = ax + w.ux * w.pos, cy = ay + w.uy * w.pos;
      ctx.beginPath(); ctx.moveTo(tx(cx - w.uy * L), ty(cy + w.ux * L)); ctx.lineTo(tx(cx + w.uy * L), ty(cy - w.ux * L)); ctx.stroke();
    }
    // fast particles
    const groups = [[K.SPARK, "#ffe9a8", 1.2], [K.FIRE, "#ff8a2a", 2.2], [K.FRAG, xr ? "#ffffff" : "#ffd27a", 1.8], [K.SPALL, xr ? "#ffb050" : "#ffb060", 1.8], [K.JET, "#fff6d8", 2], [K.PELLET, xr ? "#ffffff" : "#c9c9d2", 2], [K.ERA, "#ffcf5a", 2.6], [K.PLASMA, "#bfe6ff", 2.4], [K.BLOOD, xr ? "#d0d0d0" : "#a8121e", 1.5]];
    for (const [kk, col, sz] of groups) {
      ctx.fillStyle = col; ctx.beginPath();
      let any = false;
      for (let q = 0; q < np; q++) {
        if (imp.kind[q] !== kk) continue;
        const X = tx(imp.px[q]), Y = ty(imp.py[q]);
        const z = Math.max(sz, sc * 0.9);
        ctx.rect(X - z / 2, Y - z / 2, z, z); any = true;
      }
      if (any) ctx.fill();
    }
    // HEAT jet
    if (s.jet && (s.jet.on || t - 0 < 1)) {
      const j = s.jet;
      if (j.on) {
        const g = ctx.createLinearGradient(tx(j.x0), ty(j.y0), tx(j.x), ty(j.y));
        g.addColorStop(0, "rgba(255,140,40,0.2)"); g.addColorStop(1, "rgba(255,255,230,1)");
        ctx.strokeStyle = g; ctx.lineWidth = Math.max(2, j.d / cs * sc); ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(tx(j.x0), ty(j.y0)); ctx.lineTo(tx(j.x), ty(j.y)); ctx.stroke(); ctx.lineCap = "butt";
      }
    }
    // path beyond the simulated window, and the deepest point below the surface
    if (s.cont) {
      const c = s.cont;
      ctx.strokeStyle = xr ? "rgba(255,90,90,0.9)" : "rgba(255,190,110,0.85)"; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(tx(c.x0), ty(c.y0)); ctx.lineTo(tx(c.x), ty(c.y)); ctx.stroke(); ctx.setLineDash([]);
      const X = tx(c.x), Y = ty(c.y);
      ctx.fillStyle = c.stop ? "#ff6b6b" : "#ffd27a";
      if (c.stop) { ctx.beginPath(); ctx.arc(X, Y, 4, 0, 2 * PI); ctx.fill(); }
      else { const a = Math.atan2(c.y - c.y0, c.x - c.x0); ctx.beginPath(); ctx.moveTo(X + Math.cos(a) * 8, Y + Math.sin(a) * 8); ctx.lineTo(X + Math.cos(a + 2.5) * 7, Y + Math.sin(a + 2.5) * 7); ctx.lineTo(X + Math.cos(a - 2.5) * 7, Y + Math.sin(a - 2.5) * 7); ctx.fill(); }
      ctx.font = "11px Consolas, monospace"; ctx.fillText(c.stop ? "stopped" : "flies on " + B.fmtSpeed(c.v), X + 8, Y - 6);
    }
    if (s.deep > 0.005 && s.deepAt) depthRuler(ctx, imp, tx, ty, xr);
    // projectile
    if (p.on || p.stopped) drawProjectile(ctx, imp.sc.round, tx(p.x), ty(p.y), Math.atan2(p.dy, p.dx) + p.yaw, p.L / cs * sc, p.d / cs * sc, p.v, xr, s.t, p);
    // flash
    if (s.flash > 0.02) {
      const R = Math.max(30, Math.min(cw, ch) * 0.25) * s.flash;
      const g = ctx.createRadialGradient(tx(s.flashX), ty(s.flashY), 0, tx(s.flashX), ty(s.flashY), R);
      g.addColorStop(0, `rgba(255,250,230,${0.85 * s.flash})`); g.addColorStop(1, "rgba(255,180,80,0)");
      ctx.fillStyle = g; ctx.fillRect(tx(s.flashX) - R, ty(s.flashY) - R, 2 * R, 2 * R);
    }
    ctx.restore();
    // scale bar
    scaleBar(ctx, Math.max(ox, 0) + 14, Math.min(oy + H * sc, ch) - 16, sc / cs, xr ? "#9fe6ff" : "#e8ebf2");
    return { sc, ox, oy };
  };

  // The whole structure and the ground around the simulated window, drawn from its geometry
  function drawOverview(ctx, imp, tx, ty, ox, oy, sc, cw, ch, mode) {
    const g = imp.geo, pre = imp.layerEnd, lm = imp.lmat, cs = imp.cs;
    const [dC, lC] = imp.toDL((cw / 2 - ox) / sc, (ch / 2 - oy) / sc);
    const R = Math.hypot(cw, ch) / sc * cs; // metres from the view centre to beyond the corners
    const dLo = dC - R, dHi = dC + R, lLo = lC - R, lHi = lC + R;
    const col = (m) => {
      if (mode === "xray") { const v = (XG[m] * 0.7) | 0; return `rgb(${v},${v},${v})`; }
      if (mode === "thermal") { const v = ((MR[m] + MG[m] + MB[m]) / 12) | 0; return `rgb(${v},${v},${v})`; }
      return `rgb(${(MR[m] * 0.78) | 0},${(MG[m] * 0.78) | 0},${(MB[m] * 0.78) | 0})`;
    };
    const P = (d, l) => { const q = imp.toGrid(d, l); return [tx(q[0]), ty(q[1])]; };
    const box = (m, d0, d1, l0, l1) => {
      d0 = Math.max(d0, dLo); d1 = Math.min(d1, dHi); l0 = Math.max(l0, lLo); l1 = Math.min(l1, lHi);
      if (!m || d1 <= d0 || l1 <= l0) return;
      const a = P(d0, l0), b = P(d1, l0), c = P(d1, l1), e = P(d0, l1);
      ctx.fillStyle = col(m); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(e[0], e[1]); ctx.closePath(); ctx.fill();
    };
    if (g.lg != null) box(g.gmat, dLo, dHi, lLo, g.lg);
    if (g.clip && g.gs != null) { box(g.gmat, g.gs, dHi, lLo, g.clip[0]); box(g.gmat, g.gs, dHi, g.clip[1], lHi); }
    const la = g.clip ? g.clip[0] : lLo, lb = g.clip ? g.clip[1] : lHi;
    for (let k = 0; k < lm.length; k++) box(lm[k], pre[k], Math.min(pre[k + 1], 1e7), la, lb);
    for (const o of imp.objs) {
      if (o.s === "r") box(o.m, o.d0, o.d1, o.l0, o.l1);
      else if (o.s === "p") continue;
      else if (o.s === "k") { const a = P(o.d0, o.l0), b = P(o.d1, o.l1); ctx.strokeStyle = col(o.m); ctx.lineWidth = Math.max(1, 2 * o.r / cs * sc); ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
      else if (o.s === "e") { const c = P(o.dc, o.lc), a = P(o.dc + o.ad * o.ra, o.lc + o.al * o.ra); ctx.fillStyle = col(o.m); ctx.beginPath(); ctx.ellipse(c[0], c[1], Math.max(0.5, o.ra / cs * sc), Math.max(0.5, o.rb / cs * sc), Math.atan2(a[1] - c[1], a[0] - c[0]), 0, 2 * PI); ctx.fill(); }
      else { const c = P(o.dc, o.lc); ctx.fillStyle = col(o.m); ctx.beginPath(); ctx.arc(c[0], c[1], Math.max(0.5, o.r / cs * sc), 0, 2 * PI); ctx.fill(); }
    }
  }

  // Ground surface line
  function ground(ctx, imp, tx, ty, ox, oy, sc, cw, ch, xr) {
    const g = imp.geo;
    if (g.lg == null && g.gs == null) return;
    const [dC, lC] = imp.toDL((cw / 2 - ox) / sc, (ch / 2 - oy) / sc), R = Math.hypot(cw, ch) / sc * imp.cs;
    const a = g.lg != null ? imp.toGrid(dC - R, g.lg) : imp.toGrid(g.gs, lC - R), b = g.lg != null ? imp.toGrid(dC + R, g.lg) : imp.toGrid(g.gs, lC + R);
    ctx.strokeStyle = xr ? "rgba(160,230,255,0.35)" : "rgba(140,200,120,0.45)"; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(tx(a[0]), ty(a[1])); ctx.lineTo(tx(b[0]), ty(b[1])); ctx.stroke(); ctx.setLineDash([]);
  }

  // Ruler from the ground surface down to the deepest point reached
  function depthRuler(ctx, imp, tx, ty, xr) {
    const s = imp.s, g = imp.geo, [gx, gy] = s.deepAt, [d, l] = imp.toDL(gx, gy);
    const foot = g.lg != null ? imp.toGrid(d, g.lg) : imp.toGrid(g.gs, l);
    const X0 = tx(foot[0]), Y0 = ty(foot[1]), X1 = tx(gx), Y1 = ty(gy), len = Math.hypot(X1 - X0, Y1 - Y0);
    if (len < 4) return;
    const ux = (X1 - X0) / len, uy = (Y1 - Y0) / len, off = 14;
    const ax = X0 - uy * off, ay = Y0 + ux * off, bx = X1 - uy * off, by = Y1 + ux * off;
    ctx.strokeStyle = xr ? "#9fe6ff" : "#ffd27a"; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
    ctx.moveTo(ax - uy * 5, ay + ux * 5); ctx.lineTo(ax + uy * 5, ay - ux * 5); ctx.moveTo(bx - uy * 5, by + ux * 5); ctx.lineTo(bx + uy * 5, by - ux * 5);
    ctx.stroke();
    ctx.font = "12px Consolas, monospace";
    ctx.fillText(B.fmtLen(s.deep) + " below the surface", (ax + bx) / 2 - uy * 8 + 4, (ay + by) / 2 + ux * 8);
  }

  function drawProjectile(ctx, r, x, y, ang, Lp, dp, v, xr, t, st) {
    const small = Lp < 7;
    const L = Math.max(Lp, 7), d = Math.max(dp, small ? 3 : 2);
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    if (v > 1500 || r.tr) {
      const g = ctx.createLinearGradient(-L * 4, 0, 0, 0);
      g.addColorStop(0, "rgba(255,120,40,0)"); g.addColorStop(1, r.tr ? "rgba(255,80,60,0.9)" : "rgba(255,200,120,0.5)");
      ctx.fillStyle = g; ctx.fillRect(-L * 4, -d * 0.35, L * 4, d * 0.7);
    }
    ctx.fillStyle = xr ? "#ffffff" : r.cls === "rod" ? "#8d9690" : r.cls === "shell" || r.cls === "jet" ? "#7d8460" : r.cls === "ap" ? "#3a3a3e" : r.cls === "sphere" ? "#9a9aa2" : r.cls === "rock" ? "#7a6a5a" : "#c8874a";
    if (st && !xr) ctx.fillStyle = B.hotColor(st.Tk, ctx.fillStyle);
    ctx.beginPath();
    if (st && r.cls !== "sphere" && r.cls !== "rod" && st.dv > st.dc0 * 1.08) { // mushroomed nose
      const dc = Math.max(2, d * st.dc0 / st.d), cap = Math.min(L * 0.45, d * 0.5);
      ctx.rect(-L, -dc / 2, L - cap * 0.5, dc); ctx.ellipse(-cap * 0.5, 0, cap * 0.5, d * st.dv / st.d / 2, 0, 0, 2 * PI);
    } else if (r.cls === "sphere" || r.cls === "rock") ctx.arc(-d / 2, 0, d / 2, 0, 2 * PI);
    else if (r.cls === "rod") {
      ctx.rect(-L, -d / 2, L * 0.97, d); ctx.moveTo(0, 0); ctx.lineTo(-L * 0.06, -d / 2); ctx.lineTo(-L * 0.06, d / 2);
      ctx.moveTo(-L, -d * 2.2); ctx.lineTo(-L * 0.88, -d / 2); ctx.lineTo(-L, -d / 2); ctx.moveTo(-L, d * 2.2); ctx.lineTo(-L * 0.88, d / 2); ctx.lineTo(-L, d / 2);
    } else {
      ctx.moveTo(-L, -d / 2); ctx.lineTo(-L * 0.42, -d / 2); ctx.quadraticCurveTo(-L * 0.08, -d / 2, 0, 0); ctx.quadraticCurveTo(-L * 0.08, d / 2, -L * 0.42, d / 2); ctx.lineTo(-L, d / 2); ctx.closePath();
    }
    ctx.fill();
    if (small) { ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 1; ctx.stroke(); }
    ctx.restore();
  }
  B.drawProjectile = drawProjectile;

  // Before/after sketch of the projectile as inline SVG (dim outline: as fired; filled: now)
  B.projSketch = function (imp) {
    const p = imp.s.p, r = imp.sc.round, k = B.PROJ[p.pk];
    const Wd = 300, Hd = 64, pad = 8;
    const sc = Math.min((Wd / 2 - 2 * pad) / Math.max(p.L0, p.d0), (Hd - 2 * pad) / Math.max(p.d0 * 2.2, p.d, (k.head || 1) * p.d0));
    const shape = (x1, L, d, dc, kind, fill, stroke, dash) => {
      const y = Hd / 2, x0 = x1 - L * sc, h = d * sc / 2, hc = dc * sc / 2;
      const st = `fill="${fill}" stroke="${stroke}" stroke-width="1"${dash ? ' stroke-dasharray="3 2"' : ""}`;
      if (kind === "sphere") return `<ellipse cx="${x1 - Math.min(L, d) * sc / 2}" cy="${y}" rx="${Math.max(1, Math.min(L, d) * sc / 2)}" ry="${Math.max(1, h)}" ${st}/>`;
      if (kind === "rod") {
        const fin = Math.min(L, p.L0 * 0.12) * sc, head = Math.min(L * sc * 0.15, h * 1.4);
        return `<path d="M${x0},${y - hc}H${x1 - head}L${x1},${y - h}V${y + h}L${x1 - head},${y + hc}H${x0}Z M${x0},${y - hc * 3.2}L${x0 + fin},${y - hc}H${x0}Z M${x0},${y + hc * 3.2}L${x0 + fin},${y + hc}H${x0}Z" ${st}/>`;
      }
      if (kind === "mush") { const cap = Math.max(2, Math.min(L * sc * 0.45, h)); return `<path d="M${x0},${y - hc}H${x1 - cap}Q${x1 - cap},${y - h} ${x1 - cap * 0.3},${y - h}Q${x1},${y - h} ${x1},${y}Q${x1},${y + h} ${x1 - cap * 0.3},${y + h}Q${x1 - cap},${y + h} ${x1 - cap},${y + hc}H${x0}Z" ${st}/>`; }
      return `<path d="M${x0},${y - h}H${x1 - L * sc * 0.45}Q${x1 - L * sc * 0.08},${y - h} ${x1},${y}Q${x1 - L * sc * 0.08},${y + h} ${x1 - L * sc * 0.45},${y + h}H${x0}Z" ${st}/>`;
    };
    const kindOf = (now) => r.cls === "sphere" || r.cls === "rock" ? "sphere" : r.cls === "rod" ? "rod" : now && p.dv > p.dc0 * 1.08 ? "mush" : "bullet";
    let out = shape(Wd / 2 - pad, p.L0, p.d0, p.d0, kindOf(false), "none", "rgba(255,255,255,0.35)", true);
    const x1 = Wd - pad, col = B.hotColor(p.Tk, k.col);
    const gone = p.phase === "vap" || p.det || imp.s.mode === "wave" || imp.s.mode === "nuke" || imp.s.mode === "prox";
    if (gone) {
      for (let j = 0; j < 40; j++) { const a = j * 2.4, rr = 4 + (j * 7) % 22; out += `<circle cx="${x1 - 40 + Math.cos(a) * rr}" cy="${Hd / 2 + Math.sin(a) * rr * 0.8}" r="${1 + (j % 3) * 0.6}" fill="${B.hotColor(Math.min(p.Tk, 4000), "#bfe6ff")}" opacity="0.8"/>`; }
    } else if (p.mass > 0) {
      out += shape(x1, Math.max(p.L, p.d * 0.2), p.dv, Math.min(p.dc0, p.dv), kindOf(true), col, "rgba(0,0,0,0.5)", false);
    }
    if (p.nfr > 0 && !gone) {
      const n = Math.min(18, p.nfr);
      for (let j = 0; j < n; j++) { const a = j * 2.4 + 0.5, rr = 6 + (j * 5) % 16; out += `<rect x="${x1 - p.L * sc - 10 + Math.cos(a) * rr}" y="${Hd / 2 + Math.sin(a) * rr}" width="2.2" height="1.6" fill="${p.strip && j % 2 ? "#c8874a" : col}" opacity="0.75"/>`; }
    }
    return `<svg class="bx-sketch" viewBox="0 0 ${Wd} ${Hd}" width="100%" height="${Hd}"><text x="${pad}" y="11" font-size="9" fill="rgba(255,255,255,0.5)">as fired</text><text x="${Wd / 2 + pad}" y="11" font-size="9" fill="rgba(255,255,255,0.5)">now</text>${out}</svg>`;
  };

  function nice(x) { const e = Math.pow(10, Math.floor(Math.log10(x))); const f = x / e; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * e; }
  function scaleBar(ctx, x, y, pxPerM, col) {
    const len = nice(120 / pxPerM), px = len * pxPerM;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x, y); ctx.lineTo(x + px, y); ctx.lineTo(x + px, y - 5); ctx.stroke();
    ctx.font = "12px Consolas, monospace"; ctx.fillText(B.fmtLen(len), x + 4, y - 7);
  }
  B.scaleBar = scaleBar;

  // ---------------------------------------------------------------------------
  // Flight view
  // ---------------------------------------------------------------------------
  let stars = null;
  B.drawFlight = function (ctx, cw, ch, fl, cam, t, o) {
    const R0 = fl.R0, Rp = o.planet.R, k = cam.k; // px per metre
    const X = (x) => cw / 2 + (x - cam.x) * k, Y = (y) => ch / 2 - (y - cam.y) * k;
    const spanM = cw / k;
    // sky
    const space = spanM > 400e3 || cam.y - ch / 2 / k > 80e3;
    if (space) {
      ctx.fillStyle = "#020308"; ctx.fillRect(0, 0, cw, ch);
      if (!stars) { stars = []; for (let q = 0; q < 300; q++) stars.push([Math.random(), Math.random(), Math.random()]); }
      ctx.fillStyle = "#cfd8ff"; for (const s of stars) ctx.fillRect(s[0] * cw, s[1] * ch, s[2] < 0.9 ? 1 : 2, s[2] < 0.9 ? 1 : 2);
    } else {
      const top = cam.y + ch / 2 / k, bot = cam.y - ch / 2 / k;
      const g = ctx.createLinearGradient(0, 0, 0, ch);
      const skyAt = (h) => { const f = clamp(h / 60000, 0, 1); return `rgb(${(70 - 64 * f) | 0},${(120 - 112 * f) | 0},${(185 - 168 * f) | 0})`; };
      g.addColorStop(0, o.planet.atm === "none" ? "#020308" : skyAt(top)); g.addColorStop(1, o.planet.atm === "none" ? "#05060c" : skyAt(Math.max(0, bot)));
      ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    }
    // planet: polygon of the visible arc (precise even when the radius is millions of pixels)
    const ground = o.planet.atm === "none" ? "#6d6d72" : o.planet === B.PLANETS.mars ? "#8a4b2c" : o.planet === B.PLANETS.venus ? "#9a7a3a" : o.planet === B.PLANETS.titan ? "#7a6430" : "#3e5a32";
    const cx = 0, cyw = -R0;
    if (Rp * k < 3e5) {
      if (o.planet.atm !== "none") { const g = ctx.createRadialGradient(X(cx), Y(cyw), Rp * k * 0.98, X(cx), Y(cyw), (Rp + 120e3) * k); g.addColorStop(0, "rgba(120,180,255,0.45)"); g.addColorStop(1, "rgba(120,180,255,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(X(cx), Y(cyw), (Rp + 120e3) * k, 0, 2 * PI); ctx.fill(); }
      ctx.fillStyle = ground; ctx.beginPath(); ctx.arc(X(cx), Y(cyw), Rp * k, 0, 2 * PI); ctx.fill();
      if (o.planet === B.PLANETS.earth) { ctx.fillStyle = "rgba(40,90,160,0.55)"; ctx.beginPath(); ctx.arc(X(cx), Y(cyw), Rp * k, PI * 0.05, PI * 0.7); ctx.lineTo(X(cx), Y(cyw)); ctx.fill(); }
    } else {
      const x0 = cam.x - cw / 2 / k, x1 = cam.x + cw / 2 / k;
      const p0 = Math.asin(clamp(x0 / R0, -1, 1)), p1 = Math.asin(clamp(x1 / R0, -1, 1));
      ctx.fillStyle = ground; ctx.beginPath();
      const n = 120;
      for (let q = 0; q <= n; q++) {
        const ph = p0 + (p1 - p0) * q / n;
        const gx = R0 * Math.sin(ph), gy = -2 * R0 * Math.sin(ph / 2) ** 2;
        if (q === 0) ctx.moveTo(X(gx), Y(gy)); else ctx.lineTo(X(gx), Y(gy));
      }
      ctx.lineTo(cw + 10, ch + 10); ctx.lineTo(-10, ch + 10); ctx.closePath(); ctx.fill();
      // altitude bands, for long shots through the atmosphere
      if (o.planet.atm !== "none" && spanM > 20e3) {
        ctx.strokeStyle = "rgba(255,255,255,0.07)"; ctx.fillStyle = "rgba(255,255,255,0.35)"; ctx.font = "11px Consolas, monospace";
        for (const h of [10e3, 20e3, 50e3, 100e3]) {
          if (Y(h) < 0 || Y(h) > ch) continue;
          ctx.beginPath(); ctx.moveTo(0, Y(h)); ctx.lineTo(cw, Y(h)); ctx.stroke();
          ctx.fillText(h === 100e3 ? "100 km (edge of space)" : B.fmtLen(h), 8, Y(h) - 4);
        }
      }
    }
    const tr = fl.track;
    if (!tr) return;
    // target
    if (o.target && o.target.kind !== "area" && o.launch === "gun") {
      const D = o.target.D, ph = D / R0, gx = R0 * Math.sin(ph), gy = -2 * R0 * Math.sin(ph / 2) ** 2 + (o.target.dz || 0);
      const hpx = Math.max(o.target.h * k, 6), wpx = Math.max(Math.min(o.target.len, 30) * k, 6);
      ctx.fillStyle = "#ff6b6b"; ctx.globalAlpha = 0.85;
      ctx.fillRect(X(gx), Y(gy) - (o.target.kind === "top" ? 3 : hpx), o.target.kind === "top" ? wpx : Math.max(wpx * 0.4, 4), o.target.kind === "top" ? 6 : hpx);
      ctx.globalAlpha = 1;
      if (hpx < 12) { ctx.strokeStyle = "#ff6b6b"; ctx.beginPath(); ctx.arc(X(gx), Y(gy), 9, 0, 2 * PI); ctx.stroke(); }
    }
    // trajectory: full path faint, flown part bright
    const n = tr.n, stride = Math.max(1, Math.ceil(n / 5000));
    let cut = idxAt(tr, t);
    ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.setLineDash([5, 5]);
    ctx.beginPath();
    for (let q = 0; q < n; q += stride) { const xx = X(tr.x[q]), yy = Y(tr.y[q]); if (q === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy); }
    ctx.lineTo(X(tr.x[n - 1]), Y(tr.y[n - 1]));
    ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = o.accent; ctx.lineWidth = 2; ctx.beginPath();
    for (let q = 0; q <= cut; q += stride) { const xx = X(tr.x[q]), yy = Y(tr.y[q]); if (q === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy); }
    const pos = posAt(tr, t);
    ctx.lineTo(X(pos.x), Y(pos.y)); ctx.stroke();
    // gun
    ctx.save(); ctx.translate(X(0), Y(o.muzzle || 0));
    if (o.launch === "gun") { ctx.rotate(-o.elev); ctx.fillStyle = "#cfd5e6"; ctx.fillRect(-4, -2.5, 22, 5); }
    ctx.restore();
    // apex
    if (fl.apexAlt > 1 && o.launch === "gun") {
      const q = apexIdx(tr);
      ctx.fillStyle = "rgba(255,255,255,0.6)"; ctx.font = "11px Consolas, monospace";
      ctx.beginPath(); ctx.arc(X(tr.x[q]), Y(tr.y[q]), 2.5, 0, 2 * PI); ctx.fill();
      ctx.fillText("apex " + B.fmtLen(fl.apexAlt), X(tr.x[q]) + 6, Y(tr.y[q]) - 6);
    }
    // impact marker
    const h = fl.hit;
    if (t >= h.t) {
      ctx.strokeStyle = "#ffcf6b"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(h.x), Y(h.y), 10, 0, 2 * PI); ctx.stroke();
      if (h.type === "air") { ctx.fillStyle = "rgba(255,200,120,0.5)"; ctx.beginPath(); ctx.arc(X(h.x), Y(h.y), 22, 0, 2 * PI); ctx.fill(); }
    }
    // where the round starts to melt
    if (fl.meltStart) {
      const ms = fl.meltStart;
      ctx.strokeStyle = "#ff9b4a"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(X(ms.x), Y(ms.y), 4.5, 0, 2 * PI); ctx.stroke();
      ctx.fillStyle = "#ffb27a"; ctx.font = "11px Consolas, monospace";
      ctx.fillText("starts melting", X(ms.x) + 7, Y(ms.y) + 15);
    }
    // projectile with glow, coloured by how hot it is
    const hot = B.hotColor(pos.T, o.accent);
    ctx.fillStyle = hot; ctx.shadowColor = hot; ctx.shadowBlur = pos.T > 750 ? 18 : 12;
    ctx.beginPath(); ctx.arc(X(pos.x), Y(pos.y), 3.5, 0, 2 * PI); ctx.fill(); ctx.shadowBlur = 0;
    // ground scale bar
    scaleBar(ctx, 16, ch - 18, k, "#e8ebf2");
    return pos;
  };

  function idxAt(tr, t) {
    let lo = 0, hi = tr.n - 1;
    if (t >= tr.t[hi]) return hi;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tr.t[m] <= t) lo = m; else hi = m; }
    return lo;
  }
  function posAt(tr, t) {
    const i = idxAt(tr, t), j = Math.min(i + 1, tr.n - 1);
    const f = j === i ? 0 : clamp((t - tr.t[i]) / (tr.t[j] - tr.t[i]), 0, 1);
    const L = (a) => a[i] + (a[j] - a[i]) * f;
    return { x: L(tr.x), y: L(tr.y), z: L(tr.z), v: L(tr.v), alt: L(tr.alt), mach: L(tr.mach), m: L(tr.m), s: L(tr.s), T: L(tr.T), i, t: Math.min(t, tr.t[tr.n - 1]) };
  }
  function apexIdx(tr) { let b = 0; for (let q = 1; q < tr.n; q++) if (tr.alt[q] > tr.alt[b]) b = q; return b; }
  B.posAt = posAt;

  // camera fit for a track
  B.fitCamera = function (fl, cw, ch, o) {
    const tr = fl.track;
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    for (let q = 0; q < tr.n; q++) { const x = tr.x[q], y = tr.y[q]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (o.target && o.launch === "gun" && o.target.kind !== "area") { x1 = Math.max(x1, o.target.D + 2); y1 = Math.max(y1, (o.target.dz || 0) + o.target.h); }
    const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 0.5);
    const k = Math.min(cw * 0.86 / w, ch * 0.7 / h);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + (o.launch === "gun" ? h * 0.05 : 0), k };
  };

  // ---------------------------------------------------------------------------
  // Bullet cam: the round in its own frame, with shock cone and heating
  // ---------------------------------------------------------------------------
  B.drawCam = function (ctx, w, h, r, st, t) {
    ctx.fillStyle = "#070a10"; ctx.fillRect(0, 0, w, h);
    const cx = w * 0.58, cy = h / 2;
    const v = st.v, M = st.mach || 0;
    // air streaks, speed in px/s grows with log speed
    ctx.strokeStyle = "rgba(160,190,255,0.18)"; ctx.lineWidth = 1;
    const sp = (Math.log10(Math.max(v, 1)) * 140) * (st.rho > 1e-6 ? 1 : 0.15);
    for (let q = 0; q < 26; q++) {
      const yy = ((q * 37.7) % h), xx = w - (((t * sp + q * 97.1) % (w + 80)));
      ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx + 30, yy); ctx.stroke();
    }
    const L = Math.min(w * 0.42, 150), aspect = Math.max(1, Math.min(8, (r.L || r.d * 3) / r.d));
    const d = r.cls === "sphere" || r.cls === "rock" ? L * 0.42 : Math.max(6, L / aspect);
    const Ld = r.cls === "sphere" || r.cls === "rock" ? d : L;
    // stagnation heating
    const Tst = st.T * (1 + 0.2 * M * M);
    if (st.rho > 1e-7 && M > 1) {
      const glow = clamp((Tst - 600) / 4000, 0, 1);
      if (glow > 0) {
        const g = ctx.createRadialGradient(cx + 2, cy, 0, cx + 2, cy, d * (1.2 + glow * 2));
        g.addColorStop(0, `rgba(255,${(220 - glow * 80) | 0},${(160 - glow * 120) | 0},${0.6 * glow + 0.2})`); g.addColorStop(1, "rgba(255,120,40,0)");
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      // Mach cone: half-angle asin(1/M)
      const mu = Math.asin(1 / M);
      ctx.strokeStyle = "rgba(200,225,255,0.6)"; ctx.lineWidth = 1.5;
      const len = w;
      ctx.beginPath(); ctx.moveTo(cx + 2, cy); ctx.lineTo(cx + 2 - len * Math.cos(mu), cy - len * Math.sin(mu));
      ctx.moveTo(cx + 2, cy); ctx.lineTo(cx + 2 - len * Math.cos(mu), cy + len * Math.sin(mu)); ctx.stroke();
      ctx.fillStyle = "rgba(200,225,255,0.7)"; ctx.font = "11px Consolas, monospace";
      ctx.fillText(`shock ${Math.round(mu * 180 / PI)}°`, 8, h - 8);
    }
    // the projectile: break-up widens it
    const spreadK = Math.max(1, st.spread || 1);
    ctx.save(); ctx.translate(cx, cy);
    if (spreadK > 1.05) ctx.scale(1 / Math.sqrt(spreadK), Math.min(spreadK, 4));
    if (st.gam > 1.01) ctx.scale(1 / st.gam, 1);
    drawProjectile(ctx, r, 0, 0, 0, Ld, d, 0, false, t);
    ctx.restore();
    if (r.twist && st.v > 0 && st.rho > 0) {
      ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.font = "11px Consolas, monospace";
      ctx.fillText(`${Math.round(st.v0 / r.twist * 60).toLocaleString()} rpm`, 8, 16);
    }
  };

  // ---------------------------------------------------------------------------
  // Charts: speed and height along the shot
  // ---------------------------------------------------------------------------
  B.drawChart = function (ctx, w, h, fl, t, accent, useTime) {
    ctx.fillStyle = "#0b0e15"; ctx.fillRect(0, 0, w, h);
    const tr = fl.track; if (!tr || tr.n < 2) return;
    const n = tr.n, X = useTime ? tr.t : tr.s;
    const xmax = Math.max(X[n - 1], 1e-9), vmax = Math.max(...sample(tr.v, n)), amin = Math.min(0, ...sample(tr.alt, n)), amax = Math.max(...sample(tr.alt, n), amin + 1);
    const zmax = Math.max(1e-6, ...sample(tr.z, n).map(Math.abs));
    const pl = 46, pr = 46, pt = 10, pb = 20, cw = w - pl - pr, chh = h - pt - pb;
    const px = (x) => pl + x / xmax * cw;
    ctx.strokeStyle = "#262c3d"; ctx.lineWidth = 1; ctx.strokeRect(pl, pt, cw, chh);
    const stride = Math.max(1, Math.ceil(n / 1500));
    const line = (arr, lo, hi, col, dash) => {
      ctx.strokeStyle = col; ctx.setLineDash(dash || []); ctx.lineWidth = 1.5; ctx.beginPath();
      for (let q = 0; q < n; q += stride) { const yy = pt + chh - (arr[q] - lo) / (hi - lo) * chh; if (q === 0) ctx.moveTo(px(X[q]), yy); else ctx.lineTo(px(X[q]), yy); }
      ctx.stroke(); ctx.setLineDash([]);
    };
    line(tr.v, 0, vmax * 1.05, accent);
    line(tr.alt, amin, amax * 1.08, "#6be3a5");
    if (zmax > 0.005) line(tr.z, -zmax * 1.1, zmax * 1.1, "#ff9f5a", [3, 3]);
    ctx.font = "10.5px Consolas, monospace";
    ctx.fillStyle = accent; ctx.fillText(B.fmtSpeed(vmax), 2, pt + 9); ctx.fillText("speed", 2, pt + 21);
    ctx.fillStyle = "#6be3a5"; ctx.textAlign = "right"; ctx.fillText(B.fmtLen(amax), w - 2, pt + 9); ctx.fillText("height", w - 2, pt + 21);
    if (zmax > 0.005) { ctx.fillStyle = "#ff9f5a"; ctx.fillText("drift ±" + B.fmtLen(zmax), w - 2, h - 26); }
    ctx.textAlign = "left"; ctx.fillStyle = "#8a93a8";
    ctx.fillText(useTime ? "time →  " + B.fmtTime(xmax) : "downrange →  " + B.fmtLen(xmax), pl + 4, h - 6);
    const pos = B.posAt(tr, t), xx = px(useTime ? Math.min(t, xmax) : pos.s);
    ctx.strokeStyle = "rgba(255,255,255,0.6)"; ctx.beginPath(); ctx.moveTo(xx, pt); ctx.lineTo(xx, pt + chh); ctx.stroke();
  };
  function sample(a, n) { const out = [], st = Math.max(1, Math.ceil(n / 600)); for (let q = 0; q < n; q += st) out.push(a[q]); out.push(a[n - 1]); return out; }

  // ---------------------------------------------------------------------------
  // Aftermath: map rings, or the whole planet for world-ending energies
  // ---------------------------------------------------------------------------
  B.drawAftermath = function (ctx, w, h, fx, o, t) {
    ctx.fillStyle = "#06080d"; ctx.fillRect(0, 0, w, h);
    if (!fx) return;
    const P = o.planet;
    const maxR = fx.rings.length ? fx.rings[fx.rings.length - 1].r : 1;
    const grow = clamp(t / 2.2, 0, 1), ease = 1 - Math.pow(1 - grow, 3);
    if (fx.tier >= 3 || maxR > P.R * 0.25) return drawGlobe(ctx, w, h, fx, o, t, ease);
    const R = Math.min(w, h) * 0.44, k = R / (maxR * 1.05);
    const cx = w / 2, cy = h / 2;
    // terrain: a grid of blocks with a scale label
    const gridM = nice(maxR / 4);
    ctx.strokeStyle = "rgba(255,255,255,0.05)"; ctx.lineWidth = 1;
    const gp = gridM * k;
    for (let x = cx % gp; x < w; x += gp) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = cy % gp; y < h; y += gp) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    // rings, biggest first
    for (let q = fx.rings.length - 1; q >= 0; q--) {
      const rg = fx.rings[q], rr = rg.r * k * ease;
      ctx.fillStyle = rg.col + "26"; ctx.strokeStyle = rg.col; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(rr, 1.5), 0, 2 * PI); ctx.fill(); ctx.stroke();
    }
    ctx.font = "12px Segoe UI, sans-serif"; ctx.textAlign = "left";
    let ly = 18;
    for (const rg of fx.rings) {
      const rr = rg.r * k * ease, a = -PI / 4 + 0.32 * (fx.rings.indexOf(rg) % 4);
      const lx = cx + Math.cos(a) * rr, lyy = cy + Math.sin(a) * rr;
      ctx.strokeStyle = rg.col; ctx.beginPath(); ctx.moveTo(lx, lyy); ctx.lineTo(w - 200, ly); ctx.stroke();
      ctx.fillStyle = rg.col; ctx.fillText(`${rg.label}: ${B.fmtLen(rg.r)}`, w - 196, ly + 4);
      ly += 18;
    }
    // where the target was
    if (o.missDist > 0) {
      const mx = cx + Math.min(o.missDist * k, w), my = cy;
      ctx.fillStyle = "#ff6b6b"; ctx.fillRect(mx - 4, my - 4, 8, 8); ctx.fillText("target", mx + 7, my + 4);
    }
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, 2 * PI); ctx.fill();
    scaleBar(ctx, 16, h - 18, k, "#e8ebf2");
    ctx.fillStyle = "#8a93a8"; ctx.fillText(`grid: ${B.fmtLen(gridM)}`, 16, h - 34);
  };

  function drawGlobe(ctx, w, h, fx, o, t, ease) {
    const P = o.planet, R = Math.min(w, h) * 0.36, cx = w / 2, cy = h / 2;
    const shatter = fx.shatter, tier = fx.tier;
    // stars
    if (!stars) { stars = []; for (let q = 0; q < 300; q++) stars.push([Math.random(), Math.random(), Math.random()]); }
    ctx.fillStyle = "#cfd8ff"; for (const s of stars) ctx.fillRect(s[0] * w, s[1] * h, 1, 1);
    if (shatter) {
      // expanding rubble, faster the more the energy exceeds the binding energy
      const vs = Math.min(1, Math.sqrt(Math.min(shatter, 1e6) - 1 + 0.05) / 4);
      const tt = clamp(t / 6, 0, 1);
      const rnd = mulberry(7);
      for (let q = 0; q < 900; q++) {
        const a = rnd() * 2 * PI, rr = Math.sqrt(rnd()) * R, sp = 0.3 + rnd();
        const out = rr + tt * R * 3.5 * sp * vs * (0.3 + rr / R);
        const x = cx + Math.cos(a) * out, y = cy + Math.sin(a) * out;
        const hot = clamp(1 - tt * 0.6 - rr / R * 0.3, 0, 1);
        ctx.fillStyle = `rgb(${(120 + 135 * hot) | 0},${(60 + 120 * hot * hot) | 0},${(40 + 40 * hot) | 0})`;
        const s = 1 + rnd() * 4 * (1 - tt * 0.5);
        ctx.fillRect(x, y, s, s);
      }
      if (t < 0.6) { ctx.fillStyle = `rgba(255,255,255,${1 - t / 0.6})`; ctx.fillRect(0, 0, w, h); }
      ctx.fillStyle = "#ffcf6b"; ctx.font = "14px Segoe UI, sans-serif"; ctx.textAlign = "center";
      ctx.fillText(`${B.sig(shatter)}x ${P.name}'s binding energy`, cx, h - 20); ctx.textAlign = "left";
      return;
    }
    const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
    const base = tier >= 5 ? ["#ffb35a", "#8a1e05"] : tier >= 4 ? ["#c9a27a", "#3a2a22"] : P === B.PLANETS.earth ? ["#5a8fd6", "#0c1f3d"] : ["#b0a08a", "#2a241e"];
    g.addColorStop(0, base[0]); g.addColorStop(1, base[1]);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * PI); ctx.fill();
    if (P.atm !== "none" && tier < 4) { ctx.strokeStyle = "rgba(140,190,255,0.4)"; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(cx, cy, R + 3, 0, 2 * PI); ctx.stroke(); }
    // effect rings projected orthographically around the impact (facing us)
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * PI); ctx.clip();
    for (let q = fx.rings.length - 1; q >= 0; q--) {
      const rg = fx.rings[q], ang = Math.min(PI / 2, rg.r / P.R) * ease;
      ctx.fillStyle = rg.col + "38"; ctx.strokeStyle = rg.col; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(R * Math.sin(ang), 1.5), 0, 2 * PI); ctx.fill(); ctx.stroke();
    }
    if (tier >= 3) { ctx.fillStyle = `rgba(255,90,30,${0.25 * ease})`; ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R); }
    ctx.restore();
    if (tier >= 4) { ctx.strokeStyle = `rgba(255,220,180,${0.4 * ease})`; ctx.lineWidth = 14; ctx.beginPath(); ctx.arc(cx, cy, R + 10, 0, 2 * PI); ctx.stroke(); }
    ctx.font = "12px Segoe UI, sans-serif"; ctx.fillStyle = "#e8ebf2";
    let ly = 20;
    for (const rg of fx.rings) { ctx.fillStyle = rg.col; ctx.fillText(`${rg.label}: ${B.fmtLen(rg.r)}`, 14, ly); ly += 17; }
  }
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
})(window.BAL);
