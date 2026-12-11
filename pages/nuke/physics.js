// Ground Zero: the weapons-effects model.
// Everything here is a pure function of the yield, burst height and distance, so any moment of the
// explosion can be computed directly (scrubbing backwards costs the same as playing forwards).
//
// Sources and fits:
//   Blast      Kinney & Graham free-air overpressure curve, scaled by the cube root of yield, with a
//              height-of-burst factor calibrated to Glasstone & Dolan (1977) optimum-height ranges.
//   Thermal    Fluence = f·E/(4πR²)·τ, f = 0.35 (air) to 0.18 (contact burst); burn thresholds from
//              Glasstone Table 7.35, which rise slowly with yield because big bombs have longer pulses.
//   Radiation  Prompt gamma + neutron dose fitted to Glasstone ch. 8 (500 rem: 1.2 km at 15 kt, 2.6 km at 1 Mt).
//   Fireball   Max radius 66·W^0.4 m (air), Taylor–Sedov growth R = 1.03 (E/ρ)^⅕ t^⅖ before it,
//              thermal pulse P/Pmax = 2τ²/(1+τ⁴) with t_max = 0.0417·W^0.44 s.
//   Casualties OTA, "The Effects of Nuclear War" (1979) overpressure bands, plus burn and radiation terms.
//   Fallout    Idealized unit-time dose-rate contours (Glasstone §9.93 style), scaled by fission yield and wind.
window.GZPhys = (() => {
  const PSI_PER_ATM = 14.696;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // Kinney–Graham: peak overpressure / ambient for scaled distance Z (m/kg^⅓ of TNT).
  function kg(Z) {
    const a = Z / 4.5, b = Z / 0.048, c = Z / 0.32, d = Z / 1.35;
    return 808 * (1 + a * a) / Math.sqrt((1 + b * b) * (1 + c * c) * (1 + d * d));
  }

  // Mushroom-cloud top height (km) vs yield (kt), interpolated in log-log. Hiroshima ~12 km, 1 Mt ~22 km,
  // Castle Bravo ~40 km, Tsar Bomba ~64 km (it punched far into the stratosphere).
  const TOP = [[0.001, 0.6], [0.01, 1.2], [0.1, 2.4], [1, 4.6], [15, 12], [100, 16], [1000, 22], [10000, 37], [15000, 40], [50000, 64], [100000, 75]];
  function loglog(tab, x) {
    if (x <= tab[0][0]) return tab[0][1];
    for (let i = 1; i < tab.length; i++) {
      if (x <= tab[i][0]) {
        const [x0, y0] = tab[i - 1], [x1, y1] = tab[i];
        const t = Math.log(x / x0) / Math.log(x1 / x0);
        return Math.exp(Math.log(y0) + t * (Math.log(y1) - Math.log(y0)));
      }
    }
    return tab[tab.length - 1][1];
  }

  // Idealized H+1 dose-rate contours for 1 Mt of fission yield in a 24 km/h wind:
  // [rad/h, downwind length km, max width km].
  const FALLOUT = [[1000, 80, 8.5], [300, 140, 14], [100, 210, 21], [30, 280, 28], [10, 360, 37], [1, 560, 60]];

  // Bisection for the largest r where f(r) >= level (f decreasing in r).
  function invert(f, level, hi = 2e6) {
    if (f(0) < level) return 0;
    let lo = 0;
    if (f(hi) >= level) return hi;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (f(m) >= level) lo = m; else hi = m; }
    return lo;
  }

  // o: { kt, ff (fission fraction 0..1), hob (m), windKmh, windDeg (direction the wind blows toward, 0 = north) }
  function make(o) {
    const W = Math.max(1e-4, o.kt), W3 = Math.cbrt(W), ff = clamp(o.ff, 0, 1);
    const hob = Math.max(0, o.hob || 0);
    const E = 4.184e12 * W;
    const RfbAir = 66 * Math.pow(W, 0.4);
    const contact = clamp(1 - hob / RfbAir, 0, 1); // 1 = fireball fully touching the ground
    const Rfb = RfbAir * (1 + 0.32 * contact);
    const hOpt = 240 * W3; // burst height that maximizes the 5 psi ring
    const S = 100 * W3 * (1 + 0.14 * Math.min(1, hob / (0.5 * hOpt))); // Mach-stem enhancement for air bursts
    const taylorC = 1.03 * Math.pow(E / 1.225, 0.2);
    const tMax = 0.0417 * Math.pow(W, 0.44); // second thermal maximum
    const tMin = 0.0025 * Math.sqrt(W);      // the dip between the two flashes
    const t1 = tMin / 6;                      // first (X-ray shock) flash peak

    // --- blast ---
    const pGround = (r) => PSI_PER_ATM * kg(Math.hypot(r, 0.8 * hob) / S); // psi at ground range r
    const pAir = (R) => PSI_PER_ATM * kg(R / S);                              // psi on the expanding shock

    // Shock radius vs time: Taylor–Sedov, then integrate dR/dt = U(p) with the Rankine–Hugoniot shock speed.
    const N = 700, shR = new Float64Array(N), shT = new Float64Array(N);
    {
      let R = 0.25 * RfbAir, t = Math.pow(R / taylorC, 2.5);
      const Rend = 4e5;
      const k = Math.pow(Rend / R, 1 / (N - 1));
      for (let i = 0; i < N; i++) {
        shR[i] = R; shT[i] = t;
        const R2 = R * k, Rm = (R + R2) / 2;
        const pa = pAir(Rm) / PSI_PER_ATM;
        t += (R2 - R) / (340 * Math.sqrt(1 + 6 * pa / 7)); // Rankine–Hugoniot shock speed in air
        R = R2;
      }
    }
    function shockR(t) {
      if (t <= 0) return 0;
      if (t <= shT[0]) return taylorC * Math.pow(t, 0.4);
      let lo = 0, hi = N - 1;
      if (t >= shT[hi]) return shR[hi] + (t - shT[hi]) * 340;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (shT[m] <= t) lo = m; else hi = m; }
      const f = (t - shT[lo]) / (shT[hi] - shT[lo]);
      return shR[lo] + f * (shR[hi] - shR[lo]);
    }
    function arrival(R) { // time the shock reaches slant distance R
      if (R <= shR[0]) return Math.pow(R / taylorC, 2.5);
      let lo = 0, hi = N - 1;
      if (R >= shR[hi]) return shT[hi] + (R - shR[hi]) / 340;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (shR[m] <= R) lo = m; else hi = m; }
      const f = (R - shR[lo]) / (shR[hi] - shR[lo]);
      return shT[lo] + f * (shT[hi] - shT[lo]);
    }
    const arrivalGround = (r) => arrival(Math.hypot(r, hob));

    // --- thermal ---
    const fTh = 0.35 - 0.17 * contact;
    const Q = (r) => { const R = Math.max(Math.hypot(r, hob), 1); const Rc = R * 100; return fTh * W * 1e12 * Math.exp(-R / 12000) / (4 * Math.PI * Rc * Rc); };
    const Q3 = 6.6 * Math.pow(W, 0.06), Q2 = 0.6 * Q3, Q1 = 0.31 * Q3;

    // --- prompt radiation (rem) ---
    const lam = 347 * Math.pow(W / 15, 0.05);
    const dose = (r) => { const R = Math.max(Math.hypot(r, hob), 1); return 1.5e9 * W * (0.55 + 0.45 * ff) * Math.exp(-R / lam) / (R * R); };

    // --- fireball ---
    function fireballR(t) {
      if (t <= 0) return 0;
      const rt = taylorC * Math.pow(t, 0.4);
      const x = rt / Rfb;
      return Rfb * (x < 1 ? x / Math.pow(1 + Math.pow(x, 6), 1 / 6) * 1.12 : 1) * (1 + 0.12 * smooth(tMax, 12 * tMax, t));
    }
    // Brightness of the fireball relative to its second-maximum power. Two flashes: a sub-millisecond spike
    // as the X-ray-heated air glows, a dip while the shock front goes opaque, then the long thermal pulse.
    function power(t) {
      if (t <= 0) return 0;
      const a = Math.log(t / t1), p1 = 1.1 * Math.exp(-a * a / 0.9);
      const tau = t / tMax, p2 = 2 * tau * tau / (1 + tau * tau * tau * tau) * smooth(tMin * 0.6, tMin * 1.6, t);
      return Math.max(p1, p2);
    }
    function temperature(t) { // apparent surface temperature, K
      if (t <= 0) return 0;
      if (t < tMin) return 3000 + 12000 * Math.exp(-Math.pow(Math.log(t / t1) / 1.4, 2)) + 1500 * (1 - t / tMin);
      if (t < tMax) return 3000 + 4800 * smooth(tMin, tMax, t);
      return Math.max(900, 7800 * Math.pow(t / tMax, -0.42));
    }

    // --- crater (dry soil); none once the fireball no longer reaches the ground ---
    const craterF = clamp(1 - hob / (0.3 * RfbAir), 0, 1);
    const craterR = craterF * 30 * W3 * 1.1, craterD = craterR * 0.32;

    // --- mushroom cloud ---
    const top = loglog(TOP, W) * 1000;
    const capV = 0.24 * top;                    // half thickness of the cap
    const capC = top - capV;                    // final cap centre height
    const capR = 1000 * Math.pow(W, 0.34) * 1.05; // final cap radius
    const riseTau = 150 * Math.pow(W / 1000, 0.15);
    const cloud = (t) => {
      const k = 1 - Math.exp(-Math.max(0, t) / riseTau);
      const kr = 1 - Math.exp(-Math.max(0, t) / (1.3 * riseTau));
      const c = hob + (capC - hob) * k;
      const R0 = fireballR(Math.min(t, 12 * tMax));
      return { cy: Math.max(c, hob + R0 * 0.2), r: R0 + (capR - R0) * kr + capR * 0.15 * Math.max(0, t - 6 * riseTau) / (10 * riseTau), v: Math.max(R0 * 0.75, capV * kr) };
    };

    // --- fallout ---
    const localFrac = Math.pow(contact, 1.3);
    const Wf = W * ff * localFrac;
    const windKmh = Math.max(1, o.windKmh || 24);
    function falloutContours() {
      if (Wf < 1e-3) return [];
      const s = Math.sqrt(Wf / 1000), wf = windKmh / 24;
      return FALLOUT.map(([rate, L, Wd]) => {
        const len = L * 1000 * s * Math.pow(wf, 0.55), wid = Wd * 1000 * s / Math.pow(wf, 0.3);
        return { rate, len, wid, up: Math.min(len * 0.12, 0.6 * capR + 0.05 * len) };
      }).filter((c) => c.len > 50);
    }
    // Teardrop outline in local metres (x along the wind, y across it).
    function plume(c, n = 48) {
      const pts = [], total = c.len + c.up;
      for (let i = 0; i <= n; i++) {
        const u = i / n, x = -c.up + u * total;
        const w = c.wid / 2 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62)), 0.85);
        pts.push([x, w]);
      }
      for (let i = n; i >= 0; i--) pts.push([pts[i][0], -pts[i][1]]);
      return pts;
    }

    // --- named rings ---
    const rings = {
      fireball: Math.sqrt(Math.max(0, Rfb * Rfb - hob * hob)),
      crater: craterR,
      psi200: invert(pGround, 200), psi20: invert(pGround, 20), psi10: invert(pGround, 10), psi5: invert(pGround, 5),
      psi3: invert(pGround, 3), psi1: invert(pGround, 1), psi05: invert(pGround, 0.5),
      rad500: invert(dose, 500), rad100: invert(dose, 100),
      burn3: invert(Q, Q3), burn2: invert(Q, Q2), burn1: invert(Q, Q1),
    };

    return {
      W, ff, hob, E, Rfb, RfbAir, contact, hOpt, tMax, tMin, t1, S, Wf, windKmh,
      pGround, pAir, shockR, arrival, arrivalGround, Q, Q1, Q2, Q3, dose, fireballR, power, temperature,
      craterR, craterD, top, capV, capC, capR, riseTau, cloud, falloutContours, plume, rings,
      endT: Math.max(240, 4.5 * riseTau),
      fissionKt: W * ff, fusionKt: W * (1 - ff),
    };
  }

  // Fraction killed / injured for a person at ground range r. OTA 1979 bands for blast, plus burns
  // (only people outdoors or by windows) and prompt radiation (with roughly half shielded by buildings).
  function harm(fx, r, outdoors = 0.25) {
    if (r < fx.rings.fireball) return [1, 0];
    const p = fx.pGround(r), q = fx.Q(r), d = fx.dose(r) * 0.55;
    const lp = Math.log(Math.max(p, 1e-3));
    // death: 1 psi 0, 2 psi 0.01, 5 psi 0.05, 12 psi 0.5, 20 psi 0.98
    const bd = p < 2 ? 0 : p < 5 ? 0.05 * smooth(Math.log(2), Math.log(5), lp) : p < 12 ? 0.05 + 0.45 * smooth(Math.log(5), Math.log(12), lp) : 0.5 + 0.48 * smooth(Math.log(12), Math.log(20), lp);
    const bi = p < 1 ? 0.25 * smooth(Math.log(0.5), 0, lp) : p < 2 ? 0.25 : p < 5 ? 0.25 + 0.2 * smooth(Math.log(2), Math.log(5), lp) : p < 12 ? 0.45 - 0.05 * smooth(Math.log(5), Math.log(12), lp) : 0.4 * (1 - smooth(Math.log(12), Math.log(25), lp));
    const td = outdoors * 0.9 * smooth(fx.Q3, fx.Q3 * 2.2, q);
    const ti = outdoors * smooth(fx.Q1, fx.Q3, q) * (1 - td);
    const rd = 1 / (1 + Math.exp(-(d - 450) / 70));
    const ri = smooth(100, 450, d) * (1 - rd);
    const alive = (1 - bd) * (1 - td) * (1 - rd);
    const unhurt = (1 - bi) * (1 - ti) * (1 - ri);
    return [1 - alive, alive * (1 - unhurt)];
  }

  return { make, harm, kg, PSI_PER_ATM, clamp, smooth };
})();
