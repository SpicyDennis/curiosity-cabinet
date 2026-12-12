// Ballistics Range: physics. Atmosphere, drag, the trajectory integrator, the elevation solver,
// armour penetration and large-scale effects (craters, blast, heat, planetary damage).
window.BAL = window.BAL || {};
(function (B) {
  "use strict";
  const C = 299792458, C2 = C * C, PI = Math.PI, TNT = 4.184e6;
  B.C = C; B.TNT = TNT;

  // ---------------------------------------------------------------------------
  // Drag functions (Cd vs Mach). Baked into 0.01-Mach lookup tables for O(1) reads.
  // ---------------------------------------------------------------------------
  const G1 = [[0, .2629], [.05, .2558], [.1, .2487], [.15, .2413], [.2, .2344], [.25, .2278], [.3, .2214], [.35, .2155], [.4, .2104], [.45, .2061], [.5, .2032], [.55, .202], [.6, .2034], [.7, .2165], [.725, .223], [.75, .2313], [.775, .2417], [.8, .2546], [.825, .2706], [.85, .2901], [.875, .3136], [.9, .3415], [.925, .3734], [.95, .4084], [.975, .4448], [1, .4805], [1.025, .5136], [1.05, .5427], [1.075, .5677], [1.1, .5883], [1.125, .6053], [1.15, .6191], [1.2, .6393], [1.25, .6518], [1.3, .6589], [1.35, .6621], [1.4, .6625], [1.45, .6607], [1.5, .6573], [1.55, .6528], [1.6, .6474], [1.65, .6413], [1.7, .6347], [1.75, .628], [1.8, .621], [1.85, .6141], [1.9, .6072], [1.95, .6003], [2, .5934], [2.1, .5804], [2.2, .5685], [2.3, .5577], [2.4, .5481], [2.5, .5397], [2.6, .5325], [2.7, .5264], [2.8, .5211], [2.9, .5168], [3, .5133], [3.2, .5084], [3.4, .5054], [3.6, .503], [3.8, .5016], [4, .5006], [4.4, .4995], [4.8, .499], [5, .4988]];
  const G7 = [[0, .1198], [.3, .1194], [.5, .1194], [.6, .1194], [.65, .1197], [.7, .1202], [.725, .1207], [.75, .1215], [.775, .1226], [.8, .1242], [.825, .1266], [.85, .1306], [.875, .1368], [.9, .1464], [.925, .166], [.95, .2054], [.975, .2993], [1, .3803], [1.025, .4015], [1.05, .4043], [1.075, .4034], [1.1, .4014], [1.125, .3987], [1.15, .3955], [1.2, .3884], [1.25, .381], [1.3, .3732], [1.35, .3657], [1.4, .358], [1.5, .344], [1.6, .3315], [1.7, .3209], [1.8, .3117], [1.9, .3042], [2, .298], [2.2, .2864], [2.4, .2752], [2.6, .2643], [2.8, .2533], [3, .2424], [3.2, .2313], [3.4, .2205], [3.6, .2106], [3.8, .2017], [4, .1935], [4.4, .1793], [4.8, .1672], [5, .1618]];
  const SPH = [[0, .47], [.4, .48], [.6, .52], [.7, .56], [.8, .62], [.9, .72], [1, .82], [1.1, .9], [1.2, .95], [1.5, 1.0], [2, 1.0], [3, .97], [5, .92]];
  function bake(tab) {
    const out = new Float32Array(1002);
    let j = 0;
    for (let k = 0; k <= 1001; k++) {
      const m = k * 0.01;
      while (j < tab.length - 2 && tab[j + 1][0] < m) j++;
      const a = tab[j], b = tab[j + 1];
      let t = (m - a[0]) / (b[0] - a[0]);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      out[k] = a[1] + (b[1] - a[1]) * t;
    }
    return out;
  }
  B.DRAG = { G1: bake(G1), G7: bake(G7), S: bake(SPH) };
  function cdAt(tab, mach) {
    if (mach >= 10) return tab[1000];
    const f = mach * 100, k = f | 0, t = f - k;
    return tab[k] + (tab[k + 1] - tab[k]) * t;
  }
  B.cdAt = cdAt;

  // ---------------------------------------------------------------------------
  // Atmospheres. Writes into one shared object to avoid allocation in the hot loop.
  // ---------------------------------------------------------------------------
  const ATM = { rho: 1.225, T: 288.15, a: 340.3, p: 101325 };
  B.ATM = ATM;
  const LB = [0, 11000, 20000, 32000, 47000, 51000, 71000, 84852, 1e9];
  const TB = [288.15, 216.65, 216.65, 228.65, 270.65, 270.65, 214.65, 186.946];
  const LL = [-0.0065, 0, 0.001, 0.0028, 0, -0.0028, -0.002, 0];
  const PB = [101325, 22632.06, 5474.889, 868.0187, 110.9063, 66.93887, 3.95642, 0.3734];
  const GMR = 0.0341631947; // g0 * M / R
  const HI_H = [86, 100, 120, 150, 200, 300, 400, 500, 700, 1000, 2000];
  const HI_R = [-5.158, -6.2515, -7.653, -8.683, -9.595, -10.718, -11.552, -12.283, -13.513, -14.448, -17];
  function atmUS76(h, dT) {
    if (h < 86000) {
      const hg = 6356766 * h / (6356766 + h);
      let i = 0;
      while (hg >= LB[i + 1]) i++;
      const T = TB[i] + LL[i] * (hg - LB[i]);
      const p = LL[i] === 0 ? PB[i] * Math.exp(-GMR * (hg - LB[i]) / TB[i]) : PB[i] * Math.pow(TB[i] / T, GMR / LL[i]);
      const Tt = Math.max(120, T + dT);
      ATM.T = Tt; ATM.p = p; ATM.rho = p * 0.0289644 / (8.3144598 * Tt); ATM.a = 20.0468 * Math.sqrt(Tt);
    } else if (h < 2e6) {
      const hk = h / 1000;
      let i = 0;
      while (hk > HI_H[i + 1]) i++;
      const t = (hk - HI_H[i]) / (HI_H[i + 1] - HI_H[i]);
      ATM.rho = Math.pow(10, HI_R[i] + (HI_R[i + 1] - HI_R[i]) * t);
      ATM.T = Math.min(1000, 187 + hk * 5); ATM.a = 20.0468 * Math.sqrt(ATM.T); ATM.p = ATM.rho * 287 * ATM.T;
    } else { ATM.rho = 0; ATM.T = 1000; ATM.a = 634; ATM.p = 0; }
  }
  function atmExp(P, h, dT) {
    if (h > 40 * P.H) { ATM.rho = 0; ATM.T = P.Tmin; ATM.a = 200; ATM.p = 0; return; }
    const T = Math.max(P.Tmin, P.T0 - P.lapse * Math.max(0, h)) + dT;
    ATM.rho = P.rho0 * Math.exp(-h / P.H); ATM.T = T; ATM.a = Math.sqrt(P.gam * 8.3144598 * Math.max(T, 20) / P.Mm); ATM.p = ATM.rho * 8.3144598 * T / P.Mm;
  }
  function atmosphere(P, h, dT) {
    if (P.atm === "us76") atmUS76(h, dT);
    else if (P.atm === "exp") atmExp(P, h, dT);
    else { ATM.rho = 0; ATM.T = 250; ATM.a = 300; ATM.p = 0; }
    return ATM;
  }
  B.atmosphere = atmosphere;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  B.gammaOf = (v) => 1 / Math.sqrt(Math.max(1e-30, 1 - (v * v) / C2));
  // Kinetic energy without cancellation at low speed: (gamma - 1) m c^2 = m u^2 / (gamma + 1)
  B.ke = (m, v) => {
    const b2 = (v * v) / C2;
    if (b2 < 1e-6) return 0.5 * m * v * v * (1 + 0.75 * b2);
    const g = 1 / Math.sqrt(1 - b2);
    return (g - 1) * m * C2;
  };
  // Classical speed with the same kinetic energy (used by empirical crater laws at relativistic speed)
  B.vEq = (m, v) => Math.sqrt(2 * B.ke(m, v) / m);

  class Track {
    constructor(n) { this.n = 0; this.cap = n; this.t = new Float64Array(n); this.x = new Float64Array(n); this.y = new Float64Array(n); this.z = new Float64Array(n); this.v = new Float64Array(n); this.alt = new Float64Array(n); this.mach = new Float64Array(n); this.m = new Float64Array(n); this.s = new Float64Array(n); this.T = new Float64Array(n); }
    push(t, x, y, z, v, alt, mach, m, s, T) {
      if (this.n === this.cap) {
        const c = this.cap * 2;
        for (const k of ["t", "x", "y", "z", "v", "alt", "mach", "m", "s", "T"]) { const a = new Float64Array(c); a.set(this[k]); this[k] = a; }
        this.cap = c;
      }
      const i = this.n++;
      this.t[i] = t; this.x[i] = x; this.y[i] = y; this.z[i] = z; this.v[i] = v; this.alt[i] = alt; this.mach[i] = mach; this.m[i] = m; this.s[i] = s; this.T[i] = T;
    }
  }

  // ---------------------------------------------------------------------------
  // Trajectory. 3D, Earth-centred gravity with curvature, US76 atmosphere, G1/G7/sphere drag,
  // wind, Coriolis and centrifugal terms, Litz spin drift, relativistic momentum, ablation,
  // and pancake break-up for weak bodies. Local frame: x downrange, y up, z right.
  // ---------------------------------------------------------------------------
  const k1 = new Float64Array(6), k2 = new Float64Array(6), k3 = new Float64Array(6), k4 = new Float64Array(6);
  B.fly = function (cfg) {
    const P = cfg.planet, R = P.R, GM = P.GM, R0 = R + (cfg.h0 || 0);
    const dT = cfg.dT || 0, airK = cfg.airScale == null ? 1 : cfg.airScale;
    const tab = B.DRAG[cfg.drag] || B.DRAG.G7, iff = cfg.i || 1;
    const probe = !!cfg.probe, rec = !probe;
    const T = cfg.target || { D: 1e9, kind: "area" };
    const launch = cfg.launch || "gun";
    const m0 = cfg.m;
    let m = cfg.m, d0 = cfg.d, spread = cfg.d, spreadV = 0;
    let A = PI * spread * spread / 4;
    const strength = cfg.str || 2e9, rhoP = cfg.rp || 7850, Qstar = cfg.Q || 8e6;
    const ablate = cfg.ablate !== false, CH = cfg.CH || 0.02;
    // Body temperature (K), lumped: the boundary layer brings heat in at the recovery temperature,
    // the surface radiates it away. Stanton number ~0.001 averaged over a slender body.
    // cp, melt: the projectile's heat capacity and melting point; L: its length.
    const cpP = cfg.cp || 470, Tmelt = cfg.melt || 1700, Lf = cfg.Lf || 2.5e5, Lp = cfg.L || 3 * cfg.d;
    const ST = 0.001, CPAIR = 1005, EPS = 0.6, SB = 5.670e-8;
    // heatProof: the round takes no heat from the air at all (no warming, ablation, melting or softening).
    const heatProof = !!cfg.heatProof;
    let meltLoss = 0, meltStart = null;
    // Launch state
    let x = 0, y = cfg.muzzle || 1.5, z = 0, vx, vy, vz;
    if (launch === "orbit") {
      y = cfg.alt;
      const vc = Math.sqrt(GM / (R0 + y));
      vx = vc - (cfg.dv || 0); vy = 0; vz = 0;
    } else if (launch === "entry") {
      y = cfg.alt;
      const a = (cfg.ang || 45) * PI / 180;
      vx = cfg.v0 * Math.cos(a); vy = -cfg.v0 * Math.sin(a); vz = 0;
    } else {
      const el = cfg.elev, az = cfg.yaw || 0;
      vx = cfg.v0 * Math.cos(el) * Math.cos(az); vy = cfg.v0 * Math.sin(el); vz = cfg.v0 * Math.cos(el) * Math.sin(az);
    }
    const sp0 = Math.hypot(vx, vy, vz), g0 = B.gammaOf(Math.min(sp0, C * 0.999999999999));
    let ux = vx * g0, uy = vy * g0, uz = vz * g0;
    // Rotation (gun launches only)
    let ox = 0, oy = 0, oz = 0;
    if (cfg.coriolis && launch === "gun" && P.omega) {
      const lat = (cfg.lat || 0) * PI / 180, A_ = (cfg.azim || 0) * PI / 180, w = P.omega;
      ox = w * Math.cos(lat) * Math.cos(A_); oy = w * Math.sin(lat); oz = -w * Math.cos(lat) * Math.sin(A_);
    }
    // Wind: speed and direction it blows FROM (0 = headwind, 90 = from the left)
    const ws = cfg.wind || 0, wd = (cfg.windDir || 0) * PI / 180;
    const wx = -ws * Math.cos(wd), wz = ws * Math.sin(wd);
    const cy = -R0; // Earth centre at (0, -R0, 0)

    // Derivative. Also leaves drag details in these scalars for the step-size control.
    let dRho = 0, dMach = 0, dDrag = 0, dSpeed = 0, dGam = 1;
    function deriv(px, py, pz, qx, qy, qz, o) {
      const u2 = qx * qx + qy * qy + qz * qz;
      const gam = Math.sqrt(1 + u2 / C2);
      const Vx = qx / gam, Vy = qy / gam, Vz = qz / gam;
      const rx = px, ry = py - cy, rz = pz;
      const r2 = rx * rx + ry * ry + rz * rz, r = Math.sqrt(r2);
      const alt = r - R;
      const gk = -GM / (r2 * r) * gam;
      let ax = gk * rx, ay = gk * ry, az = gk * rz;
      atmosphere(P, alt, dT);
      const rho = ATM.rho * airK;
      let wf = 0;
      if (ws && alt < 20000) wf = alt < 10000 ? 1 : (20000 - alt) / 10000;
      const rvx = Vx - wx * wf, rvy = Vy, rvz = Vz - wz * wf;
      const vr = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz);
      const mach = vr / ATM.a;
      let kd = 0;
      if (rho > 0 && !rel) {
        const cd = cdAt(tab, mach) * iff;
        kd = 0.5 * rho * vr * cd * A * gam / m;
        ax -= kd * rvx; ay -= kd * rvy; az -= kd * rvz;
      }
      if (ox || oy || oz) {
        // -2 Omega x v  and  -Omega x (Omega x r)
        ax -= 2 * (oy * Vz - oz * Vy); ay -= 2 * (oz * Vx - ox * Vz); az -= 2 * (ox * Vy - oy * Vx);
        const cx_ = oy * rz - oz * ry, cy_ = oz * rx - ox * rz, cz_ = ox * ry - oy * rx;
        ax -= oy * cz_ - oz * cy_; ay -= oz * cx_ - ox * cz_; az -= ox * cy_ - oy * cx_;
      }
      o[0] = Vx; o[1] = Vy; o[2] = Vz; o[3] = ax; o[4] = ay; o[5] = az;
      dRho = rho; dMach = mach; dDrag = kd * vr; dSpeed = Math.sqrt(Vx * Vx + Vy * Vy + Vz * Vz); dGam = gam;
    }

    const arcOf = (px, py) => R0 * Math.atan2(px, py + R0);
    const altOf = (px, py, pz) => Math.sqrt(px * px + (py + R0) * (py + R0) + pz * pz) - R0;
    const gndAt = (s) => (T.kind === "side" && T.dz) ? T.dz * Math.max(0, Math.min(1, s / T.D)) : 0;

    const tr = rec ? new Track(1024) : null;
    let t = 0, steps = 0;
    let s = 0, alt = altOf(x, y, z);
    const maxT = cfg.maxT || 3 * 86400, maxSteps = cfg.maxSteps || 400000;
    const Dscale = launch === "gun" ? Math.max(5, Math.min(T.D, 1e7)) : 1e9;
    const spin = cfg.spinDrift ? 0.0254 * 1.25 * (1.5 + 1.2) : 0;
    // Relativistic rounds (> 5% of c) do not feel drag the classical way: every air nucleus they hit
    // starts a particle shower that carries the energy on downward. Model: the energy is dumped once the
    // path has crossed a column of air equal to the body's own sectional density plus ~6 t/m2
    // (the depth of an ultra-high-energy shower maximum).
    const rel = sp0 > 0.05 * C;
    const sigma = m0 / (PI * d0 * d0 / 4), Lam = sigma + 6000;
    let X = 0;
    let Edep = 0, Eab = 0, apexAlt = alt, apexS = 0, maxQ = 0, maxG = 0, maxT_ = 0;
    const depBins = new Float64Array(800); // 0.5 km bins to 400 km
    let burst = null, result = null, sup = sp0 > 343 ? 0 : -1, transT = 0;
    const KE0 = B.ke(m0, Math.min(sp0, C * 0.999999999999));
    atmosphere(P, alt, dT);
    // A gun round leaves the barrel a little warm from friction and the hot propellant gas.
    // Up in near-vacuum the thin gas is hot but carries no heat: a body there sits near 250 K in sunlight.
    let Tb = (ATM.rho * airK > 1e-6 ? ATM.T : 250) + (launch === "gun" && sp0 > 300 ? 40 : 0), maxTb = Tb;

    if (rec) tr.push(0, x, y, z, sp0, alt, 0, m, 0, Tb);
    while (!result) {
      if (rel) { dRho = 0; }
      deriv(x, y, z, ux, uy, uz, k1);
      if (rel) { atmosphere(P, alt, dT); dRho = ATM.rho * airK; }
      const speed = dSpeed, a_d = dDrag, rho = dRho, mach = dMach, gam = dGam;
      // Ablation: heat flux = C_H * rho * v * A * (gamma-1) c^2 ; mass loss = flux / Q*
      let dmdt = 0;
      if (ablate && !heatProof && rho > 0 && speed > 2500 && !rel) {
        const g1 = (speed * speed / C2) < 1e-6 ? 0.5 * speed * speed / C2 : gam - 1;
        dmdt = CH * rho * speed * A * g1 * C2 / Qstar;
      }
      // Pancake spreading when ram pressure beats material strength (Chyba / Collins)
      let spreadA = 0;
      const ram = rho * speed * speed * gam;
      // Hot metal is soft: strength fades from 60% of the melting point (K) to almost nothing at it.
      const soft = heatProof ? 1 : Math.max(0.02, Math.min(1, (Tmelt - Tb) / (0.4 * Tmelt)));
      if (ram > strength * soft && rho > 0 && !rel) spreadA = 2 * rho * speed * speed / (rhoP * Math.max(spread, 1e-6));
      // Step size
      let dt = cfg.dtMax || 4;
      if (a_d > 0) dt = Math.min(dt, 0.02 * speed / a_d);
      const rr = Math.sqrt(x * x + (y + R0) * (y + R0) + z * z);
      dt = Math.min(dt, 0.004 * rr / Math.max(speed, 1));
      dt = Math.min(dt, Dscale / (Math.max(speed, 1) * 160));
      if (dmdt > 0) dt = Math.min(dt, 0.04 * m / dmdt);
      if (spreadA > 0) dt = Math.min(dt, 0.05 * Math.sqrt(spread / spreadA), spreadV > 0 ? 0.05 * spread / spreadV : 1);
      if (rho > 0 && alt < 200e3) { const vdown = -(k1[1]); if (vdown > 0) dt = Math.min(dt, Math.max(alt, 50) * 0.2 / vdown); }
      dt = Math.max(dt, 1e-10);
      // RK4
      const h2 = dt / 2;
      deriv(x + h2 * k1[0], y + h2 * k1[1], z + h2 * k1[2], ux + h2 * k1[3], uy + h2 * k1[4], uz + h2 * k1[5], k2);
      deriv(x + h2 * k2[0], y + h2 * k2[1], z + h2 * k2[2], ux + h2 * k2[3], uy + h2 * k2[4], uz + h2 * k2[5], k3);
      deriv(x + dt * k3[0], y + dt * k3[1], z + dt * k3[2], ux + dt * k3[3], uy + dt * k3[4], uz + dt * k3[5], k4);
      const px = x, py = y, pz = z, ps = s, palt = alt;
      x += dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
      y += dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
      z += dt / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
      ux += dt / 6 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]);
      uy += dt / 6 * (k1[4] + 2 * k2[4] + 2 * k3[4] + k4[4]);
      uz += dt / 6 * (k1[5] + 2 * k2[5] + 2 * k3[5] + k4[5]);
      t += dt; steps++;
      // Energy given to the air: drag work + kinetic energy carried off by ablated mass
      const keNow = B.ke(m, speed);
      let dE = m * a_d * speed * dt;
      if (dmdt > 0) { const dm = Math.min(m * 0.5, dmdt * dt); dE += keNow * dm / m; Eab += dm; m -= dm; }
      if (spreadA === 0 && spreadV > 0) spreadV *= Math.exp(-dt / 0.5);
      if (spreadA > 0 || spreadV > 1e-6) {
        spreadV += spreadA * dt; spread += spreadV * dt;
        if (spread > 7 * d0 && !burst) burst = { alt, s, t };
      } else if (dmdt > 0) spread = d0 * Math.cbrt(m / m0);
      A = PI * spread * spread / 4;
      if (rel) { const dsx = speed * dt; X += rho * dsx; dE = 0; }
      Edep += dE;
      const bin = Math.floor(Math.max(0, alt) / 500);
      if (bin < 800) depBins[bin] += dE;
      s = arcOf(x, y); alt = altOf(x, y, z);
      if (alt > apexAlt) { apexAlt = alt; apexS = s; }
      const q = 0.5 * rho * speed * speed; if (q > maxQ) maxQ = q;
      const gl = a_d / 9.80665; if (gl > maxG) maxG = gl;
      const Tst = ATM.T * (1 + 0.2 * mach * mach); if (rho > 1e-9 && Tst > maxT_) maxT_ = Tst;
      if (sup === 0 && mach < 1 && rho > 0) { sup = 1; transT = t; }
      // ---- body temperature ----
      {
        atmosphere(P, alt, dT);
        const Ta = ATM.T, rhoA = ATM.rho * airK, Tsky = rhoA > 1e-9 ? Ta : 250;
        const Tr = Math.min(20000, Ta * (1 + 0.178 * mach * mach)); // recovery temperature, r = 0.89
        const Aw = PI * spread * spread / 4 + 0.8 * PI * spread * Lp;
        const hA = rel || heatProof ? 0 : ST * rhoA * speed * CPAIR * Aw, rA = heatProof ? 0 : EPS * SB * Aw;
        const mc = Math.max(m, 1e-12) * cpP;
        const f = (hA * (Tr - Tb) - rA * (Tb ** 4 - Tsky ** 4)) / mc, k = (hA + 4 * rA * Tb ** 3) / mc;
        if (k > 0) Tb += f / k * (1 - Math.exp(-k * dt));
        // Past its melting point the extra heat melts the round instead of warming it, and the airflow
        // strips the liquid off as fast as it forms.
        if (Tb > Tmelt) {
          const q = (Tb - Tmelt) * mc, dm = Math.min(m, q / Lf);
          Tb = Tmelt;
          if (dm > 0) {
            if (!meltStart) meltStart = { t, s, alt, x, y, v: speed };
            m -= dm; meltLoss += dm;
            if (spreadA === 0 && spreadV <= 1e-6) spread = d0 * Math.cbrt(Math.max(m, 0) / m0);
            A = PI * spread * spread / 4;
          }
        }
        if (Tb > maxTb) maxTb = Tb;
      }
      const zd = spin ? spin * Math.pow(t, 1.83) : 0;
      if (rec && (steps % (cfg.recEvery || 1) === 0)) tr.push(t, x, y, z + zd, speed, alt, mach, m, s, Tb);

      // ---- termination ----
      if (probe) {
        if (ps < T.D && s >= T.D) {
          const f = (T.D - ps) / (s - ps);
          return { h: palt + (alt - palt) * f, z: pz + (z - pz) * f + zd, t };
        }
        if (alt <= gndAt(s) && alt < palt) return { h: -(T.D - s) - 1, z, t, short: true };
        // melted or burned away before it got there: as good as falling short
        if (m < m0 * 1e-4 || (burst && spread > 7 * d0)) return { h: -(T.D - s) - 1, z, t, short: true, gone: true };
        if (t > maxT || steps > maxSteps || rr > 30 * R) return { h: 1e9, z, t };
        continue;
      }
      const frac = (a, b, v) => (v - a) / (b - a);
      const mk = (type, f) => {
        const ix = px + (x - px) * f, iy = py + (y - py) * f, iz = pz + (z - pz) * f + zd;
        const is = ps + (s - ps) * f, ia = palt + (alt - palt) * f, it = t - dt * (1 - f);
        const phi = is / R0, vh = k4[0] * Math.cos(phi) - k4[1] * Math.sin(phi), vv = k4[0] * Math.sin(phi) + k4[1] * Math.cos(phi);
        return { type, t: it, x: ix, y: iy, z: iz, s: is, alt: ia, v: speed, vh, vv, vz: k4[2], angle: Math.atan2(-vv, Math.abs(vh)), m, d: spread, ke: B.ke(m, speed), gam, T: Tb, melted: meltLoss > 0.5 * (m0 - m) && m < m0 * 1e-4 };
      };
      if (launch === "gun" && T.kind === "side" && ps < T.D && s >= T.D) {
        const f = frac(ps, s, T.D), ia = palt + (alt - palt) * f, iz = pz + (z - pz) * f + zd;
        const base = T.dz || 0;
        if (ia >= base && ia <= base + T.h && Math.abs(iz) <= T.w / 2) { result = mk("face", f); break; }
      }
      const gnd = gndAt(s);
      if (alt <= gnd && alt < palt) {
        const f = Math.max(0, Math.min(1, frac(palt - gndAt(ps), alt - gnd, 0)));
        let type = "ground";
        const is = ps + (s - ps) * f;
        if (T.kind === "area" || launch !== "gun") type = "area";
        else if (T.kind === "top" && Math.abs(is - T.D) <= T.len / 2) type = "roof";
        result = mk(type, f);
        break;
      }
      if (rel && X >= Lam) { result = mk("air", 1); burst = { alt, s, t }; break; }
      if (cfg.prox && t > 0.5 && alt < palt && alt - gnd <= cfg.prox) { result = mk("prox", 1); break; }
      if (burst && (m < m0 * 1e-4 || spread > 7 * d0)) { result = mk("air", 1); break; }
      if (m < m0 * 1e-4) { result = mk("air", 1); break; }
      if (rr > 60 * R && (x * k4[0] + (y + R0) * k4[1]) > 0) { result = mk("escape", 1); break; }
      if (t > maxT || steps > maxSteps) { result = mk("timeout", 1); break; }
    }
    // Where the air took its energy: the altitude band with the most deposition
    let bi = 0; for (let k = 1; k < 800; k++) if (depBins[k] > depBins[bi]) bi = k;
    if (rel) {
      // the shower deposits what it has crossed; a ground hit keeps the rest
      const f = result.type === "air" ? 1 : Math.min(1, X / (2 * Lam));
      Edep = result.ke * f; if (result.type !== "air") result.ke *= 1 - f;
      result.column = X;
    }
    const hitKE = result.ke;
    result.burstAlt = burst ? burst.alt : (bi + 0.5) * 500;
    result.Edep = Edep;
    result.airFrac = result.type === "air" ? 1 : Math.min(1, Edep / Math.max(Edep + result.ke, 1e-30));
    return { track: tr, hit: result, steps, apexAlt, apexS, maxQ, maxG, maxTstag: maxT_, maxTbody: maxTb, meltLoss, meltStart, Tmelt, transT, KE0, hitKE, depBins, ablated: Eab, R0 };
  };

  // ---------------------------------------------------------------------------
  // Elevation solver: scan for brackets, then bisect. Direct = lowest solution, lofted = highest.
  // ---------------------------------------------------------------------------
  B.solve = function (cfg, lofted) {
    const aim = (cfg.target.dz || 0) + cfg.target.aimH;
    const f = (el) => B.fly(Object.assign({}, cfg, { elev: el, probe: true, recEvery: 1 })).h - aim;
    const step = 1.5 * PI / 180;
    const xs = [], fs = [];
    for (let el = -25 * PI / 180; el < 89.6 * PI / 180; el += step) { xs.push(el); fs.push(f(el)); }
    const br = [];
    for (let k = 0; k + 1 < xs.length; k++) if ((fs[k] < 0) !== (fs[k + 1] < 0) && Math.abs(fs[k]) < 1e8 && Math.abs(fs[k + 1]) < 1e8) br.push(k);
    if (!br.length) return null;
    const k = lofted ? br[br.length - 1] : br[0];
    let a = xs[k], b = xs[k + 1], fa = fs[k];
    for (let it = 0; it < 48; it++) {
      const mid = (a + b) / 2, fm = f(mid);
      if ((fm < 0) === (fa < 0)) { a = mid; fa = fm; } else b = mid;
    }
    const el = (a + b) / 2;
    // Windage / Coriolis / spin drift: aim off so the lateral miss is zero
    const pr = B.fly(Object.assign({}, cfg, { elev: el, probe: true }));
    const yaw = (cfg.yaw || 0) - Math.atan2(pr.z || 0, cfg.target.D);
    return { elev: el, yaw, tof: pr.t };
  };

  // ---------------------------------------------------------------------------
  // Penetration (metres of RHA at normal incidence) for a round at speed v.
  // Empirical reference values scaled by de Marre (full-calibre), a Lanz-Odermatt
  // velocity term (long rods), capped by the hydrodynamic limit and floored by
  // Cour-Palais hypervelocity cratering.
  // ---------------------------------------------------------------------------
  const LOk = 1.2e6;
  B.penetration = function (r, v, m) {
    const ve = B.vEq(m || r.m, v);
    const vr = r.v > 0 && r.v < 1e5 ? r.v : 1500;
    const pen = (r.pen || 0) / 1000;
    let P = 0;
    switch (r.cls) {
      case "soft": case "sphere": P = pen * Math.pow(ve / vr, 1.6); break;
      case "rod": P = pen * Math.exp(-LOk / (ve * ve)) / Math.exp(-LOk / (vr * vr)); break;
      case "rock": P = 0; break;
      default: P = pen * Math.pow(ve / vr, 1.43);
    }
    const L = r.L || r.d * 3, rp = r.rp || 7850;
    const hydro = L * Math.sqrt(rp / 7850) * (r.cls === "rod" ? 1.05 : 0.9);
    if (ve > vr) P = Math.min(P, Math.max(pen, hydro));
    const dcm = (r.d || 0.01) * 100;
    const Pc = 5.24 * Math.pow(dcm, 19 / 18) * Math.pow(300, -0.25) * Math.sqrt(rp / 7850) * Math.pow(ve / 5900, 2 / 3) / 100;
    return Math.max(P, Pc, 1e-5);
  };
  B.hypervelCrater = function (r, v, m) {
    const ve = B.vEq(m || r.m, v), dcm = (r.d || 0.01) * 100, rp = r.rp || 7850;
    const P = 5.24 * Math.pow(dcm, 19 / 18) * Math.pow(300, -0.25) * Math.sqrt(rp / 7850) * Math.pow(ve / 5900, 2 / 3) / 100;
    return { depth: P, diam: 2.2 * P };
  };
  // Critical obliquity beyond which a round skips off a hard face
  B.ricochetAngle = function (r, v) {
    const base = { soft: 60, sphere: 55, ball: 67, ap: 70, shell: 66, rod: 78, jet: 80 }[r.cls] || 75;
    return (base + (r.cls === "rod" && v > 1400 ? 4 : 0)) * PI / 180;
  };

  // ---------------------------------------------------------------------------
  // Blast. Kinney-Graham free-air overpressure for TNT; Z = r / W^(1/3) (m/kg^(1/3)).
  // ---------------------------------------------------------------------------
  B.kinney = function (Z) {
    const z = Math.max(Z, 0.02);
    const a = z / 4.5, b = z / 0.048, c = z / 0.32, d = z / 1.35;
    return 101325 * 808 * (1 + a * a) / Math.sqrt((1 + b * b) * (1 + c * c) * (1 + d * d));
  };
  B.shockSpeed = (p) => 340 * Math.sqrt(1 + 6 * p / (7 * 101325));
  function solveR(fn, target, lo, hi) { // fn decreasing in r
    if (fn(lo) < target) return 0;
    if (fn(hi) > target) return hi;
    for (let k = 0; k < 80; k++) { const mid = Math.sqrt(lo * hi); if (fn(mid) > target) lo = mid; else hi = mid; }
    return Math.sqrt(lo * hi);
  }

  // ---------------------------------------------------------------------------
  // Large-scale effects of an impact, airburst or explosion.
  // o: { E (J), hb (burst height m), surface (bool), ground (mat key), nuke (bool),
  //      imp: { rho, L, v, angle (rad) } for craters, planet, heFill (bool for chemical HE) }
  // ---------------------------------------------------------------------------
  B.effects = function (o) {
    const P = o.planet || B.PLANETS.earth;
    const E = Math.max(o.E, 1e-9), kt = E / 4.184e12, Wkg = E / TNT;
    const hb = Math.max(0, o.hb || 0);
    const res = { E, kt, rings: [], notes: [], hb, crater: null, global: [] };
    const g = P.GM / (P.R * P.R);
    // Blast: half of an impact's or a nuclear yield's energy goes into the shock wave; chemical HE all of it.
    const Wb = Wkg * (o.nuke ? 0.5 : o.he ? 1 : 0.5) * (hb < 2 * Math.cbrt(Wkg) ? 1.8 : 1);
    const pAt = (r) => B.kinney(Math.sqrt(r * r + hb * hb) / Math.cbrt(Math.max(Wb, 1e-9)));
    const cap = Math.min(P.R * PI, 2e7);
    const ring = (r, label, col, desc) => { if (r > 0.05) res.rings.push({ r, label, col, desc }); };
    // Crater
    if (o.surface && (o.imp || o.he || o.nuke)) {
      const gm = { soil: [1700, 1.0], rock: [2700, 0.6], water: [1000, 1.2], ice: [917, 0.8], sand: [1600, 1.0] }[o.ground] || [2500, 0.8];
      const im = o.imp || { rho: 1, L: 1, v: 1 }, ve = Math.min(im.v, 3e8);
      const sinA = Math.max(0.15, Math.sin(im.angle || PI / 4));
      const Dtc = 1.161 * Math.cbrt(im.rho / gm[0]) * Math.pow(im.L, 0.78) * Math.pow(ve, 0.44) * Math.pow(g, -0.22) * Math.cbrt(sinA);
      const Dc = 3200 * 9.81 / g;
      let D = 1.25 * Dtc, depth = Dtc / (2 * Math.SQRT2);
      if (D > Dc) { D = 1.17 * Math.pow(Dtc, 1.13) / Math.pow(Dc, 0.13); depth = 1000 * 0.4 * Math.pow(D / 1000, 0.3); }
      const Ds = 0.5 * Math.cbrt(Wkg) * gm[1] * (o.nuke ? 0.7 : 1);
      if (Ds < D || o.he || o.nuke || !o.imp) { D = Ds; depth = Ds * 0.3; }
      D = Math.min(D, P.R * 2);
      res.crater = { D, depth: Math.min(depth, P.R) };
      ring(D / 2, "Crater", "#ffcf6b", `${B.fmtLen(D)} wide, ${B.fmtLen(res.crater.depth)} deep`);
      ring(D * 1.25, "Ejecta blanket", "#c9a46b", "Buried under debris thrown from the crater");
      if (E > 1e10) res.seismic = 0.67 * Math.log10(E) - 5.87;
      if (o.ground === "water" && D > 50) { res.tsunami = Math.min(D / 14.1, 4000) * (D / 2) / 100e3; res.notes.push(`Tsunami: roughly ${B.fmtLen(res.tsunami)} high 100 km away`); }
    }
    // Fireball
    const Rfb = o.nuke ? 70 * Math.pow(kt, 0.4) : 0.002 * Math.cbrt(E) * (E > 1e12 ? 1 : 0.5);
    if (E > 1e9) ring(Rfb, "Fireball", "#ff7a3d", "Vaporised; everything inside is plasma");
    // Overpressure rings
    const lvls = [[1e6, "1,000 kPa (145 psi)", "#ff3d6e", "Reinforced bunkers fail"], [138e3, "138 kPa (20 psi)", "#ff6b4a", "Concrete buildings flattened; near-total fatalities"], [34.5e3, "34 kPa (5 psi)", "#ffa94a", "Most houses collapse; widespread injuries"], [6.9e3, "7 kPa (1 psi)", "#9fd3ff", "Windows shatter; flying glass"]];
    for (const [p, label, col, desc] of lvls) ring(solveR(pAt, p, 0.01, cap), label, col, desc);
    // Thermal radiation
    if (E > 1e11 || o.nuke) {
      const eta = o.nuke ? 0.35 : hb > 1000 ? 0.1 : 0.003;
      const flu = (r) => { const rs = Math.sqrt(r * r + hb * hb); return eta * E * Math.exp(-rs / 40000) / ((hb > 0 ? 4 : 2) * PI * rs * rs); };
      ring(solveR(flu, 3.35e5, 1, cap), "3rd-degree burns", "#ff4fd8", "8 cal/cm2 of heat: skin burned through, fires start");
      ring(solveR(flu, 1.3e5, 1, cap), "1st-degree burns", "#ffb3ec", "Sunburn-like flash burns");
    }
    res.rings.sort((a, b) => a.r - b.r);
    // Global tier
    const U = P.U, me = P.mass / 5.972e24;
    const tiers = [
      [U, "The planet is gravitationally unbound: it disperses into a spreading cloud of rubble and vapour.", 6],
      [4e28 * me, "The whole crust and upper mantle melt: a global magma ocean.", 5],
      [5e27, "The oceans boil away; the surface is sterilised for thousands of years.", 4, true],
      [3e26, "Much of the atmosphere is blasted into space.", 4, true],
      [1e24, "Global firestorm from re-entering ejecta; complex life largely extinct.", 3],
      [1e23, "Mass extinction: impact winter, collapse of photosynthesis (Chicxulub class).", 3],
      [1e21, "Global climate disruption for years; crop failures worldwide.", 2],
      [1e19, "Regional catastrophe across a continent.", 2],
      [1e16, "City-scale destruction.", 1],
    ];
    res.tier = 0;
    for (const [th, txt, lvl, earthOnly] of tiers) if (E >= th && (!earthOnly || P.oceans)) { res.global.push(txt); res.tier = Math.max(res.tier, lvl); }
    if (E >= U) res.shatter = E / U;
    // Comparisons
    const ref = [[500, "a 9 mm pistol bullet"], [3.5e3, "a 7.62 mm rifle bullet"], [8.4e5, "a hand grenade"], [4.5e7, "a 155 mm artillery shell"], [2.1e9, "a 500 kg car bomb"], [4.6e10, "the MOAB bomb (11 t)"], [4.6e12, "the 2020 Beirut port explosion"], [6.3e13, "Hiroshima (15 kt)"], [2.1e15, "the Chelyabinsk meteor (500 kt)"], [6.3e16, "Castle Bravo (15 Mt)"], [2.1e17, "the Tsar Bomba (50 Mt)"], [8.4e17, "Krakatoa, 1883 (200 Mt)"], [6e20, "a year of world energy use"], [4.2e23, "the Chicxulub impact"], [3.8e26, "one second of the Sun's output"], [2.49e32, "Earth's gravitational binding energy"], [6.9e41, "the Sun's binding energy"], [1e44, "a supernova"]];
    let best = ref[0];
    for (const rr of ref) if (Math.abs(Math.log(E / rr[0])) < Math.abs(Math.log(E / best[0]))) best = rr;
    res.compare = { name: best[1], ratio: E / best[0] };
    return res;
  };

  // ---------------------------------------------------------------------------
  // Formatting
  // ---------------------------------------------------------------------------
  const sig = (v, n = 3) => { if (!isFinite(v)) return "∞"; const a = Math.abs(v); if (a === 0) return "0"; if (a >= 1e21 || a < 1e-3) return v.toExponential(n - 1).replace("e+", "e"); return Number(v.toPrecision(n)).toLocaleString("en-US", { maximumFractionDigits: 6 }); };
  B.sig = sig;
  B.fmtLen = (m) => { const a = Math.abs(m); if (a < 1e-7) return "0 m"; if (a >= 9.461e15 * 0.1) return sig(m / 9.461e15) + " ly"; if (a >= 1.496e10) return sig(m / 1.496e11) + " AU"; if (a >= 1000) return sig(m / 1000) + " km"; if (a >= 1) return sig(m) + " m"; if (a >= 0.01) return sig(m * 100) + " cm"; if (a >= 1e-3) return sig(m * 1000) + " mm"; return sig(m * 1e6) + " µm"; };
  B.fmtTime = (s) => { const a = Math.abs(s); if (a === 0) return "0 s"; if (a < 1e-6) return sig(s * 1e9) + " ns"; if (a < 1e-3) return sig(s * 1e6) + " µs"; if (a < 1) return sig(s * 1e3) + " ms"; if (a < 120) return sig(s) + " s"; if (a < 7200) return sig(s / 60) + " min"; if (a < 172800) return sig(s / 3600) + " h"; return sig(s / 86400) + " days"; };
  B.fmtSpeed = (v) => { if (v > 0.01 * C) return sig(v / C, 4) + " c"; if (v >= 10000) return sig(v / 1000) + " km/s"; return sig(v) + " m/s"; };
  B.fmtMass = (k) => { if (k >= 1e12) return sig(k) + " kg"; if (k >= 1000) return sig(k / 1000) + " t"; if (k >= 1) return sig(k) + " kg"; return sig(k * 1000) + " g"; };
  B.fmtE = (j) => { const a = Math.abs(j); if (a < 1e3) return sig(j) + " J"; if (a < 1e6) return sig(j / 1e3) + " kJ"; if (a < 1e9) return sig(j / 1e6) + " MJ"; if (a < 1e12) return sig(j / 1e9) + " GJ"; if (a < 1e15) return sig(j / 1e12) + " TJ"; return sig(j) + " J"; };
  B.fmtTNT = (j) => { const kg = j / TNT; if (kg < 1e-3) return sig(kg * 1e6) + " mg TNT"; if (kg < 1) return sig(kg * 1000) + " g TNT"; if (kg < 1000) return sig(kg) + " kg TNT"; if (kg < 1e6) return sig(kg / 1000) + " t TNT"; if (kg < 1e9) return sig(kg / 1e6) + " kt"; if (kg < 1e15) return sig(kg / 1e9) + " Mt"; return sig(kg / 1e9) + " Mt"; };
  B.fmtP = (p) => p >= 1e9 ? sig(p / 1e9) + " GPa" : p >= 1e6 ? sig(p / 1e6) + " MPa" : p >= 1e3 ? sig(p / 1e3) + " kPa" : sig(p) + " Pa";
})(window.BAL);
