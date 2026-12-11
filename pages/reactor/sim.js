// Gigawatt: the plant model.
// A 3,415 MWt two-loop pressurized water reactor with passive safety systems, modelled on the
// Westinghouse AP1000 (Vogtle 3 and 4, Sanmen, Haiyang). Lumped-parameter physics, cheap enough
// to run thousands of steps per frame:
//   neutronics  point kinetics (6 delayed groups), Doppler, moderator density (boron-dependent MTC),
//               voids, boron, control banks, xenon-135 / iodine-135, decay heat, burnup
//   primary     core, hot legs, steam generator tubes and cold legs as mixed nodes; pressurizer with
//               heaters, spray and insurge compression; saturated two-phase mode when it empties;
//               canned-motor pumps with coastdown; natural circulation; reflux condensation
//   core        average and hot-rod fuel/clad temperatures, CHF / DNB, uncovery and steam cooling,
//               zirconium-steam oxidation and hydrogen, clad burst, melting, relocation, vessel failure
//   secondary   two steam generators (mass + energy, swell/shrink), feed, turbine, steam dumps,
//               relief and safety valves, condenser, generator and grid
//   passive     core makeup tanks, accumulators, ADS stages 1-4, IRWST, PRHR heat exchanger,
//               passive containment cooling, cavity flooding, igniters and recombiners
//   containment steam/air/hydrogen atmosphere, heat sinks, burns, failure, fission-product release
// Everything can fail: by demand, by wear, by stress, or because you switched the protection off.
(function () {
  "use strict";
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const rnd = Math.random;

  // ---------------- water and steam ----------------
  // P (MPa), Tsat (°C), hf (kJ/kg), hfg (kJ/kg), rho_f, rho_g (kg/m³)
  const SAT = [
    [0.006, 36.2, 151.5, 2415.9, 993.5, 0.043], [0.01, 45.8, 191.8, 2392.8, 989.9, 0.068],
    [0.05, 81.3, 340.5, 2305.4, 971.0, 0.309], [0.1, 99.6, 417.5, 2257.5, 958.6, 0.59],
    [0.2, 120.2, 504.7, 2201.6, 942.9, 1.129], [0.5, 151.8, 640.1, 2107.4, 915.3, 2.668],
    [1, 179.9, 762.5, 2014.6, 887.1, 5.145], [2, 212.4, 908.5, 1889.8, 849.8, 10.04],
    [3, 233.9, 1008.3, 1794.9, 821.9, 15.0], [4, 250.4, 1087.4, 1713.5, 798.4, 20.09],
    [5, 263.9, 1154.5, 1639.7, 777.4, 25.35], [6, 275.6, 1213.7, 1570.8, 758.0, 30.82],
    [7, 285.8, 1267.4, 1504.9, 739.7, 36.53], [8, 295.0, 1317.1, 1441.1, 722.2, 42.51],
    [9, 303.3, 1363.7, 1378.4, 705.0, 48.79], [10, 311.0, 1408.0, 1319.3, 688.4, 55.43],
    [11, 318.1, 1450.3, 1255.0, 671.9, 62.48], [12, 324.7, 1491.3, 1193.0, 655.3, 70.0],
    [13, 330.9, 1531.4, 1131.3, 638.6, 78.1], [14, 336.7, 1570.9, 1068.9, 621.4, 86.9],
    [15, 342.2, 1610.2, 1000.5, 603.5, 96.7], [16, 347.4, 1649.7, 931.1, 584.5, 107.4],
    [17, 352.3, 1690.0, 857.4, 564.0, 119.5], [18, 357.0, 1732.0, 777.2, 541.0, 133.6],
    [19, 361.5, 1776.9, 689.4, 515.0, 150.6], [20, 365.8, 1827.2, 584.5, 490.0, 170.4],
    [21, 369.8, 1888.0, 446, 455, 200], [22, 373.7, 2000, 140, 400, 280],
  ];
  const LOGP = SAT.map((r) => Math.log(r[0]));
  const COLT = SAT.map((r) => r[1]);
  const COLRG = SAT.map((r) => r[5]);
  function seg(xs, x) {
    const n = xs.length - 1;
    if (x <= xs[0]) return [0, 0];
    if (x >= xs[n]) return [n - 1, 1];
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    return [lo, (x - xs[lo]) / (xs[lo + 1] - xs[lo])];
  }
  function satP(P, c) { const [i, f] = seg(LOGP, Math.log(Math.max(P, 1e-4))); return SAT[i][c] + (SAT[i + 1][c] - SAT[i][c]) * f; }
  const Tsat = (P) => satP(P, 1);
  const hfP = (P) => satP(P, 2) * 1e3;
  const hfgP = (P) => satP(P, 3) * 1e3;
  const rhof = (P) => satP(P, 4);
  const rhog = (P) => satP(P, 5);
  function Psat(T) { const [i, f] = seg(COLT, T); return Math.exp(LOGP[i] + (LOGP[i + 1] - LOGP[i]) * f); }
  // Temperature at which saturated vapour has this density (dew point of the containment atmosphere).
  function TdewRho(rho) { const [i, f] = seg(COLRG, rho); return COLT[i] + (COLT[i + 1] - COLT[i]) * f; }
  // Compressed liquid near 15 MPa: T (°C), rho (kg/m³), cp (kJ/kg·K)
  const LIQ = [[0, 1000, 4.22], [20, 1002, 4.16], [50, 992, 4.16], [100, 962, 4.2], [150, 922, 4.29], [200, 870, 4.45],
    [250, 806, 4.78], [270, 780, 5.0], [280, 764, 5.15], [290, 747, 5.38], [300, 727, 5.65], [310, 705, 5.98],
    [320, 681, 6.42], [330, 653, 7.1], [340, 619, 8.3], [345, 602, 9.2], [350, 578, 10.8], [360, 520, 20], [374, 400, 60]];
  const LT = LIQ.map((r) => r[0]);
  const LH = [0];
  for (let i = 1; i < LIQ.length; i++) LH.push(LH[i - 1] + 0.5 * (LIQ[i][2] + LIQ[i - 1][2]) * (LIQ[i][0] - LIQ[i - 1][0]));
  function liq(T, c) { const [i, f] = seg(LT, T); return LIQ[i][c] + (LIQ[i + 1][c] - LIQ[i][c]) * f; }
  const rhoL = (T) => liq(T, 1);
  const cpL = (T) => liq(T, 2) * 1e3;
  function hL(T) { const [i, f] = seg(LT, T); return (LH[i] + (LH[i + 1] - LH[i]) * f) * 1e3; }
  function PfromRhog(rho) { const [i, f] = seg(COLRG, rho); return Math.exp(LOGP[i] + (LOGP[i + 1] - LOGP[i]) * f); }
  const VLOOPS = 211.5;
  function Gsteam(P) { return 0.667 * Math.sqrt(Math.max(P, 0.001) * 1e6 * rhog(P)); }

  // ---------------- plant constants ----------------
  const PNOM = 3415e6, WNOM = 14300, WLOOP = WNOM / 2, WSTNOM = 1860, MWE = 1117;
  const HEFF = (MWE * 1e6) / WSTNOM;
  const VOL = { core: 41.5, hl: 12, sg: 38, cl: 35 };
  const VPZR = 59.5;
  const STEPS = 230;
  const TNL = 291.7, TFL = 300.9;
  const BETA6 = [0.000215, 0.001424, 0.001274, 0.002568, 0.000748, 0.000273];
  const LAM6 = [0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01];
  const DHA = [0.022, 0.014, 0.01, 0.006, 0.006, 0.004, 0.003];
  const DHL = [1, 0.1, 0.01, 1e-3, 1e-4, 1e-5, 1e-6];
  const XE = { lI: 2.93e-5, lX: 2.09e-5, sphi: 7.0e-5, gI: 0.0639, gX: 0.00237, worth: 2800 };
  const RODW = { sd: 6000, ctrl: 1500, ao: 700 };
  const ZR = 23000;
  const CORE_INV = 2.0e7; // volatile inventory, TBq I-131 equivalent
  const CT_V = 58000;
  const IRWST0 = 2.1e6, PCS0 = 2.987e6, CMT0 = 70000, ACC0 = 47760;
  const CYCLES = {
    boc: { name: "Beginning of cycle", beta: 0.0062, Lam: 2.0e-5, aB: 9.2, kd: 213, k0: 23000, boron: 1000 },
    eoc: { name: "End of cycle", beta: 0.0051, Lam: 1.7e-5, aB: 7.6, kd: 240, k0: 26000, boron: 20 },
  };
  const bankWorth = (pos, W) => { const x = 1 - clamp(pos / STEPS, 0, 1); return W * (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI)); };

  const INST = {
    pzrP: { name: "Pressurizer pressure", hi: 17.6, lo: 10.5 },
    pzrL: { name: "Pressurizer level", hi: 1.0, lo: 0.0 },
    tavg: { name: "RCS Tavg", hi: 318, lo: 275 },
    sg0: { name: "SG-1 level", hi: 100, lo: 0 },
    sg1: { name: "SG-2 level", hi: 100, lo: 0 },
    flux: { name: "Power range flux", hi: 1.2, lo: 0.0 },
  };

  function create(scenario = "full", cycle = "boc") {
    const cyc = CYCLES[cycle] || CYCLES.boc;
    const s = {
      scenario, cycle, cyc, t: 0, speed: 1, paused: false, lag: false,
      beta: cyc.beta, Lam: cyc.Lam,
      n: 1, Cp: new Float64Array(6), D: DHA.slice(), I: 1, X: 1, lnRate: 0, dndt: 0, sur: 0,
      rhoEx: 0, rho: 0, rp: {}, boron: cyc.boron, B: 0,
      rods: { sd: STEPS, ctrl: 200, ao: 190 },
      tripped: false, tripWhy: "", tripT: -1, atws: false, atwsT: 0,
      Pfis: 0, Pdec: 0, Pth: PNOM, Qcore: PNOM, Fq: 2.24, dTcore: 40,
      Tf: 640, Tc: 330, Tfh: 1150, Tch: 345, Tcl_ctr: 1700, dnb: false, dnbT: 0, dnbr: 2.1, pct: 345,
      T: { core: 321.1, hl: [321.1, 321.1], sg: [280.7, 280.7], cl: [280.7, 280.7] },
      Tin: 280.7, P: 15.51, Tpz: Tsat(15.51), Mliq: 0, Mfull: 0, Mpzw: 0, pzrLevel: 0.55, pzrSolid: false, satMode: false,
      alphaInv: 0, alphaCore: 0, cov: 1, stratified: false,
      pumps: [0, 1, 2, 3].map((i) => ({ id: ["1A", "1B", "2A", "2B"][i], on: true, w: 1, locked: false, wear: 0, tripT: -1 })),
      W: [WLOOP, WLOOP], Wcore: WNOM, flowFrac: 1, Wnc: 0,
      sg: [0, 1].map(() => ({ M: 80000, T: Tsat(5.76), P: 5.76, msiv: true, Wst: 946, Wfw: 946, Wsu: 0, wet: 1, nr: 50, wr: 50, slow: 1,
        porvPos: 0, safetyPos: 0, safetyOpen: false, safetyStuck: false, fwI: 0, sgtrA: 0, Wsgtr: 0, Q: 1715e6, Wrelief: 0, Wwater: 0,
        overfill: false, fwValve: null, sufw: false })),
      Phdr: 5.76, Wturb: WSTNOM, Wdump: 0, Tfw: 226.7, dumpPos: 0, condOK: true, mfpOn: [true, true], mfpAvail: true, mfiv: true, qReject: 0,
      turb: { latched: true, v: 1, speed: 1, loadRef: MWE, mwe: MWE, destroyed: false, breaker: true, syncT: 0, waterDamage: 0 },
      grid: true, acMain: true, acSafe: true, dc: true, batt: 1,
      dg: [0, 1].map(() => ({ st: "standby", t: 0 })),
      cmt: [0, 1].map(() => ({ act: false, M: CMT0, T: 48, failed: false, W: 0 })),
      acc: [0, 1].map(() => ({ M: ACC0, iso: false, W: 0 })),
      irwst: { M: IRWST0, T: 48, inj: false, recirc: false, Winj: 0, Wrec: 0 },
      prhr: { act: false, failed: false, Q: 0 },
      ads: [0, 0, 0, 0], adsCmd: [false, false, false, false], adsT: [-1, -1, -1, -1], adsFail: [false, false, false, false],
      pcs: { on: false, M: PCS0, W: 0, Q: 0 },
      cavity: { flood: false, M: 0 },
      rns: { on: false, Q: 0, W: 0 },
      cvs: { W: 0, Wb: 0 },
      psv: [0, 0], psvOpen: [false, false], psvStuck: [false, false],
      breaks: [], // { loc, A, label }
      S: false, sT: -1, sWhy: "", rcpTripPending: -1,
      ct: { Mv: 1450, Mair: 65400, H2: 0, Ts: 40, Tsh: 40, Pextra: 0, failed: false, leakA: 0, isolated: true, sump: 0, T: 40, P: 0.1013, h2pct: 0, stpct: 2, burnT: -1, Qin: 0 },
      rcsH2: 0,
      dmg: { clad: 0, melt: 0, ecr: 0, ecrH: 0, h2: 0, relocated: false, relocT: -1, lh: 0, breach: false, breachT: -1, mcci: 0, quench: false, coreGone: 0, uncoverT: 0, fuelCtrMelt: false },
      fp: { fuel: 1, rcs: 0, ct: 0, irwst: 0, sg: [0, 0], env: 0, dep: 0, rate: 0, coolantAct: 1 },
      doseRate: 0, dose: 0, maxRelRate: 0,
      jets: {},
      f: { tripBreakers: false, stuckRod: false, droppedRod: false, ejected: 0, rodWithdraw: false, rodStuckAll: false, dilution: false,
        sprayStuck: false, heatersOn: false, cond: false, govFail: false, svFail: false },
      inst: {},
      ctl: {
        rodMode: "auto", rodBank: "ctrl", rodCmd: 0, boronMode: "off", boronRate: 6,
        loadSet: MWE, ramp: 50, dumpMode: "auto", dumpMan: 0,
        heaters: "auto", spray: "auto", cvsMode: "auto", cvsMan: 0,
        fw: ["auto", "auto"], fwMan: [50, 50], mfp: true, sufw: "auto", porv: ["auto", "auto"],
        rpsArmed: true, dasArmed: true, esfArmed: true, adsArmed: true, pcsAuto: true,
        dgAuto: true, igniters: true, faultMode: "realistic", rcpAutoTrip: true,
      },
      log: [], logSeq: 0, alarms: {}, flags: {}, trend: [], trendT: 0, alarmT: 0,
      outcome: "Normal operation", ines: 0, worst: 0,
    };
    for (const k in INST) s.inst[k] = { mode: "ok", v: 0 };

    // ---------- helpers ----------
    function log(msg, lvl = "info") { s.log.push({ t: s.t, msg, lvl }); if (s.log.length > 500) s.log.shift(); s.logSeq++; }
    function once(key, msg, lvl) { if (s.flags[key]) return false; s.flags[key] = true; if (msg) log(msg, lvl); return true; }
    const modeMul = () => ({ off: 0, realistic: 1, frequent: 8, chaos: 30 })[s.ctl.faultMode] ?? 1;
    const demandFails = (p) => rnd() < Math.min(0.6, p * modeMul());
    function ind(key, v) {
      const c = s.inst[key];
      if (!c || c.mode === "ok") return v;
      if (c.mode === "high") return INST[key].hi;
      if (c.mode === "low") return INST[key].lo;
      return c.v;
    }
    const tavg = () => 0.5 * (0.5 * (s.T.hl[0] + s.T.hl[1]) + 0.5 * (s.T.cl[0] + s.T.cl[1]));
    const loadFrac = () => clamp(s.turb.mwe / MWE, 0, 1.1);
    const tref = () => TNL + (TFL - TNL) * clamp(s.turb.loadRef / MWE, 0, 1);

    // ---------- reactivity ----------
    function kmod() { return cyc.k0 - 2 * cyc.aB * s.boron; }
    function reactivityParts() {
      const Tm = 0.5 * (s.Tin + s.T.core);
      const dens = rhoL(Math.min(Tm, 372)) * (1 - s.alphaCore);
      const r = dens / rhoL(TNL);
      const ro = {
        excess: s.rhoEx,
        boron: -cyc.aB * s.boron * r * r,
        xenon: -XE.worth * s.X,
        doppler: -cyc.kd * (Math.sqrt(s.Tf + 273.15) - Math.sqrt(TNL + 273.15)),
        moderator: cyc.k0 * (r - 1) - (r < 1 ? 40000 : 6000) * (r - 1) * (r - 1),
        rods: -(bankWorth(s.rods.sd, RODW.sd) + bankWorth(s.rods.ctrl, RODW.ctrl) + bankWorth(s.rods.ao, RODW.ao)),
        faults: (s.f.ejected || 0) + (s.f.droppedRod ? -180 : 0) + (s.f.stuckRod && s.rods.sd < 5 ? 1100 : 0),
      };
      return ro;
    }
    function totalRho() { const r = reactivityParts(); s.rp = r; let t = 0; for (const k in r) t += r[k]; return t; }

    // ---------- events ----------
    function reactorTrip(why, viaDAS) {
      if (s.tripped) return;
      if (s.f.tripBreakers && !viaDAS) {
        if (!s.atws) { s.atws = true; s.atwsT = s.t; log(`Trip signal (${why}) but the reactor trip breakers did not open: ATWS`, "bad"); }
        return;
      }
      s.tripped = true; s.tripWhy = why; s.tripT = s.t; s.atws = false;
      log(`REACTOR TRIP: ${why}`, "warn");
      if (s.f.stuckRod) log("One rod cluster stuck fully withdrawn", "bad");
      turbineTrip("Reactor trip");
    }
    function turbineTrip(why) {
      if (!s.turb.latched) return;
      s.turb.latched = false;
      log(`Turbine trip: ${why}`, "warn");
      if (s.n > 0.15 && s.ctl.rpsArmed && !s.tripped) reactorTrip("Turbine trip");
      if (s.f.svFail || (s.turb.breaker && demandFails(0.002))) { s.f.svFail = true; log("Turbine stop valves failed to close", "bad"); }
    }
    function sSignal(why) {
      if (s.S) return;
      s.S = true; s.sT = s.t; s.sWhy = why;
      log(`SAFEGUARDS ACTUATION (S signal): ${why}`, "warn");
      reactorTrip("Safeguards actuation");
      turbineTrip("Safeguards actuation");
      for (const c of s.cmt) actuateCMT(c);
      actuatePRHR("S signal");
      if (s.mfiv) { s.mfiv = false; log("Main feedwater isolated"); }
      if (s.ct.isolated !== true) s.ct.isolated = true;
      if (s.ctl.rcpAutoTrip) s.rcpTripPending = s.t + 15;
    }
    function actuateCMT(c) {
      if (c.act || c.failed) return;
      if (!s.dc && !s.acSafe) { c.act = true; return; }
      if (demandFails(0.002)) { c.failed = true; log(`CMT-${s.cmt.indexOf(c) + 1} discharge valves failed to open`, "bad"); return; }
      c.act = true; log(`Core makeup tank ${s.cmt.indexOf(c) + 1} valves open`);
    }
    function actuatePRHR(why) {
      if (s.prhr.act || s.prhr.failed) return;
      if (demandFails(0.002)) { s.prhr.failed = true; log("PRHR discharge valve failed to open", "bad"); return; }
      s.prhr.act = true; log(`Passive residual heat removal in service (${why})`);
    }
    function openADS(st, why) {
      if (s.adsCmd[st]) return;
      if (!s.dc) { once("adsNoDC" + st, `ADS stage ${st + 1} cannot fire: no DC power`, "bad"); return; }
      s.adsCmd[st] = true; s.adsT[st] = s.t;
      if (demandFails(0.003)) { s.adsFail[st] = true; log(`ADS stage ${st + 1}: one valve train failed to open`, "bad"); }
      log(`ADS stage ${st + 1} opening${why ? " (" + why + ")" : ""}`, "warn");
      if (st === 3) openIRWST("ADS-4");
    }
    function openIRWST(why) { if (!s.irwst.inj) { s.irwst.inj = true; log(`IRWST injection squib valves fired (${why})`); } }
    function addBreak(loc, A, label) {
      s.breaks.push({ loc, A, label });
      log(`${label}`, "bad");
    }
    function sgtr(i, tubes) { s.sg[i].sgtrA += 3.8e-4 * tubes; log(`Steam generator ${i + 1} tube rupture (${tubes} tube${tubes > 1 ? "s" : ""})`, "bad"); }

    // ---------- electrical ----------
    function electrical(dt) {
      const genOK = s.turb.latched && s.turb.speed > 0.95 && s.turb.speed < 1.06 && !s.turb.destroyed && s.Phdr > 2;
      const before = s.acMain;
      s.acMain = s.grid || genOK;
      if (before && !s.acMain) log("Loss of main AC power: reactor coolant pumps, feed pumps and condenser lost", "bad");
      for (const [k, d] of s.dg.entries()) {
        if (d.st === "standby" && !s.acMain && s.ctl.dgAuto) {
          if (demandFails(0.02)) { d.st = "failed"; log(`Diesel generator ${k + 1} failed to start`, "bad"); }
          else { d.st = "starting"; d.t = 0; log(`Diesel generator ${k + 1} starting`); }
        } else if (d.st === "starting") {
          d.t += dt; if (d.t > 12) { d.st = "running"; d.t = 0; log(`Diesel generator ${k + 1} running`); }
        } else if (d.st === "running") {
          d.t += dt;
          if (rnd() < dt * 2e-5 * modeMul()) { d.st = "failed"; log(`Diesel generator ${k + 1} tripped (fuel/cooling fault)`, "bad"); }
          if (s.acMain && d.t > 300) { d.st = "standby"; log(`Diesel generator ${k + 1} back to standby`); }
        }
      }
      const dgUp = s.dg.some((d) => d.st === "running");
      s.acSafe = s.acMain || dgUp;
      if (!s.acSafe) {
        const was = s.batt;
        s.batt = Math.max(0, s.batt - dt / (72 * 3600));
        if (was > 0.5 && s.batt <= 0.5) log("Class 1E batteries at 50% (36 h left)", "warn");
        if (was > 0 && s.batt <= 0) log("Batteries exhausted: no DC power. Instruments and automatic actuation lost", "bad");
      } else s.batt = Math.min(1, s.batt + dt / (10 * 3600));
      s.dc = s.batt > 0 || s.acSafe;
      if (!s.dc) {
        // Fail-safe: PRHR and CMT air-operated valves fail open without power.
        if (!s.prhr.act && !s.prhr.failed) { s.prhr.act = true; log("PRHR valve failed open on loss of power (by design)"); }
        for (const c of s.cmt) if (!c.act && !c.failed) c.act = true;
      }
    }

    // ---------- protection, safeguards and control ----------
    function protection(dt) {
      const n = s.n, P = s.P;
      const pwr = s.Pth / PNOM;
      let why = null;
      if (s.ctl.rpsArmed && !s.tripped) {
        const minW = Math.min(s.W[0], s.W[1]);
        if (n > 1.09) why = "High neutron flux (109%)";
        else if (n > 0.1 && s.dndt > 0.025) why = "Positive flux rate";
        else if (pwr > 0.1 && s.dnbr < 1.3) why = "Overtemperature ΔT (DNB margin)";
        else if (pwr > 0.1 && s.dTcore > 41 * 1.16) why = "Overpower ΔT";
        else if (P > 16.55) why = "High pressurizer pressure";
        else if (P < 12.4 && n > 0.05) why = "Low pressurizer pressure";
        else if (s.pzrLevel > 0.92) why = "High pressurizer level";
        else if (n > 0.1 && minW < 0.87 * WLOOP) why = "Low reactor coolant flow";
        else if (n > 0.1 && s.pumps.some((p) => p.on && p.w < 0.9 && s.t - p.tripT > 30)) why = "RCP underspeed";
        else if (s.sg.some((g) => g.nr < 12)) why = "Low steam generator level";
        else if (s.sg.some((g) => g.nr > 85)) why = "High-2 steam generator level";
      }
      if (why) reactorTrip(why);
      // Diverse actuation system: its own sensors and its own way to cut rod power.
      if (s.ctl.dasArmed && !s.tripped) {
        if (P > 17.1) reactorTrip("DAS: high pressurizer pressure", true);
        else if (s.atws && s.t - s.atwsT > 8) reactorTrip("DAS: diverse trip after failed reactor trip", true);
        else if (s.sg.every((g) => g.wr < 25) && n > 0.05) reactorTrip("DAS: low steam generator level", true);
      }
      // Safeguards
      const minPs = Math.min(...s.sg.map((g) => g.P));
      if (s.ctl.esfArmed && !s.S) {
        if (P < 11.8) sSignal("Low pressurizer pressure");
        else if (minPs < 4.6 && s.T.cl[0] > 200) sSignal("Low steam line pressure");
        else if (s.ct.P > 0.115) sSignal("High containment pressure");
        else if (s.satMode && s.alphaInv > 0.02) sSignal("Pressurizer empty");
      }
      if (s.ctl.esfArmed) {
        if (minPs < 4.6 && s.T.cl[0] > 200) for (const [i, g] of s.sg.entries()) if (g.msiv) { g.msiv = false; log(`MSIV ${i + 1} closed (low steam line pressure)`); }
        if (s.ct.P > 0.17) {
          for (const [i, g] of s.sg.entries()) if (g.msiv) { g.msiv = false; log(`MSIV ${i + 1} closed (containment high-2)`); }
          if (s.ctl.pcsAuto && !s.pcs.on) { s.pcs.on = true; log("Passive containment cooling water draining onto the shell"); }
        }
        if (s.sg.some((g) => g.wr < 30) || (s.sg.every((g) => g.nr < 10) && !s.mfpAvail)) actuatePRHR("low steam generator level");
        if (s.sg.some((g) => g.nr > 80) && s.mfiv) { s.mfiv = false; log("Main feedwater isolated (SG high-2 level)"); turbineTrip("SG high-2 level"); }
        if (s.pzrLevel > 0.95 && s.prhr.act === false && s.S) actuatePRHR("high pressurizer level");
      }
      if (s.rcpTripPending > 0 && s.t >= s.rcpTripPending) {
        s.rcpTripPending = -1;
        for (const p of s.pumps) if (p.on) { p.on = false; p.tripT = s.t; }
        log("Reactor coolant pumps tripped (CMT actuation)");
      }
      // ADS
      if (s.ctl.adsArmed && s.dc) {
        const acts = s.cmt.filter((c) => c.act);
        const lvl = acts.length ? Math.min(...acts.map((c) => c.M / CMT0)) : 1;
        if (lvl < 0.675) openADS(0, "CMT level 67.5%");
        if (s.adsCmd[0] && s.t - s.adsT[0] > 70) openADS(1);
        if (s.adsCmd[1] && s.t - s.adsT[1] > 120) openADS(2);
        if (lvl < 0.2 && s.adsCmd[2] && s.t - s.adsT[2] > 60) openADS(3, "CMT level 20%");
        if (s.irwst.inj && !s.irwst.recirc && s.irwst.M < 0.3 * IRWST0) { s.irwst.recirc = true; log("Containment recirculation valves open"); }
      }
    }

    function controls(dt) {
      const c = s.ctl;
      // Rods
      let speed = 0, bank = c.rodBank;
      if (!s.tripped || s.atws) {
        if (c.rodMode === "auto" && !s.tripped && s.turb.latched && s.turb.mwe > 0.15 * MWE) {
          bank = "ctrl";
          const e = ind("tavg", tavg()) - tref() + (s.turb.mwe - ind("flux", s.n) * MWE) / MWE * 4;
          if (Math.abs(e) > 0.8) speed = -Math.sign(e) * clamp(8 + 30 * (Math.abs(e) - 0.8), 8, 72);
        } else if (c.rodCmd) speed = c.rodCmd * 72;
      } else if (c.rodCmd < 0) speed = -72; // driving in is always allowed
      if (s.f.rodWithdraw && !s.tripped) { speed = 72; bank = "ctrl"; }
      if (s.f.rodStuckAll && !s.f.rodWithdraw) speed = 0;
      if (speed) s.rods[bank] = clamp(s.rods[bank] + (speed / 60) * dt, 0, STEPS);
      if (s.tripped) {
        const k = (STEPS * dt) / 2.4;
        s.rods.sd = Math.max(0, s.rods.sd - k); s.rods.ctrl = Math.max(0, s.rods.ctrl - k); s.rods.ao = Math.max(0, s.rods.ao - k);
      }
      // Boron (CVS makeup: feed and bleed)
      let mode = c.boronMode;
      if (s.f.dilution) mode = "dilute";
      s.cvs.Wb = s.acSafe && mode !== "off" ? (s.f.dilution ? 12 : clamp(c.boronRate, 0, 12)) : 0;
      s.cvs.Cin = mode === "borate" ? 4375 : 0;
      // Pressurizer pressure
      const Pi = ind("pzrP", s.P);
      let heat = 0, spray = 0;
      if (c.heaters === "on" || s.f.heatersOn) heat = 1.6e6;
      else if (c.heaters === "auto") heat = clamp((15.55 - Pi) / 0.14 + 0.5, 0, 1) * 0.4e6 + (Pi < 15.35 ? 1.2e6 : 0);
      if (s.pzrLevel < 0.12 && !s.f.heatersOn) heat = 0;
      if (!s.acSafe) heat = 0;
      if (c.spray === "open") spray = 1; else if (c.spray === "auto") spray = clamp((Pi - 15.65) / 0.2, 0, 1);
      if (s.f.sprayStuck) spray = 1;
      s.heaterQ = heat; s.sprayPos = spray;
      // Pressurizer level / CVS makeup
      const Lprog = clamp(0.25 + ((tavg() - TNL) / (TFL - TNL)) * 0.3, 0.25, 0.55);
      s.Lprog = Lprog;
      let Wc = 0;
      if (c.cvsMode === "auto") Wc = clamp(40 * (Lprog - ind("pzrL", s.pzrLevel)), -6, 9.5);
      else if (c.cvsMode === "manual") Wc = clamp(c.cvsMan, -6, 9.5);
      if (s.pzrLevel > 0.9 && Wc > 0 && c.cvsMode === "auto") Wc = 0;
      if (s.P > 17.5 || !s.acSafe) Wc = Math.min(Wc, 0);
      if (s.pzrLevel < 0.17 && Wc < 0) Wc = 0; // letdown isolates
      s.cvs.W = Wc;
      // Feedwater
      s.mfpAvail = c.mfp && s.acMain && s.condOK && s.mfiv && s.mfpOn.some((x) => x);
      const cap = s.mfpAvail ? 1180 * (s.mfpOn.filter((x) => x).length / 2) * 2 : 0;
      for (const [i, g] of s.sg.entries()) {
        const L = ind("sg" + i, g.nr);
        let W = 0;
        if (c.fw[i] === "auto") {
          const err = 50 - L;
          g.fwI = clamp(g.fwI + 0.6 * err * dt, -300, 300);
          W = g.Wst + 25 * err + g.fwI;
        } else W = (c.fwMan[i] / 100) * 1180;
        if (g.fwValve === "open") W = 1e9;
        if (g.fwValve === "closed") W = 0;
        g.Wfw = clamp(W, 0, cap / 2);
        // Startup feed: motor-driven, diesel-backed, cold.
        if (c.sufw === "on") g.sufw = true;
        else if (c.sufw === "off") g.sufw = false;
        else { if (g.nr < 30 && g.Wfw < 50) g.sufw = true; if (g.nr > 55 || g.Wfw > 100) g.sufw = false; }
        g.Wsu = g.sufw && s.acSafe && g.nr < 80 ? 45 : 0;
      }
      // Turbine and generator
      const t = s.turb;
      const mech = t.latched || t.v > 0 ? s.Wturb * HEFF * Math.pow(clamp(s.Phdr / 5.76, 0, 1.2), 0.15) / 1e6 : 0;
      if (t.latched && !t.destroyed) {
        if (t.breaker) {
          const rr = (c.ramp / 60) * dt;
          t.loadRef += clamp(c.loadSet - t.loadRef, -rr, rr);
          if (s.tripped) t.loadRef = 0;
          t.v = clamp(t.v + (((t.loadRef - mech) / MWE) * 0.6 - (t.v > 1.05 ? 0.1 : 0)) * dt, 0, 1.08);
          t.speed += (1 - t.speed) * Math.min(1, dt * 2);
          t.mwe = mech;
        } else {
          const elec = s.grid ? 0 : 55; // islanded on house load
          const gov = s.f.govFail ? 0 : (((elec - mech) / MWE) * 1.5 - (t.speed - 1) * 25);
          t.v = clamp(t.v + clamp(gov, -4, 1) * dt, 0, 1.08);
          t.speed += ((mech - elec) / (12 * MWE)) * dt;
          t.mwe = 0;
          if (s.grid && Math.abs(t.speed - 1) < 0.01 && s.Phdr > 4 && !s.tripped) {
            t.syncT += dt;
            if (t.syncT > 20) { t.breaker = true; t.syncT = 0; t.loadRef = mech; log("Generator synchronized to the grid"); }
          } else t.syncT = 0;
        }
        if (t.speed > 1.1) turbineTrip("Overspeed (110%)");
      } else {
        t.mwe = 0;
        if (!s.f.svFail) t.v = Math.max(0, t.v - dt * 5);
        t.breaker = false;
        t.speed += (mech / (12 * MWE)) * dt - dt * (0.0006 + 0.0004 * t.speed);
        t.speed = Math.max(0, t.speed);
        if (t.speed > 1.25 && !t.destroyed) {
          t.destroyed = true; t.v = 0; s.f.svFail = false;
          log("TURBINE DISINTEGRATED at 125% speed: blades through the casing, hall on fire", "bad");
          s.turbSteamLeak = 0.25;
        }
      }
      // Steam dumps (40% to condenser)
      let dpos = 0;
      if (c.dumpMode === "manual") dpos = c.dumpMan / 100;
      else if (c.dumpMode === "auto") {
        const Ta = ind("tavg", tavg());
        if (!t.latched || !t.breaker) dpos = clamp((Ta - (TNL + 0.6)) / 6, 0, 1);
        else dpos = clamp((Ta - tref() - 2.8) / 8, 0, 1);
      }
      if (!s.condOK) dpos = 0;
      s.dumpPos += clamp(dpos - s.dumpPos, -dt * 0.5, dt * 2);
    }

    // ---------- neutronics ----------
    function neutronics(dt) {
      const rhoPcm = totalRho();
      const rho = rhoPcm * 1e-5;
      s.rho = rho;
      const b = s.beta, L = s.Lam, sc = b / 0.0065;
      if (s._hold != null) {
        s.n = s._hold;
        for (let i = 0; i < 6; i++) s.Cp[i] = (BETA6[i] * sc * s.n) / (L * LAM6[i]);
      }
      let den = 1 - (dt * (rho - b)) / L, num = s.n + dt * 2.5e-6;
      for (let i = 0; i < 6; i++) {
        const bi = BETA6[i] * sc, li = LAM6[i], q = 1 + dt * li;
        den -= (dt * dt * li * bi) / (L * q);
        num += (dt * li * s.Cp[i]) / q;
      }
      if (den < 0.02) den = 0.02;
      const n0 = s.n;
      const n = s._hold != null ? s._hold : Math.max(1e-12, num / den);
      for (let i = 0; i < 6; i++) { const bi = BETA6[i] * sc, li = LAM6[i]; s.Cp[i] = (s.Cp[i] + (dt * bi * n) / L) / (1 + dt * li); }
      s.n = n;
      const lr = Math.log(n / n0) / dt;
      const k = Math.min(1, dt / 1.0);
      s.lnRate += (lr - s.lnRate) * k;
      s.dndt = s.lnRate * n;
      s.sur = (s.lnRate * 60) / Math.LN10;
      // decay heat, xenon, burnup
      for (let j = 0; j < 7; j++) s.D[j] = (s.D[j] + dt * DHL[j] * DHA[j] * n) / (1 + dt * DHL[j]);
      const phi = Math.min(n, 3);
      s.I = (s.I + dt * XE.lI * phi) / (1 + dt * XE.lI);
      const Kx = XE.lX + XE.sphi, gs = XE.gI + XE.gX;
      s.X = (s.X + (dt * Kx * (XE.gX * phi + XE.gI * s.I)) / gs) / (1 + dt * (XE.lX + XE.sphi * phi));
      s.rhoEx -= (dt * phi * 8) / 86400;
      const gone = s.dmg.coreGone;
      s.Pfis = 0.935 * n * PNOM * (1 - gone);
      let dsum = 0; for (let j = 0; j < 7; j++) dsum += s.D[j];
      s.Pdec = dsum * PNOM;
    }

    // ---------- flows ----------
    function brk(A, P, Pb, T, alpha) {
      if (A <= 0 || P <= Pb + 1e-4) return [0, 0];
      const dp = (P - Pb) * 1e6;
      const ts = Tsat(P);
      let Gl = 0.61 * Math.sqrt(2 * rhoL(Math.min(T, ts)) * dp);
      if (ts - T < 3) Gl *= 0.55;
      const rg = rhog(P);
      const Gg = P / Pb > 1.8 ? Gsteam(P) : 0.8 * rg * Math.sqrt((2 * dp) / rg);
      return [A * ((1 - alpha) * Gl + alpha * Gg), A * alpha * Gg];
    }
    const fl = {};
    function flows(dt) {
      // pumps
      let pf = 0;
      for (const p of s.pumps) {
        const powered = p.on && s.acMain && !p.locked;
        if (p.locked) p.w = Math.max(0, p.w - dt * 4);
        else if (powered) p.w = Math.min(1, p.w + dt / 15);
        else p.w = Math.max(0, p.w - (dt * (p.w * p.w + 0.01)) / 12);
        pf += p.w / 4;
      }
      const a = s.alphaInv;
      const head = a < 0.15 ? 1 : clamp(1 - (a - 0.15) * 1.8, 0.15, 1);
      const Qc = Math.max(0, s.Qcore);
      const fill = clamp((1 - a - 0.9) / 0.08, 0, 1);
      s.Wnc = 0;
      for (let i = 0; i < 2; i++) {
        const pa = s.pumps[2 * i], pb = s.pumps[2 * i + 1];
        let wp = (WNOM / 4) * (pa.w + pb.w) * head;
        if (pa.locked || pb.locked) wp *= 0.85;
        const g = s.sg[i];
        const sink = clamp((s.T.hl[i] - g.T) / 6, 0, 1) * g.wet;
        const wnc = 0.5 * 1.29 * Math.cbrt(Qc) * sink * fill + (i === 0 && s.prhr.act ? 0.25 * 1.29 * Math.cbrt(Qc) * fill : 0);
        s.Wnc += wnc;
        s.W[i] = wp + wnc * (1 - clamp(wp / (WLOOP * 0.1), 0, 1)) + 15;
      }
      s.Wcore = s.W[0] + s.W[1];
      s.flowFrac = s.Wcore / WNOM;
      s.pumpFrac = pf;
      // primary outflows
      const P = s.P, Pc = s.ct.P;
      const frac = s.satMode ? clamp((s.Mfull - s.Mliq) / s.Mfull, 0, 1) : 0;
      const strat = s.stratified;
      const alphaFor = (loc) => {
        if (loc === "pzr") return s.satMode ? 0.9 : s.pzrLevel > 0.92 ? 0.15 : 1;
        if (!s.satMode) return 0;
        if (loc === "hl") return strat ? clamp(frac * 1.6, 0, 1) : frac;
        return strat ? clamp((frac - 0.3) / 0.4, 0, 1) : frac; // cold leg, DVI, vessel
      };
      const Tloc = (loc) => (loc === "hl" ? s.T.hl[1] : loc === "pzr" ? s.Tpz : loc === "core" ? s.T.core : 0.5 * (s.T.cl[0] + s.T.cl[1]));
      fl.out = 0; fl.outV = 0; fl.toCt = 0; fl.toCtV = 0; fl.toCtT = 0; fl.toIrw = 0; fl.toIrwV = 0; fl.pzrV = 0; fl.brk = [];
      const open = s.dmg.breach;
      const addOut = (W, Wv, dest, loc) => {
        fl.out += W; fl.outV += Wv;
        if (loc === "pzr" && !s.satMode) fl.pzrV += Wv;
        if (dest === "ct") { fl.toCt += W; fl.toCtV += Wv; fl.toCtT = Tloc(loc); } else { fl.toIrw += W; fl.toIrwV += Wv; }
      };
      for (const b of s.breaks) {
        const [W, Wv] = brk(b.A, P, Pc, Tloc(b.loc), alphaFor(b.loc));
        b.W = W; addOut(W, Wv, "ct", b.loc); fl.brk.push(W);
      }
      if (open) { const [W, Wv] = brk(0.3, P, Pc, s.T.core, alphaFor("cl")); addOut(W, Wv, "ct", "cl"); }
      // pressurizer safety valves
      for (let i = 0; i < 2; i++) {
        const set = 17.24 + i * 0.05;
        if (!s.psvOpen[i] && P > set) {
          s.psvOpen[i] = true; log(`Pressurizer safety valve ${i + 1} lifted`, "warn");
          if (demandFails(0.004) || (s.pzrLevel > 0.95 && rnd() < 0.15)) { s.psvStuck[i] = true; log(`Pressurizer safety valve ${i + 1} STUCK OPEN`, "bad"); }
        }
        if (s.psvOpen[i] && P < 16.4 && !s.psvStuck[i]) { s.psvOpen[i] = false; log(`Pressurizer safety valve ${i + 1} reseated`); }
        const pos = s.psvOpen[i] ? (s.psvStuck[i] ? 1 : clamp((P - 16.4) / 0.9, 0.1, 1)) : 0;
        s.psv[i] = pos;
        const [W, Wv] = brk(0.0031 * pos, P, Pc, s.Tpz, alphaFor("pzr"));
        addOut(W, Wv, "ct", "pzr");
      }
      // ADS
      const adsA = [0.008, 0.032, 0.032, 0.2];
      for (let st = 0; st < 4; st++) {
        if (s.adsCmd[st]) s.ads[st] = Math.min(1, s.ads[st] + dt / (st === 3 ? 0.5 : 30));
        const A = adsA[st] * s.ads[st] * (s.adsFail[st] ? 0.5 : 1);
        if (A <= 0) continue;
        if (st < 3) { const [W, Wv] = brk(A, P, Pc + 0.01, s.Tpz, alphaFor("pzr")); addOut(W, Wv, "irwst", "pzr"); }
        else { const [W, Wv] = brk(A, P, Pc, s.T.hl[0], alphaFor("hl")); addOut(W, Wv, "ct", "hl"); }
      }
      // SG tube rupture
      for (const g of s.sg) {
        const [W] = brk(g.sgtrA, P, g.P, s.T.hl[s.sg.indexOf(g)], 0);
        g.Wsgtr = W; fl.out += W;
      }
      // injections
      fl.inj = 0; fl.injE = 0; fl.injB = 0;
      const inj = (W, T, C) => { fl.inj += W; fl.injE += W * hL(T); fl.injB += W * C; };
      const draining = s.satMode && s.alphaInv > 0.04;
      for (const c of s.cmt) {
        c.W = 0; c.Wrc = 0;
        if (!c.act || c.M <= 0) continue;
        if (draining) { c.W = Math.min(c.M / dt, 60 * Math.sqrt(c.M / CMT0)); inj(c.W, c.T, 3400); }
        else c.Wrc = 20;
      }
      for (const a2 of s.acc) {
        a2.W = 0;
        if (a2.iso || a2.M <= 0) continue;
        const Vg = 56.6 - a2.M / 995;
        const Pa = 4.83 * Math.pow(8.6 / Vg, 1.3);
        a2.P = Pa;
        if (Pa > P) { a2.W = Math.min(a2.M / dt, 0.018 * Math.sqrt(2 * 995 * (Pa - P) * 1e6)); inj(a2.W, 40, 2700); }
      }
      const irw = s.irwst;
      irw.Winj = 0; irw.Wrec = 0;
      if (irw.inj && irw.M > 1000) {
        const head = Pc + (1000 * 9.81 * (2 + 6 * irw.M / IRWST0)) / 1e6;
        if (head > P) { irw.Winj = Math.min(irw.M / dt, 0.048 * Math.sqrt(2 * 1000 * (head - P) * 1e6)); inj(irw.Winj, irw.T, 2700); }
      }
      if (irw.recirc && s.ct.sump > 1000) {
        const head = Pc + (1000 * 9.81 * 3) / 1e6;
        if (head > P) { irw.Wrec = Math.min(s.ct.sump / dt, 0.04 * Math.sqrt(2 * 1000 * (head - P) * 1e6)); inj(irw.Wrec, Math.min(s.ct.T, 100), 2400); }
      }
      s.rns.W = 0;
      if (s.rns.on && s.acSafe && P < 1.1) { s.rns.W = 110 * Math.sqrt((1.1 - P) / 1.1); inj(s.rns.W, 40, 2700); }
      if (s.cvs.W > 0) inj(s.cvs.W, 50, s.boron);
      else if (s.cvs.W < 0) fl.out += -s.cvs.W;
      s.fastPhase = fl.out / Math.max(s.Mliq, 1) > 0.004 || s.pzrSolid;
    }

    // ---------- primary thermal-hydraulics ----------
    function primary(dt) {
      const P = s.P, ts = Tsat(P);
      // Fq: control rods deep at power, dropped or ejected rods.
      const ctrlIn = 1 - s.rods.ctrl / STEPS;
      const prel = s.Pth / PNOM;
      s.Fq = 2.15 + 0.7 * ctrlIn * Math.min(1, prel) + 0.25 * (1 - s.rods.ao / STEPS) * Math.min(1, prel) + (s.f.droppedRod ? 0.35 : 0) +
        (s.f.ejected ? 0.8 + 2.5 * Math.max(0, 1 - Math.min(prel, 1)) : 0);
      const oxCore = s.oxQ || 0;
      const gone = s.dmg.coreGone;
      const Pfuel = (0.974 * s.Pfis + s.Pdec * (1 - gone) + oxCore);
      const Pdirect = 0.026 * s.Pfis;
      // mixed inlet
      s.Tin = (s.W[0] * s.T.cl[0] + s.W[1] * s.T.cl[1]) / (s.W[0] + s.W[1]);
      const Tcm = 0.5 * (s.Tin + s.T.core);
      const cov = s.cov, ac = s.alphaCore, ff = s.flowFrac;
      // average fuel and clad
      const Cf = 2.85e7, Cc = 6.6e6, UAg = 11.8e6;
      const UAh = 114e6 * (0.25 + 0.75 * Math.pow(ff, 0.8)) * (1 - 0.6 * ac) * cov + 0.4e6 * (1 - cov);
      const Tf = (Cf * s.Tf + dt * (Pfuel + UAg * s.Tc)) / (Cf + dt * UAg);
      let Tc = (Cc * s.Tc + dt * (UAg * Tf + UAh * Tcm)) / (Cc + dt * (UAg + UAh));
      if (cov > 0.98 && !s.dnb && Tc > ts + 12) Tc = ts + 12;
      const Qclad = UAg * (Tf - Tc) - (Cc * (Tc - s.Tc)) / dt;
      s.Tf = Tf; s.Tc = Tc;
      // hot rod (per metre of the hottest rod)
      const uncovered = cov < 0.97;
      const floc = uncovered ? s.Fq * (cov <= 0.5 ? 1 : Math.max(0.55, Math.sin(Math.PI * cov))) : s.Fq;
      const qAvg = 18700 * ((0.974 * s.Pfis + s.Pdec) / PNOM);
      const q = qAvg * floc;
      const Thc = s.Tin + (s.T.core - s.Tin) * 1.35;
      let H;
      const ox = s.oxH || 0;
      const Tk = s.Tch + 273.15, Tsk = Math.max(ts, Thc) + 273.15;
      const rad = 0.0298 * 0.6 * 5.67e-8 * (Tk * Tk + Tsk * Tsk) * (Tk + Tsk);
      if (uncovered) H = 0.0298 * (2 + 80 * cov + 300 * ff * cov) + rad * 0.04;
      else if (s.dnb) H = 0.0298 * 280 + rad;
      else H = 1100 * (0.15 + 0.85 * Math.pow(ff, 0.8)) * (1 - 0.6 * ac);
      const G = 50, Cfh = 164, Cch = 40;
      const Tfh = (Cfh * s.Tfh + dt * (q + G * s.Tch)) / (Cfh + dt * G);
      let Tch = (Cch * s.Tch + dt * (G * Tfh + H * Thc + ox)) / (Cch + dt * (G + H));
      const qout = G * (Tfh - Tch);
      if (!uncovered && !s.dnb) {
        const dTnb = 5 + 25 * Math.pow(Math.max(qout, 0) / 43000, 0.25);
        if (Tch > ts + dTnb) Tch = ts + dTnb;
      }
      s.Tfh = Tfh; s.Tch = Tch;
      s.Tcl_ctr = Tch + 1.6 * (Tfh - Tch);
      // critical heat flux
      const sub = clamp(ts - s.T.core, 0, 60);
      let pf = P > 15.5 ? 1 - 0.08 * (P - 15.5) : P > 7 ? 1 + 0.05 * (15.5 - P) : 1.43 * Math.pow(Math.max(P, 0.1) / 7, 0.3);
      const chf = 93000 * (0.25 + 0.75 * Math.pow(ff, 0.75)) * Math.max(0.2, pf) * ((1 + 0.025 * sub) / 1.6) * Math.pow(1 - Math.min(ac, 0.95), 1.5);
      const qhs = qAvg * s.Fq;
      s.dnbr = qhs > 50 ? clamp(chf / qhs, 0, 9.99) : 9.99;
      if (!uncovered) {
        if (!s.dnb && s.dnbr < 1) { s.dnb = true; once("dnb", "Departure from nucleate boiling at the hot spot: cladding blanketed by steam", "bad"); }
        else if (s.dnb && s.dnbr > 1.3 && Tch < ts + 150) s.dnb = false;
      } else s.dnb = false;
      if (s.dnb) s.dnbT += dt;
      s.pct = Math.max(Tch, Tc);
      // node energy balances
      const cpN = (T) => cpL(Math.min(T, 360));
      const Mn = (T, V, a) => rhoL(Math.min(T, 372)) * V * Math.max(0.15, 1 - a);
      const W = s.W;
      const Qsg = [0, 0];
      let Qreflux = 0;
      for (let i = 0; i < 2; i++) {
        const g = s.sg[i];
        const UA = 61.2e6 * (0.3 + 0.7 * Math.pow(clamp(W[i] / WLOOP, 0, 1.2), 0.8)) * g.wet;
        const Tp = s.T.sg[i] + 0.5 * (s.T.hl[i] - s.T.sg[i]);
        Qsg[i] = UA * (Tp - g.T);
        if (s.satMode && s.alphaInv > 0.08 && s.pumpFrac < 0.2) {
          const qr = 61.2e6 * 0.35 * g.wet * Math.max(0, ts - g.T);
          Qreflux += qr; Qsg[i] = Qsg[i] * 0.3; g.Q = Qsg[i] + qr;
        } else g.Q = Qsg[i];
      }
      // PRHR
      const irw = s.irwst;
      s.prhr.Q = 0; s.prhr.Qs = 0;
      if (s.prhr.act && irw.M > 2e5) {
        const f = (s.satMode && s.stratified && s.alphaInv > 0.4 ? 0.5 : 1) * (s.pumpFrac > 0.3 ? 1.4 : 1);
        const fs = s.satMode ? clamp((s.alphaInv - 0.05) / 0.15, 0, 1) : 0;
        s.prhr.Q = Math.max(0, 0.55e6 * f * (s.T.hl[0] - irw.T)) * (1 - fs);
        s.prhr.Qs = Math.max(0, 0.55e6 * 0.8 * (ts - irw.T)) * fs;
      }
      // RNS shutdown cooling
      s.rns.Q = s.rns.on && s.acSafe && P < 3.0 && s.T.hl[1] < 180 ? Math.max(0, 0.4e6 * (s.T.hl[1] - 35)) : 0;
      // CMT recirculation (cold borated water in, hot water out)
      let Qcmt = 0, Bcmt = 0;
      for (const c of s.cmt) {
        if (!c.Wrc) continue;
        const Tcl = 0.5 * (s.T.cl[0] + s.T.cl[1]);
        const q2 = c.Wrc * Math.max(0, hL(Tcl) - hL(c.T));
        Qcmt += q2; c.T += (q2 * dt) / (c.M * 4300 + 1e6); Bcmt += c.Wrc * (3400 - s.boron);
      }
      // pump heat
      const Qp = [0, 1].map((i) => 3.75e6 * (Math.pow(s.pumps[2 * i].w, 3) + Math.pow(s.pumps[2 * i + 1].w, 3)));
      // injection
      const Winj = fl.inj, hInj = Winj > 0 ? fl.injE / Winj : 0;
      const Tinj = Winj > 0 ? clamp(hInj / 4200, 10, 300) : 0;
      // core
      const ac2 = s.alphaCore;
      const Mc = Mn(s.T.core, VOL.core, ac2), cc = cpN(s.T.core);
      const hin = (s.W[0] * hL(s.T.cl[0]) + s.W[1] * hL(s.T.cl[1])) / s.Wcore;
      let dTc = (s.Wcore * (hin - hL(s.T.core)) + Qclad + Pdirect) / (Mc * cc);
      s.T.core += dTc * dt;
      s.Qcore = Qclad + Pdirect;
      s.Pth = Qclad + Pdirect;
      for (let i = 0; i < 2; i++) {
        const Mh = Mn(s.T.hl[i], VOL.hl, s.alphaInv), ch = cpN(s.T.hl[i]);
        let q2 = W[i] * (hL(s.T.core) - hL(s.T.hl[i])) - (i === 0 ? s.prhr.Q : s.rns.Q);
        s.T.hl[i] += (q2 / (Mh * ch)) * dt;
        const Ms = Mn(s.T.sg[i], VOL.sg, s.alphaInv), cs = cpN(s.T.sg[i]);
        s.T.sg[i] += ((W[i] * (hL(s.T.hl[i]) - hL(s.T.sg[i])) - Qsg[i]) / (Ms * cs)) * dt;
        const Ml = Mn(s.T.cl[i], VOL.cl, 0), cl = cpN(s.T.cl[i]);
        let q3 = W[i] * (hL(s.T.sg[i]) - hL(s.T.cl[i])) + Qp[i] - Qcmt / 2;
        if (Winj > 0) q3 += (Winj / 2) * (hInj - hL(s.T.cl[i]));
        s.T.cl[i] += (q3 / (Ml * cl)) * dt;
      }
      // a dry, stagnant core node can't fall below what it holds; keep things finite
      for (const k of ["core"]) s.T[k] = clamp(s.T[k], 5, 1200);
      for (let i = 0; i < 2; i++) { s.T.hl[i] = clamp(s.T.hl[i], 5, 600); s.T.sg[i] = clamp(s.T.sg[i], 5, 600); s.T.cl[i] = clamp(s.T.cl[i], 5, 600); }
      s.dTcore = s.T.core - s.Tin;

      // mass and boron
      const Mold = s.Mliq;
      const Win = Winj;
      let vOut = 0;
      if (s.satMode) { vOut = Math.min(fl.outV, Math.max(0, s.Mvap) / dt); s.Mvap -= vOut * dt; }
      s.Mliq = Math.max(1000, s.Mliq + (Win - (s.satMode ? fl.out - fl.outV : fl.out)) * dt);
      const Bin = fl.injB + Bcmt + s.cvs.Wb * (s.cvs.Cin - s.boron);
      s.B = Math.max(0, s.B + (Bin - fl.out * s.boron) * dt);
      s.boron = s.B / s.Mliq;

      // pressure
      let Mfull = 0;
      Mfull += rhoL(Math.min(s.T.core, 372)) * VOL.core;
      for (let i = 0; i < 2; i++) Mfull += (rhoL(Math.min(s.T.hl[i], 372)) * VOL.hl + rhoL(Math.min(s.T.sg[i], 372)) * VOL.sg + rhoL(Math.min(s.T.cl[i], 372)) * VOL.cl);
      s.Mfull = Mfull;
      const Mpzw = s.Mliq - Mfull;
      const prevV = s.Mpzw / rhof(P);
      s.Mpzw = Mpzw;
      if (Mpzw > (s.satMode ? 1500 : 0)) {
        if (s.satMode) {
          s.satMode = false; s.Tpz = Math.max(Tsat(s.P), s.T.hl[1]);
          if (s.t - (s.pzrMsgT ?? -1e9) > 300) { s.pzrMsgT = s.t; log("Pressurizer level recovered"); }
        }
        const rf = rhof(P), Vl = Mpzw / rf;
        s.pzrLevel = Vl / VPZR;
        // flashing in loop nodes goes into the pressurizer
        let Qfl = 0;
        const clampNode = (get, set, V) => { const T = get(); if (T > ts + 0.2) { const M = rhoL(ts) * V; Qfl += (M * cpN(ts) * (T - ts)) / dt; set(ts); } };
        clampNode(() => s.T.core, (v) => (s.T.core = v), VOL.core);
        for (let i = 0; i < 2; i++) clampNode(() => s.T.hl[i], (v) => (s.T.hl[i] = v), VOL.hl);
        const Cpz = Math.max(0, Mpzw) * 8000 + 2.5e7;
        const Wsurge = (Vl - prevV) / dt;
        const Qspray = s.sprayPos * 28 * Math.max(...s.pumps.map((p) => p.w)) * Math.max(0, hfP(P) - hL(s.T.cl[1]));
        const Qins = Wsurge > 0 ? 0.15 * Wsurge * rf * (hL(s.T.hl[1]) - hfP(P)) : 0;
        const Qout = fl.pzrV * hfgP(P);
        s.Tpz += (dt * (s.heaterQ - 0.15e6 - Qspray + Qins - Qout + Qfl)) / Cpz;
        const Vs = Math.max(1.0, VPZR - Vl);
        const dTdP = (Tsat(P + 0.1) - Tsat(Math.max(0.02, P - 0.1))) / 0.2;
        s.Tpz += ((P * 0.22 * (Vl - prevV)) / Vs) * dTdP;
        s.Tpz = clamp(s.Tpz, 20, 373.5);
        let Pn = Psat(s.Tpz);
        s.pzrSolid = Vl > VPZR;
        if (s.pzrSolid) Pn = Psat(s.Tpz) + (Vl - VPZR) * 2.77;
        // water is stiff, but relief valves and pipe walls respond within a fraction of a second
        s.P = Math.max(s.ct.P, s.pzrSolid ? s.P + (Math.min(Pn, 32) - s.P) * Math.min(1, dt / 0.4) : Pn);
        s.alphaInv = 0; s.stratified = false;
        s.cov = 1;
        const nb = clamp((s.T.core - (ts - 10)) / 30, 0, 1) * 0.15 * Math.min(1, s.Qcore / PNOM + 0.05);
        s.alphaCore = nb;
      } else {
        if (!s.satMode) {
          s.satMode = true; s.Mvap = rhog(s.P) * VPZR;
          if (s.t - (s.pzrMsgT ?? -1e9) > 300) { s.pzrMsgT = s.t; log("Pressurizer empty: reactor coolant system saturated", "warn"); }
        }
        s.pzrLevel = 0; s.pzrSolid = false;
        const D = clamp(-Mpzw / Mfull, 0, 1);
        s.alphaInv = D;
        s.stratified = s.pumpFrac < 0.25;
        // boiling: any liquid hotter than saturation flashes to steam
        const hfg = hfgP(s.P), tsn = Tsat(s.P);
        const flash = (T, V, a) => { if (T <= tsn) return T; const m = (rhoL(tsn) * V * Math.max(0.1, 1 - a) * cpN(tsn) * (T - tsn)) / hfg; s.Mvap += m; s.Mliq -= m; return tsn; };
        s.T.core = flash(s.T.core, VOL.core, s.alphaCore);
        for (let i = 0; i < 2; i++) { s.T.hl[i] = flash(s.T.hl[i], VOL.hl, D); s.T.sg[i] = flash(s.T.sg[i], VOL.sg, D); s.T.cl[i] = flash(s.T.cl[i], VOL.cl, D); }
        // steam condensing: SG tubes (reflux), PRHR, and on subcooled water
        let Qc = Qreflux + s.prhr.Qs;
        const cnd = (T, V, k) => { if (T >= tsn || s.Mvap <= 0) return T; const q = k * (tsn - T); const M = rhoL(T) * V * Math.max(0.1, 1 - D); Qc += q; return T + (q * dt) / (M * cpN(T)); };
        s.T.core = cnd(s.T.core, VOL.core, 3e6);
        for (let i = 0; i < 2; i++) { s.T.hl[i] = cnd(s.T.hl[i], VOL.hl, 1e6); s.T.cl[i] = cnd(s.T.cl[i], VOL.cl, 1.5e6); }
        const mc = Math.min(Math.max(0, s.Mvap), (Qc / hfg) * dt);
        s.Mvap -= mc; s.Mliq += mc;
        const Vsp = Math.max(VPZR * 0.5, VLOOPS + VPZR - (s.Mliq * VLOOPS) / Mfull);
        const Pv = PfromRhog(Math.max(0.044, s.Mvap / Vsp));
        s.P = Math.max(s.ct.P + 0.002, Pv);
        s.Tpz = Tsat(s.P);
        const boil = clamp(s.Qcore / (0.02 * PNOM), 0, 1);
        if (s.stratified) {
          const covC = clamp((0.78 - D) / 0.22, 0, 1);
          s.cov = Math.min(1, covC * (1 + 0.35 * boil));
          s.alphaCore = clamp(1 - s.cov * (1 - 0.25 * boil), 0, 1);
        } else { s.cov = 1; s.alphaCore = clamp(D + 0.1 * boil, 0, 1); }
      }
      if (s.dmg.breach) { s.P = s.ct.P; }
    }

    // ---------- secondary, turbine, condenser ----------
    function secondary(dt) {
      const c = s.ctl;
      const open = s.sg.filter((g) => g.msiv);
      s.Phdr = open.length ? open.reduce((a, g) => a + g.P, 0) / open.length : 0;
      s.Wturb = s.turb.v * WSTNOM * (s.Phdr / 5.76) * (s.turb.destroyed ? 0 : 1);
      s.condOK = s.acMain && !s.f.cond && !s.turb.destroyed;
      if (!s.condOK && s.turb.latched) turbineTrip("Low condenser vacuum");
      s.Wdump = s.dumpPos * 0.4 * WSTNOM * (s.Phdr / 5.76);
      let hdrBreak = 0;
      for (const b of s.secBreaks || []) if (b.where === "msl-out") hdrBreak += b.A * Gsteam(s.Phdr);
      if (s.turbSteamLeak) hdrBreak += s.turbSteamLeak * Gsteam(s.Phdr);
      const hdrW = s.Wturb + s.Wdump + hdrBreak;
      s.jets.hdrBreak = hdrBreak;
      const sumP = open.reduce((a, g) => a + g.P, 0) || 1;
      const TfwT = s.turb.latched ? 40 + 187 * Math.pow(clamp(s.Wturb / WSTNOM, 0, 1.1), 0.7) : 40;
      s.Tfw += (TfwT - s.Tfw) * Math.min(1, dt / 90);
      s.qReject = s.Wturb * 1.81e6 - s.turb.mwe * 1e6 + s.Wdump * 2.3e6;
      for (const [i, g] of s.sg.entries()) {
        const P = g.P;
        g.overfill = g.M > 150000;
        // steam out
        let Wst = g.msiv ? (hdrW * P) / sumP : 0;
        // PORV
        let pp = 0;
        if (c.porv[i] === "open") pp = 1;
        else if (c.porv[i] === "auto" && s.dc) pp = clamp((P - 7.58) / 0.25, 0, 1);
        g.porvPos += clamp(pp - g.porvPos, -dt, dt);
        let Wrel = 0.0082 * g.porvPos * Gsteam(P);
        // safety valves
        if (!g.safetyOpen && P > 8.17) {
          g.safetyOpen = true; log(`SG-${i + 1} safety valves lifted`, "warn");
          if (demandFails(0.003) || (g.overfill && rnd() < 0.3)) { g.safetyStuck = true; log(`SG-${i + 1} safety valve STUCK OPEN`, "bad"); }
        }
        if (g.safetyOpen && P < 7.85 && !g.safetyStuck) g.safetyOpen = false;
        g.safetyPos = g.safetyOpen ? (g.safetyStuck ? 0.15 : clamp((P - 7.85) / 0.5, 0.05, 1)) : 0;
        Wrel += 0.086 * g.safetyPos * Gsteam(P);
        // breaks on this SG
        let Wbrk = 0, WbrkL = 0;
        for (const b of s.secBreaks || []) {
          if (b.sg !== i) continue;
          if (b.where === "msl-in") Wbrk += b.A * Gsteam(P);
          if (b.where === "fw-in") WbrkL += 0.61 * b.A * Math.sqrt(2 * 760 * Math.max(0, P - s.ct.P) * 1e6) * clamp(g.M / 20000, 0, 1);
        }
        const water = g.overfill ? clamp((g.M - 150000) / 20000, 0, 1) : 0;
        g.Wrelief = Wrel;
        g.Wbrk = Wbrk + WbrkL;
        const Wout = Wst + Wrel + Wbrk;
        g.Wst = Wst;
        const Wfw = (s.mfiv ? g.Wfw : 0) * (g.fwBreakSG ? 0 : 1);
        g.M = Math.max(0, g.M + (Wfw + g.Wsu + g.Wsgtr - Wout - WbrkL) * dt);
        const hf = hfP(P), hfg = hfgP(P);
        const C = g.M * 5300 + 1.5e8;
        const E = g.Q + Wfw * (hL(s.Tfw) - hf) + g.Wsu * (hL(40) - hf) + g.Wsgtr * (hL(s.T.hl[i]) - hf) - Wout * hfg * (1 - water * 0.9);
        g.T += (E / C) * dt;
        g.T = clamp(g.T, 20, 372);
        g.P = Psat(g.T);
        g.wet = clamp((g.M - 8000) / 45000, 0, 1);
        g.slow += (Wst / 946 - g.slow) * Math.min(1, dt / 30);
        const swell = 12 * (Wst / 946 - g.slow);
        g.nr = clamp(((g.M - 60000) / 40000) * 100 + swell, 0, 100);
        g.wr = clamp((g.M / 100000) * 100, 0, 160);
        g.Wwater = water;
        // water into the steam lines
        if (water > 0.2 && g.msiv && Wst > 50) {
          if (s.turb.latched) { s.turb.waterDamage += dt * water; if (s.turb.waterDamage > 2) { turbineTrip("Water induction: blade damage"); } }
          if (rnd() < dt * 0.01 * water) { addSec({ where: "msl-out", A: 0.06, label: "Water hammer ruptured a main steam line (outside containment)" }); }
        }
        // radiation monitor: N-16 in steam from a tube leak
        g.n16 = g.Wsgtr * s.n;
      }
      s.jets.porv = s.sg.map((g) => g.porvPos * 0.0082 * Gsteam(g.P));
      s.jets.safety = s.sg.map((g) => g.safetyPos * 0.086 * Gsteam(g.P));
      s.jets.mslIn = s.sg.map((g) => g.Wbrk);
      // containment steam from inside breaks
      fl.secCtSteam = 0; fl.secCtWater = 0;
      for (const [i, g] of s.sg.entries()) {
        for (const b of s.secBreaks || []) {
          if (b.sg !== i) continue;
          if (b.where === "msl-in") fl.secCtSteam += b.A * Gsteam(g.P);
          if (b.where === "fw-in") { const w = 0.61 * b.A * Math.sqrt(2 * 760 * Math.max(0, g.P - s.ct.P) * 1e6) * clamp(g.M / 20000, 0, 1); const x = clamp((hL(g.T) - hfP(s.ct.P)) / hfgP(s.ct.P), 0, 1); fl.secCtSteam += w * x; fl.secCtWater += w * (1 - x); }
        }
      }
    }
    function addSec(b) { s.secBreaks = s.secBreaks || []; s.secBreaks.push(b); log(b.label, "bad"); if (b.where === "fw-in") s.sg[b.sg].fwBreakSG = true; }

    // ---------- passive systems inventories ----------
    function passives(dt) {
      const irw = s.irwst;
      for (const c of s.cmt) c.M = Math.max(0, c.M - c.W * dt);
      for (const a of s.acc) a.M = Math.max(0, a.M - a.W * dt);
      irw.M = Math.max(0, irw.M - irw.Winj * dt);
      s.ct.sump = Math.max(0, s.ct.sump - irw.Wrec * dt);
      // ADS 1-3 discharge into IRWST through spargers
      const Wads = fl.toIrw;
      const Wv = fl.toIrwV, Wl = Math.max(0, Wads - Wv);
      const Q = s.prhr.Q + Wl * (hL(Math.min(s.Tpz, 350)) - hL(irw.T)) + Wv * (hfP(s.P) + hfgP(s.P) - hL(irw.T));
      irw.M += Wads * dt;
      const tb = Tsat(s.ct.P + 0.03);
      const C = irw.M * 4200 + 5e7;
      irw.T += (Q * dt) / C;
      irw.boil = 0;
      if (irw.T > tb) {
        const ex = (irw.T - tb) * C;
        irw.T = tb;
        const mv = Math.min(irw.M, ex / hfgP(s.ct.P));
        irw.M -= mv; irw.boil = mv / dt;
      }
      // cavity flooding from the IRWST
      if (s.cavity.flood && irw.M > 1e4 && s.cavity.M < 9e5) { const w = 400 * dt; s.cavity.M += w; irw.M -= w; }
      // PCS water
      s.pcs.W = s.pcs.on && s.pcs.M > 0 ? 30 * Math.sqrt(s.pcs.M / PCS0) : 0;
      s.pcs.M = Math.max(0, s.pcs.M - s.pcs.W * dt);
    }

    // ---------- containment ----------
    function containment(dt) {
      const ct = s.ct;
      const Pc = ct.P;
      const hfc = hfP(Pc), hfgc = hfgP(Pc);
      // steam and water arriving
      let stIn = 0, wIn = 0;
      if (fl.toCt > 0) {
        const T = Math.min(fl.toCtT || s.T.core, 372);
        const Wl = fl.toCt - fl.toCtV;
        const x = clamp((hL(T) - hfc) / hfgc, 0, 1);
        stIn += fl.toCtV + Wl * x; wIn += Wl * (1 - x);
      }
      stIn += fl.secCtSteam || 0; wIn += fl.secCtWater || 0;
      stIn += s.irwst.boil || 0;
      // corium after vessel breach
      if (s.dmg.breach) {
        const Qc = s.Pdec * (0.6 + 0.4 * s.dmg.coreGone);
        if (s.cavity.M > 1e5) { const mv = Qc / hfgc; stIn += mv; s.cavity.M = Math.max(0, s.cavity.M - mv * dt); }
        else { s.dmg.mcci += (dt / 3600) * 0.12; ct.Mair += 0.15 * dt; ct.H2 += 0.02 * dt; ct.Ts += (Qc * 0.3 * dt) / 3e9; }
        if (s.dmg.mcci > 3) once("meltthrough", "Corium has eaten through the 3 m basemat into the ground", "bad");
      }
      ct.Qin = stIn;
      ct.Mv += stIn * dt;
      ct.sump += wIn * dt;
      // condensation on structures and the steel shell
      const Tk = ct.T + 273.15;
      const Pair = (ct.Mair * 287 * Tk) / CT_V / 1e6;
      const rv = ct.Mv / CT_V;
      const Tdew = TdewRho(Math.max(rv, 0.0431));
      const Pv = rv > 0.0431 ? Psat(Tdew) : rv * 461.5 * Tk / 1e6;
      const ratio = clamp(Math.pow(Pv / Math.max(Pair, 0.01), 0.7), 0.03, 3);
      const Qst = 6e6 * ratio * Math.max(0, ct.T - ct.Ts);
      const Qsh = 4e6 * ratio * Math.max(0, ct.T - ct.Tsh);
      const cond = Math.min(ct.Mv - 1000 > 0 ? (ct.Mv - 1000) / dt : 0, (Qst + Qsh) / hfgc);
      ct.Mv -= cond * dt;
      const ret = cond * dt;
      if (s.pcs.on || ct.P > 0.15) { s.irwst.M += ret * 0.5; ct.sump += ret * 0.5; } else ct.sump += ret;
      ct.Ts += (Qst * dt) / 3e9;
      const pcsQ = s.pcs.W > 0 && ct.Tsh > 40 ? Math.min(s.pcs.W * 2.6e6, 3.0e6 * (ct.Tsh - 40)) : 0;
      s.pcs.Q = pcsQ;
      const Qout = 0.15e6 * (ct.Tsh - 30) + pcsQ;
      ct.Tsh += ((Qsh - Qout) * dt) / 1.5e9;
      // hydrogen arriving
      const open = s.breaks.length || s.psv.some((x) => x > 0) || s.ads[3] > 0 || s.ads[0] > 0 || s.dmg.breach;
      if (open && s.rcsH2 > 0) { const m = Math.min(s.rcsH2, s.rcsH2 * dt / 60 + 0.01 * dt); s.rcsH2 -= m; ct.H2 += m; }
      // atmosphere state
      ct.T = Math.max(ct.Ts + 2, Tdew);
      const Tk2 = ct.T + 273.15;
      const Pa = (ct.Mair * 287 * Tk2) / CT_V / 1e6;
      const Ph = (ct.H2 * 4124 * Tk2) / CT_V / 1e6;
      ct.Pextra *= Math.exp(-dt / 25);
      ct.P = Pa + Pv + Ph + ct.Pextra;
      const na = ct.Mair / 0.029, nv = ct.Mv / 0.018, nh = ct.H2 / 0.002;
      ct.h2pct = (100 * nh) / (na + nv + nh);
      ct.stpct = (100 * nv) / (na + nv + nh);
      // igniters, recombiners, burns
      const flam = ct.h2pct > 4.5 && ct.stpct < 55;
      if (ct.H2 > 0) ct.H2 = Math.max(0, ct.H2 - dt * 2e-4 * ct.h2pct);
      if (s.ctl.igniters && s.acSafe && flam) {
        const burn = ct.H2 * 0.03 * dt;
        ct.H2 -= burn; ct.Mv += burn * 9;
        ct.Pextra += (Pa * (burn * 1.2e8) / (ct.Mair * 718)) / Tk2;
        ct.burning = 1;
        once("igniters", "Hydrogen igniters burning off hydrogen in small flames", "warn");
      } else ct.burning = Math.max(0, (ct.burning || 0) - dt);
      if (ct.h2pct > 8 && ct.stpct < 55 && !(s.ctl.igniters && s.acSafe) && rnd() < dt * 0.004) {
        const x = ct.h2pct;
        const det = x > 13 && ct.stpct < 30 && rnd() < 0.5;
        const jump = ct.P * 0.28 * x * (1 - ct.stpct / 100) * (det ? 1.8 : 1);
        ct.Pextra += jump; ct.Mv += ct.H2 * 9; ct.H2 = 0; ct.burnT = s.t; ct.bigBurn = det ? 2 : 1;
        log(det ? `HYDROGEN DETONATION in containment (${x.toFixed(1)}% H₂)` : `Hydrogen deflagration in containment (${x.toFixed(1)}% H₂): pressure spike`, "bad");
        ct.P += jump;
        if (det && !ct.failed) failContainment("detonation shock wave");
      }
      // failure
      if (!ct.failed && ct.P > 0.95 && rnd() < dt * 0.02 * Math.exp((ct.P - 0.95) / 0.05)) failContainment("overpressure");
      // leakage
      const dP = Math.max(0, ct.P - 0.1013);
      const base = ((0.001 / 86400) * Math.sqrt(dP / 0.41)) * (ct.isolated ? 1 : 300);
      let lf = base;
      if (ct.failed) {
        const rho = (ct.Mair + ct.Mv) / CT_V;
        lf += (ct.leakA * 0.6 * Math.sqrt(2 * rho * dP * 1e6)) / (ct.Mair + ct.Mv);
      }
      ct.leakFrac = Math.min(lf, 0.2);
      if (dP > 0) {
        const k = Math.min(0.2, lf) * dt;
        ct.Mair -= ct.Mair * k * (dP / ct.P); ct.Mv -= ct.Mv * k; ct.H2 -= ct.H2 * k;
        if (ct.Mair < 30000) ct.Mair = 30000;
      }
    }
    function failContainment(why) {
      const ct = s.ct;
      if (ct.failed) return;
      ct.failed = true; ct.leakA = 0.25; ct.failT = s.t;
      log(`CONTAINMENT FAILED (${why}): the last barrier is open`, "bad");
    }

    // ---------- core damage and fission products ----------
    function damage(dt) {
      const d = s.dmg, ts = Math.max(Tsat(s.P), s.T.core);
      const pct = s.Tch;
      const fracAbove = (th) => (pct <= th ? 0 : clamp(0.92 * Math.pow((pct - th) / Math.max(1, pct - ts), 1.3), 0, 0.98));
      // oxidation: hot node and core average
      s.oxH = 0; s.oxQ = 0;
      if (pct > 1000 && d.coreGone < 1) {
        const Tk = pct + 273.15;
        const k = 5.06 * Math.exp(-18062 / Tk);
        const steam = s.cov > 0.02 || fl.inj > 0 || s.alphaInv < 0.98 ? 1 : 0.3;
        const e0 = d.ecrH;
        d.ecrH = Math.min(1, Math.sqrt(d.ecrH * d.ecrH + 2 * k * dt * steam));
        const de = d.ecrH - e0;
        s.oxH = (de / dt) * 0.111 * 6.5e6;
        const fa = fracAbove(1000);
        const dc = de * fa * 0.6 * (1 - d.ecr);
        d.ecr = Math.min(1, d.ecr + dc);
        s.oxQ = (dc / dt) * ZR * 6.5e6;
        const h2 = dc * ZR * 0.0442;
        d.h2 += h2; s.rcsH2 += h2;
        if (pct > 1204) once("pct1204", "Peak cladding temperature passed 1204 °C, the design limit for a LOCA", "bad");
        if (s.oxH > 400) once("oxrun", "Zirconium–steam reaction running away: cladding is now heating itself and making hydrogen", "bad");
      }
      // cladding failure: DNB, burst, oxidation
      const c0 = d.clad;
      d.clad = Math.max(d.clad, fracAbove(850) * 0.9, Math.min(0.3, Math.max(0, s.dnbT - 20) * 0.0015));
      if (s.Tcl_ctr > 2840) { d.fuelCtrMelt = true; d.clad = Math.max(d.clad, 0.02 * Math.min(1, (s.Tcl_ctr - 2840) / 400) + 0.005); once("ctrmelt", "Fuel centreline melting in the hottest rods", "bad"); }
      if (d.clad > 0.001) once("cladfail", "Fuel cladding failures: fission gas in the coolant", "bad");
      // melting and relocation
      const m0 = d.melt;
      d.melt = Math.max(d.melt, fracAbove(2400) * 0.95);
      if (d.melt > 0.02) once("melt", "CORE MELTING: fuel and cladding liquefying", "bad");
      if (d.melt > 0.25 && !d.relocated) { if (d.relocT < 0) d.relocT = s.t; if (s.t - d.relocT > 300) { d.relocated = true; log("Molten core has slumped into the lower head of the reactor vessel", "bad"); } }
      // quench of oxidized cladding when water returns
      if (s.cov > 0.95 && pct < 600 && d.ecrH > 0.17) once("shatter", "Embrittled cladding shattered on reflood", "bad");
      // lower head
      if (d.relocated && !d.breach) {
        const ivr = s.cavity.M > 6e5;
        if (ivr) once("ivr", "In-vessel retention: flooded cavity is cooling the outside of the reactor vessel", "info");
        else {
          const wet = s.Mliq > 0.12 * s.Mfull ? 0.4 : 1;
          d.lh += (dt / 2400) * wet * Math.max(0.3, d.melt);
          if (d.lh >= 1) {
            d.breach = true; d.breachT = s.t; d.coreGone = Math.max(d.coreGone, d.melt);
            log("REACTOR VESSEL BREACHED: corium pouring onto the containment floor", "bad");
          }
        }
      }
      // fission products: fuel → RCS
      const fp = s.fp;
      const rel = Math.max(0, d.clad - c0) * 0.05 + Math.max(0, d.melt - m0) * 0.6 + (pct > 1800 ? dt * 2e-5 * fracAbove(1800) : 0);
      fp.fuel -= rel; fp.rcs += rel;
      if (d.breach) { const r2 = fp.fuel * dt / 3600 * 0.3; fp.fuel -= r2; fp.ct += r2; }
      // RCS → containment / IRWST / SG
      if (fp.rcs > 0) {
        const toCt = fl.toCt / Math.max(s.Mliq, 1000) * 3 + (d.breach ? 0.01 : 0);
        const toIrw = fl.toIrw / Math.max(s.Mliq, 1000) * 3;
        const a = Math.min(fp.rcs, fp.rcs * toCt * dt), b = Math.min(fp.rcs - a, fp.rcs * toIrw * dt);
        fp.rcs -= a + b; fp.ct += a; fp.irwst += b * 0.99; fp.ct += b * 0.01;
        for (const [i, g] of s.sg.entries()) { const m = Math.min(fp.rcs, fp.rcs * (g.Wsgtr / Math.max(s.Mliq, 1000)) * dt); fp.rcs -= m; fp.sg[i] += m; }
        fp.rcs -= fp.rcs * dt / 7200 * 0.3; // plate-out
      }
      // SG → environment (bypass)
      let envRate = 0;
      for (const [i, g] of s.sg.entries()) {
        if (fp.sg[i] <= 0) continue;
        const vent = (g.Wrelief + (s.secBreaks || []).filter((b) => b.sg === i || b.where === "msl-out").length * 50) / Math.max(g.M, 5000);
        const part = g.Wwater > 0.2 ? 1 : 0.02;
        const m = Math.min(fp.sg[i], fp.sg[i] * vent * part * dt);
        fp.sg[i] -= m; envRate += m;
      }
      // containment → environment, deposition
      const ctOut = fp.ct * Math.min(1, s.ct.leakFrac * dt);
      fp.ct -= ctOut; envRate += ctOut;
      const dep = fp.ct * (dt / 3600) * (s.pcs.on ? 1.5 : 1);
      fp.ct -= dep; fp.dep += dep;
      fp.env += envRate;
      fp.rate = envRate / dt * CORE_INV; // TBq/s
      s.doseRate = fp.rate * 860; // mSv/h at 1 km, downwind
      s.dose += s.doseRate * dt / 3600;
      s.maxRelRate = Math.max(s.maxRelRate, fp.rate);
      fp.coolantAct = 1 + d.clad * 4e4 + (s.fpPCI || 0) * 50;
    }

    // ---------- stress-driven and random failures ----------
    function hazards(dt) {
      const P = s.P;
      const calm = s.t - (s.ruptT ?? -1e9) > 8;
      if (calm && P > 19 && rnd() < dt * 0.02 * Math.exp((Math.min(P, 30) - 19) / 0.7)) {
        s.ruptT = s.t;
        const locs = [["cl", "Cold leg weld"], ["hl", "Surge line"], ["cl", "DVI line nozzle"], ["hl", "Hot leg nozzle"]];
        const [loc, nm] = locs[Math.floor(rnd() * locs.length)];
        const A = 0.002 + rnd() * 0.04;
        addBreak(loc, A, `${nm} ruptured under ${P.toFixed(1)} MPa (${(Math.sqrt(A / Math.PI) * 200).toFixed(0)} cm equivalent break)`);
      }
      for (const [i, g] of s.sg.entries()) {
        const dp = P - g.P;
        if (calm && dp > 12 && rnd() < dt * 1e-4 * Math.exp((Math.min(dp, 25) - 12) / 1.2)) { s.ruptT = s.t; sgtr(i, 1 + Math.floor(rnd() * 3)); }
        if (g.wet < 0.1 && s.T.hl[i] > 250 && (g.Wfw > 50 && s.Tfw < 150 || g.Wsu > 0) && s.t - (g.shockT ?? -1e9) > 900 && rnd() < dt * 0.004) {
          g.shockT = s.t; log(`Cold feedwater hit the hot, dry SG-${i + 1} tubes: thermal shock`, "bad"); sgtr(i, 2 + Math.floor(rnd() * 6)); }
      }
      const Tdc = Math.min(s.T.cl[0], s.T.cl[1]);
      if (Tdc < 130 && P > 6 && !s.flags.pts && rnd() < dt * 2e-4 * Math.exp((130 - Tdc) / 20) * ((P - 6) / 10)) {
        s.flags.pts = true;
        log(`Pressurized thermal shock: the embrittled vessel wall cracked (${Tdc.toFixed(0)} °C at ${P.toFixed(1)} MPa)`, "bad");
        addBreak("vessel", 0.03, "Reactor vessel beltline crack: a break below the top of the core");
      }
      for (const p of s.pumps) {
        if (p.w > 0.5 && !p.locked && !p.failed) {
          const sub = Tsat(P) - Math.min(s.T.cl[0], s.T.cl[1]);
          const stress = (s.alphaInv > 0.12 ? (s.alphaInv - 0.12) * 3 : 0) + (sub < 6 ? (6 - sub) / 6 : 0);
          p.wear += dt * (stress * 0.004 + 1e-9 * modeMul());
          if (stress > 0) once("cav" + p.id, `RCP ${p.id} cavitating: vibration rising`, "warn");
          if (p.wear > 1 || rnd() < dt * 3e-7 * modeMul()) {
            p.failed = true;
            if (rnd() < 0.4) { p.locked = true; log(`RCP ${p.id} SEIZED (locked rotor)`, "bad"); } else log(`RCP ${p.id} tripped: motor fault`, "bad");
            p.on = false; p.tripT = s.t;
          }
        }
      }
      // fuel pellet-clad interaction on fast ramps
      if (s.n > 0.6 && s.dndt > 0.1 / 60) { s.fpPCI = (s.fpPCI || 0) + dt * 0.002; once("pci", "Fast power ramp: a few fuel rods failed by pellet–cladding interaction", "warn"); }
      // random initiating events
      const rate = ({ off: 0, realistic: 3 / (365 * 86400), frequent: 1 / 900, chaos: 1 / 150 })[s.ctl.faultMode] || 0;
      if (rate && rnd() < rate * dt) randomEvent();
    }
    const RANDOM = [
      [3, "mfp"], [2, "turbtrip"], [2, "loop"], [1.5, "droprod"], [1.5, "rcptrip"], [0.7, "sgtr1"], [0.6, "sbloca"], [1, "spray"],
      [3, "instrument"], [1.5, "fwvalve"], [1, "cond"], [1, "loadrej"], [0.3, "mslb-out"], [0.2, "quake"], [0.5, "rodwd"], [0.5, "dilute"], [0.4, "psvleak"],
    ];
    function randomEvent() {
      const tot = RANDOM.reduce((a, r) => a + r[0], 0);
      let x = rnd() * tot;
      for (const [w, k] of RANDOM) { x -= w; if (x <= 0) { log("Unplanned event:", "warn"); fault(k); return; } }
    }

    // ---------- faults you can cause ----------
    function fault(k) {
      const pick = (a) => a[Math.floor(rnd() * a.length)];
      switch (k) {
        case "sbloca": addBreak("cl", 0.0008 + rnd() * 0.002, "Small-break LOCA: a cold-leg instrument line sheared"); break;
        case "sbloca2": addBreak("cl", 0.008, "Small-break LOCA: 10 cm cold-leg break"); break;
        case "dvi": addBreak("cl", 0.032, "Direct vessel injection line break (20 cm)"); break;
        case "lbloca": addBreak("cl", 0.4, "LARGE-BREAK LOCA: double-ended cold leg guillotine break"); break;
        case "hlbreak": addBreak("hl", 0.06, "Hot leg break (28 cm)"); break;
        case "psvleak": s.psvOpen[0] = true; s.psvStuck[0] = true; log("Pressurizer safety valve 1 popped open and stuck", "bad"); break;
        case "sgtr1": sgtr(pick([0, 1]), 1); break;
        case "sgtr5": sgtr(pick([0, 1]), 6); break;
        case "mslb-in": addSec({ where: "msl-in", sg: pick([0, 1]), A: 0.1, label: "Main steam line break inside containment" }); break;
        case "mslb-out": addSec({ where: "msl-out", A: 0.1, label: "Main steam line break in the turbine building" }); break;
        case "fwlb": addSec({ where: "fw-in", sg: pick([0, 1]), A: 0.05, label: "Main feedwater line break inside containment" }); break;
        case "mfp": s.mfpOn = [false, false]; log("Both main feedwater pumps tripped", "bad"); break;
        case "rcptrip": { const p = pick(s.pumps.filter((q) => q.on)); if (p) { p.on = false; p.tripT = s.t; log(`RCP ${p.id} tripped`, "bad"); } break; }
        case "locked": { const p = pick(s.pumps.filter((q) => !q.locked)); if (p) { p.locked = true; p.on = false; p.failed = true; p.tripT = s.t; log(`RCP ${p.id} SEIZED (locked rotor)`, "bad"); } break; }
        case "loop": s.grid = false; log("Loss of offsite power: the grid is gone", "bad");
          if (s.turb.breaker) { s.turb.breaker = false; if (demandFails(0.1)) turbineTrip("Failed runback to house load"); else log("Turbine running back to house load (islanded)"); }
          break;
        case "sbo": s.grid = false; for (const d of s.dg) d.st = "failed"; log("STATION BLACKOUT: grid lost and both diesels unavailable", "bad"); turbineTrip("Station blackout"); s.turb.breaker = false; break;
        case "grid": s.grid = true; log("Offsite power restored"); break;
        case "turbtrip": turbineTrip("High vibration"); break;
        case "loadrej": if (s.turb.breaker) { s.turb.breaker = false; log("Generator breaker opened: full load rejection", "bad"); s.rods.ctrl = Math.max(0, s.rods.ctrl - 90); log("Rapid power reduction: selected rods dropped"); } break;
        case "droprod": s.f.droppedRod = true; log("A control rod dropped into the core", "bad"); break;
        case "eject": { const w = 250 + 750 * (1 - s.rods.ctrl / STEPS) * (1 - Math.min(1, s.n) * 0.6); s.f.ejected = w; addBreak("hl", 0.0045, `ROD EJECTION: a drive housing failed, rod worth +${w.toFixed(0)} pcm`); break; }
        case "stuck": s.f.stuckRod = true; log("A rod cluster is now stuck out (it will not insert on a trip)", "warn"); break;
        case "rodwd": s.f.rodWithdraw = true; log("Rod control malfunction: control bank withdrawing on its own", "bad"); break;
        case "atws": s.f.tripBreakers = true; log("Reactor trip breakers welded shut (next trip will fail)", "warn"); break;
        case "dilute": s.f.dilution = true; log("Makeup blend valve failed: unborated water going into the RCS", "bad"); break;
        case "spray": s.f.sprayStuck = true; log("Pressurizer spray valve stuck open", "bad"); break;
        case "heaters": s.f.heatersOn = true; log("Pressurizer heater controller failed on", "bad"); break;
        case "cond": s.f.cond = true; log("Loss of condenser vacuum", "bad"); break;
        case "fwvalve": { const i = pick([0, 1]); s.sg[i].fwValve = pick(["open", "closed"]); log(`SG-${i + 1} feed regulating valve failed ${s.sg[i].fwValve}`, "bad"); break; }
        case "gov": s.f.govFail = true; log("Turbine governor failed (next load rejection will overspeed)", "warn"); break;
        case "sv": s.f.svFail = true; log("Turbine stop valves seized open (next trip will not stop steam)", "warn"); break;
        case "instrument": { const kk = pick(Object.keys(INST)); setInst(kk, pick(["high", "low", "frozen"])); break; }
        case "quake":
          log("EARTHQUAKE: ground shaking at the site", "bad");
          fault("loop");
          if (rnd() < 0.5) fault("sbloca");
          if (rnd() < 0.3) fault("droprod");
          if (rnd() < 0.2) fault("sgtr1");
          if (rnd() < 0.3) { const d = pick(s.dg); d.st = "failed"; log("A diesel generator was damaged", "bad"); }
          reactorTrip("Seismic trip");
          break;
        case "fix": repairAll(); break;
      }
    }
    function setInst(k, mode) {
      const c = s.inst[k];
      c.mode = mode;
      c.v = trueOf(k);
      log(mode === "ok" ? `${INST[k].name} channel repaired` : `${INST[k].name} control channel failed ${mode}`, mode === "ok" ? "info" : "bad");
    }
    function trueOf(k) {
      return k === "pzrP" ? s.P : k === "pzrL" ? s.pzrLevel : k === "tavg" ? tavg() : k === "sg0" ? s.sg[0].nr : k === "sg1" ? s.sg[1].nr : s.n;
    }
    function repairAll() {
      s.f.dilution = false; s.f.sprayStuck = false; s.f.heatersOn = false; s.f.rodWithdraw = false; s.f.cond = false; s.f.govFail = false; s.f.svFail = false;
      s.f.tripBreakers = false; s.f.droppedRod = false; s.f.stuckRod = false;
      for (const g of s.sg) g.fwValve = null;
      for (const k in s.inst) s.inst[k].mode = "ok";
      s.mfpOn = [true, true];
      for (const d of s.dg) if (d.st === "failed") d.st = "standby";
      log("Maintenance crews repaired controls, instruments, valves and pumps (breaks and core damage stay)");
    }

    // ---------- alarms, outcome, trends ----------
    function alarms() {
      const A = {};
      const a = (k, on) => { A[k] = !!on; };
      const g = s.sg, ct = s.ct;
      a("RX TRIP", s.tripped); a("ATWS", s.atws); a("TURB TRIP", !s.turb.latched); a("S SIGNAL", s.S);
      a("PZR P HI", s.P > 16.2); a("PZR P LO", s.P < 14.9); a("PZR LVL HI", s.pzrLevel > 0.7); a("PZR LVL LO", s.pzrLevel < 0.17);
      a("PZR SOLID", s.pzrSolid); a("PSV OPEN", s.psv.some((x) => x > 0));
      a("RCS FLOW LO", Math.min(s.W[0], s.W[1]) < 0.9 * WLOOP); a("RCP TRIP", s.pumps.some((p) => !p.on)); a("RCP VIB", s.pumps.some((p) => p.wear > 0.3 && p.on));
      a("SUBCOOL LO", Tsat(s.P) - s.T.core < 10); a("DNBR LO", s.dnbr < 1.5 && s.Pth > 0.05 * PNOM); a("DNB", s.dnb);
      a("FLUX HI", s.n > 1.03); a("SUR HI", s.sur > 1); a("ROD LIMIT", s.rods.ctrl < 40 + 120 * Math.min(1, s.n) && !s.tripped && s.n > 0.2);
      a("DILUTION", s.cvs.Wb > 0 && s.cvs.Cin === 0);
      a("SG1 LVL LO", g[0].nr < 25); a("SG2 LVL LO", g[1].nr < 25); a("SG LVL HI", g.some((x) => x.nr > 70));
      a("STM P LO", g.some((x) => x.P < 5.0)); a("SG RELIEF", g.some((x) => x.porvPos > 0.02 || x.safetyPos > 0)); a("MSIV SHUT", g.some((x) => !x.msiv));
      a("N-16 RAD", g.some((x) => x.Wsgtr > 0.5)); a("COOLANT RAD", s.fp.coolantAct > 50);
      a("FW LOSS", !s.mfpAvail && g.every((x) => x.Wsu === 0)); a("COND VAC", !s.condOK);
      a("LOOP", !s.grid); a("DG RUN", s.dg.some((d) => d.st === "running")); a("DG FAIL", s.dg.some((d) => d.st === "failed"));
      a("DC LOW", s.batt < 0.5); a("NO AC", !s.acSafe);
      a("CMT ACT", s.cmt.some((c) => c.act)); a("PRHR", s.prhr.act); a("ADS 1-3", s.ads[0] > 0); a("ADS 4", s.ads[3] > 0);
      a("ACC INJ", s.acc.some((x) => x.W > 0)); a("IRWST INJ", s.irwst.Winj > 0); a("RECIRC", s.irwst.recirc);
      a("CTMT P HI", ct.P > 0.115); a("CTMT H2", ct.h2pct > 2); a("PCS ON", s.pcs.on);
      a("CORE EXIT T", s.T.core > 650 || s.pct > 650); a("CORE UNCOV", s.cov < 0.98); a("FUEL DMG", s.dmg.clad > 0.001); a("CORE MELT", s.dmg.melt > 0.02);
      a("VESSEL FAIL", s.dmg.breach); a("CTMT FAIL", ct.failed); a("RELEASE", s.fp.rate > 1e-3);
      a("INST DEV", Object.keys(s.inst).some((k) => s.inst[k].mode !== "ok"));
      a("TURB OVSPD", s.turb.speed > 1.05); a("TURB DMG", s.turb.destroyed);
      s.alarms = A;
      // outcome
      let o = "Normal operation";
      const d = s.dmg;
      if (s.tripped) o = s.dmg.clad > 0 ? "Tripped, fuel damaged" : "Tripped: removing decay heat";
      if (s.atws) o = "ATWS: reactor did not trip";
      if (s.cov < 0.98) o = "Core uncovering";
      if (d.clad > 0.001) o = "Fuel damage";
      if (d.melt > 0.02) o = "Core meltdown";
      if (d.relocated) o = d.breach ? "Vessel breached: corium on the floor" : s.cavity.M > 6e5 ? "Meltdown held inside the vessel" : "Molten core in the lower head";
      if (s.ct.failed) o = "Containment failed";
      if (d.mcci > 3) o = "China syndrome (well, 3 m of it)";
      s.outcome = o;
      // INES
      const relTBq = s.fp.env * CORE_INV;
      let lv = 0;
      if (s.S || s.atws || s.tripped && (s.f.stuckRod || s.dnb)) lv = 1;
      if (s.atws || s.cmt.some((c) => c.M < CMT0 * 0.99) || s.ads[0] > 0 || s.psvStuck.some((x) => x)) lv = Math.max(lv, 2);
      if (s.cov < 0.98 || (s.atws && !s.ctl.dasArmed) || s.ct.failed && d.clad === 0) lv = Math.max(lv, 3);
      if (d.clad > 0.001 || relTBq > 1) lv = Math.max(lv, 4);
      if (d.melt > 0.05 || relTBq > 500) lv = Math.max(lv, 5);
      if (relTBq > 5000) lv = Math.max(lv, 6);
      if (relTBq > 50000) lv = 7;
      s.ines = Math.max(s.ines, lv);
      s.relTBq = relTBq;
    }
    function trendSample() {
      s.trend.push({
        t: s.t, n: s.n, pth: s.Pth / PNOM, mwe: s.turb.mwe, P: s.P, pzrL: s.pzrLevel, tavg: tavg(), thot: 0.5 * (s.T.hl[0] + s.T.hl[1]), tcold: 0.5 * (s.T.cl[0] + s.T.cl[1]),
        sg0: s.sg[0].nr, sg1: s.sg[1].nr, ps: s.Phdr || Math.max(s.sg[0].P, s.sg[1].P), pct: s.pct, ctP: s.ct.P, rho: s.rho * 1e5, boron: s.boron, xe: s.X, mliq: s.Mliq / 1000, h2: s.ct.h2pct, dnbr: s.dnbr,
      });
      if (s.trend.length > 900) s.trend.shift();
    }

    // ---------- step ----------
    function stepOnce(dt) {
      s.t += dt;
      electrical(dt);
      protection(dt);
      controls(dt);
      neutronics(dt);
      flows(dt);
      primary(dt);
      secondary(dt);
      passives(dt);
      containment(dt);
      damage(dt);
      hazards(dt);
      s.alarmT += dt;
      if (s.alarmT > 0.2) { s.alarmT = 0; alarms(); }
      const tStep = clamp(s.speed / 4, 0.5, 60);
      if (s.t - s.trendT >= tStep) { s.trendT = s.t; trendSample(); }
      // jets for the 3D view
      s.jets.psv = fl.toCtV + (fl.toCt - fl.toCtV) * 0.4; s.jets.ads13 = fl.toIrw; s.jets.ads4 = s.ads[3];
      s.jets.brk = s.breaks.map((b) => ({ loc: b.loc, W: b.W || 0 }));
    }

    function advance(realDt) {
      if (s.paused) return;
      let remain = Math.min(realDt, 0.1) * s.speed;
      let steps = 0;
      const base = s.speed <= 5 ? 0.02 : s.speed <= 60 ? 0.05 : 0.1;
      while (remain > 1e-9 && steps < 6000) {
        let dt = base;
        const ex = s.rho - s.beta;
        if (ex > -0.3 * s.beta) dt = Math.min(dt, 0.004);
        if (ex > 0) dt = Math.min(dt, Math.max(2e-6, (0.05 * s.Lam) / ex));
        if (s.fastPhase) dt = Math.min(dt, 0.01);
        if (s.n > 1.5) dt = Math.min(dt, 0.002);
        dt = Math.min(dt, remain);
        stepOnce(dt);
        remain -= dt; steps++;
      }
      s.lag = remain > 1e-6;
      s.stepsLast = steps;
    }

    // ---------- initial conditions ----------
    function settle(seconds, holdN, holdT) {
      const save = { ...s.ctl }; const savedLog = s.log;
      s.log = []; s.ctl.faultMode = "off";
      if (holdT != null) s.ctl.dumpMode = "off";
      const dt = 0.1;
      for (let t = 0; t < seconds; t += dt) {
        if (!s.satMode) s.Tpz = Tsat(15.51);
        s._hold = holdN;
        if (holdT != null && s.turb.latched) {
          // during setup, let the turbine take whatever steam keeps Tavg on program
          const Q = s.sg[0].Q + s.sg[1].Q, Ph = s.Phdr || 5.76;
          const Wneed = Q / (hfP(Ph) + hfgP(Ph) - hL(s.Tfw));
          s._vi = (s._vi || 0) + (tavg() - holdT) * 0.002 * dt;
          s.turb.v = clamp((Wneed / (WSTNOM * (Ph / 5.76))) * (1 + 0.03 * (tavg() - holdT) + s._vi), 0, 1.08);
          s.turb.loadRef = s.ctl.loadSet = s.turb.mwe;
        }
        electrical(dt); controls(dt); neutronics(dt);
        flows(dt); primary(dt); secondary(dt); passives(dt); containment(dt);
      }
      s._hold = null; s.lnRate = 0; s.dndt = 0;
      s.t = 0; s.trend = []; s.log = savedLog; Object.assign(s.ctl, save);
      if (holdT != null && s.turb.latched) { s.ctl.loadSet = s.turb.loadRef = Math.round(s.turb.mwe); }
      s.flags = {};
    }
    function initFull() {
      s.boron = cyc.boron;
      s.Mliq = 0;
      let Mf = rhoL(321.1) * VOL.core + 2 * (rhoL(321.1) * VOL.hl + rhoL(280.7) * VOL.sg + rhoL(280.7) * VOL.cl);
      s.Mliq = Mf + 0.55 * VPZR * rhof(15.51);
      s.Mpzw = s.Mliq - Mf;
      s.B = s.boron * s.Mliq;
      s.ctl.rodMode = "manual";
      settle(500, 1, TFL);
      s.ctl.rodMode = "auto";
      s.rhoEx = 0;
      s.rhoEx = -totalRho();
      s.rho = 0;
    }
    function initHZP(xenonHours) {
      // Start from full power so the reactivity bookkeeping is shared, then shut down.
      initFull();
      const rhoEx = s.rhoEx;
      s.turb.latched = false; s.turb.breaker = false; s.turb.v = 0; s.turb.speed = 0; s.turb.mwe = 0; s.turb.loadRef = 0; s.ctl.loadSet = 0;
      s.rods.sd = 0; s.rods.ctrl = 0; s.rods.ao = STEPS; // axial-offset bank normally parked near fully out
      s.ctl.rodMode = "manual"; s.ctl.rodBank = "sd";
      const n0 = 1e-9;
      if (xenonHours) {
        for (let t = 0; t < xenonHours * 3600; t += 10) { s.I = s.I / (1 + 10 * XE.lI); const Kx = XE.lX + XE.sphi, gs = XE.gI + XE.gX; s.X = (s.X + (10 * Kx * XE.gI * s.I) / gs) / (1 + 10 * XE.lX); }
        for (let j = 0; j < 7; j++) s.D[j] *= Math.exp(-DHL[j] * xenonHours * 3600);
      } else { s.I = 0; s.X = 0; for (let j = 0; j < 7; j++) s.D[j] = 0; }
      s.n = n0;
      settle(1500, n0, null);
      s.rhoEx = rhoEx;
      if (!xenonHours) {
        // boron for criticality with the control bank at ~150 steps and shutdown banks out
        const save = { ...s.rods };
        s.rods.sd = STEPS; s.rods.ctrl = 150; s.rods.ao = STEPS;
        s.boron += totalRho() / cyc.aB;
        s.rods = save;
      }
      s.B = s.boron * s.Mliq;
      s.tripped = false; s.flags = {};
      s.rho = totalRho() * 1e-5;
    }
    if (scenario === "hzp") initHZP(0);
    else if (scenario === "xenon") initHZP(4);
    else initFull();
    alarms();
    log(scenario === "hzp" ? "Hot standby: rods in, 291.7 °C, 15.5 MPa. Withdraw the shutdown banks, then the control bank, to go critical."
      : scenario === "xenon" ? "Four hours after a trip from full power. Xenon is climbing toward its peak. Can you restart?"
      : `Full power, ${cyc.name.toLowerCase()}: ${MWE} MWe on the grid.`);

    // ---------- public API ----------
    return {
      s, advance, fault, setInst, INST, tavg, tref,
      trip: (why) => { reactorTrip(why || "Manual trip"); if (s.atws && s.ctl.dasArmed) reactorTrip("DAS manual trip", true); },
      resetTrip() {
        if (!s.tripped) return;
        if (s.rods.sd > 1 || s.rods.ctrl > 1) return;
        s.tripped = false; s.atws = false; log("Reactor trip reset. Rods are in; withdraw by hand to restart");
        s.ctl.rodMode = "manual";
      },
      safeguards: () => sSignal("Manual"),
      resetS() { if (s.S && s.t - s.sT > 60) { s.S = false; log("Safeguards signal reset (passive valves stay where they are)"); } },
      latchTurbine() {
        if (s.turb.latched || s.turb.destroyed) return;
        if (s.Phdr < 4) { log("Not enough steam pressure to roll the turbine", "warn"); return; }
        s.turb.latched = true; s.turb.v = 0.03; s.f.svFail = false; s.turb.waterDamage = 0; log("Turbine latched and rolling up to speed");
      },
      tripTurbine: () => turbineTrip("Manual"),
      openBreaker() { if (s.turb.breaker) { s.turb.breaker = false; log("Generator breaker opened by hand"); } },
      pump(i, on) { const p = s.pumps[i]; if (on && (p.locked || !s.acMain)) { log(`RCP ${p.id} cannot start${p.locked ? ": rotor seized" : ": no main AC power"}`, "warn"); return; } p.on = on; if (!on) p.tripT = s.t; log(`RCP ${p.id} ${on ? "started" : "stopped"}`); },
      mfp(on) { s.ctl.mfp = on; if (on) { s.mfpOn = [true, true]; if (!s.mfiv && !s.S) { s.mfiv = true; log("Main feed isolation reset"); } } log(`Main feedwater pumps ${on ? "on" : "off"}`); },
      msiv(i, open) { s.sg[i].msiv = open; log(`MSIV ${i + 1} ${open ? "opened" : "closed"}`); },
      cmt(i, open) { const c = s.cmt[i]; if (open) actuateCMT(c); else { c.act = false; log(`CMT-${i + 1} valves closed`); } },
      prhr(open) { if (open) actuatePRHR("manual"); else { s.prhr.act = false; log("PRHR valve closed"); } },
      ads: (st) => openADS(st, "manual"),
      irwst: () => openIRWST("manual"),
      accIso(i, iso) { s.acc[i].iso = iso; log(`Accumulator ${i + 1} ${iso ? "isolated" : "unisolated"}`); },
      rns(on) { s.rns.on = on; log(`Normal residual heat removal pumps ${on ? "on" : "off"}`); },
      pcs(on) { s.pcs.on = on; log(`Passive containment cooling water ${on ? "draining" : "valves shut"}`); },
      cavity(on) { s.cavity.flood = on; log(on ? "Reactor cavity flooding from the IRWST" : "Cavity flooding stopped"); },
      dg(i, start) { const d = s.dg[i]; if (start && d.st !== "running") { d.st = "starting"; d.t = 0; log(`Diesel generator ${i + 1} starting`); } if (!start && d.st !== "standby") { d.st = "standby"; log(`Diesel generator ${i + 1} stopped`); } },
      ctmtIso(iso) { s.ct.isolated = iso; log(iso ? "Containment isolated" : "Containment isolation valves opened (purge lineup)", iso ? "info" : "warn"); },
      closePSV(i) { if (s.psvOpen[i]) { if (s.psvStuck[i] && rnd() < 0.5) { log(`Safety valve ${i + 1} will not reseat`, "bad"); return; } s.psvOpen[i] = false; s.psvStuck[i] = false; log(`Pressurizer safety valve ${i + 1} closed`); } },
      sgSafetyClose(i) { const g = s.sg[i]; if (g.safetyStuck) { g.safetyStuck = false; g.safetyOpen = false; log(`SG-${i + 1} stuck safety valve gagged shut by hand`); } },
      log,
      consts: { PNOM, WNOM, WLOOP, MWE, STEPS, TNL, TFL, VPZR, IRWST0, PCS0, CMT0, ACC0, CORE_INV, RODW },
      water: { Tsat, Psat },
      reactivity: () => reactivityParts(),
    };
  }

  window.ReactorSim = { create, CYCLES };
})();
