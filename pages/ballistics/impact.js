// Ballistics Range: terminal ballistics on a 2D cross-section grid.
// Typed-array cells (material, integrity, heat, damage flags), a fixed-size particle pool,
// penetration budgets, ricochet, spall, fragmentation, HEAT jets, ERA, HESH, blast waves with
// ray-cast shadowing, hypervelocity craters, fire and ammunition cook-off, heat conduction with
// melting, flowing and re-freezing melt, boiling water and a stopped round cooling, and gravity on
// broken structure (loose chunks fall as rigid pieces, rubble slides and piles up), and people:
// organs, bleeding, injuries that put them down, and a jointed skeleton they fall limp on. The grid size is
// chosen per shot. Deterministic, so it can rewind: snapshots (the first full, the rest only the cells
// that changed) every few frames, then re-simulate forward to any frame.
window.BAL = window.BAL || {};
(function (B) {
  "use strict";
  // grid size is chosen per shot (Impact.alloc); these mirror the live instance for the hot loops
  let W = 512, H = 288, N = W * H;
  const PMAX = 9000, PI = Math.PI;
  const MAT = B.MAT, NM = MAT.length;
  const TE = new Float32Array(NM), TS = new Float32Array(NM), TJ = new Float32Array(NM), BL = new Float32Array(NM), IGN = new Uint8Array(NM), RHO = new Float32Array(NM);
  const HARD = new Uint8Array(NM), SOFT = new Uint8Array(NM), BRIT = new Uint8Array(NM), ERA = new Uint8Array(NM), AMMO = new Uint8Array(NM), LOOSE = new Uint8Array(NM);
  MAT.forEach((m, i) => { TE[i] = m.te; TS[i] = m.ts; TJ[i] = m.tj; BL[i] = m.blast; IGN[i] = m.ign ? Math.min(250, Math.round(m.ign / 2)) : 0; RHO[i] = m.rho; HARD[i] = (m.te >= 0.3 || m.hard) ? 1 : 0; SOFT[i] = m.soft ? 1 : 0; BRIT[i] = m.brittle ? 1 : 0; ERA[i] = m.era ? 1 : 0; AMMO[i] = m.ammo ? 1 : 0; LOOSE[i] = m.loose ? 1 : 0; });
  const BURNRATE = new Uint8Array(NM);
  MAT.forEach((m, i) => { BURNRATE[i] = !m.flam ? 0 : m.key === "foam" ? 9 : m.key === "ammo" ? 4 : m.key === "fuel" ? 2 : 3; });
  const MID = B.MID;
  // Heat in the target. Per material: conductivity k (W/m/K), heat capacity cp (J/kg/K), melting point Tm (K),
  // heat of fusion Lf (J/kg), boiling/vaporising point Tb (K, 0 = burns or chars first), how runny the melt is
  // (1 = like water or molten metal, 0.03 = glassy lava), and ignition temperature (K, 0 = does not burn).
  const THERM = {
    rha: [40, 470, 1700, 2.7e5, 3100, 1], hhs: [35, 470, 1700, 2.7e5, 3100, 1], mild: [50, 470, 1720, 2.7e5, 3100, 1], kc: [40, 470, 1700, 2.7e5, 3100, 1],
    cast: [50, 460, 1450, 2.7e5, 3100, 1], alu: [120, 900, 910, 4e5, 2740, 1], ti: [7, 520, 1930, 3.6e5, 3560, 1], cer: [30, 880, 2345, 1.07e6, 3250, 0.3],
    b4c: [30, 950, 2720, 1e6, 3800, 0.3], du: [27, 116, 1405, 3.8e4, 4400, 1], nera: [10, 700, 1700, 2.7e5, 3100, 1], era: [0.3, 1200],
    kev: [0.04, 1420, 0, 0, 0, 0, 820], uhmw: [0.4, 1900, 410, 2.9e5, 0, 0.15, 620], conc: [1.7, 880, 1550, 4e5, 0, 0.05], rconc: [2, 880, 1550, 4e5, 0, 0.05],
    brick: [0.7, 840, 1800, 4e5, 0, 0.05], soil: [0.5, 1000, 1500, 4e5, 0, 0.05], sand: [0.3, 830, 1980, 1.4e5, 0, 0.03], rock: [2.8, 790, 1500, 4e5, 3200, 0.05],
    wood: [0.12, 1700, 0, 0, 0, 0, 570], glass: [1, 840, 1700, 1.4e5, 0, 0.03], gel: [0.5, 4000], tissue: [0.5, 3500], bone: [0.4, 1300], lung: [0.2, 3500],
    water: [0.6, 4186, 0, 0, 373, 1], fuel: [0.15, 2000, 0, 0, 0, 1, 520], ammo: [0.3, 1500, 0, 0, 0, 0, 450], engine: [30, 500, 1650, 2.7e5, 3100, 1],
    elec: [1, 900, 0, 0, 0, 0, 650], foam: [0.04, 1400, 0, 0, 0, 0, 520], plastic: [0.2, 1500, 450, 2e5, 0, 0.15, 700], rubble: [0.5, 850, 1500, 4e5, 0, 0.05],
    ice: [2.2, 2100, 273, 3.34e5, 0, 1],
    skin: [0.37, 3400], fat: [0.2, 2300], muscle: [0.5, 3500], brain: [0.5, 3600], cord: [0.5, 3600], heart: [0.5, 3600],
    liver: [0.5, 3500], kidney: [0.5, 3600], gut: [0.5, 3500], vessel: [0.5, 3600], blood: [0.5, 3600, 0, 0, 0, 1],
  };
  // How fast each tissue bleeds per square metre of damaged slice (litres per second): a cut aorta
  // empties a person in a minute or two, a wound through muscle alone oozes and clots.
  const BLEEDK = new Float32Array(MAT.length);
  for (const [k, v] of Object.entries({ vessel: 300, heart: 60, liver: 12, kidney: 15, lung: 6, brain: 4, cord: 2, muscle: 0.6, skin: 0.3, fat: 0.15, gut: 1, bone: 1, tissue: 0.8 })) if (B.MID[k] != null) BLEEDK[B.MID[k]] = v;
  const KC = new Float32Array(NM), CV = new Float32Array(NM), TM = new Float32Array(NM), CPL = new Float32Array(NM), TB = new Float32Array(NM), FLOW = new Float32Array(NM), IGNT = new Float32Array(NM), LIQ = new Uint8Array(NM);
  MAT.forEach((m, i) => {
    const t = THERM[m.key] || [1, 1000];
    KC[i] = t[0]; CV[i] = Math.max(m.rho, 1) * t[1]; TM[i] = t[2] || 0; CPL[i] = t[3] ? t[1] / t[3] : 0; TB[i] = t[4] || 0;
    FLOW[i] = m.liquid ? 1 : t[5] || 0; IGNT[i] = t[6] || (m.ign ? 293 + 9 * Math.min(250, Math.round(m.ign / 2)) : 0); LIQ[i] = m.liquid ? 1 : 0;
  });
  const TA = 293, TA4 = TA * TA * TA * TA, EPSB = 0.7 * 5.67e-8, HCONV = 15, LV_WATER = 2.26e6, HEAT_DT = 0.004;
  // flame contact heats a neighbour more slowly the more heat it takes to warm it
  const FIRECOUP = new Float32Array(NM);
  for (let i = 0; i < NM; i++) FIRECOUP[i] = Math.min(1, 1.5e6 / CV[i]);
  // display byte for the thermal camera: square-root scale so warm (not glowing) things still show
  const DISP = new Uint8Array(1024);
  for (let k = 0; k < 1024; k++) DISP[k] = Math.min(255, Math.round(255 * Math.sqrt(k * 3 / 2500)));
  const dispT = (t) => t <= TA ? 0 : DISP[Math.min(1023, ((t - TA) / 3) | 0)];

  const F_PATH = 1, F_CHAR = 2, F_SPALL = 4, F_CRACK = 8, F_BURN = 16, F_BRUISE = 32, F_MELT = 64, F_BLAST = 128;
  const K = { DEBRIS: 1, FRAG: 2, SPALL: 3, FIRE: 4, SMOKE: 5, JET: 6, PELLET: 7, SPARK: 8, ERA: 9, EJECTA: 10, PLASMA: 11, BLOOD: 12 };
  // The jointed skeleton of a person: points, segments [from, to] (matching the body builder's
  // segment numbers 1..7), the order segments are drawn in, and the joints with their limits:
  // [parent from, parent to, child from, child to, min flex, max flex, straight angle, name]
  const RAG_PTS = ["headC", "neck", "waist", "hip", "shoulder", "elbow", "wrist", "knee", "ankle"];
  const RAG_SEG = [[1, 0], [2, 1], [3, 2], [4, 5], [5, 6], [3, 7], [7, 8]];
  const RAG_ORDER = [1, 2, 0, 5, 6, 3, 4];
  const RAG_JOINTS = [
    [2, 1, 1, 0, -0.8, 1.0, 0, "neck"], [3, 2, 2, 1, -0.4, 1.2, 0, "waist"], [3, 2, 3, 7, -0.5, 2.3, Math.PI, "hip"],
    [3, 7, 7, 8, 0, 2.5, 0, "knee"], [2, 1, 4, 5, -1.0, 3.0, Math.PI, "shoulder"], [4, 5, 5, 6, 0, 2.6, 0, "elbow"],
  ];
  const RING = []; for (let d = 0; d < 8; d++) RING.push(Math.cos(d * Math.PI / 4), Math.sin(d * Math.PI / 4));
  // Point-in-object tests and extents [dmin, dmax, lmin, lmax] for rectangles, circles, capsules, ellipses
  function objIn(o, d, l) {
    if (o.s === "r") return d >= o.d0 && d < o.d1 && l >= o.l0 && l < o.l1;
    if (o.s === "c") { const a = d - o.dc, b = l - o.lc; return a * a + b * b < o.r * o.r; }
    if (o.s === "k") {
      const vx = o.d1 - o.d0, vy = o.l1 - o.l0, wx = d - o.d0, wy = l - o.l0, L2 = vx * vx + vy * vy;
      let t = L2 > 0 ? (wx * vx + wy * vy) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = wx - vx * t, ey = wy - vy * t; return ex * ex + ey * ey < o.r * o.r;
    }
    if (o.s === "e") { const a = d - o.dc, b = l - o.lc, u = a * o.ad + b * o.al, v = -a * o.al + b * o.ad; return u * u / (o.ra * o.ra) + v * v / (o.rb * o.rb) < 1; }
    return false;
  }
  function objExt(o) {
    if (o.s === "r") return [o.d0, o.d1, o.l0, o.l1];
    if (o.s === "k") return [Math.min(o.d0, o.d1) - o.r, Math.max(o.d0, o.d1) + o.r, Math.min(o.l0, o.l1) - o.r, Math.max(o.l0, o.l1) + o.r];
    const R = o.s === "e" ? Math.max(o.ra, o.rb) : o.r || 0;
    return [o.dc - R, o.dc + R, o.lc - R, o.lc + R];
  }
  B.objIn = objIn; B.objExt = objExt;
  B.PK = K;
  // Stress a target face puts on a projectile nose (Pa), before the ½ρv² ram term: roughly its dynamic
  // indentation resistance. Ceramics and face-hardened steel are far harder than their RHA rating suggests,
  // which is why they shatter steel cores.
  const SIG_BY_KEY = { rha: 2.6e9, hhs: 3.8e9, mild: 1.6e9, kc: 3.6e9, cast: 1.8e9, alu: 0.9e9, ti: 2.1e9, cer: 7e9, b4c: 8e9, du: 3e9,
    nera: 1.2e9, era: 0.3e9, kev: 0.25e9, uhmw: 0.2e9, conc: 0.25e9, rconc: 0.35e9, brick: 0.15e9, rock: 0.6e9, glass: 1.2e9, ice: 0.03e9, bone: 0.15e9, engine: 1.4e9, water: 0 };
  const SIG = new Float32Array(NM);
  MAT.forEach((m, i) => { SIG[i] = m.key in SIG_BY_KEY ? SIG_BY_KEY[m.key] : m.soft ? 1e6 : 2.4e9 * m.te; });
  // What the projectile itself is made of.
  //  Y: flow stress (ductile noses flatten above it)   K: stress that shatters a hard, brittle core
  //  dmax: how far a ductile nose can spread (× calibre)   splat: most of the mass a soft nose can lose as spray
  //  jk: jacket share of the mass   dc: core diameter / bullet diameter   erode: mass lost per calibre of hard target
  //  cp, melt, boil, Lv, Lf: heat capacity (J/kg/K), melting and boiling points (K), heats of vaporisation and fusion (J/kg)
  const PROJ = {
    lead: { name: "lead", col: "#9aa0a8", Y: 0.06e9, dmax: 2.6, splat: 0.7, cp: 130, melt: 600, boil: 2022, Lv: 8.6e5, Lf: 23000 },
    jlead: { name: "jacketed lead", col: "#c8874a", Y: 0.4e9, dmax: 2.1, splat: 0.55, jk: 0.12, dc: 0.9, peel: 2.5e9, cp: 135, melt: 600, boil: 2022, Lv: 8.6e5, Lf: 23000 },
    rifle: { name: "jacketed lead", col: "#c8874a", Y: 0.7e9, dmax: 2.0, splat: 0.6, jk: 0.2, dc: 0.88, peel: 2.5e9, cp: 140, melt: 600, boil: 2022, Lv: 8.6e5, Lf: 23000 },
    rifles: { name: "steel-insert ball", col: "#c8874a", Y: 0.9e9, dmax: 1.6, splat: 0.45, jk: 0.25, dc: 0.85, peel: 2.5e9, cp: 250, melt: 600, boil: 2022, Lv: 2e6, Lf: 23000 },
    steel: { name: "hardened steel core", col: "#55595f", K: 6.0e9, jk: 0.4, dc: 0.75, peel: 1.5e9, cp: 470, melt: 1700, boil: 3100, Lv: 6.1e6, Lf: 270000 },
    capped: { name: "capped steel AP shell", col: "#5d6258", K: 7.5e9, jk: 0.08, dc: 1, peel: 2e9, cp: 470, melt: 1700, boil: 3100, Lv: 6.1e6, Lf: 270000 },
    wc: { name: "tungsten-carbide core", col: "#4a4a55", K: 9e9, jk: 0.35, dc: 0.7, peel: 1.5e9, erode: 0.01, cp: 200, melt: 3100, boil: 6000, Lv: 4.4e6, Lf: 330000 },
    du: { name: "depleted-uranium core", col: "#6d7450", jk: 0.25, dc: 0.8, peel: 1.5e9, erode: 0.035, pyro: 1, cp: 116, melt: 1405, boil: 4400, Lv: 1.9e6, Lf: 38000 },
    wrod: { name: "tungsten-alloy rod", col: "#8d9690", rod: 1, head: 1.7, cp: 134, melt: 3700, boil: 5800, Lv: 4.4e6, Lf: 260000 },
    durod: { name: "depleted-uranium rod", col: "#7d8460", rod: 1, head: 1.15, pyro: 1, cp: 116, melt: 1405, boil: 4400, Lv: 1.9e6, Lf: 38000 },
    shell: { name: "steel shell body", col: "#7d8460", Y: 1.2e9, K: 5.5e9, dmax: 1.25, cp: 470, melt: 1700, boil: 3100, Lv: 6.1e6, Lf: 270000 },
    steelsph: { name: "steel ball", col: "#9a9aa2", Y: 1.2e9, dmax: 1.35, cp: 470, melt: 1700, boil: 3100, Lv: 6.1e6, Lf: 270000 },
    ironsph: { name: "cast-iron ball", col: "#77777f", K: 2.5e9, cp: 460, melt: 1450, boil: 3100, Lv: 6.1e6, Lf: 270000 },
    al: { name: "aluminium", col: "#b8c0cc", Y: 0.3e9, dmax: 2, splat: 0.5, cp: 900, melt: 933, boil: 2740, Lv: 1.05e7, Lf: 400000 },
    soft: { name: "plastic and fabric", col: "#6a7a8a", Y: 0.08e9, dmax: 1.8, cp: 1300, melt: 500, boil: 900, Lv: 1e6, Lf: 200000 },
    rock: { name: "rock and iron", col: "#7a6a5a", K: 0.2e9, cp: 800, melt: 1500, boil: 3200, Lv: 1.2e7, Lf: 400000 },
    jet: { name: "copper liner", col: "#d08a50", cp: 385, melt: 1358, boil: 2835, Lv: 4.7e6, Lf: 205000 },
  };
  function projKind(r) {
    const rp = r.rp || 7850, du = rp > 18000 && rp < 19000;
    switch (r.cls) {
      case "rod": return du ? "durod" : "wrod";
      case "rock": return "rock";
      case "jet": return "jet";
      case "shell": return "shell";
      case "ap": return du ? "du" : rp >= 15000 ? "wc" : r.d >= 0.1 ? "capped" : "steel";
      case "ball": return rp >= 11000 ? "rifle" : "rifles";
      case "sphere": return rp >= 11000 ? "lead" : rp >= 7500 ? "steelsph" : rp >= 7000 ? "ironsph" : rp >= 2000 ? "al" : "soft";
      default: return rp >= 11300 ? "lead" : rp >= 10000 ? "jlead" : "soft";
    }
  }
  B.PROJ = PROJ;
  B.projKind = projKind;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  // Incandescent colour of hot metal (K) mixed over a base colour
  B.hotColor = function (T, base) {
    if (!(T > 750)) return base;
    const k = Math.min(1, (T - 750) / 2200);
    const r = 255, g = Math.round(60 + 195 * Math.min(1, k * 1.4)), b = Math.round(255 * Math.max(0, k - 0.55) / 0.45);
    return `rgb(${r},${g},${b})`;
  };

  const GROUND_KEYS = { soil: 1, sand: 1, rock: 1, ice: 1, water: 1, rubble: 1 };
  const PEN_KIND = new Uint8Array(16); PEN_KIND[K.FRAG] = PEN_KIND[K.SPALL] = PEN_KIND[K.JET] = PEN_KIND[K.PELLET] = PEN_KIND[K.ERA] = 1;

  class Impact {
    constructor() {
      this.alloc(512, 288);
      this.px = new Float32Array(PMAX); this.py = new Float32Array(PMAX); this.vx = new Float32Array(PMAX); this.vy = new Float32Array(PMAX);
      this.life = new Float32Array(PMAX); this.bud = new Float32Array(PMAX); this.kind = new Uint8Array(PMAX); this.pm = new Uint8Array(PMAX);
      this.np = 0;
      this.aux = {};
      this.snaps = [];
      this.s = null;
      this.ready = false;
    }

    // Per-cell arrays for a W x H grid
    alloc(w, h) {
      W = w; H = h; N = w * h;
      this.W = W; this.H = H; this.N = N;
      this.mat = new Uint8Array(N); this.orig = new Uint8Array(N); this.hp = new Uint8Array(N);
      this.heat = new Uint8Array(N); this.flag = new Uint8Array(N); this.tag = new Uint8Array(N); this.noise = new Uint8Array(N);
      for (let i = 0; i < N; i++) this.noise[i] = (Math.random() * 255) | 0;
      // temperature (K), its starting value, melt fraction (for water: the share boiled off), phase bits
      // (1 = liquid, 2 = re-solidified melt, 4 = free liquid that is no longer held in a tank or layer,
      //  8 = loose rubble that falls and slides like sand)
      this.T = new Float32Array(N); this.Tbase = new Float32Array(N); this.mf = new Float32Array(N); this.ph = new Uint8Array(N);
      this.acc = new Float32Array(N); this.stamp = new Uint32Array(N); this.stampN = 0;
      // gravity: cells the structure hangs from, the falling chunk each cell belongs to (0 = none),
      // and scratch space for flood fills
      this.anch = new Uint8Array(N); this.fid = new Uint16Array(N);
      // which person a cell belongs to (0 = none) and which segment of their skeleton
      this.pid = new Uint8Array(N); this.seg = new Uint8Array(N);
      this.mark = new Uint32Array(N); this.markN = 0; this.q = new Int32Array(N);
      this.fcells = {};
      this.base = null;
    }
    use() { W = this.W; H = this.H; N = this.N; }

    // ------------------------------------------------------------------ RNG
    rnd() {
      let t = (this.s.seed = (this.s.seed + 0x6D2B79F5) | 0);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    gauss() { return (this.rnd() + this.rnd() + this.rnd() - 1.5) * 1.15; }

    // ------------------------------------------------------------------ setup
    setup(sc) {
      this.sc = sc;
      const gw = Math.max(256, Math.min(2048, Math.round((sc.opts && sc.opts.grid) || 512))), gh = Math.round(gw * 9 / 16);
      if (gw !== this.W || gh !== this.H) this.alloc(gw, gh); else this.use();
      const r = sc.round, tg = sc.target, s = {};
      this.s = s;
      s.seed = sc.seed || 12345; s.t = 0; s.frame = 0; s.nextId = 1; s.events = []; s.done = false; s.slow = false; s.fireAcc = 0;
      s.blasts = []; s.crater = null; s.wave = null; s.jet = null; s.fuze = -1; s.cook = {}; s.flash = 0; s.flashX = 0; s.flashY = 0; s.deep = 0; s.cont = null;
      s.box = [W, H, -1, -1]; s.lbox = [W, H, -1, -1]; s.flowing = 0; s.molten = 0; s.recast = 0; s.Thot = TA; s.said = {};
      s.hk = 1; s.fall = {}; s.nfall = 0; s.fallN = 0; s.dirty = 0; s.lastChk = -1; s.landed = 0;
      // Layers (ERA, thickness scale, plate options)
      let layers = tg.layers.map((l) => [l[0], l[1]]);
      if (tg.plate) layers = [[sc.opts.plateMat || "rha", sc.opts.plateT || 0.025]];
      if (sc.opts.thick && sc.opts.thick !== 1) layers = layers.map((l) => [l[0], l[1] >= 1e8 ? l[1] : l[0] === "air" ? l[1] : l[1] * sc.opts.thick]);
      let objects = tg.objects.slice();
      if (sc.opts.era && tg.era) {
        const add = B.ERA_LAYERS.reduce((a, l) => a + l[1], 0);
        layers = B.ERA_LAYERS.map((l) => [l[0], l[1]]).concat(layers);
        objects = objects.map((o) => o.s === "r" || o.s === "k" ? Object.assign({}, o, { d0: o.d0 + add, d1: o.d1 + add })
          : o.s === "p" ? Object.assign({}, o, { J: Object.fromEntries(Object.entries(o.J).map(([q, v]) => [q, [v[0] + add, v[1]]])) })
          : Object.assign({}, o, { dc: o.dc + add }));
      }
      this.layers = layers;
      const pre = [0];
      for (const l of layers) pre.push(pre[pre.length - 1] + l[1]);
      this.layerEnd = pre;
      const finiteDepth = layers.reduce((a, l) => a + (l[1] >= 1e8 ? 0 : l[1]), 0);
      // Directions (grid y points down)
      const alpha = sc.angle || 0;
      let dir = [Math.cos(alpha), Math.sin(alpha)];
      let nrm;
      if (tg.kind === "side") { const sl = ((tg.slope || 0) + (sc.opts.slope || 0)) * PI / 180; nrm = [Math.cos(sl), Math.sin(sl)]; }
      else nrm = [0, 1];
      if (dir[0] * nrm[0] + dir[1] * nrm[1] < 0.02) { // grazing or impossible geometry: clamp to 88 deg
        const a = Math.atan2(nrm[1], nrm[0]) - 88 * PI / 180 * Math.sign(dir[0] * nrm[1] - dir[1] * nrm[0] || 1);
        dir = [Math.cos(a), Math.sin(a)];
      }
      const lv = [nrm[1], -nrm[0]];
      this.dir = dir; this.nrm = nrm; this.lv = lv;
      const cosT = dir[0] * nrm[0] + dir[1] * nrm[1];
      s.obliq = Math.acos(Math.min(1, cosT));
      // Mode
      const v = sc.v, m = sc.m, KE = B.ke(m, v), ve = B.vEq(m, v);
      const P0 = B.penetration(r, v, m);
      s.P0 = P0; s.KE = KE;
      let mode = "pen";
      if (sc.hitType === "air") mode = "wave";
      else if (r.nuke) mode = "nuke";
      else if (sc.hitType === "prox") mode = "prox";
      else if (r.cls === "rock" || (ve > 3500 && (r.L || r.d) / r.d < 4) || ve > 6000 || KE > 2e10) mode = "crater";
      s.mode = mode;
      // Expected reach for framing
      let reach;
      const crater = mode === "crater" ? this.craterSize(sc, layers, P0, ve, cosT) : null;
      if (crater) reach = Math.max(crater.depth * 1.6, crater.rad * 1.2);
      else if (mode === "wave" || mode === "nuke" || mode === "prox") reach = Math.max(finiteDepth, 2);
      else {
        let bud = P0, dd = 0;
        for (const l of layers) {
          const te = this.teFor(MID[l[0]], r.cls, v);
          const tl = Math.min(l[1], 30) / Math.max(cosT, 0.1);
          if (te * tl <= bud) { bud -= te * tl; dd += Math.min(l[1], 30); } else { dd += bud / Math.max(te, 1e-6) * cosT; bud = 0; break; }
          if (bud <= 0) break;
        }
        reach = Math.min(Math.max(dd + 0.15 * finiteDepth, 0.1), Math.max(finiteDepth, dd) + 0.3);
        if (tg.kind === "side") reach = Math.max(reach, Math.min(finiteDepth, 6));
      }
      const projLen = Math.max(r.L || r.d * 3, r.d);
      let span = Math.max(reach * 1.25, projLen * 3, (r.d || 0.01) * 24, 0.06);
      if (mode === "prox") span = Math.max(span, (r.hob || 7) * 2.6);
      if (sc.pellets) span = Math.max(span, Math.min(sc.pellets.R * 2.4, 40));
      if (tg.view) span = Math.max(span, tg.view); // whole-body targets show the whole body
      span *= sc.opts.zoom || 1;
      const cs = span / (W * 0.8);
      this.cs = cs; s.cs = cs;
      // Impact point (grid cells)
      let Px, Py;
      if (tg.kind === "side") { Px = W * 0.2; Py = H * (tg.py || 0.5) - (dir[1] / Math.max(dir[0], 0.2)) * W * 0.05; }
      else { Px = W * 0.5 - (crater ? 0 : dir[0] / Math.max(dir[1], 0.15) * H * 0.12); Py = H * (crater ? 0.32 : 0.34); }
      if (tg.kind === "area" && mode !== "crater") Py = H * 0.36;
      this.P = [Px, Py];
      // Real extent of the structure and where the ground is
      const sl0 = (tg.slope || 0) + (sc.opts.slope || 0);
      const lastL = layers[layers.length - 1], firstGround = GROUND_KEYS[layers[0][0]];
      const geo = { kind: tg.kind, clip: null, lg: null, gs: null, gmat: 0, h: tg.h || 0, w: tg.w || 0, fin: finiteDepth, lateral: sc.lateral || 0 };
      if (tg.kind === "side" && !sl0 && tg.h > 0) {
        geo.clip = [-tg.h / 2, tg.h / 2];
        if (tg.ground != null) { geo.lg = tg.ground; geo.gmat = MID.soil; }
      } else if (tg.kind === "top" && tg.w < 1e6) {
        geo.clip = [-tg.w / 2, tg.w / 2];
        geo.gs = firstGround ? 0 : this.layerEnd[layers.length - 1];
        geo.gmat = MID[firstGround ? layers[0][0] : lastL[0]];
      } else if (tg.kind === "area") geo.gs = 0;
      this.geo = geo;
      // Rasterise
      this.raster(objects, layers, sc.lateral || 0);
      this.thermSetup();
      this.supportSetup();
      // people: limp bodies need cells small enough to make out a body (under 3 cm)
      this.ragOK = this.cs < 0.03;
      // the floor of a vehicle or room (a side view leaves it out): the bottom of the structure, when it is clear of the ground
      this.floorL = tg.kind === "side" && geo.clip && (tg.ground == null || geo.clip[0] > tg.ground + 0.05) ? geo.clip[0] : null;
      this.floorD = this.layerEnd[this.layerEnd.length - 1];
      this.bodySetup();
      const PL = sc.planet;
      this.g = PL && PL.GM ? PL.GM / (PL.R * PL.R) : 9.81;
      this.after = Math.max(25, (sc.opts && sc.opts.after) || 25);
      this.chkInt = 0.02 * N / 147456; // a full support check costs a pass over the grid
      this.fcells = {};
      // Projectile
      const startBack = Math.min(Px / Math.max(dir[0], 0.05), Py / Math.max(dir[1], 0.05), 0.12 * W) * 0.9;
      const pr = {
        on: mode === "wave" ? 0 : 1, x: Px - dir[0] * startBack, y: Py - dir[1] * startBack, dx: dir[0], dy: dir[1],
        v, v0: v, f: 1, cls: r.cls, d: sc.d || r.d, L: projLen, yaw: 0, shape: 1, exp: 1, contact: 0, inHard: 0, hardLen: 0, hardMat: 0,
        softLen: 0, fragged: 0, ric: 0, trail: [], cav: [], exitV: -1, depth: 0, stopped: 0,
      };
      // State of the projectile itself
      const pk = projKind(r), PK = PROJ[pk];
      Object.assign(pr, {
        pk, m0: sc.m, mass: sc.m, d0: pr.d, dc0: pr.d, dv: pr.d, L0: projLen, Lc0: projLen, def: 0, blunt: 1,
        jk: r.jk != null ? r.jk : PK.jk && pr.d < 0.04 || pk === "capped" ? PK.jk : 0,
        strip: 0, shat: 0, molten: 0, pyro: 0, nfr: 0, splat: 0, sigMax: 0,
        Tk: Math.max(293, sc.Tk || 293), Tmax: Math.max(293, sc.Tk || 293), phase: "",
      });
      if (sc.pellets) pr.on = 0;
      s.p = pr;
      this.np = 0;
      if (sc.pellets) this.spawnPellets(sc, r, startBack);
      // Time steps
      let vmax = Math.max(Math.min(v, 2e5), 300);
      if (r.he || r.hesh || r.nuke || this.hasAmmo) vmax = Math.max(vmax, 3200);
      if (r.jet) vmax = Math.max(vmax, 8200);
      if (mode === "crater") vmax = Math.max(Math.min(ve, 9000) * 0.5, 600);
      s.dtFast = 0.45 * cs / vmax;
      const travel = startBack * cs;
      let event = (travel + reach) / Math.max(Math.min(v, 2e5), 1);
      if (r.jet) event = Math.max(event, travel / v + reach / 3000);
      if (r.he || r.hesh) event = Math.max(event, travel / v + 2.5 * span / 1500);
      if (mode === "crater") event = crater.T * 1.6 + travel / Math.max(Math.min(v, 1e5), 1);
      if (mode === "wave" || mode === "nuke" || mode === "prox") event = Math.max(event, span * 1.4 / 1200);
      if (r.cls === "soft" || r.cls === "ball" || r.cls === "sphere") event = Math.max(event, travel / v + 0.004);
      if (sc.pellets) event = Math.max(event, travel / v * 1.6 + 0.002);
      s.event = event;
      s.baseFrame = event / 260;
      s.dtSlow = 0.004;
      if (mode === "wave") s.dtFast = cs / Math.max(B.shockSpeed(sc.fx ? sc.fx.pAt : 0), 340);
      // Mode-specific starts
      if (mode === "wave") this.startWave(sc);
      if (mode === "prox") { pr.on = 0; const back = (r.hob || 7) / Math.max(cosT, 0.2) / cs; this.detonate(Px - dir[0] * back, Py - dir[1] * back, true); this.log("Proximity fuze: burst " + B.fmtLen(r.hob || 7) + " short of the surface"); }
      this.crater0 = crater;
      this.snaps = [];
      this.snapEvery = 8;
      this.base = null;
      this.ready = true;
      this.snapshot();
      return this;
    }

    teFor(m, cls, v) {
      let te = cls === "soft" || cls === "sphere" ? TS[m] : cls === "jet" ? TJ[m] : TE[m];
      if ((cls === "rod" || cls === "ap") && v > 1500 && m) { // towards the hydrodynamic limit: resistance ~ sqrt(density)
        const h = Math.min(1, (v - 1500) / 2000), hydro = Math.sqrt(RHO[m] / 7850);
        te = te + (hydro - te) * h;
      }
      return te;
    }

    craterSize(sc, layers, P0, ve, cosT) {
      const r = sc.round, tg = sc.target;
      let depth, rad, T;
      if (tg.kind === "area") {
        const g0 = MAT[MID[layers[0][0]]];
        const gk = g0.key === "water" ? "water" : g0.key === "ice" ? "ice" : g0.key === "rock" ? "rock" : "soil";
        const fx = B.effects({ E: B.ke(sc.m, sc.v), surface: true, ground: gk, imp: { rho: r.rp || 3000, L: sc.d || r.d, v: ve, angle: sc.angle }, planet: sc.planet });
        depth = fx.crater ? Math.max(fx.crater.depth, 0.02) : 0.1; rad = fx.crater ? fx.crater.D / 2 : 0.2;
        const g = sc.planet.GM / (sc.planet.R * sc.planet.R);
        T = Math.max(3 * depth / Math.max(ve, 1), 0.8 * Math.sqrt(2 * rad / g));
      } else {
        const hc = B.hypervelCrater(r, sc.v, sc.m);
        // through layers: consume RHA-equivalent depth
        let bud = Math.max(hc.depth, P0 * 0.6), dd = 0;
        for (const l of layers) {
          const te = Math.max(0.02, Math.sqrt(MAT[MID[l[0]]].rho / 7850));
          if (l[0] === "air") { dd += l[1]; continue; }
          if (te * l[1] <= bud) { bud -= te * l[1]; dd += l[1]; } else { dd += bud / te; bud = 0; break; }
        }
        depth = dd; rad = Math.max(hc.diam / 2, depth * 0.5); T = Math.max(6 * depth / Math.max(ve, 1), 2e-6);
        rad = Math.min(rad, depth * 1.2 + 0.5 * (sc.d || r.d));
      }
      return { depth, rad, T };
    }

    // Material of the layered structure (and the ground around it) at depth d, lateral l (metres)
    layerMat(d, l) {
      const g = this.geo, pre = this.layerEnd, lm = this.lmat, nl = lm.length;
      if (g.clip && (l < g.clip[0] || l > g.clip[1])) {
        if (g.lg != null) return l < g.lg ? g.gmat : 0;
        if (g.gs != null) return d >= g.gs ? g.gmat : 0;
        return 0;
      }
      if (d < 0) return g.lg != null && l < g.lg ? g.gmat : 0;
      let k = 0; while (k < nl - 1 && d >= pre[k + 1]) k++;
      return d < pre[k + 1] ? lm[k] : g.lg != null && l < g.lg ? g.gmat : 0;
    }
    // Full material at (d, l): objects first, then layers
    matAt(d, l) {
      for (let k = this.objs.length - 1; k >= 0; k--) {
        const o = this.objs[k];
        if (objIn(o, d, l)) return o.m;
      }
      return this.layerMat(d, l);
    }
    // Grid cell coordinates <-> structure coordinates
    toGrid(d, l) { const cs = this.cs, [Px, Py] = this.P, n = this.nrm, lv = this.lv, L = l - this.geo.lateral; return [Px + (d * n[0] + L * lv[0]) / cs, Py + (d * n[1] + L * lv[1]) / cs]; }
    toDL(gx, gy) { const cs = this.cs, rx = (gx - this.P[0]) * cs, ry = (gy - this.P[1]) * cs, n = this.nrm, lv = this.lv; return [rx * n[0] + ry * n[1], rx * lv[0] + ry * lv[1] + this.geo.lateral]; }
    // How far below the ground surface a grid point is (null when there is no ground)
    depthBelow(gx, gy) {
      const g = this.geo, [d, l] = this.toDL(gx, gy);
      if (g.lg != null) return g.lg - l;
      if (g.gs != null && (!g.clip || l < g.clip[0] || l > g.clip[1] || d >= g.gs)) return d - g.gs;
      return null;
    }
    noteDepth(gx, gy) { const z = this.depthBelow(gx, gy); if (z != null && z > this.s.deep) { this.s.deep = z; this.s.deepAt = [gx, gy]; } }
    // Box (d0, d1, l0, l1) around everything worth seeing
    extent() {
      const g = this.geo, s = this.s, deep = Math.max(0, s.deep);
      let d0, d1, l0, l1;
      if (g.kind === "side") {
        d0 = -Math.max(0.3, g.fin * 0.25); d1 = g.fin * 1.15 + 0.2;
        l0 = g.lg != null ? g.lg - Math.max(0.3, deep * 1.3) : -g.h / 2 - 0.2; l1 = g.h / 2 + 0.3;
      } else if (g.kind === "top") {
        const hw = Math.min(g.w / 2, 300); l0 = -hw * 1.15; l1 = hw * 1.15;
        d0 = -Math.max(1, hw * 0.25); d1 = Math.max(g.fin, (g.gs || 0) + deep) * 1.1 + 1;
      } else {
        const c = s.crater, rad = c ? c.rad : 0;
        let top = -2, side = Math.max(5, rad * 4, deep * 2);
        for (const o of this.objs) { top = Math.min(top, (o.d0 != null ? o.d0 : o.dc - o.r) - 1); side = Math.max(side, Math.abs(o.l0 || o.lc || 0) + 2, Math.abs(o.l1 || 0) + 2); }
        side = Math.min(side, 200 + rad * 4);
        d0 = Math.min(top, -side * 0.2); d1 = Math.max(deep, c ? c.depth : 0) * 1.5 + 2;
        l0 = -side; l1 = side;
      }
      return [d0, d1, l0, l1];
    }

    // Beyond the simulated window: carry the projectile on through the structure along a straight line
    continuePath(p) {
      const s = this.s, cs = this.cs;
      let [d, l] = this.toDL(p.x, p.y);
      const n = this.nrm, lv = this.lv;
      const ud = p.dx * n[0] + p.dy * n[1], ul = p.dx * lv[0] + p.dy * lv[1];
      const [e0, e1, e2, e3] = this.extent();
      const span = Math.hypot(e1 - e0, e3 - e2) + 2;
      const h = Math.max(cs * 0.5, span / 40000);
      let f = p.f, v = p.v, dist = 0, m = 0, lastM = 0, inside = 0;
      for (let it = 0; it < 60000; it++) {
        d += ud * h; l += ul * h; dist += h;
        m = this.matAt(d, l);
        if (m) {
          lastM = m; inside = 1;
          f -= h * this.teFor(m, p.cls, v) * p.shape * (SOFT[m] ? 1 : p.blunt) / s.P0;
          v = p.cls === "rod" ? p.v0 * Math.pow(Math.max(f, 0), 0.25) : p.v0 * Math.sqrt(Math.max(f, 0));
          const [gx, gy] = this.toGrid(d, l); this.noteDepth(gx, gy);
          if (f <= 0) break;
        } else if (d < e0 - 1 || d > e1 + 1 || l < e2 - 1 || l > e3 + 1 || dist > span * 3) {
          // out in the open: if it is heading for the ground, jump to where it lands, else it is gone
          const g = this.geo;
          let tg = Infinity;
          if (g.lg != null && ul < -1e-6 && l > g.lg) tg = (l - g.lg) / -ul;
          else if (g.gs != null && ud > 1e-6 && d < g.gs) tg = (g.gs - d) / ud;
          if (!(tg < 2e5) || this.matAt(d + ud * (tg + h), l + ul * (tg + h)) === 0) break;
          d += ud * tg; l += ul * tg; dist += tg;
        }
      }
      const [gx, gy] = this.toGrid(d, l);
      const z = this.depthBelow(gx, gy);
      s.cont = { x0: p.x, y0: p.y, x: gx, y: gy, stop: f <= 0, v: Math.max(v, 0), dist, z: z == null ? null : z };
      if (f <= 0) this.log(`Beyond the detailed view it goes another ${B.fmtLen(dist)} and stops in ${MAT[lastM].name}${z != null && z > 0 ? `, ${B.fmtLen(z)} below the surface` : ""}`);
      else if (inside) this.log(`Beyond the detailed view it goes through ${B.fmtLen(dist)} more and flies clear at ${B.fmtSpeed(v)}`);
      else this.log(`It flies on at ${B.fmtSpeed(v)} without hitting anything else`);
    }

    raster(objects, layers, lateral) {
      const cs = this.cs, [Px, Py] = this.P, n = this.nrm, lv = this.lv;
      const pre = this.layerEnd, nl = layers.length;
      const lmat = layers.map((l) => MID[l[0]]);
      const tagNames = [], tagIdx = {};
      const people = [], gpOf = {};
      for (const o of objects) if (o.s === "p") { gpOf[o.pid] = people.length + 1; people.push({ name: o.name, H: o.H, Jdl: o.J, ex: o.ex, ey: o.ey, flex: o.flex }); }
      const obs = objects.map((o) => {
        let t = 0;
        if (o.tag) { if (!(o.tag in tagIdx)) { tagIdx[o.tag] = tagNames.length + 1; tagNames.push({ name: o.tag, cells: 0, hit: 0, burned: 0, inj: 0, ammoW: o.ammoW || 0, vent: o.vent || 0 }); } t = tagIdx[o.tag]; }
        return Object.assign({}, o, { m: MID[o.mat], t, r2: o.r ? o.r * o.r : 0, gp: o.pid && o.s !== "p" ? gpOf[o.pid] || 0 : 0 });
      });
      this.hasAmmo = tagNames.some((t) => t.ammoW > 0);
      const { mat, orig, hp, tag, heat, flag, pid, seg } = this;
      hp.fill(255); heat.fill(0); flag.fill(0); tag.fill(0); pid.fill(0); seg.fill(0);
      this.lmat = lmat; this.objs = obs;
      for (let gy = 0; gy < H; gy++) {
        const ry = (gy + 0.5 - Py) * cs;
        for (let gx = 0; gx < W; gx++) {
          const rx = (gx + 0.5 - Px) * cs;
          mat[gy * W + gx] = this.layerMat(rx * n[0] + ry * n[1], rx * lv[0] + ry * lv[1] + lateral);
        }
      }
      // grid position of a (depth, lateral) point
      const toG = (d, l) => { const L = l - lateral; return [Px + (d * n[0] + L * lv[0]) / cs, Py + (d * n[1] + L * lv[1]) / cs]; };
      for (const o of obs) {
        if (o.s === "p") continue;
        const ex = objExt(o), pts = [toG(ex[0], ex[2]), toG(ex[1], ex[2]), toG(ex[0], ex[3]), toG(ex[1], ex[3])];
        let x0 = W, y0 = H, x1 = -1, y1 = -1;
        for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(W - 1, Math.ceil(x1)); y1 = Math.min(H - 1, Math.ceil(y1));
        for (let gy = y0; gy <= y1; gy++) {
          const ry = (gy + 0.5 - Py) * cs;
          for (let gx = x0; gx <= x1; gx++) {
            const rx = (gx + 0.5 - Px) * cs;
            const d = rx * n[0] + ry * n[1], l = rx * lv[0] + ry * lv[1] + lateral;
            if (objIn(o, d, l)) {
              const i = gy * W + gx;
              if (o.air && mat[i] && pid[i] !== o.gp) continue; // body parts only fill air (or the same body)
              mat[i] = o.m; tag[i] = o.t; pid[i] = o.gp; seg[i] = o.gp ? o.seg || 0 : 0;
            }
          }
        }
      }
      orig.set(mat);
      const ice = MID.ice;
      for (let i = 0; i < N; i++) this.Tbase[i] = orig[i] === ice ? 263 : TA;
      this.T.set(this.Tbase); this.mf.fill(0); this.ph.fill(0);
      for (let i = 0; i < N; i++) if (tag[i]) tagNames[tag[i] - 1].cells++;
      this.tags = tagNames;
      this.s.tags = tagNames.map((t) => ({ hit: 0, burned: 0, inj: 0 }));
      // people: joints on the grid, which way their joints flex here, segment sizes, organ cell counts
      const gdir = (v) => [v[0] * n[0] + v[1] * lv[0], v[0] * n[1] + v[1] * lv[1]];
      for (let k = 0; k < people.length; k++) {
        const pe = people[k], sz = pe.H / 1.75;
        pe.G = {}; for (const q in pe.Jdl) pe.G[q] = toG(pe.Jdl[q][0], pe.Jdl[q][1]);
        pe.gx = gdir(pe.ex); pe.gy = gdir(pe.ey);
        pe.sgn = {};
        for (const q in pe.flex) { const a = gdir(pe.flex[q][0]), b = gdir(pe.flex[q][1]); pe.sgn[q] = Math.sign(a[0] * b[1] - a[1] * b[0]) || 1; }
        const G = RAG_PTS.map((q) => pe.G[q]), dist = (a, b) => Math.hypot(G[a][0] - G[b][0], G[a][1] - G[b][1]);
        pe.links = RAG_SEG.map(([a, b]) => [a, b, dist(a, b)]).concat([[4, 1, dist(4, 1)], [4, 2, dist(4, 2)]]);
        pe.R = [0.1, 0.12, 0.115, 0.046, 0.036, 0.078, 0.052].map((r) => r * sz / cs);
        pe.init = new Float32Array(NM); pe.bb = [W, H, -1, -1];
      }
      if (people.length) {
        for (let i = 0; i < N; i++) {
          const p = pid[i]; if (!p) continue;
          const pe = people[p - 1], x = i % W, y = (i / W) | 0;
          pe.init[mat[i]]++;
          const b = pe.bb; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
        }
        for (const pe of people) { const b = pe.bb; if (b[2] < 0) { pe.bb = [0, 0, -1, -1]; continue; } pe.bb = [Math.max(0, b[0] - 3), Math.max(0, b[1] - 3), Math.min(W - 1, b[2] + 3), Math.min(H - 1, b[3] + 3)]; }
      }
      this.people = people;
    }

    spawnPellets(sc, r, startBack) {
      const s = this.s, cs = this.cs, R = sc.pellets.R, n = Math.min(sc.pellets.n, 1500);
      const [Px, Py] = this.P, d = this.dir;
      const Pp = B.penetration(r, sc.v, r.m);
      let inView = 0;
      for (let k = 0; k < n; k++) {
        // projected position of a pellet uniformly spread over a disk of radius R
        let a, b; do { a = this.rnd() * 2 - 1; b = this.rnd() * 2 - 1; } while (a * a + b * b > 1);
        const off = a * R / cs;
        const ox = -d[1] * off, oy = d[0] * off;
        const back = startBack * (1 + this.rnd() * 0.4);
        const x = Px + ox - d[0] * back, y = Py + oy - d[1] * back;
        if (y < -20 || y > H + 20 || x < -20) continue;
        const sp = sc.v * (0.9 + this.rnd() * 0.15);
        this.addP(x, y, d[0] * sp, d[1] * sp, 1, K.PELLET, Pp, r.inc ? 255 : 0);
        inView++;
      }
      this.log(`${inView} of ${sc.pellets.n} pellets in this slice (pattern ${B.fmtLen(R * 2)} wide)`);
    }

    addP(x, y, vx, vy, life, kind, bud, pm) {
      if (this.np >= PMAX) return -1;
      const i = this.np++;
      this.px[i] = x; this.py[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.life[i] = life; this.kind[i] = kind; this.bud[i] = bud || 0; this.pm[i] = pm || 0;
      return i;
    }
    log(text) { this.s.events.push({ t: this.s.t, text }); }
    touch(x, y) { const b = this.s.box; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
    // Raise a cell to at least a temperature. Callers give the old 0..255 heat scale (293 K + 9 K a step).
    // Surface heating (friction, sparks, fragments, flash) only reaches a thin skin, about 1.5 mm, so on cells
    // bigger than that the cell's average warms less. Things that burn still catch from their hot skin, and
    // full = true heats the whole cell (shock-melted rock in a crater wall).
    heatCell(i, h, full) {
      let t = TA + 9 * Math.min(h, 255);
      const m = this.mat[i];
      if (!full && m && !IGNT[m] && this.cs > 1.5e-3) t = TA + (t - TA) * 1.5e-3 / this.cs;
      this.heatK(i, t);
    }
    heatK(i, t) { if (t > this.T[i]) { this.T[i] = t; this.heat[i] = dispT(t); this.touch(i % W, (i / W) | 0); } }
    isLiq(j) { const m = this.mat[j]; return m && (LIQ[m] || (TM[m] && this.mf[j] >= 1)); }
    wake(x, y) { const b = this.s.lbox; if (x - 2 < b[0]) b[0] = Math.max(0, x - 2); if (y - 2 < b[1]) b[1] = Math.max(0, y - 2); if (x + 2 > b[2]) b[2] = Math.min(W - 1, x + 2); if (y + 2 > b[3]) b[3] = Math.min(H - 1, y + 2); }

    // Conduction coefficients for this run's cell size: an explicit scheme, split into up to 4 sub-steps,
    // each pair's exchange capped so it stays stable (on sub-millimetre cells heat moves a little slower than real).
    thermSetup() {
      const cs = this.cs, present = new Uint8Array(NM);
      for (let i = 0; i < N; i++) present[this.orig[i]] = 1;
      present[MID.water] = present[MID.water] || present[MID.ice];
      let amax = 0;
      for (let m = 1; m < NM; m++) if (present[m]) amax = Math.max(amax, KC[m] / CV[m]);
      // tables for the normal heat step and for the 8x longer one used late in a long aftermath
      const tab = (hk, cap) => {
        const dt = HEAT_DT * hk, c = amax * dt / (cs * cs);
        const nsub = c < 1e-5 ? 0 : Math.min(cap, Math.ceil(c / 0.2)), dts = dt / Math.max(1, nsub);
        const G = new Float32Array(NM * NM), LOSS = new Float32Array(NM);
        for (let a = 1; a < NM; a++) for (let b = 1; b < NM; b++) {
          const kh = 2 * KC[a] * KC[b] / (KC[a] + KC[b]);
          G[a * NM + b] = Math.min(kh * dts / (cs * cs), 0.2 * Math.min(CV[a], CV[b]));
        }
        for (let m = 1; m < NM; m++) LOSS[m] = dt / (CV[m] * cs);
        return { nsub, G, LOSS };
      };
      const t1 = tab(1, 4), t8 = tab(8, 8);
      this.nsub = t1.nsub; this.G = t1.G; this.LOSS = t1.LOSS;
      this.nsub8 = t8.nsub; this.G8 = t8.G; this.LOSS8 = t8.LOSS;
    }
    hitTag(i, how) { const t = this.tag[i]; if (!t) return; const st = this.s.tags[t - 1]; if (how === 1) st.hit++; else if (how === 2) st.burned++; else st.inj++; }

    removeCell(i, fl) {
      if (!this.mat[i]) return;
      this.hitTag(i, 1);
      this.mat[i] = 0; this.hp[i] = 0; this.flag[i] |= fl; this.mf[i] = 0; this.ph[i] = 0;
      // liquid next to the new gap can now run into it
      const x = i % W, y = (i / W) | 0;
      if ((x > 0 && this.flows(i - 1)) || (x < W - 1 && this.flows(i + 1)) || (y > 0 && this.flows(i - W)) || (y < H - 1 && this.flows(i + W))) this.wake(x, y);
      this.s.dirty = 1;
    }
    // a body still falling, or bleeding at more than 0.1 L/min, keeps the aftermath running
    bodyBusy() { const b = this.s.bodies; if (!b) return false; for (const x of b) if ((x.rag && !x.rag.sleep) || x.rate > 0.0017) return true; return false; }
    flows(j) { return this.isLiq(j) || (this.ph[j] & 8); }

    // ------------------------------------------------------------------ stepping
    frame(speed) {
      if (!this.ready || this.s.done) return 0;
      this.use();
      const s = this.s;
      const want = (s.slow ? 1 / 30 : s.baseFrame) * (speed || 1);
      let simT = 0, n = 0;
      // the aftermath may run faster than 1x (up to 8x the steps) so long cool-downs can be watched
      const cap = s.slow ? Math.round(40 * Math.max(1, Math.min(8, speed || 1))) : Math.round(260 * Math.sqrt(Math.max(1, W / 512)));
      this.passes = s.slow ? cap : 12;
      while (simT < want && n < cap && !s.done) {
        const dt = s.slow ? s.dtSlow * s.hk : s.dtFast;
        this.step(dt); simT += dt; n++;
      }
      this.limited = n >= cap && simT < want;
      s.frame++;
      if (s.frame % this.snapEvery === 0) this.snapshot();
      return simT;
    }

    step(dt) {
      const s = this.s;
      s.t += dt;
      if (s.p.on) this.stepProjectile(dt);
      if (s.jet && s.jet.on) this.stepJet(dt);
      const fast = this.stepParticles(dt);
      for (const b of s.blasts) if (!b.done) this.stepBlast(b, dt);
      if (s.crater && !s.crater.done) this.stepCrater(dt);
      if (s.wave && !s.wave.done) this.stepWave(dt);
      if (s.fuze >= 0 && s.t >= s.fuze) { s.fuze = -1; const p = s.p; this.detonate(p.x, p.y); }
      if (s.jetAt && s.t >= s.jetAt.t) { const j = s.jetAt; s.jetAt = null; this.formJet(j.x, j.y); }
      for (const k in s.cook) { const c = s.cook[k]; if (!c.done && s.t >= c.at) { c.done = 1; this.cookOff(+k); } }
      s.flash *= Math.pow(0.3, dt / Math.max(s.dtFast * 20, 1e-9));
      s.fireAcc += dt;
      // heat passes keep to their 4 ms of simulated time; when a frame takes big steps (blast waves on
      // metre-sized cells) at most a dozen run per frame and the rest of the time is dropped
      const HD = HEAT_DT * s.hk;
      if (s.fireAcc >= HD) {
        s.fireAcc -= HD;
        if (s.fireAcc > HD) s.fireAcc = HD;
        if (this.passes-- > 0) {
          this.stepHeat();
          if (s.dirty && s.t - s.lastChk >= this.chkInt) this.checkSupport();
          if (s.nfall) this.stepFall();
          if (this.people.length) {
            if (s.t - s.lastBody >= 0.025) { this.bodyScan(s.t - s.lastBody); s.lastBody = s.t; }
            for (let k = 0; k < this.people.length; k++) if (s.bodies[k].rag) this.stepRag(k);
          }
          this.stepLiquid();
        }
      }
      const busy = s.p.on || (s.jet && s.jet.on) || fast || s.blasts.some((b) => !b.done) || (s.crater && !s.crater.done) || (s.wave && !s.wave.done) || s.jetAt || s.fuze >= 0;
      if (!busy && !s.slow) { s.slow = true; s.slowStart = s.t; }
      if (busy && s.slow) s.slow = false;
      if (!s.slow) s.hk = 1;
      if (s.slow) {
        const pend = Object.values(s.cook).some((c) => !c.done);
        const lim = this.after;
        // late in a long aftermath, with only slow cooling left, heat takes 8x longer steps
        s.hk = s.t - s.slowStart > 25 && !pend && !this.np && !s.nfall && !s.flowing && !s.burning && !s.dirty && s.lbox[2] < 0 ? 8 : 1;
        if (!pend && (!s.burning || s.t - s.slowStart > (lim > 25 ? lim : 12)) && this.np === 0 && !s.flowing && !s.molten && !s.nfall && !s.dirty && s.Thot < 373 && !s.pHot && !this.bodyBusy()) s.done = true; // hot or moving things keep it running
        if (s.t - (s.slowStart || 0) > lim) s.done = true;
      }
    }

    // Penetration of the main projectile
    stepProjectile(dt) {
      const s = this.s, p = s.p, r = this.sc.round, cs = this.cs;
      const ds = p.v * dt / cs;
      p.x += p.dx * ds; p.y += p.dy * ds;
      if (p.trail.length === 0 || Math.abs(p.trail[p.trail.length - 2] - p.x) + Math.abs(p.trail[p.trail.length - 1] - p.y) > 2) p.trail.push(p.x, p.y);
      if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) {
        if (p.contact) { p.exitV = p.v; this.log(`Projectile left the frame at ${B.fmtSpeed(p.v)} (${Math.round(p.f * 100)}% of its punch left)`); }
        p.on = 0;
        if (p.f > 0 && !p.det) this.continuePath(p);
        return;
      }
      const gx = p.x | 0, gy = p.y | 0;
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return;
      const i = gy * W + gx;
      const live = this.mat[i];
      const inBody = live && this.pid[i] && SOFT[live] && !LIQ[live];
      if (inBody && !p.inBody) { p.inBody = 1; this.bloodSpray(p, -1); }
      else if (!live && p.inBody) { p.inBody = 0; this.bloodSpray(p, 1); }
      const m = live || ((this.flag[i] & F_PATH) && p.contact ? this.orig[i] : 0);
      if (m) {
        if (!p.contact) { p.contact = 1; if (this.onContact(p, i, m)) return; }
        if (HARD[m] && !p.inHard) {
          p.inHard = 1; p.hardLen = 0; p.hardMat = m;
          if (!p.ric && this.tryRicochet(p, m)) return;
          if (p.v > 600 && MAT[m].metal) for (let k = 0; k < 10; k++) { const a = Math.atan2(-p.dy, -p.dx) + this.gauss() * 0.9; const sp = 200 + this.rnd() * 600; this.addP(p.x - p.dx, p.y - p.dy, Math.cos(a) * sp, Math.sin(a) * sp, 0.002 + this.rnd() * 0.004, K.SPARK, 0, 0); }
          if (r.inc && !p.incDone) { p.incDone = 1; this.incendiary(p.x, p.y, 1); }
        }
        p.lastMat = m;
        this.noteDepth(p.x, p.y);
        if (ERA[live]) { this.eraBlast(gx, gy, p); }
        const te = this.teFor(m, p.cls, p.v);
        const hpk = live ? this.hp[i] / 255 : 1;
        const cost = ds * cs * te * p.shape * (SOFT[m] ? 1 : p.blunt) * hpk / s.P0;
        p.f -= cost;
        this.projDamage(p, m, ds * cs * hpk, cost);
        if (p.Tk > 750) this.heatCell(i, Math.min(255, (p.Tk - 300) / 9) | 0);
        p.depth += ds * cs;
        if (HARD[m]) p.hardLen += ds * cs;
        // soft tissue: deposit energy for the temporary cavity, yaw and expansion
        if (SOFT[m]) {
          p.softLen += ds * cs;
          const dEdx = s.KE * cost / (ds * cs);
          const rmax = Math.min(0.25, 6e-4 * Math.sqrt(dEdx));
          if (!p.cav.length || Math.hypot(p.cav[p.cav.length - 4] - p.x, p.cav[p.cav.length - 3] - p.y) > 1.5) p.cav.push(p.x, p.y, rmax, s.t);
          this.bruise(p.x, p.y, rmax * 0.55 / cs, m);
          if (r.yaw && p.softLen > r.yaw && p.yaw < PI / 2) {
            p.yaw = Math.min(PI / 2, p.yaw + ds * cs / 0.03 * (PI / 2));
            p.shape = 1 + (p.L / p.d - 1) * Math.sin(p.yaw) * 0.35;
            if (r.frag && !p.fragged && p.yaw > 1.0 && p.v > 760) this.fragmentBullet(p);
          }
          if (r.exp && p.softLen > 0.008) { p.exp = Math.min(r.exp, p.exp + ds * cs / 0.02 * (r.exp - 1)); p.shape = p.exp; }
        }
        // carve the hole
        const holeD = this.holeDiam(p, m);
        this.carve(p.x, p.y, holeD / 2 / cs, F_PATH, p, m);
        if (HARD[m] && p.v > 700) this.heatCell(i, 80 + (p.v / 30) | 0);
        if (IGN[m] && p.v > 400) this.heatCell(i, r.inc ? 255 : 150);
      } else if (p.inHard) {
        p.inHard = 0;
        if (p.f > 0 && (MAT[p.hardMat].metal || BRIT[p.hardMat])) this.spallOut(p);
        if (p.f > 0 && PROJ[p.pk].pyro && !p.pyro && p.v > 300) this.pyrophoric(p);
      }
      // speed from the remaining budget
      const f = Math.max(0, p.f);
      if (p.cls === "rod") { p.v = p.v0 * Math.pow(f, 0.25); p.L = Math.max(p.d, p.L0 * f); p.mass = p.m0 * p.L / p.L0; }
      else p.v = p.v0 * Math.sqrt(f);
      p.dv = p.d * Math.max(1, p.exp);
      if (p.f <= 0) {
        p.on = 0; p.v = 0; p.stopped = 1;
        const mm = p.lastMat || this.mat[i] || p.hardMat;
        this.log(`Stopped after ${B.fmtLen(p.depth)} of target (${MAT[mm] ? MAT[mm].name : "material"})`);
        if ((p.cls === "soft" || p.cls === "sphere") && HARD[mm]) this.splash(p);
        if (r.he && s.fuze < 0 && !p.det && r.fz !== "pd") s.fuze = s.t + 1e-5;
      }
    }

    holeDiam(p, m) {
      const d = p.d;
      if (SOFT[m]) return d * Math.max(p.exp, 1) * (p.yaw > 0.3 ? 1 + (p.L / d - 1) * Math.sin(p.yaw) * 0.5 : 1);
      if (p.cls === "rod") return d * (PROJ[p.pk].head || 1.6) * 1.05;
      if (BRIT[m] || LOOSE[m]) return d * 1.6;
      return d * 1.15;
    }

    carve(cx, cy, rc, fl, p, m) {
      const W_ = W, r = Math.max(rc, 0.5), r2 = r * r;
      const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
      const mat = this.mat;
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          if (dx * dx + dy * dy > r2) continue;
          const i = y * W_ + x, mm = mat[i];
          if (!mm) continue;
          if (SOFT[mm] && r > 2 && dx * dx + dy * dy > r2 * 0.5) { this.flag[i] |= F_BRUISE; continue; }
          this.removeCell(i, fl);
          if (p && this.rnd() < 0.06 && this.np < PMAX - 500) {
            const back = this.rnd() < 0.5 && p.depth < 4 * p.d;
            const a = Math.atan2(back ? -p.dy : p.dy, back ? -p.dx : p.dx) + this.gauss() * 0.7;
            const sp = (back ? 0.15 : 0.35) * Math.min(p.v, 3000) * (0.3 + this.rnd());
            this.addP(x + 0.5, y + 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 0.03 + this.rnd() * 0.08, K.DEBRIS, 0, mm);
          }
        }
      }
    }

    bruise(cx, cy, rc, m) {
      if (rc < 1) return;
      const r2 = rc * rc, x0 = Math.max(0, (cx - rc) | 0), x1 = Math.min(W - 1, (cx + rc) | 0), y0 = Math.max(0, (cy - rc) | 0), y1 = Math.min(H - 1, (cy + rc) | 0);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy < r2) { const i = y * W + x; if (SOFT[this.mat[i]]) { if (!(this.flag[i] & F_BRUISE)) { this.flag[i] |= F_BRUISE; if (this.tag[i]) this.hitTag(i, 3); } } }
      }
    }

    onContact(p, i, m) {
      const s = this.s, r = this.sc.round;
      this.log(`Contact at ${B.fmtSpeed(p.v)}, ${Math.round(s.obliq * 180 / PI)}° from the normal. Strike face: ${MAT[m].name}`);
      s.flash = 1; s.flashX = p.x; s.flashY = p.y;
      if (s.mode === "crater") { this.startCrater(p); return true; }
      if (r.ll) { this.log("Less-lethal round: blunt impact"); }
      if (r.jet) {
        if (r.he) this.detonate(p.x - p.dx * 2, p.y - p.dy * 2, false, true);
        if (r.tandem) this.tandemPrecursor(p);
        s.jetAt = { t: s.t + (r.tandem ? 2e-4 : 4e-5), x: p.x - p.dx * (0.5 * r.d / this.cs), y: p.y - p.dy * (0.5 * r.d / this.cs) };
        p.on = 0;
        this.log("Fuze fires: liner collapses into a jet");
        return true;
      }
      if (r.hesh) { this.hesh(p, i); return true; }
      if (r.he && r.fz === "pd") { this.detonate(p.x, p.y); return true; }
      if (r.he && r.fz === "delay") { s.fuze = s.t + (r.dly || 0.001); this.log(`Delay fuze armed: ${B.fmtTime(r.dly || 0.001)}`); }
      if (r.nuke) { this.detonate(p.x, p.y); return true; }
      return false;
    }

    tryRicochet(p, m) {
      const n = this.nrm, cosT = Math.abs(p.dx * n[0] + p.dy * n[1]), th = Math.acos(Math.min(1, cosT));
      const crit = B.ricochetAngle(this.sc.round, p.v);
      if (th <= crit) return false;
      p.ric = 1;
      // reflect, keep a shallow exit angle
      const dn = p.dx * n[0] + p.dy * n[1];
      let rx = p.dx - 2 * dn * n[0], ry = p.dy - 2 * dn * n[1];
      const tx = p.dx - dn * n[0], ty = p.dy - dn * n[1], tl = Math.hypot(tx, ty) || 1;
      rx = rx * 0.35 + tx / tl * 0.65; ry = ry * 0.35 + ty / tl * 0.65;
      const rl = Math.hypot(rx, ry); p.dx = rx / rl; p.dy = ry / rl;
      p.f *= 0.55; p.v = p.v0 * Math.sqrt(p.f); this.projDamage(p, m, p.d * 1.5, 0.2); p.x -= n[0] * 1.5; p.y -= n[1] * 1.5; p.inHard = 0;
      this.carve(p.x + n[0] * 1.2, p.y + n[1] * 1.2, Math.max(0.6, p.d / this.cs * 0.6), F_PATH, null, m);
      for (let k = 0; k < 24; k++) { const a = Math.atan2(p.dy, p.dx) + this.gauss() * 0.5; const sp = 300 + this.rnd() * 900; this.addP(p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.002 + this.rnd() * 0.006, K.SPARK, 0, 0); }
      this.log(`Ricochet: ${Math.round(th * 180 / PI)}° obliquity is past the ~${Math.round(crit * 180 / PI)}° skip angle`);
      return true;
    }

    spallOut(p) {
      const m = p.hardMat, cs = this.cs;
      const brittle = BRIT[m];
      const plate = Math.max(0.3, Math.min(1.5, p.hardLen / (2 * p.d)));
      const n = Math.min(260, Math.round((6 + 220 * Math.min(1, p.d / 0.03)) * Math.sqrt(Math.max(0, p.f)) * plate * (MAT[m].metal || brittle ? 1 : 0.25)));
      if (n < 2) return;
      const half = brittle ? 0.75 : 0.45, base = Math.atan2(p.dy, p.dx);
      for (let k = 0; k < n; k++) {
        const a = base + this.gauss() * half;
        const sp = p.v * (0.25 + 0.55 * this.rnd());
        const bud = Math.min(0.02, Math.max(0.0003, 0.003 * Math.sqrt(p.d / 0.02) * Math.pow(sp / 1000, 1.4)));
        this.addP(p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.06, K.SPALL, bud, m);
      }
      if (p.cls !== "rod" && p.cls !== "soft") this.addP(p.x, p.y, p.dx * p.v * 0.6, p.dy * p.v * 0.6, 0.06, K.SPALL, Math.min(0.03, 0.2 * p.hardLen), m);
      this.log(`Perforated ${MAT[m].name} (${B.fmtLen(p.hardLen)} along the path): ${n} spall fragments`);
      p.hardLen = 0;
    }

    fragmentBullet(p) {
      p.fragged = 1;
      const n = 8 + ((this.rnd() * 6) | 0), base = Math.atan2(p.dy, p.dx);
      for (let k = 0; k < n; k++) {
        const a = base + (this.rnd() < 0.5 ? 1 : -1) * (0.3 + this.rnd() * 0.8);
        const sp = p.v * (0.4 + this.rnd() * 0.35);
        this.addP(p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.02, K.FRAG, 0.0004 + this.rnd() * 0.0009, MID.rha);
      }
      p.f *= 0.55; p.d *= 0.8; p.dc0 *= 0.8; p.mass *= 0.55; p.nfr += n; p.L *= 0.6;
      this.log("Bullet yawed and broke at the cannelure: fragments radiate sideways");
    }

    // ------------------------------------------------------------------ damage to the projectile itself
    // Each step in material m: the stress on the nose (target strength + ½ρv² ram pressure) against the
    // projectile's own strength decides whether its jacket peels, a hard core shatters, or a ductile nose
    // mushrooms and sprays; the work done heats what is left.
    projDamage(p, m, dsm, cost) {
      const k = PROJ[p.pk], s = this.s, hard = HARD[m];
      const sig = SIG[m] + 0.5 * RHO[m] * p.v * p.v;
      if (sig > p.sigMax) p.sigMax = sig;
      if (p.jk > 0 && !p.strip && hard && sig > (k.peel || 1.5e9)) {
        p.strip = 1; p.mass *= 1 - p.jk; p.d *= k.dc || 0.8; p.dc0 = p.d;
        this.shed(p, 6 + ((this.rnd() * 6) | 0), 1.3, 0.25, 0.0002);
        this.log(p.pk === "capped" ? `Armour-piercing cap knocked off by the ${MAT[m].name}; the shell body bites in` : `Jacket stripped on ${MAT[m].name}: the ${k.name} carries on alone (${Math.round((1 - p.jk) * 100)}% of the mass)`);
      }
      if (k.K && !p.shat && (hard || BRIT[m]) && sig > k.K && p.v > 150) {
        p.shat = 1;
        const keep = 0.3 + 0.2 * this.rnd(), n = 8 + ((this.rnd() * 10) | 0);
        this.shed(p, n, 0.55, 0.6, s.P0 * Math.max(p.f, 0) * 0.1);
        p.f *= keep; p.mass *= keep; p.d *= 1.25; p.dc0 = p.d; p.L = Math.max(p.d, p.L * 0.45); p.blunt = 1.6;
        this.log(`${cap(k.name)} shattered: ${B.sig(sig / 1e9, 2)} GPa at the face is past its ~${B.sig(k.K / 1e9, 2)} GPa strength (${n} pieces)`);
      }
      if (k.Y && sig > k.Y && !p.shat) {
        // plastic work: the nose keeps flowing while the energy it is losing goes into the flow,
        // so a bullet stopped by a plate flattens fully even if it only dents the plate
        const over = Math.min(sig / k.Y - 1, 60);
        const dDef = (cost * Math.sqrt(over) * 1.1 + dsm / p.dc0 * over * 0.02) * (hard ? 1 : 0.12);
        p.def += dDef;
        const g = 1 + (k.dmax - 1) * (1 - Math.exp(-p.def));
        p.d = p.dc0 * g; p.L = Math.max(p.dc0 * 0.22, Math.min(p.L, p.Lc0 / (g * g)));
        if (hard) p.blunt = Math.max(p.blunt, g);
        if (hard && k.splat) {
          // spray needs the metal near melting: scale by impact energy against the energy to melt it
          const vr2 = 2 * k.cp * (k.melt - 293), sprayK = Math.min(1, p.v * p.v / vr2 + 0.1);
          const lose = Math.min(p.mass - p.m0 * (1 - k.splat), p.mass * dDef * 0.3 * sprayK);
          if (lose > 0) {
            p.mass -= lose; p.splat += lose;
            if (this.rnd() < Math.min(1, dDef * 4)) this.shed(p, 3, 1.5, 0.3, 0);
          }
          if (!p.phase && g > 1.3) { p.phase = "m"; this.log(`Nose mushrooming against ${MAT[m].name} (${B.sig(sig / 1e9, 2)} GPa against a ${B.sig(k.Y / 1e9, 2)} GPa ${k.name})`); }
          if (p.phase === "m" && g > 1 + (k.dmax - 1) * 0.8) { p.phase = "p"; this.log(`Flattened into a ${B.fmtLen(p.d)} pancake; ${Math.round(p.splat / p.m0 * 100)}% of the mass sprayed off`); }
        }
      }
      if (k.erode && hard) p.mass *= Math.exp(-k.erode * dsm / Math.max(p.d, 1e-4));
      // Heating: the share of the lost energy that stays in the projectile
      if (cost > 0) {
        const eta = SOFT[m] ? 0.01 : k.rod ? 0.05 : k.Y && sig > k.Y ? 0.3 : p.shat ? 0.15 : 0.08;
        let dT = eta * s.KE * cost / (Math.max(p.mass, p.m0 * 0.01) * k.cp);
        if (p.Tk > k.melt) dT *= 0.15; // past melting, the heat goes into liquid metal that sprays away
        p.Tk = Math.min(k.boil, p.Tk + dT);
        if (p.Tk > p.Tmax) p.Tmax = p.Tk;
        if (!p.molten && p.Tk >= k.melt) {
          p.molten = 1;
          this.log(`${cap(k.name)} reached its melting point (${Math.round(k.melt - 273)} °C): ${k.Y ? "molten spray" : "the nose is liquid metal"}`);
          if (k.splat) { const lose = p.mass * 0.25; p.mass -= lose; p.splat += lose; this.shed(p, 8, 1.6, 0.35, 0); }
        }
      }
    }

    // throw bits of the projectile: n pieces, spread (rad), speed factor, penetration budget each
    shed(p, n, spread, spf, bud) {
      const base = Math.atan2(p.dy, p.dx);
      for (let j = 0; j < n; j++) {
        const back = this.rnd() < 0.3 && bud === 0;
        const a = base + (back ? PI : 0) + this.gauss() * spread;
        const sp = p.v * spf * (0.4 + this.rnd());
        this.addP(p.x - p.dx, p.y - p.dy, Math.cos(a) * sp, Math.sin(a) * sp, 0.004 + this.rnd() * 0.01, bud > 0 ? K.FRAG : K.SPARK, bud > 0 ? bud * (0.5 + this.rnd()) : 0, bud > 0 ? MID.rha : 0);
      }
      p.nfr += n;
    }

    // Uranium fines burn in air: a flash and fires behind the armour
    pyrophoric(p) {
      p.pyro = 1;
      for (let n = 0; n < 50; n++) { const a = Math.atan2(p.dy, p.dx) + this.gauss() * 0.7, sp = p.v * (0.05 + 0.3 * this.rnd()); this.addP(p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.02 + this.rnd() * 0.12, K.FIRE, 0, 0); }
      const rc = Math.max(2, 3 * p.d / this.cs);
      for (let yy = Math.max(0, (p.y - rc) | 0); yy <= Math.min(H - 1, (p.y + rc) | 0); yy++) for (let xx = Math.max(0, (p.x - rc) | 0); xx <= Math.min(W - 1, (p.x + rc) | 0); xx++) {
        if ((xx - p.x) * (xx - p.x) + (yy - p.y) * (yy - p.y) < rc * rc) this.heatCell(yy * W + xx, 220);
      }
      this.log("Uranium fines ignite as they leave the armour (pyrophoric flash)");
    }

    // What happened to the projectile, in words
    projState() {
      const s = this.s, p = s.p, r = this.sc.round, k = PROJ[p.pk];
      if (p.phase === "vap") return p.phaseText;
      if (r.jet && s.jet) return "liner collapsed into a jet";
      if (r.hesh && p.det) return "squashed flat and detonated";
      if (p.det || s.mode === "nuke" || s.mode === "prox" || s.mode === "wave") return s.mode === "wave" ? (r.he || r.nuke ? "burst in the air" : "broke up and burned in the air") : "detonated (body is fragments)";
      if (!p.contact) return "intact, in flight";
      const out = [];
      if (p.shat) out.push("shattered");
      else if (p.fragged) out.push("fragmented");
      if (k.rod && p.L < p.L0 * 0.98) out.push(`eroded to ${Math.max(1, Math.round(p.L / p.L0 * 100))}% length`);
      const g = p.d / p.dc0;
      if (!p.shat && g > 1.05) out.push(g > 1 + (k.dmax - 1) * 0.8 ? "flattened" : g > 1.3 ? "mushroomed" : "nose deformed");
      if (p.exp > 1.05) out.push("expanded");
      if (p.yaw > 0.5) out.push("tumbled");
      if (p.strip) out.push(p.pk === "capped" ? "cap knocked off" : "jacket stripped");
      if (p.molten) out.push("partly molten");
      if (p.ric) out.push("ricocheted");
      return out.length ? out.join(", ") : "intact";
    }

    splash(p) {
      const base = Math.atan2(-p.dy, -p.dx);
      for (let k = 0; k < 30; k++) { const a = base + (this.rnd() - 0.5) * 2.6; const sp = 150 + this.rnd() * 300; this.addP(p.x - p.dx, p.y - p.dy, Math.cos(a) * sp, Math.sin(a) * sp, 0.01, K.SPARK, 0, 0); }
      this.log("Lead core splashed on the hard face");
    }

    incendiary(x, y, k) {
      const rc = Math.max(2, 0.02 * k / this.cs);
      for (let n = 0; n < 40; n++) { const a = this.rnd() * 2 * PI, sp = 30 + this.rnd() * 250; this.addP(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.05 + this.rnd() * 0.2, K.FIRE, 0, 0); }
      const r2 = rc * rc;
      for (let yy = Math.max(0, (y - rc) | 0); yy <= Math.min(H - 1, (y + rc) | 0); yy++) for (let xx = Math.max(0, (x - rc) | 0); xx <= Math.min(W - 1, (x + rc) | 0); xx++) {
        if ((xx - x) * (xx - x) + (yy - y) * (yy - y) < r2) this.heatCell(yy * W + xx, 230);
      }
      this.log("Incendiary flash");
    }

    // ------------------------------------------------------------------ explosives
    detonate(x, y, prox, small) {
      const s = this.s, r = this.sc.round, p = s.p, cs = this.cs;
      if (p.det && !small) return; if (!small) p.det = 1;
      p.on = 0;
      const nuke = r.nuke && !small;
      const W_ = nuke ? r.nuke * 1e6 * 0.5 : (r.he || 0.1);
      const fireR = nuke ? 70 * Math.pow(r.nuke, 0.4) : 0.9 * Math.cbrt(W_);
      this.addBlast(x, y, W_, fireR, nuke);
      if (!small) this.log(nuke ? `Nuclear detonation: ${B.sig(r.nuke * 1000)} t yield, fireball ${B.fmtLen(fireR)}` : `Detonation: ${B.sig(W_)} kg TNT equivalent`);
      if (small || nuke) return;
      // Fragments: Gurney velocity, Mott-like count; mostly a side spray around the shell axis
      const Mc = Math.max(0.005, r.m - (r.he || 0));
      const vg = Math.min(2900, 2440 * Math.sqrt((r.he / Mc) / (1 + 0.5 * r.he / Mc)));
      const avg = Math.max(0.0002, 0.0004 * Math.sqrt(Mc));
      const n = Math.min(450, Math.max(12, Math.round(Mc / avg)));
      const base = Math.atan2(p.dy, p.dx);
      for (let k = 0; k < n; k++) {
        let a;
        const u = this.rnd();
        if (u < 0.15) a = base + this.gauss() * 0.35; else a = base + (this.rnd() < 0.5 ? 1 : -1) * (PI / 2 + this.gauss() * 0.35);
        const sp = vg * (0.75 + this.rnd() * 0.4);
        const mg = avg * 1000 * (0.3 + this.rnd() * 1.6);
        const bud = 0.003 * Math.cbrt(mg) * Math.pow(sp / 1000, 1.4);
        this.addP(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.25, K.FRAG, bud, MID.rha);
      }
      if (r.inc) this.incendiary(x, y, 3);
    }

    addBlast(cx, cy, Wkg, fireR, nuke) {
      const s = this.s, cs = this.cs, id = s.nextId++;
      const NR = 720, maxK = Math.ceil(Math.hypot(W, H)) + 2, att = new Float32Array(NR * maxK);
      let blocked = 0;
      const near = Math.max(2, 4 / cs);
      for (let r = 0; r < NR; r++) {
        const a = r / NR * 2 * PI, ca = Math.cos(a), sa = Math.sin(a);
        let acc = 0, bl = false;
        for (let k = 0; k < maxK; k++) {
          att[r * maxK + k] = Math.exp(-acc / 0.03);
          const gx = (cx + ca * k) | 0, gy = (cy + sa * k) | 0;
          if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
          const m = this.mat[gx + gy * W];
          if (m) { acc += cs * Math.max(TE[m], RHO[m] / 7850 * 0.5) * (this.hp[gx + gy * W] / 255); if (k < near && acc > 0.004) bl = true; }
        }
        if (bl) blocked++;
      }
      const bf = blocked / NR;
      this.aux["b" + id] = { att, NR, maxK };
      const conf = 1 + 2 * bf * bf;
      s.blasts.push({ id, cx, cy, W: Wkg, R: 0, conf, fireR, nuke: nuke ? 1 : 0, done: 0 });
      s.flash = 1; s.flashX = cx; s.flashY = cy;
      if (bf > 0.6) this.log(`Blast is confined (${Math.round(bf * 100)}% enclosed): reflected pressure x${conf.toFixed(1)}`);
      const fr = fireR / cs;
      for (let k = 0; k < Math.min(160, 20 + fr * 4); k++) { const a = this.rnd() * 2 * PI, sp = (0.3 + this.rnd()) * fireR * 40; this.addP(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.01 + this.rnd() * 0.03, K.FIRE, 0, 0); }
    }

    stepBlast(b, dt) {
      const cs = this.cs, W3 = Math.cbrt(b.W);
      const pR = B.kinney(Math.max(b.R, cs * 0.5) / W3) * b.conf;
      const U = B.shockSpeed(pR);
      const R1 = b.R + U * dt;
      const ax = this.aux["b" + b.id];
      const r0 = b.R / cs, r1 = R1 / cs, r0s = r0 * r0, r1s = r1 * r1;
      const ylo = Math.max(0, Math.floor(b.cy - r1)), yhi = Math.min(H - 1, Math.ceil(b.cy + r1));
      const fr = b.fireR / cs;
      for (let y = ylo; y <= yhi; y++) {
        const dy = y + 0.5 - b.cy, dy2 = dy * dy;
        if (dy2 >= r1s) continue;
        const wo = Math.sqrt(r1s - dy2), wi = dy2 < r0s ? Math.sqrt(r0s - dy2) : -1;
        const segs = wi < 0 ? [[b.cx - wo, b.cx + wo]] : [[b.cx - wo, b.cx - wi], [b.cx + wi, b.cx + wo]];
        for (const [xa, xb] of segs) {
          for (let x = Math.max(0, Math.floor(xa)); x <= Math.min(W - 1, Math.ceil(xb)); x++) {
            const dx = x + 0.5 - b.cx, d2 = dx * dx + dy2;
            if (d2 < r0s || d2 >= r1s) continue;
            const dist = Math.sqrt(d2);
            let ri = Math.round(Math.atan2(dy, dx) / (2 * PI) * ax.NR); if (ri < 0) ri += ax.NR; if (ri >= ax.NR) ri = 0;
            const kk = Math.min(ax.maxK - 1, Math.round(dist));
            const att = ax.att[ri * ax.maxK + kk];
            const pe = B.kinney(Math.max(dist * cs, cs * 0.5) / W3) * b.conf * att;
            this.blastCell(y * W + x, pe, dx / (dist || 1), dy / (dist || 1), dist < fr * (b.nuke ? 0.35 : 0.0) ? 2 : dist < fr ? 1 : 0, att);
          }
        }
      }
      b.R = R1;
      if (pR < 3000 || R1 / cs > Math.hypot(W, H)) b.done = 1;
    }

    blastCell(i, p, ux, uy, fire, att) {
      const m = this.mat[i];
      if (fire && att > 0.2) { this.heatCell(i, fire === 2 ? 255 : 235); if (fire === 2 && m) { this.removeCell(i, F_MELT); return; } }
      if (!m) return;
      const str = BL[m] * (0.2 + 0.8 * this.hp[i] / 255);
      if (SOFT[m] && this.tag[i] && p > 1e5) { if (!(this.flag[i] & F_BRUISE)) { this.flag[i] |= F_BRUISE; this.hitTag(i, 3); } }
      if (this.pid[i] && p > 3e4) this.knockBody(this.pid[i] - 1, p, ux, uy);
      if (p > str) {
        this.removeCell(i, F_BLAST);
        if (this.rnd() < 0.2 && this.np < PMAX - 300) {
          const sp = Math.min(900, Math.sqrt(p / Math.max(RHO[m], 1)) * 3) * (0.4 + this.rnd());
          this.addP((i % W) + 0.5, ((i / W) | 0) + 0.5, ux * sp + this.gauss() * sp * 0.2, uy * sp + this.gauss() * sp * 0.2, 0.08 + this.rnd() * 0.2, K.DEBRIS, 0, m);
        }
      } else if (p > str * 0.3) {
        this.flag[i] |= F_CRACK; const d = (p / str * 120) | 0; this.hp[i] = Math.max(1, this.hp[i] - d);
      }
    }

    hesh(p, i) {
      const s = this.s, r = this.sc.round, cs = this.cs, n = this.nrm;
      // thickness of the first hard layer
      let T = 0, tm = 0;
      for (let k = 0; k < this.layers.length; k++) { const m = MID[this.layers[k][0]]; if (m && HARD[m]) { T = this.layers[k][1]; tm = m; break; } }
      this.detonate(p.x - n[0] * 1, p.y - n[1] * 1, false, true);
      p.on = 0;
      const trha = T * TE[tm];
      if (tm && trha <= 1.3 * r.d) {
        const bx = this.P[0] + n[0] * T / cs, by = this.P[1] + n[1] * T / cs;
        const lat = 0.75 * r.d / cs, dep = Math.max(1, 0.3 * T / cs);
        let cnt = 0;
        for (let yy = Math.max(0, (by - lat - dep) | 0); yy <= Math.min(H - 1, (by + lat + dep) | 0); yy++) for (let xx = Math.max(0, (bx - lat - dep) | 0); xx <= Math.min(W - 1, (bx + lat + dep) | 0); xx++) {
          const rx = xx + 0.5 - bx, ry = yy + 0.5 - by;
          const dd = rx * n[0] + ry * n[1], ll = rx * this.lv[0] + ry * this.lv[1];
          if (dd > 0 || dd < -dep || Math.abs(ll) > lat * (1 + dd / dep * 0.3)) continue;
          const ci = yy * W + xx; if (!this.mat[ci]) continue;
          this.removeCell(ci, F_SPALL);
          if (cnt++ < 320) { const a = Math.atan2(n[1], n[0]) + this.gauss() * 0.6, sp = 120 + this.rnd() * 160; this.addP(xx + 0.5, yy + 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 0.2, K.SPALL, 0.004, tm); }
        }
        this.log(`HESH: shock wave knocked a ${B.fmtLen(1.5 * r.d)} scab off the inside face`);
      } else this.log(`HESH: plate is too thick (${B.fmtLen(trha)} RHA) for a scab; the outside is scorched`);
    }

    tandemPrecursor(p) {
      const cs = this.cs;
      for (let k = 0; k < 0.5 / cs; k++) {
        const gx = (p.x + p.dx * k) | 0, gy = (p.y + p.dy * k) | 0;
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) break;
        if (ERA[this.mat[gy * W + gx]]) { this.eraBlast(gx, gy, null); this.log("Tandem precursor set off the reactive armour early"); this.s.eraGone = 1; break; }
      }
    }

    eraBlast(gx, gy, p) {
      const s = this.s, cs = this.cs, R = Math.max(3, 0.16 / cs), n = this.nrm;
      let cnt = 0;
      for (let y = Math.max(0, (gy - R) | 0); y <= Math.min(H - 1, (gy + R) | 0); y++) for (let x = Math.max(0, (gx - R) | 0); x <= Math.min(W - 1, (gx + R) | 0); x++) {
        const i = y * W + x, m = this.mat[i];
        if (!m) continue;
        const near = (x - gx) * (x - gx) + (y - gy) * (y - gy) < R * R;
        if (!near) continue;
        if (ERA[m]) { this.removeCell(i, F_BLAST); this.heatCell(i, 220); cnt++; }
        else if (MAT[m].metal) {
          // flyer plates: depth decides which way they fly
          const dd = (x + 0.5 - this.P[0]) * n[0] + (y + 0.5 - this.P[1]) * n[1];
          if (dd < 0.03 / cs) { this.removeCell(i, F_BLAST); if (this.rnd() < 0.35) { const sgn = dd < 0.012 / cs ? -1 : 1; const sp = 300 + this.rnd() * 200; this.addP(x + 0.5, y + 0.5, n[0] * sp * sgn + this.gauss() * 60, n[1] * sp * sgn + this.gauss() * 60, 0.05, K.ERA, 0.002, m); } }
        }
      }
      if (!cnt) return;
      this.addBlast(gx, gy, 0.3, 0.06, false);
      if (p) {
        if (p.cls === "jet") { p.f *= 0.25; this.log("Reactive armour detonated: flyer plates sliced the jet (about 75% lost)"); }
        else if (p.cls === "rod") { p.f *= 0.7; this.log("Reactive armour detonated: plates shoved the dart sideways (about 30% lost)"); }
        else { p.f *= 0.85; this.log("Reactive armour detonated"); }
      }
    }

    formJet(x, y) {
      const s = this.s, r = this.sc.round;
      s.jet = { on: 1, x, y, x0: x, y0: y, dx: this.dir[0], dy: this.dir[1], v: 8000, f: 1, cls: "jet", d: 0.25 * r.d, inHard: 0, hardLen: 0, hardMat: 0, depth: 0, trail: [] };
      s.jetP0 = (r.jet || 300) / 1000;
      s.flash = 1; s.flashX = x; s.flashY = y;
    }

    stepJet(dt) {
      const s = this.s, j = s.jet, cs = this.cs;
      const ds = j.v * dt / cs;
      j.x += j.dx * ds; j.y += j.dy * ds;
      if (j.x < -10 || j.y < -10 || j.x > W + 10 || j.y > H + 10) { j.on = 0; this.log(`Jet left the frame with ${Math.round(j.f * 100)}% of its penetration left`); return; }
      const gx = j.x | 0, gy = j.y | 0;
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return;
      const i = gy * W + gx, live = this.mat[i];
      const m = live || ((this.flag[i] & F_PATH) ? this.orig[i] : 0);
      if (m) {
        if (ERA[live] && !s.eraGone) this.eraBlast(gx, gy, j);
        if (HARD[m] && !j.inHard) { j.inHard = 1; j.hardMat = m; j.hardLen = 0; }
        const cost = ds * cs * TJ[m] * (live ? this.hp[i] / 255 : 1) / s.jetP0;
        j.f -= cost; j.depth += ds * cs;
        if (HARD[m]) j.hardLen += ds * cs;
        this.carve(j.x, j.y, Math.max(0.6, j.d / 2 / cs), F_PATH, null, m);
        this.heatCell(i, 255);
      } else if (j.inHard) {
        j.inHard = 0;
        if (j.f > 0.02) {
          const n = Math.round(30 + 80 * j.f), base = Math.atan2(j.dy, j.dx);
          for (let k = 0; k < n; k++) { const a = base + this.gauss() * 0.3, sp = j.v * (0.3 + 0.5 * this.rnd()); this.addP(j.x, j.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.05, K.JET, 0.004 + 0.01 * j.f, MID.rha); }
          this.log(`Jet perforated ${MAT[j.hardMat].name}: behind-armour debris and molten metal`);
        }
      }
      j.v = 8000 * (0.3 + 0.7 * Math.max(0, j.f));
      if (j.f <= 0) { j.on = 0; this.log(`Jet spent after ${B.fmtLen(j.depth)}`); }
    }

    // ------------------------------------------------------------------ particles
    stepParticles(dt) {
      const cs = this.cs, g = this.sc.planet ? this.sc.planet.GM / (this.sc.planet.R * this.sc.planet.R) : 9.81;
      const { px, py, vx, vy, life, kind, bud, pm, mat } = this;
      let fast = 0;
      let i = 0;
      while (i < this.np) {
        const k = kind[i];
        life[i] -= dt;
        let dead = life[i] <= 0;
        if (!dead) {
          if (k === K.DEBRIS || k === K.EJECTA || k === K.SMOKE || k === K.FIRE || k === K.BLOOD) {
            if (k === K.SMOKE) { vy[i] -= 4 * dt; vx[i] *= 0.995; } else if (k === K.FIRE) { vy[i] -= 6 * dt; vx[i] *= Math.pow(0.02, dt); vy[i] *= Math.pow(0.02, dt); } else vy[i] += g * dt;
          }
          const nx = px[i] + vx[i] * dt / cs, ny = py[i] + vy[i] * dt / cs;
          const gx = nx | 0, gy = ny | 0;
          if (nx < -30 || ny < -60 || nx > W + 30 || ny > H + 30) dead = true;
          else if (gx >= 0 && gy >= 0 && gx < W && gy < H) {
            const ci = gy * W + gx, m = mat[ci];
            if (m) {
              if (PEN_KIND[k]) {
                const before = bud[i];
                const te = k === K.PELLET ? this.teFor(m, this.sc.round.cls, Math.hypot(vx[i], vy[i])) : k === K.JET ? TJ[m] : TE[m];
                bud[i] -= cs * te * (this.hp[ci] / 255);
                if (bud[i] > 0) {
                  this.removeCell(ci, F_SPALL);
                  const sc = Math.sqrt(bud[i] / before); vx[i] *= sc; vy[i] *= sc;
                  if (k === K.JET || k === K.FRAG || (k === K.SPALL && HARD[pm[i]])) this.heatCell(ci, k === K.JET ? 255 : 120);
                  if (SOFT[m] && this.tag[ci]) this.hitTag(ci, 3);
                  if (k === K.PELLET && this.sc.round.inc) this.heatCell(ci, 255);
                } else {
                  this.flag[ci] |= F_CRACK; if (SOFT[m] && this.tag[ci]) { this.hitTag(ci, 3); this.flag[ci] |= F_BRUISE; }
                  if (k === K.JET || k === K.PELLET && this.sc.round.inc) this.heatCell(ci, 255);
                  dead = true;
                }
              } else if (k === K.BLOOD) {
                const bi = ((py[i] | 0) * W + (px[i] | 0));
                if (bi >= 0 && bi < N && !mat[bi]) this.putBlood(bi);
                dead = true;
              } else if (k === K.EJECTA) {
                const bi = ((py[i] | 0) * W + (px[i] | 0));
                if (bi >= 0 && bi < N && !mat[bi] && pm[i]) { mat[bi] = MID.rubble; this.hp[bi] = 200; this.flag[bi] = 0; }
                dead = true;
              } else if (k === K.FIRE) {
                this.heatCell(ci, 200); dead = true;
              } else if (k === K.SPARK || k === K.PLASMA) { dead = true; }
              else { vx[i] *= -0.2; vy[i] *= -0.2; if (Math.abs(vx[i]) + Math.abs(vy[i]) < 5) dead = true; }
            }
            if (!dead) { px[i] = nx; py[i] = ny; }
          } else { px[i] = nx; py[i] = ny; }
        }
        if (dead) {
          const j = --this.np;
          if (i !== j) { px[i] = px[j]; py[i] = py[j]; vx[i] = vx[j]; vy[i] = vy[j]; life[i] = life[j]; kind[i] = kind[j]; bud[i] = bud[j]; pm[i] = pm[j]; }
          continue;
        }
        if (k !== K.SMOKE && k !== K.FIRE && k !== K.SPARK && (Math.abs(vx[i]) > 30 || Math.abs(vy[i]) > 30)) fast = 1;
        i++;
      }
      return fast;
    }

    // ------------------------------------------------------------------ craters
    startCrater(p) {
      const s = this.s, c = this.crater0, cs = this.cs;
      s.crater = { cx: p.x, cy: p.y, depth: c.depth, rad: c.rad, T: c.T, t: 0, done: 0, last: 0 };
      this.noteDepth(p.x + this.nrm[0] * c.depth / cs, p.y + this.nrm[1] * c.depth / cs);
      p.on = 0;
      for (let k = 0; k < 120; k++) { const a = Math.atan2(-this.dir[1], -this.dir[0]) + this.gauss() * 1.2, sp = Math.min(this.sc.v, 3e4) * (0.05 + this.rnd() * 0.2); this.addP(p.x, p.y, Math.cos(a) * sp, Math.sin(a) * sp, c.T * (0.3 + this.rnd()), K.PLASMA, 0, 0); }
      // Shock heating: about a quarter of the impact energy ends up as heat in the projectile
      const k = PROJ[p.pk], v = this.sc.v, e = 0.125 * v * v;
      const eMelt = k.cp * (k.melt - 293) + 3e5, eVap = k.cp * (k.boil - 293) + 3e5 + k.Lv;
      let what;
      if (v > 0.05 * 299792458) { what = "turned into a plasma of bare nuclei"; p.Tk = 1e9; }
      else if (e > eVap) { what = e > 4 * eVap ? "vaporised outright" : "partly vaporised, the rest molten"; p.Tk = k.boil * Math.min(20, 1 + 0.15 * (e - eVap) / eVap); }
      else if (e > eMelt) { const fr = (e - eMelt) / (eVap - eMelt); what = `melted (${Math.round(fr * 100)}% of the way to boiling away)`; p.Tk = k.melt + (k.boil - k.melt) * Math.min(1, fr * 2); }
      else { what = "shattered into hot fragments"; p.Tk = 293 + e / k.cp; }
      p.Tmax = p.Tk; p.mass = 0; p.phase = "vap"; p.phaseText = what; p.contact = 1;
      this.log(`Hypervelocity impact: the projectile is ${what}; crater ${B.fmtLen(2 * c.rad)} wide, ${B.fmtLen(c.depth)} deep`);
      const fin = this.layerEnd[this.layerEnd.length - 1];
      if (this.sc.target.kind !== "area" && c.depth >= fin * 0.999) {
        s.crater.perf = 1;
        for (let k = 0; k < 260; k++) { const a = Math.atan2(this.dir[1], this.dir[0]) + this.gauss() * 0.6, sp = Math.min(this.sc.v, 2e4) * (0.2 + 0.5 * this.rnd()); this.addP(p.x + this.dir[0] * c.depth / cs, p.y + this.dir[1] * c.depth / cs, Math.cos(a) * sp, Math.sin(a) * sp, 0.05, K.SPALL, 0.01, MID.rha); }
        this.log("Perforated: a cloud of molten and vaporised debris sprays through");
      }
    }

    stepCrater(dt) {
      const s = this.s, c = s.crater, cs = this.cs, n = this.nrm, lv = this.lv;
      c.t += dt;
      const fr = Math.min(1, c.t / c.T), sgr = Math.pow(fr, 0.45);
      if (sgr - c.last < 0.01 && fr < 1) return;
      c.last = sgr;
      const cd = Math.max(c.depth * sgr, cs * 0.6) / cs, cl = Math.max(c.rad * sgr, cs * 0.6) / cs;
      const R = Math.max(cd, cl);
      const g = this.sc.planet.GM / (this.sc.planet.R * this.sc.planet.R);
      const vej = Math.min(Math.sqrt(g * c.rad) * 1.2 + c.rad / c.T * 0.3, Math.min(this.sc.v * 0.3, 4000));
      const area = this.sc.target.kind === "area";
      for (let y = Math.max(0, (c.cy - R - 1) | 0); y <= Math.min(H - 1, (c.cy + R + 1) | 0); y++) {
        for (let x = Math.max(0, (c.cx - R - 1) | 0); x <= Math.min(W - 1, (c.cx + R + 1) | 0); x++) {
          const rx = x + 0.5 - c.cx, ry = y + 0.5 - c.cy;
          const dd = rx * n[0] + ry * n[1], ll = rx * lv[0] + ry * lv[1];
          if (dd < -1.5) continue;
          const q = (ll / cl) * (ll / cl) + (dd / cd) * (dd / cd);
          const i = y * W + x;
          if (q < 1) {
            const m = this.mat[i];
            if (!m) continue;
            this.removeCell(i, q < 0.35 ? F_MELT : F_BLAST);
            if (this.rnd() < (area ? 0.08 : 0.04) && this.np < PMAX - 200) {
              const side = ll >= 0 ? 1 : -1, xr = Math.max(0.2, Math.abs(ll) / Math.max(cl, 1));
              const sp = vej * Math.min(3, Math.pow(xr, -1.2)) * (0.6 + this.rnd() * 0.6);
              const ex = -n[0] * 0.75 + lv[0] * side * 0.66, ey = -n[1] * 0.75 + lv[1] * side * 0.66;
              this.addP(x + 0.5, y + 0.5, ex * sp, ey * sp, area ? 30 : 0.05, area ? K.EJECTA : K.DEBRIS, 0, m);
            }
          } else if (fr >= 1 && q < 2.1) {
            if (this.mat[i]) { this.flag[i] |= F_CRACK; if (q < 1.25) this.heatCell(i, 255 - ((q - 1) * 400) | 0, true); }
          }
        }
      }
      if (fr >= 1) { c.done = 1; this.log("Crater finished growing"); }
    }

    // ------------------------------------------------------------------ airburst / far blast (plane wave)
    startWave(sc) {
      const s = this.s, fx = sc.fx, cs = this.cs;
      const p = fx ? fx.pAt : 0, flu = fx ? fx.fluence : 0;
      // the wave comes from the burst point, high and upstream
      const a = Math.atan2(Math.max(fx ? fx.hb : 1000, 1), Math.max(fx ? fx.dist : 1, 1));
      const ux = Math.cos(a), uy = Math.sin(a);
      s.wave = { p, flu, ux, uy, pos: 0, done: 0, fire: fx && fx.inFire ? 1 : 0, U: B.shockSpeed(p) };
      const att = new Float32Array(N);
      // march parallel rays along u from the side the wave enters
      const L = Math.hypot(W, H);
      const ox = ux > 0 ? 0 : W, oy = uy > 0 ? 0 : H;
      for (let t = -L; t < L; t += 0.7) {
        let sx = ox - uy * t, sy = oy + ux * t, acc = 0;
        for (let k = 0; k < L * 1.5; k++) {
          const gx = sx | 0, gy = sy | 0;
          if (gx >= 0 && gy >= 0 && gx < W && gy < H) {
            const i = gy * W + gx;
            if (att[i] === 0) att[i] = Math.exp(-acc / 0.05) + 1e-6;
            const m = this.mat[i];
            if (m) acc += cs * Math.max(TE[m], RHO[m] / 7850 * 0.5);
          }
          sx += ux; sy += uy;
        }
      }
      // bucket cells by their distance along the wave direction (counting sort)
      const nb = Math.ceil(L) + 2, cnt = new Int32Array(nb + 1), key = new Int32Array(N);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const pr = (ux > 0 ? x : x - W) * ux + (uy > 0 ? y : y - H) * uy;
        const k = Math.max(0, Math.min(nb - 1, pr | 0)); key[y * W + x] = k; cnt[k + 1]++;
      }
      for (let k = 0; k < nb; k++) cnt[k + 1] += cnt[k];
      const order = new Int32Array(N), fill = cnt.slice();
      for (let i = 0; i < N; i++) order[fill[key[i]]++] = i;
      this.aux.wave = att; this.aux.waveOrder = order; this.aux.waveStart = cnt; this.aux.waveNb = nb;
      this.log(fx ? `Blast arrives from the burst: ${B.fmtP(p)} overpressure, ${B.sig(flu / 4.184e4)} cal/cm² of heat` : "Blast arrives");
      if (fx && fx.inFire) this.log("Inside the fireball: exposed surfaces vaporise");
    }

    stepWave(dt) {
      const s = this.s, w = s.wave, cs = this.cs, att = this.aux.wave;
      const order = this.aux.waveOrder, start = this.aux.waveStart, nb = this.aux.waveNb;
      const p0 = Math.max(0, w.pos), p1 = w.pos + Math.max(1, w.U * dt / cs);
      const thermal = w.flu;
      for (let k = Math.floor(p0); k < Math.min(nb, Math.floor(p1)); k++) {
        for (let q = start[k]; q < start[k + 1]; q++) {
          const i = order[q], m = this.mat[i];
          if (!m) continue;
          const a = att[i] || 0;
          if (w.fire && a > 0.5) { this.removeCell(i, F_MELT); this.heatCell(i, 255); continue; }
          if (a > 0.9 && thermal > 1e5) { this.heatCell(i, Math.min(255, (thermal / 4e3) | 0)); if (SOFT[m] && this.tag[i] && thermal > 3e5) this.hitTag(i, 3); }
          this.blastCell(i, w.p * a, w.ux, w.uy, 0, a);
        }
      }
      w.pos = p1;
      if (p1 >= nb) w.done = 1;
    }

    // ------------------------------------------------------------------ heat, fire and melting
    // One pass every 4 ms of simulated time over the cells that are off their starting temperature:
    // conduction between neighbours (per-material conductivity and heat capacity), convection and
    // radiation from faces open to the air, fire, melting and freezing with latent heat, boiling,
    // vaporising, ignition, scalding of tissue. Hot air cools quickly.
    say(key, text) { const s = this.s; if (!s.said[key]) { s.said[key] = 1; this.log(text); } }
    stepHeat() {
      const s = this.s, b = s.box;
      this.coolRound();
      if (b[2] < 0) { s.burning = 0; s.molten = 0; s.Thot = TA; return; }
      const { heat, mat, flag, hp, T, Tbase, mf, ph, acc } = this;
      const x0 = Math.max(0, b[0] - 1), x1 = Math.min(W - 1, b[2] + 1), y0 = Math.max(0, b[1] - 1), y1 = Math.min(H - 1, b[3] + 1);
      // conduction
      const big = s.hk > 1, G = big ? this.G8 : this.G, nsub = big ? this.nsub8 : this.nsub;
      for (let sub = 0; sub < nsub; sub++) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0, i = y * W + x0; x <= x1; x++, i++) {
            const m = mat[i];
            if (!m) continue;
            const ti = T[i], row = m * NM;
            if (x < x1) { const mj = mat[i + 1]; if (mj) { const f = G[row + mj] * (T[i + 1] - ti); acc[i] += f; acc[i + 1] -= f; } }
            if (y < y1) { const mj = mat[i + W]; if (mj) { const f = G[row + mj] * (T[i + W] - ti); acc[i] += f; acc[i + W] -= f; } }
          }
        }
        for (let y = y0; y <= y1; y++) for (let x = x0, i = y * W + x0; x <= x1; x++, i++) if (acc[i] !== 0) { T[i] += acc[i] / CV[mat[i]]; acc[i] = 0; }
      }
      // everything else, cell by cell
      const LOSS = big ? this.LOSS8 : this.LOSS, AIRK = big ? 0.784 : 0.97, ICE = MID.ice, WATER = MID.water;
      let nx0 = W, ny0 = H, nx1 = -1, ny1 = -1, burning = 0, molten = 0, hot = TA;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * W + x;
          let m = mat[i], t = T[i];
          if (flag[i] & F_BURN) {
            if (!m) { flag[i] &= ~F_BURN; if (t < 1373) t = 1373; }
            else {
              burning++;
              t = 1100 + this.rnd() * 350;
              const br = BURNRATE[m];
              if (hp[i] <= br) { hp[i] = 0; mat[i] = 0; m = 0; flag[i] = (flag[i] | F_CHAR) & ~F_BURN; t = 1550; }
              else hp[i] -= this.rnd() < 0.7 ? br : 0;
              // flames heat the cells around, upward most
              if (x > 0 && T[i - 1] < 1300) T[i - 1] += 126 * (mat[i - 1] ? FIRECOUP[mat[i - 1]] : 1);
              if (x < W - 1 && T[i + 1] < 1300) T[i + 1] += 126 * (mat[i + 1] ? FIRECOUP[mat[i + 1]] : 1);
              if (y > 0 && T[i - W] < 1300) T[i - W] += 198 * (mat[i - W] ? FIRECOUP[mat[i - W]] : 1);
              if (y < H - 1 && T[i + W] < 1300) T[i + W] += 72 * (mat[i + W] ? FIRECOUP[mat[i + W]] : 1);
              if (this.rnd() < 0.015 && this.np < PMAX - 100) this.addP(x + 0.5, y - 0.5, this.gauss() * 2, -6 - this.rnd() * 6, 0.6 + this.rnd(), this.rnd() < 0.5 ? K.FIRE : K.SMOKE, 0, 0);
              if (AMMO[m]) this.ammoHeat(i);
            }
            // the neighbours it just heated stay tracked
            if (x - 1 < nx0) nx0 = Math.max(0, x - 1); if (y - 1 < ny0) ny0 = Math.max(0, y - 1);
            if (x + 1 > nx1) nx1 = Math.min(W - 1, x + 1); if (y + 1 > ny1) ny1 = Math.min(H - 1, y + 1);
          } else if (m) {
            // convection and radiation from faces open to the air
            const dv = t - TA;
            if (dv > 1 || dv < -1) {
              const e = (x > 0 && !mat[i - 1] ? 1 : 0) + (x < W - 1 && !mat[i + 1] ? 1 : 0) + (y > 0 && !mat[i - W] ? 1 : 0) + (y < H - 1 && !mat[i + W] ? 1 : 0);
              if (e) {
                const t2 = t * t;
                let d = (HCONV * dv + EPSB * (t2 * t2 - TA4)) * e * LOSS[m];
                if (dv > 0 ? d > 0.5 * dv : d < 0.5 * dv) d = 0.5 * dv;
                t -= d;
              }
            }
            // melting and freezing, with the heat of fusion
            const tm = TM[m];
            if (tm) {
              let fr = mf[i];
              if (t > tm && fr < 1) { fr += (t - tm) * CPL[m]; if (fr >= 1) { t = tm + (fr - 1) / CPL[m]; fr = 1; } else t = tm; }
              else if (t < tm && fr > 0) { fr -= (tm - t) * CPL[m]; if (fr <= 0) { t = tm + fr / CPL[m]; fr = 0; } else t = tm; }
              mf[i] = fr;
              if (fr >= 1) {
                if (m === ICE) {
                  mat[i] = m = WATER; mf[i] = 0; ph[i] = 4; this.wake(x, y);
                  this.say("ice", "Ice melted to water");
                } else {
                  molten++;
                  if (!(ph[i] & 1)) { ph[i] |= 1; this.wake(x, y); this.say("m" + m, `${cap(MAT[m].name)} melted (${Math.round(tm - 273)} °C)`); }
                }
              } else if ((ph[i] & 1) && fr < 0.5) {
                ph[i] = (ph[i] & ~1) | 2; s.recast++;
                this.say("r" + m, `Molten ${MAT[m].name.toLowerCase()} froze solid again`);
              }
            }
            // boiling water: the heat of vaporisation goes in first, then the cell is gone as steam
            if (m === WATER) {
              if (t > 373) {
                let v = mf[i] + (t - 373) * 4186 / LV_WATER; t = 373;
                if (v >= 1) { this.removeCell(i, F_MELT); m = 0; v = 0; this.say("boil", "Water boiled away into steam"); if (this.rnd() < 0.3 && this.np < PMAX - 100) this.addP(x + 0.5, y + 0.5, this.gauss() * 3, -4 - this.rnd() * 4, 0.8 + this.rnd(), K.SMOKE, 0, 0); }
                mf[i] = v;
              } else if (t < 372 && mf[i] > 0) mf[i] = 0;
            } else if (TB[m] && t > TB[m]) {
              this.removeCell(i, F_MELT); this.say("v" + m, `${cap(MAT[m].name)} vaporised`); m = 0;
            }
            if (m) {
              if (IGNT[m] && t >= IGNT[m]) {
                flag[i] |= F_BURN; this.hitTag(i, 2);
                if (!s.fireLogged) { s.fireLogged = 1; this.log(`Fire: ${MAT[m].name} ignited`); }
              }
              // living tissue is scalded past ~60 °C and charred well above boiling
              if (SOFT[m] && !LIQ[m] && t > 335 && !(flag[i] & F_BRUISE)) { flag[i] |= F_BRUISE; this.hitTag(i, 3); }
              if (SOFT[m] && !LIQ[m] && t > 450) flag[i] |= F_CHAR;
              if (t > hot) hot = t;
            }
          }
          if (!m) t = TA + (t - TA) * AIRK; // hot gas mixes away in a fraction of a second
          const dev = t - Tbase[i];
          if (dev > 0.5 || dev < -0.5 || mf[i] > 0 || (flag[i] & F_BURN)) {
            T[i] = t; heat[i] = dispT(t);
            if (x < nx0) nx0 = x; if (y < ny0) ny0 = y; if (x > nx1) nx1 = x; if (y > ny1) ny1 = y;
          } else { T[i] = Tbase[i]; heat[i] = 0; }
        }
      }
      b[0] = nx0; b[1] = ny0; b[2] = nx1; b[3] = ny1;
      s.burning = burning; s.molten = molten; s.Thot = hot;
    }

    // A round that has stopped in the target gives its heat to what is around it (or to the air).
    coolRound() {
      const s = this.s, p = s.p;
      s.pHot = 0;
      if (!p || p.m0 == null || p.on || !p.contact || !(p.mass > 0) || p.phase === "vap" || p.det || p.exitV >= 0) return;
      if (Math.abs(p.Tk - TA) < 0.5) return;
      const gx = p.x | 0, gy = p.y | 0;
      if (gx < 1 || gy < 1 || gx >= W - 1 || gy >= H - 1) return;
      s.pHot = p.Tk > 373 ? 1 : 0;
      const k = PROJ[p.pk], C = p.mass * k.cp, r = Math.max(p.dv || p.d || 0.005, 1e-3) / 2;
      // nearest solid within the round's own radius (plus a little): the walls of its hole
      let j = -1, best = 1e9;
      const R = Math.min(40, Math.ceil(r / this.cs) + 2);
      for (let dy = -R; dy <= R; dy++) {
        const yy = gy + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = gx + dx, d2 = dx * dx + dy * dy;
          if (xx < 0 || xx >= W || d2 >= best) continue;
          if (this.mat[yy * W + xx]) { best = d2; j = yy * W + xx; }
        }
      }
      if (j >= 0) {
        // it touches every wall cell about as close as the nearest one: share the heat between them
        const cs = this.cs, lim2 = Math.pow(Math.sqrt(best) + 1.5, 2), cells = [];
        let sw = 0, sC = 0;
        for (let dy = -R; dy <= R; dy++) {
          const yy = gy + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -R; dx <= R; dx++) {
            const xx = gx + dx;
            if (xx < 0 || xx >= W || dx * dx + dy * dy > lim2) continue;
            const q = yy * W + xx, mq = this.mat[q];
            if (!mq) continue;
            const Cq = CV[mq] * cs * cs * cs;
            cells.push(q, Cq); sw += Cq * (p.Tk - this.T[q]); sC += Cq;
          }
        }
        const mj = this.mat[j], Tm = p.Tk - sw / sC;
        let Q = 4 * PI * KC[mj] * r * (p.Tk - Tm) * HEAT_DT * this.s.hk;
        const lim = sw * C / (C + sC); // no further than a common temperature
        if (Math.abs(Q) > Math.abs(lim)) Q = lim;
        if (sw !== 0) {
          p.Tk -= Q / C;
          for (let n = 0; n < cells.length; n += 2) {
            const q = cells[n], Cq = cells[n + 1], t = this.T[q] + Q * (p.Tk + Q / C - this.T[q]) / sw;
            this.T[q] = t; this.heat[q] = dispT(t); this.touch(q % W, (q / W) | 0);
          }
        }
      } else {
        const t2 = p.Tk * p.Tk, A = PI * 2 * r * (p.L || 2 * r) + 2 * PI * r * r;
        let Q = (HCONV * (p.Tk - TA) + EPSB * (t2 * t2 - TA4)) * A * HEAT_DT;
        if (Q > 0.5 * (p.Tk - TA) * C) Q = 0.5 * (p.Tk - TA) * C;
        p.Tk -= Q / C;
      }
    }

    // Liquids run downhill: molten cells, water from melted ice, and water or fuel that has a hole to
    // run into (a tank or a layer keeps its liquid unless something punched a gap in it). Runny melts
    // move a few metres a second; glassy rock melt barely creeps.
    stepLiquid() {
      const s = this.s, lb = s.lbox;
      if (lb[2] < 0) { s.flowing = 0; return; }
      const { mat, orig, mf, ph } = this;
      const base = 3 * HEAT_DT / this.cs, gbase = 10 * HEAT_DT / this.cs, tick = ++this.stampN, st = this.stamp;
      const dir = (s.frame & 1) ? 1 : -1;
      let nx0 = W, ny0 = H, nx1 = -1, ny1 = -1, moved = 0;
      const open = (j, held) => mat[j] === 0 && (!held || orig[j] !== 0);
      for (let y = lb[3]; y >= lb[1]; y--) {
        for (let k = 0; k <= lb[2] - lb[0]; k++) {
          const x0 = dir > 0 ? lb[0] + k : lb[2] - k;
          let i = y * W + x0;
          if (st[i] === tick) continue;
          const m = mat[i];
          if (!m) continue;
          if (!(LIQ[m] || (TM[m] && mf[i] >= 1))) {
            if (ph[i] & 8) {
              const r = this.stepGrain(i, x0, y, gbase, tick);
              if (r >= 0) { const gx = r % W, gy = (r / W) | 0; if (gx < nx0) nx0 = gx; if (gy < ny0) ny0 = gy; if (gx > nx1) nx1 = gx; if (gy > ny1) ny1 = gy; moved++; }
            }
            continue;
          }
          const held = LIQ[m] && !(ph[i] & 4);
          let x = x0, yy = y, any = false;
          let n = base * FLOW[m];
          n = Math.min(4, (n | 0) + (this.rnd() < n - (n | 0) ? 1 : 0));
          for (let step = 0; ; step++) {
            const below = yy < H - 1;
            let j = -1;
            if (below && open(i + W, held)) j = i + W;
            else if (below && mat[i + W] && this.isLiq(i + W) && RHO[mat[i + W]] < 0.8 * RHO[m]) j = i + W; // sinks through a lighter liquid
            else {
              const d = this.rnd() < 0.5 ? -1 : 1;
              if (below && x + d >= 0 && x + d < W && open(i + W + d, held)) j = i + W + d;
              else if (below && x - d >= 0 && x - d < W && open(i + W - d, held)) j = i + W - d;
              // sideways only under the weight of liquid above, or toward an edge it can drop over,
              // so a puddle settles instead of wandering
              else {
                const push = yy > 0 && this.isLiq(i - W);
                const side = (dx) => x + dx >= 0 && x + dx < W && open(i + dx, held) && (push || (below && open(i + W + dx, held)) || (x + 2 * dx >= 0 && x + 2 * dx < W && below && open(i + W + 2 * dx, held)));
                if (side(d)) j = i + d; else if (side(-d)) j = i - d;
              }
            }
            if (j < 0) break;
            any = true;
            if (step >= n) break; // could move, but not this pass
            this.moveCell(i, j);
            st[j] = tick; i = j; x = j % W; yy = (j / W) | 0; moved++;
          }
          if (any) { if (x < nx0) nx0 = x; if (yy < ny0) ny0 = yy; if (x > nx1) nx1 = x; if (yy > ny1) ny1 = yy; }
        }
      }
      if (nx1 < 0) { lb[0] = W; lb[1] = H; lb[2] = -1; lb[3] = -1; s.flowing = 0; return; }
      lb[0] = Math.max(0, nx0 - 2); lb[1] = Math.max(0, ny0 - 2); lb[2] = Math.min(W - 1, nx1 + 2); lb[3] = Math.min(H - 1, ny1 + 2);
      s.flowing = 1;
      if (moved && !s.said.flow && s.molten) this.say("flow", "Molten material is running and pooling");
    }
    // A loose grain of rubble: falls, sinks through lighter liquid, or slides off diagonally.
    // Returns where it ended up if it moved or could still move, else -1.
    stepGrain(i, x, y, gbase, tick) {
      const { mat, orig } = this, st = this.stamp, m = mat[i];
      let n = gbase;
      n = Math.min(8, (n | 0) + (this.rnd() < n - (n | 0) ? 1 : 0));
      let any = false;
      for (let step = 0; ; step++) {
        if (y >= H - 1) {
          if (orig[i]) break; // the ground goes on below the view
          if (step >= n) { any = true; break; }
          this.dropOut(i); return i;
        }
        const dn = i + W, md = mat[dn];
        let j = -1;
        if (!md || (this.isLiq(dn) && RHO[md] < RHO[m])) j = dn;
        else {
          const d = this.rnd() < 0.5 ? -1 : 1;
          if (x + d >= 0 && x + d < W && !mat[dn + d] && !mat[i + d]) j = dn + d;
          else if (x - d >= 0 && x - d < W && !mat[dn - d] && !mat[i - d]) j = dn - d;
        }
        if (j < 0) break;
        any = true;
        if (step >= n) break;
        this.moveCell(i, j);
        st[j] = tick; i = j; x = j % W; y = (j / W) | 0;
      }
      return any ? i : -1;
    }
    // a cell carried out of the bottom of the view, into open air below
    dropOut(i) {
      this.mat[i] = 0; this.hp[i] = 0; this.ph[i] = 0; this.mf[i] = 0; this.tag[i] = 0; this.fid[i] = 0; this.heat[i] = 0; this.pid[i] = 0; this.seg[i] = 0;
      this.T[i] = this.Tbase[i];
      if (!this.s.said.out) this.say("out", "Debris fell out of the bottom of the view");
    }

    // ------------------------------------------------------------------ gravity on broken structure
    // Solid cells conduct support to each other. The structure hangs from the edges of the view (it
    // goes on beyond them; the sky edge only if nothing else holds a piece), and a free-standing
    // object rests on its lowest cells. The grid is a 2D slice through the shot, so a narrow hole
    // punched by the projectile or fragments is a tunnel with material all round it in 3D: support
    // carries across it. Blasts, craters, melting and burning clear whole regions and break it.
    solid(j) { return this.mat[j] && !this.fid[j] && !this.pid[j] && !this.isLiq(j); }
    supportSetup() {
      const { anch, q, mark } = this;
      anch.fill(0); this.fid.fill(0);
      const tick = ++this.markN;
      for (let s0 = 0; s0 < N; s0++) {
        if (mark[s0] === tick || !this.solid(s0)) continue;
        let h = 0, t = 0, sides = false, top = false, maxY = -1;
        q[t++] = s0; mark[s0] = tick;
        while (h < t) {
          const i = q[h++], x = i % W, y = (i / W) | 0;
          if (x === 0 || x === W - 1 || y === H - 1) sides = true;
          if (y === 0) top = true;
          if (y > maxY) maxY = y;
          if (x > 0 && mark[i - 1] !== tick && this.solid(i - 1)) { mark[i - 1] = tick; q[t++] = i - 1; }
          if (x < W - 1 && mark[i + 1] !== tick && this.solid(i + 1)) { mark[i + 1] = tick; q[t++] = i + 1; }
          if (y > 0 && mark[i - W] !== tick && this.solid(i - W)) { mark[i - W] = tick; q[t++] = i - W; }
          if (y < H - 1 && mark[i + W] !== tick && this.solid(i + W)) { mark[i + W] = tick; q[t++] = i + W; }
        }
        for (let k = 0; k < t; k++) {
          const i = q[k], x = i % W, y = (i / W) | 0;
          if (sides ? (x === 0 || x === W - 1 || y === H - 1) : top ? y === 0 : y === maxY) anch[i] = 1;
        }
      }
    }
    checkSupport() {
      const s = this.s, { mat, orig, anch, q, mark, flag, fid, ph } = this;
      s.dirty = 0; s.lastChk = s.t;
      const sup = ++this.markN;
      const BOND = F_PATH | F_SPALL, BREAK = F_BLAST | F_MELT;
      const pid = this.pid;
      const link = (j) => mat[j] ? !fid[j] && !pid[j] && !this.isLiq(j) : orig[j] && (flag[j] & BOND) && !(flag[j] & BREAK);
      let t = 0;
      const bot = (H - 1) * W;
      for (let i = 0; i < N; i++) {
        if (!link(i)) continue;
        let seed = anch[i];
        if (!seed && mat[i]) {
          if (i >= bot) seed = orig[i]; // resting on the ground that goes on below the view
          else { const j = i + W; seed = this.isLiq(j) && RHO[mat[j]] > RHO[mat[i]] ? 1 : 0; } // floating
        }
        if (seed) { mark[i] = sup; q[t++] = i; }
      }
      let h = 0;
      while (h < t) {
        const i = q[h++], x = i % W, y = (i / W) | 0;
        if (x > 0 && mark[i - 1] !== sup && link(i - 1)) { mark[i - 1] = sup; q[t++] = i - 1; }
        if (x < W - 1 && mark[i + 1] !== sup && link(i + 1)) { mark[i + 1] = sup; q[t++] = i + 1; }
        if (y > 0 && mark[i - W] !== sup && link(i - W)) { mark[i - W] = sup; q[t++] = i - W; }
        if (y < H - 1 && mark[i + W] !== sup && link(i + W)) { mark[i + W] = sup; q[t++] = i + W; }
      }
      // whatever solid is left unsupported comes loose, one piece per connected group
      const lo = ++this.markN;
      const free = (j) => mat[j] && mark[j] !== sup && mark[j] !== lo && !fid[j] && !pid[j] && !(ph[j] & 8) && !this.isLiq(j);
      for (let s0 = 0; s0 < N; s0++) {
        if (!free(s0)) continue;
        h = 0; t = 0; q[t++] = s0; mark[s0] = lo;
        let rho = 0, brit = 0, loose = 0;
        while (h < t) {
          const i = q[h++], x = i % W, y = (i / W) | 0, m = mat[i];
          rho += RHO[m]; brit += BRIT[m]; loose += LOOSE[m];
          if (x > 0 && free(i - 1)) { mark[i - 1] = lo; q[t++] = i - 1; }
          if (x < W - 1 && free(i + 1)) { mark[i + 1] = lo; q[t++] = i + 1; }
          if (y > 0 && free(i - W)) { mark[i - W] = lo; q[t++] = i - W; }
          if (y < H - 1 && free(i + W)) { mark[i + W] = lo; q[t++] = i + W; }
        }
        if (t <= 4 || loose * 2 > t) this.toGrains(q.subarray(0, t));
        else {
          let id = s.fallN;
          do { id = (id % 65535) + 1; } while (s.fall[id]);
          s.fallN = id;
          const cells = q.slice(0, t).sort().reverse(); // lowest rows first
          for (let k = 0; k < t; k++) fid[cells[k]] = id;
          this.fcells[id] = cells;
          s.fall[id] = { v: 0, sub: 0, rho: rho / t, brit: brit * 2 > t ? 1 : 0 };
          s.nfall++;
        }
        this.say("loose", "Pieces broke loose from the structure and are falling");
      }
    }
    toGrains(cells) {
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k];
        this.ph[i] |= 8; this.fid[i] = 0;
        this.wake(i % W, (i / W) | 0);
      }
    }
    // Falling chunks move as rigid bodies under gravity, lowest first, and stop on whatever is below.
    stepFall() {
      const s = this.s, cs = this.cs, dt = HEAT_DT, g = this.g, { mat, fid, orig } = this;
      const ids = Object.keys(s.fall).map(Number);
      ids.sort((a, b) => this.fcells[b][0] - this.fcells[a][0] || a - b);
      for (const id of ids) {
        const c = s.fall[id];
        let cells = this.fcells[id];
        c.v += g * dt; c.sub += c.v * dt / cs;
        const want = Math.min(c.sub | 0, H);
        if (want < 1) continue;
        c.sub -= want;
        let d = want, other = 0, out = false, wet = false;
        for (let k = 0; k < cells.length && d > 0; k++) {
          const i = cells[k], y = (i / W) | 0;
          if (y < H - 1 && fid[i + W] === id) continue; // not a bottom face
          for (let t2 = 1; t2 <= d; t2++) {
            if (y + t2 >= H) { if (orig[bot(i)]) d = t2 - 1; else out = true; break; }
            const j = i + t2 * W, m = mat[j];
            if (!m || fid[j] === id) continue;
            if (fid[j]) { d = t2 - 1; other = fid[j]; break; }
            if (this.isLiq(j) && RHO[m] < c.rho) { wet = true; continue; }
            d = t2 - 1; break;
          }
        }
        if (d > 0) {
          let gone = 0, x0 = W, x1 = -1, y0 = H, y1 = -1;
          for (let k = 0; k < cells.length; k++) {
            const i = cells[k], j = i + d * W;
            if (j >= N) { this.dropOut(i); cells[k] = -1; gone++; continue; }
            this.moveCell(i, j); cells[k] = j;
            const x = j % W, y = (j / W) | 0;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
          if (gone) { cells = cells.filter((i) => i >= 0); this.fcells[id] = cells; }
          if (!cells.length) { delete s.fall[id]; delete this.fcells[id]; s.nfall--; continue; }
          this.wake(x0, Math.max(0, y0 - d)); this.wake(x1, y1); // liquid and rubble can fill in behind it
          if (wet) c.v *= 0.6; // water drag
        }
        if (d < want && !out) {
          if (other) { const o = s.fall[other]; c.v = Math.min(c.v, o ? o.v : 0); c.sub = 0; continue; }
          this.land(id, c);
        }
      }
      function bot(i) { return (H - 1) * W + (i % W); }
    }
    land(id, c) {
      const s = this.s, cells = this.fcells[id];
      for (let k = 0; k < cells.length; k++) this.fid[cells[k]] = 0;
      if (c.brit && c.v > 6) { // brittle chunks shatter into rubble that piles up
        for (let k = 0; k < cells.length; k++) this.flag[cells[k]] |= F_CRACK;
        this.toGrains(cells);
        this.say("shatter", "A falling chunk shattered on landing");
      } else if (c.brit && c.v > 2.5) {
        const yb = (cells[0] / W) | 0;
        for (let k = 0; k < cells.length; k++) if (yb - ((cells[k] / W) | 0) < 3) this.flag[cells[k]] |= F_CRACK;
      }
      delete s.fall[id]; delete this.fcells[id]; s.nfall--; s.landed++;
      s.dirty = 1;
      this.say("landed", "Fallen pieces landed and piled up");
    }
    // chunk cell lists are not stored in snapshots; rebuild them from the per-cell ids
    rebuildFalls() {
      this.fcells = {};
      const lists = {}, fid = this.fid;
      for (let i = N - 1; i >= 0; i--) { const f = fid[i]; if (f) (lists[f] || (lists[f] = [])).push(i); }
      for (const k in lists) this.fcells[k] = Int32Array.from(lists[k]);
    }
    moveCell(i, j) {
      const MF = F_CHAR | F_CRACK | F_BURN | F_BRUISE;
      const sw = (a) => { const t = a[i]; a[i] = a[j]; a[j] = t; };
      sw(this.mat); sw(this.hp); sw(this.T); sw(this.mf); sw(this.ph); sw(this.tag); sw(this.heat); sw(this.fid); sw(this.pid); sw(this.seg);
      const fi = this.flag[i], fj = this.flag[j];
      this.flag[j] = (fj & ~MF) | (fi & MF);
      this.flag[i] = (fi & ~MF) | (fj & MF) | (this.ph[j] & 1 ? F_MELT : 0);
      const t = this.T[j];
      if (t - this.Tbase[j] > 0.5 || t - this.Tbase[j] < -0.5) this.touch(j % W, (j / W) | 0);
      if (this.T[i] - this.Tbase[i] > 0.5 || this.T[i] - this.Tbase[i] < -0.5) this.touch(i % W, (i / W) | 0);
    }

    ammoHeat(i) {
      const s = this.s, t = this.tag[i];
      if (!t) return;
      const info = this.tags[t - 1];
      if (!info.ammoW) return;
      if (!s.cook[t]) { s.cook[t] = { at: s.t + 0.3 + this.rnd() * 1.2, done: 0 }; this.log(`${info.name} is burning: cook-off imminent`); }
    }

    cookOff(t) {
      const info = this.tags[t - 1];
      // centre of the ammo object
      let sx = 0, sy = 0, n = 0;
      for (let i = 0; i < N; i++) if (this.tag[i] === t) { sx += i % W; sy += (i / W) | 0; n++; }
      if (!n) return;
      const W_ = info.ammoW * (info.vent ? 0.6 : 1);
      this.addBlast(sx / n, sy / n, W_, 0.9 * Math.cbrt(W_), false);
      for (let i = 0; i < N; i++) if (this.tag[i] === t && this.mat[i]) { this.removeCell(i, F_BLAST); this.heatCell(i, 255); }
      this.log(info.vent ? `${info.name} exploded; blow-out panels vent it upward, the blast door shields the crew` : `${info.name} detonated: catastrophic kill`);
      this.s.cookedOff = (this.s.cookedOff || 0) + 1;
    }

    // ------------------------------------------------------------------ people: bleeding, injuries, collapse
    // Every person is a set of cells with the same person id. A scan of each body every 25 ms counts what
    // is left of each organ, works out the bleeding from the damaged tissue, and decides whether they
    // stay up. Blood lost leaks into the wound as liquid that runs out and pools.
    // When someone is knocked out, paralysed, killed or thrown by a blast, the body goes limp: a jointed
    // skeleton (head, chest, abdomen, upper arm, forearm, thigh, shin) falls under gravity, with joint
    // limits and collisions, and the body's cells are carried along with their segments.
    bodySetup() {
      const s = this.s, n = this.people.length;
      s.bodies = [];
      for (let k = 0; k < n; k++) {
        const pe = this.people[k];
        s.bodies.push({ lost: 0, rate: 0, pend: 0, st: "Unhurt", down: 0, dead: 0, why: "", stopT: -1, knock: null, rag: null, hit: [], fatal: -1 });
        pe.blood0 = 5.0 * Math.pow(pe.H / 1.75, 3);
      }
      s.lastBody = 0;
      this.rag = [];
    }
    bodyScan(dt) {
      const s = this.s, cs = this.cs, A = cs * cs, { mat, flag, pid } = this;
      const BK = BLEEDK;
      for (let k = 0; k < this.people.length; k++) {
        const pe = this.people[k], b = s.bodies[k], id = k + 1, bb = pe.bb;
        const have = new Float32Array(NM), bruised = new Float32Array(NM);
        // a limp body is counted from its own store (its cells on the grid are redrawn as it moves)
        const store = b.rag && this.rag[k];
        if (store) for (let e = 0; e < store.n; e++) { const m = store.mat[e]; if (!m) continue; have[m]++; if (store.flag[e] & (F_BRUISE | F_CHAR)) bruised[m]++; }
        const cand = [];
        let seen = 0;
        for (let y = bb[1]; y <= bb[3]; y++) {
          for (let x = bb[0], i = y * W + x; x <= bb[2]; x++, i++) {
            if (pid[i] !== id) continue;
            const m = mat[i];
            if (!m || LIQ[m]) continue;
            if (!store) have[m]++;
            const f = flag[i];
            if (f & (F_BRUISE | F_CHAR)) {
              if (!store) bruised[m]++;
              // a wound surface: damaged tissue next to an open gap the blood can run into
              if ((x > 0 && !mat[i - 1]) || (x < W - 1 && !mat[i + 1]) || (y > 0 && !mat[i - W]) || (y < H - 1 && !mat[i + W])) {
                seen++;
                if (cand.length < 64) cand.push(i); else { const r = (this.rnd() * seen) | 0; if (r < 64) cand[r] = i; }
              }
            }
          }
        }
        // damaged area of each tissue (m2): what is gone, plus a share of the bruised rim
        let rate = 0;
        const frac = {}, hit = [];
        for (let m = 1; m < NM; m++) {
          const init = pe.init[m];
          if (!init) continue;
          const gone = Math.max(0, init - have[m]), dmg = gone + 0.3 * bruised[m];
          // for whether an organ still works, what is torn away counts; bruising only a little
          frac[MAT[m].key] = Math.min(1, (gone + 0.1 * bruised[m]) / init);
          rate += (BK[m] || 0.3) * dmg * A;
          if (dmg >= 2 && dmg / init > 0.005) hit.push([MAT[m].name, Math.min(1, dmg / init)]);
        }
        hit.sort((a, c) => c[1] - a[1]);
        b.hit = hit;
        const lostF = b.lost / pe.blood0;
        // bleeding slows as the pressure falls, and when the heart stops it only drains
        const heartF = frac.heart || 0, brainF = frac.brain || 0, cordF = frac.cord || 0;
        if (b.stopT < 0 && (heartF > 0.08 || lostF > 0.6 || brainF > 0.12)) b.stopT = s.t;
        // no more than the heart pumps (about 5 L/min), less as the pressure falls, and only draining once it stops
        let flow = Math.min(rate, 0.085) * Math.pow(Math.max(0, 1 - lostF / 0.7), 1.5) * (b.stopT >= 0 ? 0.15 : 1);
        if (flow > 0 && heartF < 0.08 && (frac.vessel || 0) < 0.01) flow *= Math.max(0.15, Math.exp(-s.t / 240)); // small wounds clot
        b.rate = flow;
        b.lost = Math.min(pe.blood0, b.lost + flow * dt);
        // what that does to them
        const lf = b.lost / pe.blood0, sinceStop = b.stopT >= 0 ? s.t - b.stopT : -1;
        let st, down = 0, dead = 0;
        if (brainF > 0.12) { st = "Killed instantly: brain destroyed"; down = dead = 1; }
        else if (brainF > 0.01) { st = "Unconscious: brain injury"; down = 1; }
        else if (sinceStop >= 10) { st = heartF > 0.08 ? "Unconscious: heart destroyed" : "Unconscious: circulation failed"; down = 1; }
        else if (sinceStop >= 0) { st = heartF > 0.08 ? "Heart destroyed: seconds of consciousness left" : "Collapsing: circulation failing"; down = sinceStop > 4 ? 1 : 0; }
        else if (lf > 0.4) { st = "Unconscious: blood loss (class IV)"; down = 1; }
        else if (cordF > 0.03) { st = "Paralysed: spinal cord cut"; down = 1; }
        else if (b.knock) { st = hit.length ? "Knocked down by the blast, wounded" : "Knocked down by the blast"; down = 1; }
        else if (lf > 0.3) { st = "In shock: blood loss (class III)"; }
        else if (lf > 0.15) { st = "Bleeding heavily (class II)"; }
        else if (hit.length) { st = hit.some((h) => h[1] > 0.05) ? "Wounded" : "Lightly wounded"; }
        else st = "Unhurt";
        if (lf > 0.6 || (sinceStop > 300)) dead = 1;
        if (dead && !b.dead) this.log(`${pe.name}: ${st}`);
        else if (down && !b.down) this.log(`${pe.name} goes down: ${st.toLowerCase()}`);
        b.st = st; b.dead = dead;
        b.fatal = flow > 1e-5 && lf < 0.5 ? (0.5 * pe.blood0 - b.lost) / flow : -1;
        if (down && !b.down) { b.down = 1; if (!b.rag && this.ragOK) this.startRag(k); }
        // blood out into the wound, as liquid cells (a slice ~12 cm thick)
        const cellL = A * 0.12 * 1000;
        const beat = b.stopT >= 0 ? 1 : 1 + 0.6 * Math.sin(2 * PI * 1.3 * s.t);
        b.pend += flow * dt * beat;
        let made = 0;
        while (b.pend >= cellL && cand.length && made < 200) {
          b.pend -= cellL; made++;
          const c = cand[(this.rnd() * cand.length) | 0];
          const x = c % W, y = (c / W) | 0;
          const opts = [c + W, c - 1, c + 1, c - W];
          for (const j of opts) {
            if (j < 0 || j >= N) continue;
            const jx = j % W; if (Math.abs(jx - x) > 1) continue;
            if (mat[j]) continue;
            this.putBlood(j);
            break;
          }
        }
        if (b.pend > cellL * 400) b.pend = cellL * 400;
      }
    }
    putBlood(j) {
      this.mat[j] = MID.blood; this.hp[j] = 255; this.ph[j] = 4; this.flag[j] = 0; this.tag[j] = 0; this.pid[j] = 0; this.seg[j] = 0;
      this.mf[j] = 0; this.T[j] = this.Tbase[j]; this.heat[j] = 0; this.fid[j] = 0;
      this.wake(j % W, (j / W) | 0);
    }
    // droplets thrown out of an entry (back spatter) or exit wound
    bloodSpray(p, way) {
      const n = way > 0 ? 40 : 16, base = Math.atan2(p.dy, p.dx) + (way > 0 ? 0 : PI);
      for (let q = 0; q < n && this.np < PMAX - 50; q++) {
        const a = base + this.gauss() * (way > 0 ? 0.45 : 0.8);
        const sp = way > 0 ? p.v * (0.03 + 0.12 * this.rnd()) : 2 + 12 * this.rnd();
        this.addP(p.x - p.dx * way, p.y - p.dy * way, Math.cos(a) * sp, Math.sin(a) * sp, 0.6 + this.rnd() * 1.2, K.BLOOD, 0, MID.blood);
      }
    }
    // a blast push on someone (called per body cell; the strongest push wins)
    knockBody(k, p, ux, uy) {
      const b = this.s.bodies[k];
      if (!b || p < 3e4) return;
      if (!b.knock || p > b.knock.p) b.knock = { p, ux, uy };
      if (!b.down) { b.down = 1; this.log(`${this.people[k].name} is thrown by the blast`); }
      if (this.ragOK) { if (!b.rag) this.startRag(k); else this.pushRag(k); }
    }

    // ---- the jointed skeleton
    // points: 0 head centre, 1 neck, 2 waist, 3 hip, 4 shoulder, 5 elbow, 6 wrist, 7 knee, 8 ankle
    startRag(k) {
      const s = this.s, pe = this.people[k], b = s.bodies[k], { mat, pid, seg, orig } = this;
      const P = [];
      for (const nm of RAG_PTS) { const g = pe.G[nm]; P.push(g[0], g[1]); }
      const Q = P.slice();
      // limp: knees buckle forward, the trunk drops, plus any blast push
      const ex = pe.gx, ey = pe.gy, cs = this.cs;
      const kick = (pt, vx, vy) => { Q[pt * 2] -= (ex[0] * vx + ey[0] * vy) / cs * HEAT_DT / 2; Q[pt * 2 + 1] -= (ex[1] * vx + ey[1] * vy) / cs * HEAT_DT / 2; };
      kick(7, 0.5 + 0.3 * this.rnd(), 0); kick(3, -0.1, -0.3); kick(0, (this.rnd() - 0.5) * 0.6, 0); kick(1, (this.rnd() - 0.5) * 0.4, 0);
      b.rag = { P, Q, L: P.slice(), still: 0, sleep: 0 };
      // lift the body's cells into the segment store
      const bb = pe.bb, segs = [];
      for (let q = 0; q < RAG_SEG.length; q++) { const [a, c] = RAG_SEG[q]; segs.push({ ox: P[a * 2], oy: P[a * 2 + 1], th: Math.atan2(P[c * 2 + 1] - P[a * 2 + 1], P[c * 2] - P[a * 2]) }); }
      const list = [];
      for (let y = bb[1]; y <= bb[3]; y++) for (let x = bb[0], i = y * W + x; x <= bb[2]; x++, i++) {
        if (pid[i] !== k + 1) continue;
        if (orig[i]) orig[i] = 0; // where they stood becomes open air
        const m = mat[i];
        if (!m || LIQ[m] || !seg[i]) continue;
        list.push(i);
      }
      const n = list.length, st = {
        n, seg: new Uint8Array(n), lx: new Int16Array(n), ly: new Int16Array(n), w: new Int32Array(n),
        mat: new Uint8Array(n), hp: new Uint8Array(n), flag: new Uint8Array(n), ph: new Uint8Array(n), heat: new Uint8Array(n), T: new Float32Array(n), mf: new Float32Array(n),
        tag: 0, alias: [], segs,
      };
      for (let e = 0; e < n; e++) {
        const i = list[e], sg = seg[i] - 1, S = segs[sg];
        st.seg[e] = sg; st.lx[e] = (i % W) - Math.round(S.ox); st.ly[e] = ((i / W) | 0) - Math.round(S.oy); st.w[e] = i;
        st.mat[e] = mat[i]; st.hp[e] = this.hp[i]; st.flag[e] = this.flag[i]; st.ph[e] = this.ph[i]; st.heat[e] = this.heat[i]; st.T[e] = this.T[i]; st.mf[e] = this.mf[i];
        if (this.tag[i]) st.tag = this.tag[i];
      }
      this.rag[k] = st; st.maps = null;
      if (b.knock) this.pushRag(k);
    }
    pushRag(k) {
      const b = this.s.bodies[k], r = b.rag, kn = b.knock;
      if (!r || !kn || kn.done) return;
      kn.done = 1;
      const v = Math.min(40, kn.p / 2e4) / this.cs * HEAT_DT / 2;
      r.vb = Math.min(40, kn.p / 2e4) * 1.4;
      for (let q = 0; q < 9; q++) { const up = q <= 2 || q === 4 ? 1.3 : 0.8; r.Q[q * 2] -= kn.ux * v * up; r.Q[q * 2 + 1] -= kn.uy * v * up; }
      r.sleep = 0; r.still = 0;
    }
    ragMaps(st) {
      // per segment: a lookup from rest-pose offsets to store entries
      st.maps = st.segs.map(() => ({ x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9, a: null }));
      for (let e = 0; e < st.n; e++) { const M = st.maps[st.seg[e]], x = st.lx[e], y = st.ly[e]; if (x < M.x0) M.x0 = x; if (y < M.y0) M.y0 = y; if (x > M.x1) M.x1 = x; if (y > M.y1) M.y1 = y; }
      for (const M of st.maps) { if (M.x1 < M.x0) continue; M.w = M.x1 - M.x0 + 1; M.a = new Int32Array(M.w * (M.y1 - M.y0 + 1)).fill(-1); }
      for (let e = 0; e < st.n; e++) { const M = st.maps[st.seg[e]]; M.a[(st.ly[e] - M.y0) * M.w + (st.lx[e] - M.x0)] = e; }
    }
    // is (x, y) something a limp body rests on?
    ragSolid(x, y, id) {
      const gx = Math.floor(x), gy = Math.floor(y);
      if (gy >= H) return true;
      if (gx < 0 || gy < 0 || gx >= W) return false;
      const i = gy * W + gx, m = this.mat[i];
      if (m && this.pid[i] !== id && !LIQ[m] && !(TM[m] && this.mf[i] >= 1)) return true;
      // the floor of a vehicle or room, which a side view leaves out
      const fl = this.floorL;
      if (fl != null) { const [d, l] = this.toDL(x, y); if (d > 0 && d < this.floorD && l < fl) return true; }
      return false;
    }
    stepRag(k) {
      const s = this.s, b = s.bodies[k], r = b.rag, pe = this.people[k];
      if (!r || r.sleep) return;
      const P = r.P, Q = r.Q, id = k + 1, sub = 2, h = HEAT_DT / sub, g = this.g / this.cs * h * h;
      const R = pe.R, cn = new Float32Array(18), cHit = new Uint8Array(9);
      for (let it = 0; it < sub; it++) {
        // predict: carry on at the current speed under gravity (capped: a limp body falling a couple of
        // metres, or whatever the blast gave it)
        const vmax = Math.max(8, r.vb || 0) / this.cs * h;
        const X0 = P.slice();
        for (let q = 0; q < 18; q += 2) {
          let vx = (P[q] - Q[q]) * 0.995, vy = (P[q + 1] - Q[q + 1]) * 0.995 + g;
          const v = Math.hypot(vx, vy);
          if (v > vmax) { vx *= vmax / v; vy *= vmax / v; }
          P[q] += vx; P[q + 1] += vy;
        }
        if (r.vb) r.vb *= 0.97;
        cn.fill(0); cHit.fill(0);
        // then satisfy the bones, joints and contacts a few times over, moving positions only
        for (let c = 0; c < 6; c++) {
          for (const [a, bb, L] of pe.links) this.ragDist(P, a, bb, L);
          for (const jt of RAG_JOINTS) this.ragLimit(P, pe, jt);
          for (let sg = 0; sg < RAG_SEG.length; sg++) {
            const [a, c2] = RAG_SEG[sg], rad = R[sg];
            for (const t of [0, 0.5, 1]) {
              const cx = P[a * 2] + (P[c2 * 2] - P[a * 2]) * t, cy = P[a * 2 + 1] + (P[c2 * 2 + 1] - P[a * 2 + 1]) * t;
              let nx = 0, ny = 0, hitN = 0;
              for (let d = 0; d < 8; d++) {
                const ux = RING[d * 2], uy = RING[d * 2 + 1];
                if (this.ragSolid(cx + ux * rad, cy + uy * rad, id)) { nx -= ux; ny -= uy; hitN++; }
              }
              if (this.ragSolid(cx, cy, id)) { ny -= 2; hitN++; }
              if (!hitN) continue;
              const nl = Math.hypot(nx, ny) || 1, ux = nx / nl, uy = ny / nl;
              // out along the contact normal until the probe is clear, a quarter cell at a time
              let dpt = 0.25;
              for (; dpt < 1.5; dpt += 0.25) {
                const qx = cx + ux * dpt, qy = cy + uy * dpt;
                let any = this.ragSolid(qx, qy, id);
                for (let d = 0; d < 8 && !any; d++) any = this.ragSolid(qx + RING[d * 2] * rad, qy + RING[d * 2 + 1] * rad, id);
                if (!any) break;
              }
              for (const [pt, wgt] of [[a, 1 - t], [c2, t]]) {
                if (!wgt) continue;
                P[pt * 2] += ux * dpt * wgt; P[pt * 2 + 1] += uy * dpt * wgt;
                cn[pt * 2] += ux * wgt; cn[pt * 2 + 1] += uy * wgt; cHit[pt] = 1;
              }
            }
          }
        }
        // the new speed; where a point touched something it neither sinks in nor bounces off, and it
        // rubs off some of its sliding
        for (let q = 0; q < 9; q++) {
          const X = q * 2, Y = X + 1;
          let vx = P[X] - X0[X], vy = P[Y] - X0[Y];
          if (cHit[q]) {
            const nl = Math.hypot(cn[X], cn[Y]) || 1, ux = cn[X] / nl, uy = cn[Y] / nl;
            const vt = -vx * uy + vy * ux;
            vx = -uy * vt * 0.6; vy = ux * vt * 0.6;
          }
          Q[X] = P[X] - vx; Q[Y] = P[Y] - vy;
        }
      }
      let mv = 0, far = 0;
      for (let q = 0; q < 18; q++) { mv = Math.max(mv, Math.abs(P[q] - Q[q])); far = Math.max(far, Math.abs(P[q] - r.L[q])); }
      r.age = (r.age || 0) + HEAT_DT;
      r.still = mv < 0.03 ? r.still + HEAT_DT : 0;
      // at rest once still for half a second; after a few seconds small creeping counts as still
      if (r.still > 0.5 || (r.age > 3 && mv < 0.15) || r.age > 6) r.sleep = 1;
      if (far > 0.4 || r.sleep) this.ragStamp(k);
    }
    ragDist(P, a, b, L) {
      const dx = P[b * 2] - P[a * 2], dy = P[b * 2 + 1] - P[a * 2 + 1], d = Math.hypot(dx, dy) || 1e-6, f = (d - L) / d * 0.5;
      P[a * 2] += dx * f; P[a * 2 + 1] += dy * f; P[b * 2] -= dx * f; P[b * 2 + 1] -= dy * f;
    }
    ragLimit(P, pe, jt) {
      const [pa, pb, ca, cb, lo, hi, neutral, key] = jt, sg = pe.sgn[key];
      const a1 = Math.atan2(P[pb * 2 + 1] - P[pa * 2 + 1], P[pb * 2] - P[pa * 2]);
      const a2 = Math.atan2(P[cb * 2 + 1] - P[ca * 2 + 1], P[cb * 2] - P[ca * 2]);
      let rel = a2 - a1 - neutral; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      const fl = rel * sg;
      if (fl >= lo && fl <= hi) return;
      // back to the nearer limit going round the circle (a joint folded past 180 degrees must not flip
      // the long way), a little per pass
      const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x)), dl = wrap(lo - fl), dh = wrap(hi - fl);
      const want = Math.abs(dl) < Math.abs(dh) ? dl : dh;
      // both sides of the joint turn by half (about the joint), so the body as a whole is not pushed round
      const da = Math.max(-0.1, Math.min(0.1, want * 0.3)) * sg;
      const ox = P[ca * 2], oy = P[ca * 2 + 1];
      const turn = (q, a) => { const c = Math.cos(a), s = Math.sin(a), vx = P[q * 2] - ox, vy = P[q * 2 + 1] - oy; P[q * 2] = ox + vx * c - vy * s; P[q * 2 + 1] = oy + vx * s + vy * c; };
      const far = pa === ca ? pb : pb === ca ? pa : -1; // the parent's other end, when the joint is on the parent
      const pts = far >= 0 ? [ca, cb, far] : [ca, cb], before = pts.map((q) => [P[q * 2], P[q * 2 + 1]]);
      if (far >= 0) { turn(cb, da / 2); turn(far, -da / 2); } else turn(cb, da);
      // internal forces cannot move the body: take the net shift back off the points involved
      let mx = 0, my = 0;
      pts.forEach((q, j) => { mx += P[q * 2] - before[j][0]; my += P[q * 2 + 1] - before[j][1]; });
      mx /= pts.length; my /= pts.length;
      for (const q of pts) { P[q * 2] -= mx; P[q * 2 + 1] -= my; }
    }
    // move the body's cells to where its segments are now
    ragStamp(k) {
      const s = this.s, r = s.bodies[k].rag, st = this.rag[k], pe = this.people[k], id = k + 1;
      if (!st) return;
      if (!st.maps) this.ragMaps(st);
      const { mat, hp, flag, ph, heat, T, mf, pid, seg, tag, Tbase } = this;
      // 1. read back what happened to the cells since the last move, then clear them
      for (let e = 0; e < st.n; e++) {
        const i = st.w[e];
        if (i < 0) continue;
        if (pid[i] === id && mat[i] && !LIQ[mat[i]]) { st.mat[e] = mat[i]; st.hp[e] = hp[i]; st.flag[e] = flag[i]; st.ph[e] = ph[i]; st.heat[e] = heat[i]; st.T[e] = T[i]; st.mf[e] = mf[i]; }
        else { st.mat[e] = 0; st.w[e] = -1; continue; }
        mat[i] = 0; hp[i] = 0; flag[i] = 0; ph[i] = 0; heat[i] = 0; T[i] = Tbase[i]; mf[i] = 0; pid[i] = 0; seg[i] = 0; tag[i] = 0;
        st.w[e] = -1;
      }
      for (const i of st.alias) if (pid[i] === id) { mat[i] = 0; hp[i] = 0; flag[i] = 0; ph[i] = 0; heat[i] = 0; T[i] = Tbase[i]; mf[i] = 0; pid[i] = 0; seg[i] = 0; tag[i] = 0; }
      st.alias = [];
      // 2. draw each segment at its new place (inverse mapping, so rotation leaves no holes)
      const P = r.P, bb = [W, H, -1, -1];
      for (const sg of RAG_ORDER) {
        const M = st.maps[sg];
        if (!M || !M.a) continue;
        const [a, c] = RAG_SEG[sg], S = st.segs[sg];
        const th = Math.atan2(P[c * 2 + 1] - P[a * 2 + 1], P[c * 2] - P[a * 2]) - S.th, cos = Math.cos(th), sin = Math.sin(th);
        const ox = P[a * 2], oy = P[a * 2 + 1], fx = Math.round(S.ox) - S.ox, fy = Math.round(S.oy) - S.oy;
        // world box of the segment
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (const [lx, ly] of [[M.x0, M.y0], [M.x1, M.y0], [M.x0, M.y1], [M.x1, M.y1]]) {
          const u = lx + fx, v = ly + fy, wx = ox + u * cos - v * sin, wy = oy + u * sin + v * cos;
          x0 = Math.min(x0, wx); y0 = Math.min(y0, wy); x1 = Math.max(x1, wx); y1 = Math.max(y1, wy);
        }
        x0 = Math.max(0, Math.floor(x0) - 1); y0 = Math.max(0, Math.floor(y0) - 1); x1 = Math.min(W - 1, Math.ceil(x1) + 1); y1 = Math.min(H - 1, Math.ceil(y1) + 1);
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const dx = x - ox, dy = y - oy;
            const lx = Math.round(dx * cos + dy * sin - fx), ly = Math.round(-dx * sin + dy * cos - fy);
            if (lx < M.x0 || lx > M.x1 || ly < M.y0 || ly > M.y1) continue;
            const e = M.a[(ly - M.y0) * M.w + (lx - M.x0)];
            if (e < 0 || !st.mat[e]) continue;
            const i = y * W + x, m = mat[i];
            if (m && (pid[i] === id || !(LIQ[m] || (ph[i] & 8)))) continue; // taken this pass, or something solid is there
            mat[i] = st.mat[e]; hp[i] = st.hp[e]; flag[i] = st.flag[e]; ph[i] = st.ph[e]; heat[i] = st.heat[e]; T[i] = st.T[e]; mf[i] = st.mf[e];
            pid[i] = id; seg[i] = sg + 1; tag[i] = st.tag; this.fid[i] = 0;
            if (T[i] - Tbase[i] > 0.5 || T[i] - Tbase[i] < -0.5) this.touch(x, y);
            if (st.w[e] < 0) st.w[e] = i; else st.alias.push(i);
            if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y;
          }
        }
      }
      if (bb[2] >= 0) {
        // keep the scan box over the body and the blood near it
        pe.bb = [Math.max(0, bb[0] - 3), Math.max(0, bb[1] - 3), Math.min(W - 1, bb[2] + 3), Math.min(H - 1, bb[3] + 3)];
        this.wake(bb[0], bb[1]); this.wake(bb[2], bb[3]);
      }
      r.L = P.slice();
    }

    // ------------------------------------------------------------------ snapshots
    snapshot() {
      const s = this.s, n = this.np;
      const snap = {
        frame: s.frame, s: JSON.stringify(s), np: n,
        P: [this.px.slice(0, n), this.py.slice(0, n), this.vx.slice(0, n), this.vy.slice(0, n), this.life.slice(0, n), this.bud.slice(0, n), this.kind.slice(0, n), this.pm.slice(0, n)],
      };
      // cell state: the first snapshot keeps it all, later ones only the cells that differ from it
      // (temperature and melt fraction are compared with their starting values)
      const A = this.cellArrays(), TT = this.T, Tb = this.Tbase, MF = this.mf;
      if (!this.base) { this.base = A.map((a) => a.slice()); }
      const q = this.q, b = this.base, [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9] = A, [b0, b1, b2, b3, b4, b5, b6, b7, b8, b9] = b;
      let c = 0;
      for (let i = 0; i < N; i++) if (TT[i] !== Tb[i] || MF[i] !== 0 || a0[i] !== b0[i] || a1[i] !== b1[i] || a2[i] !== b2[i] || a3[i] !== b3[i] || a4[i] !== b4[i] || a5[i] !== b5[i] || a6[i] !== b6[i] || a7[i] !== b7[i] || a8[i] !== b8[i] || a9[i] !== b9[i]) q[c++] = i;
      const idx = q.slice(0, c);
      snap.idx = idx;
      snap.vals = A.concat([TT, MF]).map((a) => { const v = new a.constructor(c); for (let k = 0; k < c; k++) v[k] = a[idx[k]]; return v; });
      snap.bytes = c * 22 + snap.s.length * 2 + n * 30 + 200;
      // limp bodies keep their cells in a store of their own
      snap.rag = (this.rag || []).map((st) => st && this.ragClone(st));
      for (const st of snap.rag) if (st) snap.bytes += st.n * 25;
      this.snaps.push(snap);
      // keep at most 70 snapshots and about 160 MB of them: past that, drop every other one and take
      // them half as often (rewinding then re-simulates a little further)
      const tot = () => this.snaps.reduce((a, x) => a + x.bytes, 0);
      while (this.snaps.length > 2 && (this.snaps.length > 70 || tot() > 160e6)) {
        const L = this.snaps.length;
        this.snaps = this.snaps.filter((x, k) => k % 2 === 0 || k === L - 1); this.snapEvery *= 2;
      }
    }
    restore(snap) {
      this.use();
      this.s = JSON.parse(snap.s);
      this.T.set(this.Tbase); this.mf.fill(0);
      const A = this.cellArrays().concat([this.T, this.mf]), idx = snap.idx;
      for (let k = 0; k < A.length; k++) {
        const a = A[k], v = snap.vals[k];
        if (k < 10) a.set(this.base[k]);
        for (let j = 0; j < idx.length; j++) a[idx[j]] = v[j];
      }
      const n = snap.np; this.np = n;
      const P = [this.px, this.py, this.vx, this.vy, this.life, this.bud, this.kind, this.pm];
      for (let k = 0; k < 8; k++) P[k].set(snap.P[k]);
      this.rebuildFalls();
      this.rag = (snap.rag || []).map((st) => st && this.ragClone(st));
    }
    ragClone(st) {
      return { n: st.n, seg: st.seg, lx: st.lx, ly: st.ly, segs: st.segs, tag: st.tag, maps: st.maps, w: st.w.slice(), mat: st.mat.slice(), hp: st.hp.slice(), flag: st.flag.slice(), ph: st.ph.slice(), heat: st.heat.slice(), T: st.T.slice(), mf: st.mf.slice(), alias: st.alias.slice() };
    }
    cellArrays() { return [this.mat, this.hp, this.heat, this.flag, this.ph, this.tag, this.fid, this.orig, this.pid, this.seg]; }
    // Rewind or fast-forward to a frame number (re-simulating from the nearest snapshot)
    seek(frame, speed) {
      if (frame < 0) frame = 0;
      this.use();
      let best = this.snaps[0];
      for (const sn of this.snaps) if (sn.frame <= frame && sn.frame >= best.frame) best = sn;
      if (frame < this.s.frame || best.frame > this.s.frame) {
        const keep = this.snaps;
        this.restore(best);
        this.snaps = keep;
      }
      const saveSnap = this.snapshot; this.snapshot = () => {};
      let guard = 0;
      while (this.s.frame < frame && !this.s.done && guard++ < 200000) this.frame(speed);
      this.snapshot = saveSnap;
    }
    maxFrame() { return Math.max(this.s.frame, ...this.snaps.map((x) => x.frame)); }

    // Summary for the HUD
    summary() {
      const s = this.s;
      return {
        tags: this.tags.map((t, k) => ({ name: t.name, cells: t.cells, hit: s.tags[k].hit, burned: s.tags[k].burned, inj: s.tags[k].inj, ammoW: t.ammoW })),
        events: s.events, cooked: s.cookedOff || 0,
      };
    }
  }
  B.Impact = Impact;
  B.FLAGS = { F_PATH, F_CHAR, F_SPALL, F_CRACK, F_BURN, F_BRUISE, F_MELT, F_BLAST };
  B.LUT = { TE, HARD, SOFT, RHO };
})(window.BAL);
