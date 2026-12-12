// Ballistics Range: data tables (materials, weapons and rounds, targets, planets).
// Everything lives under window.BAL so this page never touches another page's globals.
// Figures are public, approximate values (mass, muzzle velocity, ballistic coefficient,
// published armour penetration at the muzzle); the physics in physics.js scales them.
window.BAL = window.BAL || {};
(function (B) {
  "use strict";

  // ---------------------------------------------------------------------------
  // Materials. te = thickness efficiency against hard/jacketed KE rounds (RHA = 1),
  // ts = against soft/deforming bullets, tj = against shaped-charge jets.
  // blast = overpressure (Pa) that breaks a cell; ign = heat at which it catches fire (0 = never).
  // ---------------------------------------------------------------------------
  const M = [
    // key, name, density, te, ts, tj, blast, ign, colour, flags
    ["air", "Air", 1.2, 0, 0, 0, 0, 0, [0, 0, 0], ""],
    ["rha", "RHA steel", 7850, 1, 1, 1, 6e8, 0, [118, 126, 140], "hard metal"],
    ["hhs", "High-hard steel (AR500)", 7850, 1.2, 1.5, 1, 7e8, 0, [150, 152, 165], "hard metal"],
    ["mild", "Mild steel", 7850, 0.75, 0.9, 0.8, 3e8, 0, [112, 106, 100], "hard metal"],
    ["kc", "Face-hardened steel (Krupp KC)", 7850, 1.1, 1.3, 1, 6e8, 0, [128, 118, 108], "hard metal"],
    ["cast", "Cast iron", 7200, 0.55, 0.8, 0.7, 1.5e8, 0, [88, 88, 94], "hard metal"],
    ["alu", "Aluminium 5083", 2660, 0.33, 0.42, 0.35, 1.5e8, 0, [172, 182, 194], "hard metal"],
    ["ti", "Titanium alloy", 4500, 0.6, 0.75, 0.6, 4e8, 0, [160, 158, 178], "hard metal"],
    ["cer", "Alumina ceramic", 3900, 1.0, 2.0, 1.6, 5e8, 0, [232, 226, 210], "hard brittle"],
    ["b4c", "Boron carbide", 2520, 0.9, 2.2, 1.4, 5e8, 0, [74, 74, 86], "hard brittle"],
    ["du", "Depleted-uranium mesh", 18600, 1.8, 2.0, 1.6, 8e8, 0, [96, 104, 78], "hard metal"],
    ["nera", "NERA (steel/rubber sandwich)", 2800, 0.45, 0.5, 1.5, 3e8, 0, [84, 96, 72], "hard"],
    ["era", "ERA explosive tile", 1600, 0.2, 0.3, 0.2, 2e6, 0, [214, 168, 58], "era"],
    ["kev", "Aramid (Kevlar)", 1440, 0.12, 0.35, 0.1, 3e7, 300, [214, 192, 120], "fabric"],
    ["uhmw", "UHMWPE plate", 970, 0.1, 0.4, 0.12, 3e7, 260, [236, 236, 230], "fabric"],
    ["conc", "Concrete", 2400, 0.2, 0.25, 0.35, 3e6, 0, [152, 150, 142], "brittle"],
    ["rconc", "Reinforced concrete", 2450, 0.23, 0.28, 0.38, 6e6, 0, [140, 140, 134], "brittle"],
    ["brick", "Brick", 1900, 0.15, 0.2, 0.3, 1.2e6, 0, [172, 88, 62], "brittle"],
    ["soil", "Packed soil", 1700, 0.06, 0.035, 0.15, 2e5, 0, [112, 86, 60], "loose"],
    ["sand", "Sand (bagged)", 1600, 0.07, 0.04, 0.15, 3e5, 0, [204, 178, 122], "loose"],
    ["rock", "Granite", 2700, 0.32, 0.35, 0.45, 2e7, 0, [122, 116, 116], "brittle"],
    ["wood", "Wood", 600, 0.035, 0.02, 0.08, 8e5, 120, [152, 106, 62], "flam"],
    ["glass", "Glass", 2500, 0.2, 0.25, 0.3, 7e3, 0, [150, 205, 215], "brittle"],
    ["gel", "Ballistic gelatin (10%)", 1060, 0.012, 0.005, 0.02, 4e5, 0, [234, 196, 146], "soft"],
    ["tissue", "Soft tissue", 1060, 0.012, 0.005, 0.02, 2e5, 0, [196, 84, 86], "soft"],
    ["bone", "Bone", 1900, 0.05, 0.03, 0.06, 2e6, 0, [236, 226, 202], "bone"],
    ["lung", "Lung", 300, 0.004, 0.002, 0.01, 6e4, 0, [222, 142, 152], "soft"],
    ["water", "Water", 1000, 0.03, 0.012, 0.1, 1e9, 0, [40, 92, 164], "soft liquid"],
    ["fuel", "Fuel", 850, 0.03, 0.015, 0.08, 1e6, 90, [126, 104, 40], "flam liquid"],
    ["ammo", "Propellant and shells", 1600, 0.15, 0.2, 0.2, 2e6, 70, [182, 160, 62], "flam ammo"],
    ["engine", "Engine (mixed steel)", 2500, 0.25, 0.35, 0.3, 2e8, 0, [82, 82, 76], "hard"],
    ["elec", "Electronics", 1500, 0.08, 0.1, 0.1, 5e5, 160, [58, 132, 92], "flam"],
    ["foam", "Seat foam and fabric", 60, 0.003, 0.003, 0.005, 3e4, 60, [92, 82, 114], "flam"],
    ["plastic", "Plastic trim", 1200, 0.02, 0.03, 0.05, 2e5, 110, [72, 72, 78], "flam"],
    ["rubble", "Rubble and ejecta", 1500, 0.04, 0.03, 0.1, 1e5, 0, [126, 104, 82], "loose"],
    ["ice", "Ice", 917, 0.05, 0.05, 0.12, 2e6, 0, [200, 230, 245], "brittle"],
    // the human body
    ["skin", "Skin", 1100, 0.02, 0.008, 0.03, 4e5, 0, [214, 160, 128], "soft"],
    ["fat", "Fat", 920, 0.01, 0.004, 0.015, 2e5, 0, [238, 214, 150], "soft"],
    ["muscle", "Muscle", 1060, 0.013, 0.005, 0.02, 2.5e5, 0, [176, 56, 60], "soft"],
    ["brain", "Brain", 1040, 0.01, 0.004, 0.015, 1.2e5, 0, [228, 186, 192], "soft"],
    ["cord", "Spinal cord", 1040, 0.01, 0.004, 0.015, 1.5e5, 0, [250, 238, 216], "soft"],
    ["heart", "Heart", 1060, 0.013, 0.005, 0.02, 2e5, 0, [146, 28, 40], "soft"],
    ["liver", "Liver", 1070, 0.011, 0.004, 0.018, 1.2e5, 0, [118, 40, 36], "soft"],
    ["kidney", "Kidney", 1050, 0.011, 0.004, 0.018, 1.5e5, 0, [140, 52, 58], "soft"],
    ["gut", "Stomach and intestines", 1040, 0.009, 0.004, 0.014, 1e5, 0, [214, 150, 140], "soft"],
    ["vessel", "Major artery", 1060, 0.012, 0.005, 0.02, 2e5, 0, [206, 22, 32], "soft"],
    ["blood", "Blood", 1060, 0.03, 0.012, 0.1, 1e9, 0, [122, 8, 14], "soft liquid"],
  ];
  B.MAT = M.map((r, id) => ({
    id, key: r[0], name: r[1], rho: r[2], te: r[3], ts: r[4], tj: r[5], blast: r[6], ign: r[7], col: r[8],
    hard: /hard/.test(r[9]), brittle: /brittle/.test(r[9]), soft: /soft/.test(r[9]), loose: /loose/.test(r[9]),
    flam: r[7] > 0, ammo: /ammo/.test(r[9]), era: r[9] === "era", metal: /metal/.test(r[9]), liquid: /liquid/.test(r[9]),
  }));
  B.MID = {};
  B.MAT.forEach((m) => (B.MID[m.key] = m.id));

  // ---------------------------------------------------------------------------
  // Weapons and rounds.
  // m kg, d m (flight diameter), v m/s, drag G1 | G7 | S (sphere), bc lb/in^2 (or i form factor),
  // cls: soft | ball | ap | rod | shell | jet | sphere | rock,  pen = mm RHA at the muzzle (0 deg),
  // L = penetrator length (m), rp = penetrator density, he = kg TNT equivalent, fz = pd | delay | prox,
  // jet = shaped-charge penetration (mm RHA), inc = incendiary, yaw = depth in tissue where it tumbles (m),
  // exp = hollow-point expansion, pel/pm/pd/spr = pellets: count, mass, diameter, half-angle (rad),
  // nuke = kilotons, launch = orbit | entry (from space), str = material strength for break-up (Pa).
  // ---------------------------------------------------------------------------
  B.CATS = [
    ["small", "Small arms"], ["rifle", "Rifles and MGs"], ["heavy", "Heavy MGs and cannon"],
    ["tank", "Tank guns"], ["arty", "Artillery and naval"], ["super", "Superguns and lab guns"],
    ["history", "Historic"], ["space", "Orbital and cosmic"],
  ];

  B.WEAPONS = [
    { id: "air", cat: "small", name: "Air rifle (.177)", cal: 4.5, twist: 0.4, rounds: [
      { id: "pellet", n: "Diabolo pellet", m: 0.00053, d: 0.0045, v: 290, drag: "G1", bc: 0.021, cls: "soft", pen: 0.4, L: 0.006, rp: 11340, info: "Lead wadcutter. Stings, dents tin cans." },
      { id: "bb", n: "Steel BB", m: 0.00035, d: 0.0044, v: 150, drag: "S", i: 1, cls: "sphere", pen: 0.3, L: 0.0044, rp: 7850, info: "Copper-plated steel ball. Bounces off almost everything." },
    ] },
    { id: "lr22", cat: "small", name: ".22 LR rifle", cal: 5.6, twist: 0.406, rounds: [
      { id: "lrn", n: "40 gr lead round nose", m: 0.00259, d: 0.0057, v: 370, drag: "G1", bc: 0.125, cls: "soft", pen: 1.2, L: 0.011, rp: 11340 },
      { id: "hp", n: "36 gr hollow point (HV)", m: 0.00233, d: 0.0057, v: 390, drag: "G1", bc: 0.11, cls: "soft", pen: 1, exp: 1.6, L: 0.01, rp: 11340 },
    ] },
    { id: "9mm", cat: "small", name: "9x19 mm pistol", cal: 9, twist: 0.25, rounds: [
      { id: "fmj", n: "124 gr FMJ", m: 0.00803, d: 0.00902, v: 360, drag: "G1", bc: 0.15, cls: "soft", pen: 3, L: 0.0155, rp: 11000, info: "Full metal jacket. Over-penetrates soft targets." },
      { id: "jhp", n: "147 gr JHP", m: 0.00953, d: 0.00902, v: 300, drag: "G1", bc: 0.16, cls: "soft", pen: 2.3, exp: 1.8, L: 0.016, rp: 11000, info: "Hollow point: mushrooms to ~1.7x calibre in tissue." },
      { id: "7n21", n: "7N21 +P+ armour piercing", m: 0.0052, d: 0.00902, v: 460, drag: "G1", bc: 0.12, cls: "ap", pen: 6, L: 0.015, rp: 7850, info: "Russian steel-core pistol AP." },
    ] },
    { id: "45acp", cat: "small", name: ".45 ACP pistol", cal: 11.5, twist: 0.406, rounds: [
      { id: "fmj", n: "230 gr FMJ", m: 0.0149, d: 0.0115, v: 253, drag: "G1", bc: 0.195, cls: "soft", pen: 2.5, L: 0.017, rp: 11000 },
      { id: "jhp", n: "230 gr JHP", m: 0.0149, d: 0.0115, v: 260, drag: "G1", bc: 0.17, cls: "soft", pen: 2.2, exp: 1.7, L: 0.017, rp: 11000 },
    ] },
    { id: "44mag", cat: "small", name: ".44 Magnum revolver", cal: 10.9, twist: 0.508, rounds: [
      { id: "jsp", n: "240 gr JSP", m: 0.0156, d: 0.0109, v: 440, drag: "G1", bc: 0.18, cls: "soft", pen: 5, exp: 1.4, L: 0.018, rp: 11000 },
    ] },
    { id: "500sw", cat: "small", name: ".500 S&W Magnum", cal: 12.7, twist: 0.476, rounds: [
      { id: "fp", n: "350 gr XTP", m: 0.0227, d: 0.0127, v: 600, drag: "G1", bc: 0.16, cls: "soft", pen: 9, exp: 1.5, L: 0.021, rp: 11000, info: "The most powerful production handgun round: ~4 kJ." },
    ] },
    { id: "12ga", cat: "small", name: "12-gauge shotgun", cal: 18.5, twist: 0, rounds: [
      { id: "00b", n: "00 buckshot (9 pellets)", m: 0.0035, d: 0.0084, v: 400, drag: "S", i: 1, cls: "sphere", pen: 1.6, pel: 9, spr: 0.014, L: 0.0084, rp: 11340, info: "Nine 8.4 mm lead balls spreading ~1 inch per yard." },
      { id: "bird", n: "#7.5 birdshot (350 pellets)", m: 0.000083, d: 0.0024, v: 380, drag: "S", i: 1, cls: "sphere", pen: 0.25, pel: 350, spr: 0.022, L: 0.0024, rp: 11340 },
      { id: "slug", n: "1 oz Foster slug", m: 0.0283, d: 0.0185, v: 490, drag: "G1", bc: 0.07, cls: "soft", pen: 4, L: 0.02, rp: 11340, info: "A 28 g lead slug: 3.4 kJ, short range." },
      { id: "flech", n: "Flechettes (20 darts)", m: 0.00045, d: 0.0016, v: 520, drag: "G7", bc: 0.06, cls: "ap", pen: 3, pel: 20, spr: 0.01, L: 0.025, rp: 7850 },
      { id: "dragon", n: "Dragon's breath (magnesium)", m: 0.0003, d: 0.003, v: 350, drag: "S", i: 1.3, cls: "sphere", pen: 0.1, pel: 60, spr: 0.08, inc: 1, L: 0.003, rp: 1740, info: "Burning magnesium pellets: a flamethrower for 30 m." },
      { id: "bean", n: "Bean bag (less lethal)", m: 0.04, d: 0.025, v: 85, drag: "S", i: 1.6, cls: "soft", pen: 0.2, ll: 1, L: 0.02, rp: 1000, info: "Lead-shot sock. Bruises; rarely penetrates." },
    ] },
    { id: "m16", cat: "rifle", name: "5.56x45 NATO (M16A4, 20\")", cal: 5.56, twist: 0.178, rounds: [
      { id: "m193", n: "M193 55 gr ball", m: 0.00356, d: 0.0057, v: 990, drag: "G7", bc: 0.12, cls: "ball", pen: 7, yaw: 0.12, frag: 1, L: 0.019, rp: 11000, info: "Fragments at the cannelure above ~760 m/s: wide wounds at short range." },
      { id: "m855", n: "M855 62 gr (steel tip)", m: 0.00402, d: 0.0057, v: 945, drag: "G7", bc: 0.151, cls: "ball", pen: 8.5, yaw: 0.13, frag: 1, L: 0.023, rp: 9500 },
      { id: "m855a1", n: "M855A1 EPR", m: 0.00402, d: 0.0057, v: 961, drag: "G7", bc: 0.152, cls: "ap", pen: 9.5, yaw: 0.08, frag: 1, L: 0.023, rp: 8500 },
      { id: "m995", n: "M995 tungsten AP", m: 0.0034, d: 0.0057, v: 1013, drag: "G7", bc: 0.14, cls: "ap", pen: 12, L: 0.017, rp: 17500, info: "Tungsten-carbide core: 12 mm of armour at 100 m." },
      { id: "m856", n: "M856 tracer", m: 0.0041, d: 0.0057, v: 875, drag: "G7", bc: 0.14, cls: "ball", pen: 6, tr: 1, yaw: 0.14, L: 0.024, rp: 11000 },
    ] },
    { id: "ak74", cat: "rifle", name: "5.45x39 (AK-74)", cal: 5.45, twist: 0.2, rounds: [
      { id: "7n6", n: "7N6 ball", m: 0.0034, d: 0.0056, v: 880, drag: "G7", bc: 0.168, cls: "ball", pen: 6, yaw: 0.07, L: 0.025, rp: 7850, info: "Hollow air pocket in the nose makes it tumble early." },
      { id: "7n22", n: "7N22 AP", m: 0.0037, d: 0.0056, v: 890, drag: "G7", bc: 0.17, cls: "ap", pen: 10, L: 0.025, rp: 7850 },
    ] },
    { id: "akm", cat: "rifle", name: "7.62x39 (AKM)", cal: 7.62, twist: 0.24, rounds: [
      { id: "m43", n: "M43 ball", m: 0.0079, d: 0.0079, v: 715, drag: "G7", bc: 0.138, cls: "ball", pen: 5, yaw: 0.26, L: 0.027, rp: 9000 },
      { id: "bz", n: "BZ API", m: 0.0077, d: 0.0079, v: 740, drag: "G7", bc: 0.14, cls: "ap", pen: 7, inc: 1, L: 0.027, rp: 7850, info: "Armour-piercing incendiary: a hardened core and an incendiary pellet." },
    ] },
    { id: "m240", cat: "rifle", name: "7.62x51 NATO (M240 / M14)", cal: 7.62, twist: 0.305, rounds: [
      { id: "m80", n: "M80 ball", m: 0.0095, d: 0.00782, v: 840, drag: "G7", bc: 0.2, cls: "ball", pen: 8, yaw: 0.16, frag: 1, L: 0.029, rp: 11000 },
      { id: "m61", n: "M61 AP", m: 0.00975, d: 0.00782, v: 838, drag: "G7", bc: 0.2, cls: "ap", pen: 12, L: 0.029, rp: 7850 },
      { id: "m993", n: "M993 tungsten AP", m: 0.0082, d: 0.00782, v: 910, drag: "G7", bc: 0.19, cls: "ap", pen: 20, L: 0.025, rp: 17500 },
      { id: "m62", n: "M62 tracer", m: 0.0095, d: 0.00782, v: 838, drag: "G7", bc: 0.19, cls: "ball", pen: 7, tr: 1, yaw: 0.16, L: 0.03, rp: 11000 },
    ] },
    { id: "pkm", cat: "rifle", name: "7.62x54R (PKM)", cal: 7.62, twist: 0.24, rounds: [
      { id: "b32", n: "B-32 API", m: 0.0103, d: 0.0079, v: 810, drag: "G7", bc: 0.19, cls: "ap", pen: 12, inc: 1, L: 0.03, rp: 7850 },
      { id: "7n13", n: "7N13 steel-core ball", m: 0.0096, d: 0.0079, v: 830, drag: "G7", bc: 0.2, cls: "ball", pen: 9, yaw: 0.2, L: 0.03, rp: 9000 },
    ] },
    { id: "awm", cat: "rifle", name: ".338 Lapua Magnum (sniper)", cal: 8.6, twist: 0.254, rounds: [
      { id: "scen", n: "250 gr Scenar", m: 0.0162, d: 0.0086, v: 905, drag: "G7", bc: 0.31, cls: "ball", pen: 12, yaw: 0.22, L: 0.04, rp: 11000, info: "Long-range match bullet; still supersonic past 1,400 m." },
      { id: "ap485", n: "AP485 tungsten", m: 0.0162, d: 0.0086, v: 890, drag: "G7", bc: 0.29, cls: "ap", pen: 25, L: 0.04, rp: 17500 },
    ] },
    { id: "m2", cat: "heavy", name: ".50 BMG (M2 / Barrett M82)", cal: 12.7, twist: 0.381, rounds: [
      { id: "m33", n: "M33 ball", m: 0.0429, d: 0.01295, v: 887, drag: "G7", bc: 0.33, cls: "ball", pen: 20, yaw: 0.3, L: 0.058, rp: 9000 },
      { id: "m8", n: "M8 API", m: 0.0404, d: 0.01295, v: 888, drag: "G7", bc: 0.33, cls: "ap", pen: 24, inc: 1, L: 0.058, rp: 7850 },
      { id: "m903", n: "M903 SLAP (tungsten sabot)", m: 0.0235, d: 0.0078, v: 1219, drag: "G7", bc: 0.2, cls: "ap", pen: 34, L: 0.035, rp: 17500, jk: 0, info: "Saboted light armour penetrator: a 7.8 mm tungsten dart at 1.2 km/s." },
      { id: "mk211", n: "Mk 211 Raufoss HEIAP", m: 0.0435, d: 0.01295, v: 915, drag: "G7", bc: 0.33, cls: "ap", pen: 18, he: 0.0014, fz: "delay", dly: 0.00006, inc: 1, L: 0.058, rp: 17500, info: "Tungsten core, RDX and zirconium: bursts into fragments just after passing light armour." },
    ] },
    { id: "kpv", cat: "heavy", name: "14.5x114 (KPV)", cal: 14.5, twist: 0.42, rounds: [
      { id: "b32", n: "B-32 API", m: 0.064, d: 0.0149, v: 1000, drag: "G7", bc: 0.38, cls: "ap", pen: 32, inc: 1, L: 0.06, rp: 7850 },
      { id: "bs41", n: "BS-41 tungsten API", m: 0.0644, d: 0.0149, v: 1000, drag: "G7", bc: 0.38, cls: "ap", pen: 40, inc: 1, L: 0.05, rp: 17500 },
    ] },
    { id: "m61a", cat: "heavy", name: "20 mm M61 Vulcan", cal: 20, twist: 0.6, rounds: [
      { id: "m56", n: "M56 HEI", m: 0.1, d: 0.02, v: 1030, drag: "G7", bc: 0.3, cls: "shell", pen: 6, he: 0.011, fz: "pd", inc: 1, L: 0.07, rp: 7850 },
      { id: "pgu28", n: "PGU-28 SAPHEI", m: 0.102, d: 0.02, v: 1050, drag: "G7", bc: 0.31, cls: "ap", pen: 14, he: 0.011, fz: "delay", dly: 0.00015, inc: 1, L: 0.07, rp: 7850 },
    ] },
    { id: "m242", cat: "heavy", name: "25 mm M242 Bushmaster", cal: 25, twist: 0.7, rounds: [
      { id: "m791", n: "M791 APDS-T", m: 0.093, d: 0.016, v: 1345, drag: "G7", bc: 0.28, cls: "ap", pen: 60, L: 0.06, rp: 17500, tr: 1, jk: 0 },
      { id: "m919", n: "M919 APFSDS-T (DU)", m: 0.096, d: 0.011, v: 1420, drag: "G7", bc: 0.31, cls: "rod", pen: 90, L: 0.12, rp: 18600, tr: 1 },
      { id: "m792", n: "M792 HEI-T", m: 0.185, d: 0.025, v: 1100, drag: "G7", bc: 0.3, cls: "shell", pen: 8, he: 0.032, fz: "pd", inc: 1, L: 0.1, rp: 7850, tr: 1 },
    ] },
    { id: "gau8", cat: "heavy", name: "30 mm GAU-8 Avenger", cal: 30, twist: 0.8, rounds: [
      { id: "pgu14", n: "PGU-14/B API (DU)", m: 0.425, d: 0.03, v: 1013, drag: "G7", bc: 0.4, cls: "ap", pen: 75, inc: 1, L: 0.095, rp: 18600, info: "A depleted-uranium core: 69 mm of armour at 500 m, pyrophoric on impact." },
      { id: "pgu13", n: "PGU-13 HEI", m: 0.36, d: 0.03, v: 1050, drag: "G7", bc: 0.38, cls: "shell", pen: 10, he: 0.058, fz: "pd", inc: 1, L: 0.12, rp: 7850 },
    ] },
    { id: "m203", cat: "heavy", name: "40 mm grenade launcher (M203)", cal: 40, twist: 1.22, rounds: [
      { id: "m433", n: "M433 HEDP", m: 0.23, d: 0.04, v: 76, drag: "G1", bc: 0.06, cls: "shell", pen: 2, jet: 63, he: 0.045, fz: "pd", L: 0.1, rp: 2700, info: "Shaped charge and fragments from a lobbed 40 mm grenade." },
    ] },
    { id: "l7", cat: "tank", name: "105 mm L7 tank gun", cal: 105, twist: 2.0, rounds: [
      { id: "m900", n: "M900 APFSDS (DU)", m: 3.6, d: 0.027, v: 1505, drag: "G7", bc: 1.9, cls: "rod", pen: 480, L: 0.56, rp: 18600, tr: 1 },
      { id: "m456", n: "M456 HEAT", m: 10.25, d: 0.105, v: 1173, drag: "G1", i: 1.1, cls: "jet", pen: 20, jet: 430, he: 1.0, fz: "pd", L: 0.4, rp: 7850 },
      { id: "l35", n: "L35 HESH", m: 11.3, d: 0.105, v: 731, drag: "G1", i: 1.2, cls: "shell", pen: 10, hesh: 1, he: 2.0, fz: "pd", L: 0.4, rp: 7850, info: "Plastic explosive splats on the armour and knocks a scab off the inside face." },
    ] },
    { id: "m256", cat: "tank", name: "120 mm M256 (M1 Abrams)", cal: 120, twist: 0, rounds: [
      { id: "m829a3", n: "M829A3 APFSDS-T (DU)", m: 4.9, d: 0.025, v: 1555, drag: "G7", bc: 3.0, cls: "rod", pen: 800, L: 0.8, rp: 18600, tr: 1, info: "A depleted-uranium dart 800 mm long, 25 mm thick, at 1.55 km/s." },
      { id: "m830a1", n: "M830A1 MPAT (HEAT)", m: 11.4, d: 0.12, v: 1410, drag: "G1", i: 1.0, cls: "jet", pen: 20, jet: 500, he: 1.2, fz: "pd", L: 0.45, rp: 7850 },
      { id: "m1028", n: "M1028 canister (1,100 balls)", m: 0.0175, d: 0.0095, v: 1410, drag: "S", i: 1, cls: "sphere", pen: 9, pel: 1100, spr: 0.03, L: 0.0095, rp: 17500, info: "A giant shotgun shell of 9.5 mm tungsten balls." },
      { id: "m908", n: "M908 HE-OR (obstacle reduction)", m: 11.4, d: 0.12, v: 1410, drag: "G1", i: 1.0, cls: "shell", pen: 60, he: 2.7, fz: "delay", dly: 0.0006, L: 0.45, rp: 7850 },
    ] },
    { id: "2a46", cat: "tank", name: "125 mm 2A46 (T-72 / T-90)", cal: 125, twist: 0, rounds: [
      { id: "3bm42", n: "3BM42 Mango APFSDS", m: 4.85, d: 0.03, v: 1715, drag: "G7", bc: 2.1, cls: "rod", pen: 560, L: 0.57, rp: 17500 },
      { id: "3bk29", n: "3BK29 HEAT", m: 18.4, d: 0.125, v: 905, drag: "G1", i: 1.0, cls: "jet", pen: 20, jet: 750, he: 1.7, fz: "pd", L: 0.6, rp: 7850 },
      { id: "3bk31", n: "3BK31 tandem HEAT", m: 18.4, d: 0.125, v: 915, drag: "G1", i: 1.0, cls: "jet", pen: 20, jet: 800, tandem: 1, he: 1.8, fz: "pd", L: 0.6, rp: 7850, info: "A small precursor charge sets off reactive armour before the main jet arrives." },
      { id: "3of26", n: "3OF26 HE-FRAG", m: 23, d: 0.125, v: 850, drag: "G1", i: 0.95, cls: "shell", pen: 25, he: 3.4, fz: "pd", L: 0.6, rp: 7850 },
    ] },
    { id: "m777", cat: "arty", name: "155 mm howitzer (M777)", cal: 155, twist: 3.1, rounds: [
      { id: "m795", n: "M795 HE", m: 46.7, d: 0.155, v: 827, drag: "G1", i: 0.62, cls: "shell", pen: 30, he: 10.8, fz: "pd", L: 0.85, rp: 7850 },
      { id: "m795p", n: "M795 HE, proximity fuze", m: 46.7, d: 0.155, v: 827, drag: "G1", i: 0.62, cls: "shell", pen: 30, he: 10.8, fz: "prox", hob: 7, L: 0.85, rp: 7850, info: "Bursts ~7 m above the ground to rain fragments downward." },
      { id: "m795d", n: "M795 HE, delay fuze", m: 46.7, d: 0.155, v: 827, drag: "G1", i: 0.62, cls: "shell", pen: 30, he: 10.8, fz: "delay", dly: 0.005, L: 0.85, rp: 7850 },
      { id: "m864", n: "M864 base-bleed HE", m: 46.5, d: 0.155, v: 827, drag: "G1", i: 0.44, cls: "shell", pen: 30, he: 7.5, fz: "pd", L: 0.85, rp: 7850, info: "Base bleed cuts drag by a third: about 30 km of range." },
      { id: "w48", n: "M454 nuclear (W48, 72 t)", m: 58, d: 0.155, v: 760, drag: "G1", i: 0.65, cls: "shell", pen: 30, nuke: 0.072, fz: "pd", L: 0.85, rp: 7850, info: "The smallest US nuclear shell, ~0.07 kt." },
    ] },
    { id: "m110", cat: "arty", name: "203 mm howitzer (M110)", cal: 203, twist: 4, rounds: [
      { id: "m106", n: "M106 HE", m: 92.5, d: 0.203, v: 711, drag: "G1", i: 0.7, cls: "shell", pen: 40, he: 16.6, fz: "pd", L: 0.9, rp: 7850 },
      { id: "w33", n: "M422 nuclear (W33, 10 kt)", m: 110, d: 0.203, v: 600, drag: "G1", i: 0.7, cls: "shell", pen: 40, nuke: 10, fz: "prox", hob: 150, L: 0.9, rp: 7850 },
    ] },
    { id: "iowa", cat: "arty", name: "16\"/50 Mark 7 (Iowa battleship)", cal: 406, twist: 10, rounds: [
      { id: "mk8", n: "Mk 8 AP (1,225 kg)", m: 1225, d: 0.406, v: 762, drag: "G1", i: 0.62, cls: "ap", pen: 830, he: 18.5, fz: "delay", dly: 0.033, L: 1.83, rp: 7850, info: "Armour-piercing 'super-heavy' shell: 32 inches of armour at the muzzle." },
      { id: "mk13", n: "Mk 13 HC (862 kg)", m: 862, d: 0.406, v: 820, drag: "G1", i: 0.66, cls: "shell", pen: 300, he: 70, fz: "pd", L: 1.63, rp: 7850 },
    ] },
    { id: "gustav", cat: "super", name: "800 mm Schwerer Gustav", cal: 800, twist: 30, rounds: [
      { id: "cp", n: "7.1 t concrete-piercing", m: 7100, d: 0.8, v: 720, drag: "G1", i: 0.8, cls: "ap", pen: 1000, he: 250, fz: "delay", dly: 0.05, L: 3.7, rp: 7850, info: "Built to go through 7 m of reinforced concrete before bursting." },
      { id: "he", n: "4.8 t HE", m: 4800, d: 0.8, v: 820, drag: "G1", i: 0.8, cls: "shell", pen: 200, he: 700, fz: "pd", L: 3.2, rp: 7850 },
    ] },
    { id: "paris", cat: "super", name: "Paris Gun (1918)", cal: 211, twist: 4, rounds: [
      { id: "he", n: "106 kg shell", m: 106, d: 0.211, v: 1640, drag: "G1", i: 0.3, cls: "shell", pen: 40, he: 7, fz: "pd", L: 1.0, rp: 7850, info: "Fired at 50 degrees into the stratosphere to hit Paris from 120 km. Try elevation 50." },
    ] },
    { id: "harp", cat: "super", name: "HARP 16\" space gun (Martlet)", cal: 406, twist: 0, rounds: [
      { id: "martlet", n: "Martlet 2 sabot dart", m: 84, d: 0.175, v: 3600, drag: "G7", i: 3.2, cls: "rod", pen: 300, L: 1.9, rp: 2700, info: "Project HARP threw 84 kg darts 180 km high in 1966. Try elevation 85." },
    ] },
    { id: "rail", cat: "super", name: "Electromagnetic railgun (32 MJ)", cal: 90, twist: 0, rounds: [
      { id: "hvp", n: "Hypervelocity slug", m: 10.4, d: 0.09, v: 2500, drag: "G7", i: 0.9, cls: "rod", pen: 320, L: 0.35, rp: 17500, info: "No explosives: 32 MJ of pure speed, Mach 7." },
    ] },
    { id: "lgg", cat: "super", name: "Two-stage light-gas gun (lab)", cal: 9, twist: 0, rounds: [
      { id: "al", n: "9 mm aluminium sphere", m: 0.00103, d: 0.009, v: 7000, drag: "S", i: 1, cls: "sphere", pen: 20, L: 0.009, rp: 2700, info: "How NASA tests space-station shielding against orbital debris." },
      { id: "lexan", n: "Lexan cylinder (orbital debris test)", m: 0.0002, d: 0.005, v: 6800, drag: "S", i: 1, cls: "sphere", pen: 6, L: 0.007, rp: 1200 },
    ] },
    { id: "musket", cat: "history", name: "Brown Bess musket (.75)", cal: 19, twist: 0, rounds: [
      { id: "ball", n: "Lead ball (.69)", m: 0.031, d: 0.0175, v: 450, drag: "S", i: 1, cls: "sphere", pen: 3, L: 0.0175, rp: 11340 },
    ] },
    { id: "nap", cat: "history", name: "12-pounder Napoleon cannon", cal: 117, twist: 0, rounds: [
      { id: "shot", n: "Iron round shot (5.4 kg)", m: 5.4, d: 0.117, v: 439, drag: "S", i: 1, cls: "sphere", pen: 50, L: 0.117, rp: 7200 },
      { id: "canister", n: "Canister (27 iron balls)", m: 0.21, d: 0.037, v: 439, drag: "S", i: 1, cls: "sphere", pen: 6, pel: 27, spr: 0.05, L: 0.037, rp: 7200 },
    ] },
    { id: "orbit", cat: "space", name: "Orbital kinetic bombardment", cal: 300, twist: 0, rounds: [
      { id: "thor", n: "Rod from God (8 t tungsten, 1,000 km orbit)", m: 8300, d: 0.3, v: 0, drag: "G7", i: 0.9, cls: "rod", pen: 9000, L: 6.1, rp: 19300, launch: "orbit", alt: 1000e3, dv: 2400, info: "A 6 m tungsten telephone pole dropped from orbit. No explosive: just ~10 tons of TNT worth of speed." },
      { id: "crowbar", n: "Tungsten rod from GEO (100 kg)", m: 100, d: 0.1, v: 0, drag: "G7", i: 0.9, cls: "rod", pen: 2000, L: 0.7, rp: 19300, launch: "orbit", alt: 35786e3, dv: 2900, info: "Dropped from geostationary orbit: falls for hours, arrives at ~10 km/s." },
      { id: "sat", n: "Dead satellite (2 t, deorbited)", m: 2000, d: 2.0, v: 0, drag: "S", i: 1.2, cls: "rock", pen: 100, L: 2, rp: 400, str: 5e5, launch: "orbit", alt: 400e3, dv: 150, info: "Mostly burns up. Set a steeper burn to see what survives." },
    ] },
    { id: "cosmic", cat: "space", name: "Asteroids and comets", cal: 0, twist: 0, rounds: [
      { id: "chel", n: "Chelyabinsk (19 m, 2013)", m: 1.2e7, d: 19, v: 19000, drag: "S", i: 1, cls: "rock", pen: 0, L: 19, rp: 3300, str: 3e6, launch: "entry", alt: 300e3, ang: 18, info: "Exploded 30 km up with ~500 kt; shattered windows across a city." },
      { id: "tung", n: "Tunguska (60 m stony, 1908)", m: 3.7e8, d: 60, v: 15000, drag: "S", i: 1, cls: "rock", pen: 0, L: 60, rp: 3300, str: 1e7, launch: "entry", alt: 300e3, ang: 40, info: "Airburst over Siberia: 2,000 km2 of forest flattened." },
      { id: "barr", n: "Meteor Crater iron (50 m)", m: 4.6e8, d: 48, v: 12800, drag: "S", i: 1, cls: "rock", pen: 0, L: 48, rp: 7800, str: 5e7, launch: "entry", alt: 300e3, ang: 45, info: "An iron asteroid that made Arizona's 1.2 km crater 50,000 years ago." },
      { id: "apophis", n: "Apophis-sized (370 m)", m: 6.1e10, d: 370, v: 12600, drag: "S", i: 1, cls: "rock", pen: 0, L: 370, rp: 2300, str: 1e7, launch: "entry", alt: 300e3, ang: 45 },
      { id: "chix", n: "Chicxulub (10 km, dinosaur killer)", m: 1.4e15, d: 10000, v: 20000, drag: "S", i: 1, cls: "rock", pen: 0, L: 10000, rp: 2600, str: 1e7, launch: "entry", alt: 300e3, ang: 60, info: "Ended the Cretaceous: ~10^8 megatons." },
      { id: "comet", n: "Comet nucleus (5 km at 60 km/s)", m: 3.3e13, d: 5000, v: 60000, drag: "S", i: 1, cls: "rock", pen: 0, L: 5000, rp: 500, str: 1e4, launch: "entry", alt: 300e3, ang: 45 },
      { id: "theia", n: "Moon-sized protoplanet (Theia)", m: 7.3e22, d: 3474e3, v: 9300, drag: "S", i: 1, cls: "rock", pen: 0, L: 3474e3, rp: 3340, str: 1e8, launch: "entry", alt: 2000e3, ang: 45, info: "The kind of collision that made the Moon." },
    ] },
    { id: "rkv", cat: "space", name: "Relativistic projectiles", cal: 0, twist: 0, rounds: [
      { id: "base", n: "Baseball at 0.9 c", m: 0.145, d: 0.074, v: 0.9 * 299792458, drag: "S", i: 1, cls: "rock", pen: 0, L: 0.074, rp: 680, str: 1e7, launch: "entry", alt: 300e3, ang: 60, info: "Each air molecule it hits fuses. It never reaches the ground." },
      { id: "kg", n: "1 kg slug at 0.5 c", m: 1, d: 0.05, v: 0.5 * 299792458, drag: "S", i: 1, cls: "rock", pen: 0, L: 0.05, rp: 19300, str: 1e9, launch: "entry", alt: 300e3, ang: 90 },
      { id: "rkv", n: "Relativistic kill vehicle (1 t at 0.99 c)", m: 1000, d: 1, v: 0.99 * 299792458, drag: "S", i: 1, cls: "rock", pen: 0, L: 1, rp: 19300, str: 1e9, launch: "entry", alt: 300e3, ang: 90 },
      { id: "ast", n: "1 km asteroid at 0.9 c", m: 1.4e12, d: 1000, v: 0.9 * 299792458, drag: "S", i: 1, cls: "rock", pen: 0, L: 1000, rp: 2600, str: 1e7, launch: "entry", alt: 300e3, ang: 60, info: "Enough energy to boil the oceans several times over." },
      { id: "moonc", n: "The Moon at 0.99 c", m: 7.35e22, d: 3474e3, v: 0.99 * 299792458, drag: "S", i: 1, cls: "rock", pen: 0, L: 3474e3, rp: 3340, str: 1e8, launch: "entry", alt: 3000e3, ang: 90, info: "Unbinds the Earth many million times over." },
    ] },
  ];

  // ---------------------------------------------------------------------------
  // Targets. Layers stack along the inward normal from the strike face: [material, thickness m].
  // Objects are placed in (depth d, lateral l) metres; l is "up" for side targets.
  // kind: side (vertical face), top (roof/buried, hit from above), area (open ground; anywhere counts).
  // ---------------------------------------------------------------------------
  const INF = 1e9;
  const rect = (mat, d0, d1, l0, l1, tag, extra) => Object.assign({ s: "r", mat, d0, d1, l0, l1, tag }, extra || {});
  const circ = (mat, dc, lc, r, tag, extra) => Object.assign({ s: "c", mat, dc, lc, r, tag }, extra || {});
  function rebarRow(d, l0, l1, step, r) { const o = []; for (let l = l0; l <= l1 + 1e-9; l += step) o.push(circ("mild", d, l, r)); return o; }

  // ---------------------------------------------------------------------------
  // A person, as a 2D slice through the body in profile (a little off the midline, so the heart is
  // in it). Built from capsules ("k") and ellipses ("e") in layers: skin, fat, muscle, bone and the
  // organs inside. Every part only fills air (or the same person), so a body never cuts into armour.
  // Each part belongs to a segment of the jointed skeleton used when the body goes limp:
  // 1 head and neck, 2 chest, 3 abdomen and pelvis, 4 upper arm, 5 forearm and hand, 6 thigh, 7 shin and foot.
  //   pid: number of this person within the target (1, 2, ...)
  //   o.at: [d, l] of the hip joint; o.orient: "side" (l is up; d grows away from the shooter) or
  //   "down" (d is down: top-attack targets and open ground); o.face: 1 faces the shooter, -1 away;
  //   o.pose: stand | aim | sit; o.H: height (m); o.vest: "soft" | "plate"; o.helmet
  // ---------------------------------------------------------------------------
  B.human = function (name, pid, o) {
    const k = (o.H || 1.75) / 1.75, face = o.face || 1, pose = o.pose || "stand", down = o.orient === "down";
    const [d0, l0] = o.at;
    // body-local metres (x forward, y up, origin at the hip joint) -> structure (d, l)
    const P = (x, y) => down ? [d0 - y * k, l0 + face * x * k] : [d0 - face * x * k, l0 + y * k];
    const V = (x, y) => down ? [-y, face * x] : [-face * x, y]; // a direction
    const sit = pose === "sit";
    const lean = sit ? -0.06 : pose === "aim" ? 0.12 : 0;
    const cl = Math.cos(lean), sl = Math.sin(lean);
    const T = (x, y) => [x * cl + y * sl, -x * sl + y * cl]; // trunk frame (leans forward by `lean`) -> body
    const tr = (x, y) => T(x, y);
    // joints (body frame)
    const J = {
      hip: [0, 0], waist: tr(-0.03, 0.23), neck: tr(-0.03, 0.55), headC: tr(0.0, 0.70), shoulder: tr(-0.01, 0.50),
      knee: sit ? [0.43, 0.02] : [0.01, -0.42], ankle: sit ? [0.45, -0.40] : [0, -0.84],
    };
    const sh = J.shoulder;
    if (pose === "aim") { J.elbow = [sh[0] + 0.2, sh[1] - 0.2]; J.wrist = [J.elbow[0] + 0.27, J.elbow[1] + 0.06]; }
    else if (sit) { J.elbow = [sh[0] + 0.07, sh[1] - 0.28]; J.wrist = [J.elbow[0] + 0.26, J.elbow[1] - 0.03]; }
    else { J.elbow = [sh[0] + 0.04, sh[1] - 0.29]; J.wrist = [J.elbow[0] + 0.12, J.elbow[1] - 0.22]; }
    const out = [];
    const base = { pid, air: 1, tag: name };
    const cap = (mat, a, b, r, seg) => { const A = P(a[0], a[1]), Bp = P(b[0], b[1]); out.push(Object.assign({ s: "k", mat, d0: A[0], l0: A[1], d1: Bp[0], l1: Bp[1], r: r * k, seg }, base)); };
    // ellipse centred at c (body frame), half-axes r1 along angle a (body frame, from +x), r2 across
    const ell = (mat, c, r1, r2, a, seg) => {
      const C = P(c[0], c[1]), ax = V(Math.cos(a), Math.sin(a));
      out.push(Object.assign({ s: "e", mat, dc: C[0], lc: C[1], ad: ax[0], al: ax[1], ra: r1 * k, rb: r2 * k, seg }, base));
    };
    const add = (p, q) => [p[0] + q[0], p[1] + q[1]];
    // a limb: skin, fat, muscle round a bone
    const limb = (a, b, R, fatT, boneR, seg) => {
      cap("skin", a, b, R, seg); cap("fat", a, b, R - 0.002, seg); cap("muscle", a, b, R - 0.002 - fatT, seg);
      if (boneR) cap("bone", a, b, boneR, seg);
    };
    // trunk ellipse in layers (centre and radii in the trunk frame)
    const trunk = (c, rx, ry, fatT, seg) => {
      const C = tr(c[0], c[1]);
      ell("skin", C, rx, ry, -lean, seg); ell("fat", C, rx - 0.002, ry - 0.002, -lean, seg); ell("muscle", C, rx - 0.002 - fatT, ry - 0.002 - fatT, -lean, seg);
    };
    const tcap = (mat, a, b, r, seg) => cap(mat, tr(a[0], a[1]), tr(b[0], b[1]), r, seg);
    const tell = (mat, c, r1, r2, a, seg) => ell(mat, tr(c[0], c[1]), r1, r2, a - lean, seg);

    // armour shells go first: the body then fills in inside them
    if (o.vest) { tell("kev", [-0.01, 0.38], 0.128, 0.2, 0, 2); tell("kev", [-0.01, 0.12], 0.123, 0.15, 0, 3); }
    if (o.vest === "plate") { tcap("uhmw", [0.136, 0.26], [0.141, 0.5], 0.007, 2); tcap("cer", [0.149, 0.26], [0.154, 0.5], 0.0045, 2); }
    if (o.helmet) { const hc = tr(0, 0.725); ell("kev", hc, 0.118, 0.105, -lean, 1); }
    // leg (one, in profile), then the arm
    const toe = sit ? [0.62, -0.43] : [0.17, -0.88], heel = add(J.ankle, [-0.04, -0.035]);
    limb(J.hip, J.knee, 0.078, 0.008, 0.014, 6); cap("vessel", add(J.hip, [0.035, -0.04]), add(J.knee, [0.0, 0.08]), 0.0045, 6);
    limb(J.knee, J.ankle, 0.052, 0.004, 0.012, 7);
    cap("skin", heel, toe, 0.038, 7); cap("muscle", heel, toe, 0.03, 7); cap("bone", add(heel, [0.02, 0.005]), add(toe, [-0.03, 0.005]), 0.012, 7);
    limb(J.shoulder, J.elbow, 0.046, 0.005, 0.011, 4);
    limb(J.elbow, J.wrist, 0.036, 0.003, 0.009, 5);
    const hand = add(J.wrist, [(J.wrist[0] - J.elbow[0]) * 0.35, (J.wrist[1] - J.elbow[1]) * 0.35]);
    cap("skin", J.wrist, hand, 0.028, 5); cap("muscle", J.wrist, hand, 0.022, 5); cap("bone", J.wrist, hand, 0.007, 5);
    // trunk: pelvis, abdomen, chest
    trunk([-0.03, -0.02], 0.12, 0.1, 0.02, 3);
    trunk([-0.01, 0.12], 0.117, 0.15, 0.018, 3);
    trunk([-0.01, 0.38], 0.12, 0.19, 0.012, 2);
    // abdomen: intestines, bladder, kidney, liver and stomach
    tell("gut", [0.025, 0.06], 0.08, 0.075, 0, 3); tell("gut", [0.05, -0.04], 0.028, 0.028, 0, 3);
    tell("kidney", [-0.055, 0.15], 0.022, 0.045, 0.2, 3);
    tell("liver", [0.02, 0.19], 0.088, 0.052, -0.15, 3); tell("gut", [0.055, 0.19], 0.036, 0.03, 0, 3);
    // chest: lung, heart, aorta, ribs and breastbone
    tell("lung", [0.0, 0.40], 0.078, 0.125, 0, 2);
    tell("heart", [0.035, 0.335], 0.056, 0.066, 0.6, 2);
    tcap("vessel", [-0.048, 0.05], [-0.048, 0.23], 0.011, 3); tcap("vessel", [-0.048, 0.23], [-0.048, 0.41], 0.011, 2); tcap("vessel", [-0.048, 0.41], [0.01, 0.42], 0.011, 2);
    for (let y = 0.27; y < 0.53; y += 0.03) { tell("bone", [0.088, y], 0.006, 0.009, 0, 2); tell("bone", [-0.1, y + 0.01], 0.006, 0.009, 0, 2); }
    tcap("bone", [0.1, 0.28], [0.104, 0.5], 0.007, 2);
    // spine: vertebral bodies, the spinal cord behind them, and the bony arches behind that
    tcap("bone", [-0.075, -0.03], [-0.075, 0.23], 0.02, 3); tcap("bone", [-0.075, 0.23], [-0.075, 0.54], 0.019, 2);
    for (let y = 0.01; y < 0.53; y += 0.034) tell("muscle", [-0.075, y], 0.022, 0.0025, 0, y < 0.23 ? 3 : 2); // discs
    tcap("cord", [-0.101, 0.02], [-0.101, 0.23], 0.006, 3); tcap("cord", [-0.101, 0.23], [-0.101, 0.56], 0.006, 2);
    for (let y = 0.02; y < 0.53; y += 0.034) tell("bone", [-0.118, y], 0.009, 0.013, 0, y < 0.23 ? 3 : 2);
    tcap("bone", [-0.09, -0.07], [-0.08, 0.03], 0.016, 3); tcap("bone", [-0.08, -0.05], [0.04, 0.02], 0.013, 3); // sacrum, pelvic bone
    // neck and head
    tcap("skin", [-0.03, 0.53], [-0.01, 0.66], 0.055, 1); tcap("muscle", [-0.03, 0.53], [-0.01, 0.66], 0.05, 1);
    tcap("bone", [-0.05, 0.54], [-0.04, 0.65], 0.013, 1); tcap("cord", [-0.068, 0.54], [-0.06, 0.66], 0.005, 1);
    tcap("vessel", [0.0, 0.53], [0.02, 0.64], 0.005, 1); // carotid
    const hc = J.headC;
    ell("skin", hc, 0.1, 0.11, -lean, 1);
    tcap("skin", [0.0, 0.62], [0.075, 0.635], 0.028, 1); // jaw and chin
    tcap("skin", [0.1, 0.70], [0.107, 0.675], 0.012, 1); // nose
    ell("bone", hc, 0.094, 0.104, -lean, 1);
    tcap("bone", [0.0, 0.625], [0.07, 0.64], 0.013, 1); // jaw bone
    ell("brain", tr(0, 0.712), 0.086, 0.09, -lean, 1);
    // the person itself: joints for the skeleton, and which way flexing a joint turns it
    const Jd = {}; for (const key in J) Jd[key] = P(J[key][0], J[key][1]);
    const rot = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
    const flex = (v, a) => [V(v[0], v[1]), V(...rot(v, a))];
    out.push({
      s: "p", pid, name, H: (o.H || 1.75), J: Jd, ex: V(1, 0), ey: V(0, 1),
      // [rest direction, direction after flexing] for knee, elbow, hip, shoulder (forward), waist and neck (bend forward)
      flex: { knee: flex([0, -1], -0.3), elbow: flex([0, -1], 0.3), hip: flex([0, -1], 0.3), shoulder: flex([0, -1], 0.3), waist: flex([0, 1], -0.3), neck: flex([0, 1], -0.3) },
    });
    return out;
  };


  B.TCATS = [["soft", "People and soft"], ["struct", "Walls and structures"], ["veh", "Vehicles and ships"], ["fort", "Bunkers"], ["ground", "Ground and planet"]];

  B.TARGETS = [
    { id: "human", cat: "soft", name: "Person standing (no armour)", kind: "side", h: 2.6, w: 0.5, len: 0.4, ground: -1.31, view: 2.8, py: 0.3,
      layers: [["air", 0.4]], objects: B.human("Person", 1, { at: [0.2, -0.38] }),
      info: "A whole body in profile: skin, fat, muscle, bone and organs. Watch the temporary cavity, the bleeding, and whether they go down." },
    { id: "soldier", cat: "soft", name: "Soldier with plate carrier and helmet", kind: "side", h: 2.6, w: 0.5, len: 0.4, ground: -1.31, view: 2.8, py: 0.3,
      layers: [["air", 0.4]], objects: B.human("Soldier", 1, { at: [0.22, -0.38], vest: "plate", helmet: 1 }),
      info: "Ceramic and polyethylene plate over the chest, aramid vest and helmet. The arms, abdomen and legs are open." },
    { id: "gel", cat: "soft", name: "Ballistic gelatin block", kind: "side", h: 0.3, w: 0.3, len: 0.6,
      layers: [["gel", 0.6]], objects: [], info: "FBI-standard 10% gel, 60 cm long. Shows the permanent and temporary cavities." },
    { id: "vest3a", cat: "soft", name: "Torso with soft armour (NIJ IIIA)", kind: "side", h: 0.5, w: 0.4, len: 0.3,
      layers: [["plastic", 0.003], ["kev", 0.008], ["tissue", 0.26], ["kev", 0.008]],
      objects: [rect("bone", 0.013, 0.025, -0.06, 0.06, "Sternum"), rect("heart", 0.05, 0.14, -0.07, 0.04, "Heart"), rect("lung", 0.04, 0.2, 0.05, 0.2, "Lungs"), rect("lung", 0.04, 0.2, -0.22, -0.08, "Lungs"), circ("bone", 0.22, 0, 0.025, "Spine"), rect("bone", 0.255, 0.265, -0.2, 0.2, "Ribs")],
      info: "Aramid vest stops pistol rounds; rifle rounds go straight through." },
    { id: "vest4", cat: "soft", name: "Torso with rifle plate (NIJ IV)", kind: "side", h: 0.5, w: 0.4, len: 0.33,
      layers: [["cer", 0.009], ["uhmw", 0.014], ["kev", 0.008], ["tissue", 0.26], ["kev", 0.008]],
      objects: [rect("bone", 0.036, 0.048, -0.06, 0.06, "Sternum"), rect("heart", 0.07, 0.16, -0.07, 0.04, "Heart"), rect("lung", 0.06, 0.22, 0.05, 0.2, "Lungs"), rect("lung", 0.06, 0.22, -0.22, -0.08, "Lungs"), circ("bone", 0.25, 0, 0.025, "Spine")],
      info: "Alumina strike face on polyethylene backing: rated for one .30-06 AP hit." },
    { id: "ply", cat: "struct", name: "Plywood sheet (19 mm)", kind: "side", h: 1.2, w: 1.2, len: 0.02, layers: [["wood", 0.019]], objects: [] },
    { id: "cardoor", cat: "veh", name: "Car door with occupant", kind: "side", h: 1.0, w: 1.2, len: 1.6, ground: -0.8,
      layers: [["mild", 0.0008], ["air", 0.1], ["plastic", 0.004], ["air", 0.08], ["foam", 0.14], ["air", 1.05], ["mild", 0.0008]],
      objects: [rect("glass", 0.1, 0.105, 0.35, 0.8, "Window"), ...B.human("Occupant", 1, { at: [0.48, -0.2], pose: "sit", face: -1 })],
      info: "Movie myth: car doors are cover. They are 0.8 mm of sheet steel." },
    { id: "engine", cat: "veh", name: "Car engine block", kind: "side", h: 0.6, w: 0.8, len: 0.5, ground: -0.8,
      layers: [["mild", 0.001], ["air", 0.12], ["cast", 0.11], ["air", 0.22], ["cast", 0.03], ["air", 0.1]],
      objects: [rect("engine", 0.24, 0.45, -0.1, 0.1, "Engine")], info: "Cast iron and steel: actual cover." },
    { id: "brick", cat: "struct", name: "Double brick wall (230 mm)", kind: "side", h: 2.4, w: 3, len: 0.23, ground: -1.2, layers: [["brick", 0.23]], objects: [] },
    { id: "cinder", cat: "struct", name: "Hollow cinder block wall", kind: "side", h: 2.4, w: 3, len: 0.19, ground: -1.2, layers: [["conc", 0.032], ["air", 0.126], ["conc", 0.032]], objects: [] },
    { id: "sandbag", cat: "fort", name: "Sandbag wall with soldier behind", kind: "side", h: 1.2, w: 3, len: 1.4, ground: -0.6,
      layers: [["sand", 0.35], ["air", 0.02], ["sand", 0.35], ["air", 0.7]],
      objects: B.human("Soldier", 1, { at: [1.08, 0.32], pose: "aim", vest: "soft", helmet: 1 }) },
    { id: "plate", cat: "struct", name: "Steel plate (set thickness and alloy)", kind: "side", h: 1, w: 1, len: 0.05, plate: true,
      layers: [["rha", 0.025]], objects: [], info: "One plate: pick the alloy and thickness under Target." },
    { id: "rcwall", cat: "struct", name: "Reinforced concrete wall (300 mm)", kind: "side", h: 3, w: 4, len: 0.3, ground: -1.5,
      layers: [["rconc", 0.3]], objects: [...rebarRow(0.05, -0.6, 0.6, 0.15, 0.008), ...rebarRow(0.25, -0.6, 0.6, 0.15, 0.008)] },
    { id: "fieldbunker", cat: "fort", name: "Field bunker (sandbags, logs, earth)", kind: "side", h: 1.8, w: 4, len: 4, ground: -0.9,
      layers: [["sand", 0.6], ["wood", 0.25], ["soil", 0.8], ["air", 2.0], ["soil", 1.5]],
      objects: [rect("ammo", 3.3, 3.6, -0.6, -0.3, "Ammo crate", { ammoW: 20 }), ...B.human("Crew", 1, { at: [2.05, 0.02] }), ...B.human("Crew", 2, { at: [2.9, -0.45], pose: "sit", face: -1 })] },
    { id: "hardbunker", cat: "fort", name: "Hardened command bunker (buried)", kind: "top", h: 0, w: 20, len: 20,
      layers: [["soil", 3], ["rconc", 2], ["air", 3], ["rconc", 1], ["soil", INF]],
      objects: [...rebarRow(3.1, -3, 3, 0.25, 0.016), ...rebarRow(4.9, -3, 3, 0.25, 0.016), rect("elec", 7.0, 8.0, -0.6, 0.4, "Command post"), ...B.human("Staff", 1, { at: [7.08, -1.3], orient: "down" }), ...B.human("Staff", 2, { at: [7.08, 1.0], orient: "down", face: -1 })],
      info: "3 m of earth over 2 m of reinforced concrete. Hit from above with a delay fuze." },
    { id: "apc", cat: "veh", name: "Tracked APC side (M113-type)", kind: "side", h: 1.8, w: 4.8, len: 2.7, ground: -1.3, era: true,
      layers: [["alu", 0.038], ["air", 2.4], ["alu", 0.038]],
      objects: [rect("fuel", 2.0, 2.35, -0.8, -0.2, "Fuel tank"), rect("ammo", 1.0, 1.3, -0.85, -0.55, "Ammo", { ammoW: 5 }), ...B.human("Troops", 1, { at: [0.6, -0.45], pose: "sit", face: -1 }), ...B.human("Troops", 2, { at: [1.6, -0.45], pose: "sit", face: -1 })],
      info: "38 mm of aluminium: stops rifle fire, not much more." },
    { id: "ifv", cat: "veh", name: "IFV side with spaced appliqué", kind: "side", h: 2.0, w: 6.5, len: 3.2, ground: -1.4, era: true,
      layers: [["rha", 0.012], ["air", 0.12], ["alu", 0.03], ["rha", 0.012], ["air", 2.6], ["alu", 0.03]],
      objects: [rect("ammo", 2.2, 2.6, -0.7, -0.3, "25 mm ammo", { ammoW: 15 }), rect("elec", 1.1, 1.4, 0.4, 0.7, "Turret electronics"), ...B.human("Crew", 1, { at: [0.8, -0.35], pose: "sit", face: -1 }), ...B.human("Troops", 2, { at: [1.8, -0.35], pose: "sit", face: -1 })] },
    { id: "mbtfront", cat: "veh", name: "Tank turret front (composite)", kind: "side", h: 0.8, w: 2.4, len: 4.2, ground: -1.6, era: true,
      layers: [["rha", 0.08], ["cer", 0.2], ["du", 0.05], ["nera", 0.35], ["rha", 0.1], ["air", 1.6], ["rha", 0.02], ["air", 1.1], ["rha", 0.04]],
      objects: [rect("rha", 0.8, 2.3, -0.12, 0.12, "Main gun breech"), rect("elec", 0.85, 1.15, 0.35, 0.7, "Fire control"), ...B.human("Gunner", 1, { at: [1.45, -0.1], pose: "sit", face: -1 }), ...B.human("Loader", 2, { at: [2.1, -0.4], pose: "sit", face: -1 }), rect("ammo", 2.85, 3.85, -0.5, 0.4, "Ammo (bustle, blast door)", { ammoW: 80, vent: 1 })],
      info: "~0.8 m of steel, ceramic, DU and rubber sandwich: ~700 mm vs darts, ~1,100 mm vs HEAT." },
    { id: "mbtside", cat: "veh", name: "Tank hull side (autoloader carousel)", kind: "side", h: 0.9, w: 6.5, len: 3.4, ground: -0.68, era: true,
      layers: [["rha", 0.01], ["air", 0.45], ["rha", 0.08], ["air", 2.75], ["rha", 0.08]],
      objects: [circ("rha", 0.25, -0.35, 0.33, "Road wheel"), rect("ammo", 0.9, 2.6, -0.45, -0.25, "Ammo carousel", { ammoW: 160 }), rect("fuel", 0.65, 0.9, -0.2, 0.35, "Fuel cell"), rect("engine", 2.75, 3.2, -0.4, 0.3, "Transmission"), ...B.human("Gunner", 1, { at: [1.5, -0.2], pose: "sit", face: -1 })],
      info: "Shells and charges stored in a ring under the crew: famously prone to cook-off." },
    { id: "glacis", cat: "veh", name: "Tank upper glacis (68 deg)", kind: "side", h: 0.6, w: 2.2, len: 3.0, slope: 68, era: true,
      layers: [["rha", 0.06], ["cer", 0.1], ["rha", 0.05], ["air", 1.8], ["rha", 0.03]],
      objects: [rect("fuel", 1.2, 1.6, -0.4, 0.2, "Fuel cell"), ...B.human("Driver", 1, { at: [0.8, -0.28], pose: "sit", face: -1 })],
      info: "Steeply sloped: thin plates with long line-of-sight thickness, and a chance of ricochet." },
    { id: "mbtroof", cat: "veh", name: "Tank roof (top attack)", kind: "top", h: 0, w: 3.6, len: 7,
      layers: [["rha", 0.04], ["air", 1.9], ["rha", 0.03], ["soil", INF]],
      objects: [rect("ammo", 1.5, 1.9, -0.9, 0.9, "Ammo carousel", { ammoW: 160 }), rect("elec", 0.2, 0.5, -0.1, 0.25, "Fire control"), ...B.human("Commander", 1, { at: [1.45, -0.9], pose: "sit", orient: "down" }), ...B.human("Gunner", 2, { at: [1.45, 0.6], pose: "sit", orient: "down", face: -1 })] },
    { id: "belt", cat: "veh", name: "Battleship belt armour", kind: "side", h: 5, w: 120, len: 12, slope: 19,
      layers: [["kc", 0.307], ["mild", 0.022], ["air", 1.6], ["rha", 0.038], ["air", 4.0], ["rha", 0.02], ["air", 6.0]],
      objects: [rect("water", 2.2, 5.9, -3, -0.4, "Torpedo void"), rect("ammo", 6.5, 11.5, -2.5, 0.8, "Main magazine", { ammoW: 20000 }), ...B.human("Crew", 1, { at: [6.35, 1.4] })],
      info: "12.1 in of Krupp-type face-hardened steel inclined 19 degrees, with the magazine behind." },
    { id: "ground", cat: "ground", name: "Open ground (soil over rock)", kind: "area", h: 0, w: 1e7, len: 1e7,
      layers: [["soil", 2.5], ["rock", INF]], objects: [] },
    { id: "rock", cat: "ground", name: "Granite bedrock", kind: "area", h: 0, w: 1e7, len: 1e7, layers: [["rock", INF]], objects: [] },
    { id: "town", cat: "ground", name: "Town (houses on soil)", kind: "area", h: 0, w: 1e7, len: 1e7,
      layers: [["soil", 3], ["rock", INF]],
      objects: (() => { const o = []; for (let k = -6; k <= 6; k++) { const x = k * 14; o.push(rect("brick", -6, 0, x - 4, x - 3.7, "Houses"), rect("brick", -6, 0, x + 3.7, x + 4, "Houses"), rect("wood", -6.3, -6, x - 4.2, x + 4.2, "Houses"), ...B.human("People", k + 7, { at: [-0.92, x], orient: "down", face: k & 1 ? 1 : -1 })); } return o; })(),
      info: "A row of two-storey brick houses, each with someone at home." },
    { id: "ocean", cat: "ground", name: "Ocean (4 km deep)", kind: "area", h: 0, w: 1e7, len: 1e7, layers: [["water", 4000], ["rock", INF]], objects: [] },
    { id: "glacier", cat: "ground", name: "Ice sheet (Antarctica)", kind: "area", h: 0, w: 1e7, len: 1e7, layers: [["ice", 2500], ["rock", INF]], objects: [] },
  ];

  B.ERA_LAYERS = [["rha", 0.008], ["era", 0.012], ["rha", 0.008], ["air", 0.06]];

  // ---------------------------------------------------------------------------
  // Planets. U = gravitational binding energy (J).
  // ---------------------------------------------------------------------------
  B.PLANETS = {
    earth: { name: "Earth", R: 6371e3, GM: 3.986004418e14, mass: 5.972e24, omega: 7.2921159e-5, atm: "us76", gam: 1.4, Mm: 0.0289644, U: 2.49e32, oceans: true },
    moon: { name: "Moon", R: 1737.4e3, GM: 4.9048695e12, mass: 7.342e22, omega: 2.6617e-6, atm: "none", gam: 1.4, Mm: 0.029, U: 1.24e29 },
    mars: { name: "Mars", R: 3389.5e3, GM: 4.282837e13, mass: 6.417e23, omega: 7.088e-5, atm: "exp", rho0: 0.020, H: 11100, T0: 210, lapse: 0.0025, Tmin: 140, gam: 1.29, Mm: 0.04334, U: 4.87e30 },
    venus: { name: "Venus", R: 6051.8e3, GM: 3.24859e14, mass: 4.867e24, omega: -2.99e-7, atm: "exp", rho0: 65, H: 15900, T0: 737, lapse: 0.0078, Tmin: 170, gam: 1.2, Mm: 0.04345, U: 1.7e32 },
    titan: { name: "Titan", R: 2574.7e3, GM: 8.978e12, mass: 1.345e23, omega: 4.56e-6, atm: "exp", rho0: 5.4, H: 21000, T0: 94, lapse: 0.0013, Tmin: 70, gam: 1.4, Mm: 0.0281, U: 2.8e29 },
  };
})(window.BAL);
