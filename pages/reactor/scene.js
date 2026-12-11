// Gigawatt: the 3D plant. Built from primitives, driven every frame by the plant model.
// window.ReactorScene(THREE, addons, container, getSim) -> { update(dt), view(name), set(opt, v), onPick(cb), resize() }
(function () {
  "use strict";
  window.ReactorScene = function (THREE, A, container, getSim) {
    const V3 = THREE.Vector3;
    const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
    const lerp = (a, b, t) => a + (b - a) * t;

    // ---------- renderer, camera, post ----------
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.3, 4000);
    camera.position.set(78, 58, 104);
    const controls = new A.OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 16, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 4;
    controls.maxDistance = 900;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new A.RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.45;
    const composer = new A.EffectComposer(renderer);
    composer.addPass(new A.RenderPass(scene, camera));
    const bloom = new A.UnrealBloomPass(new THREE.Vector2(256, 256), 0.75, 0.55, 0.82);
    composer.addPass(bloom);
    composer.addPass(new A.OutputPass());

    // ---------- sky, light, ground ----------
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { top: { value: new THREE.Color("#0b1530") }, mid: { value: new THREE.Color("#3b4a78") }, hor: { value: new THREE.Color("#f0a36b") }, glow: { value: 1 } },
      vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: `uniform vec3 top, mid, hor; uniform float glow; varying vec3 vP;
        void main(){ float h = vP.y; vec3 c = mix(hor, mid, smoothstep(0.0, 0.25, h)); c = mix(c, top, smoothstep(0.2, 0.8, h));
          float sun = pow(max(dot(normalize(vP), normalize(vec3(-0.6, 0.12, -0.8))), 0.0), 60.0);
          c += vec3(1.0, 0.6, 0.3) * sun * 1.5 * glow; if (h < 0.0) c = mix(hor * 0.5, vec3(0.05,0.06,0.08), smoothstep(0.0, -0.2, h));
          gl_FragColor = vec4(c, 1.0); }`,
    });
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(2500, 32, 16), skyMat));
    scene.fog = new THREE.FogExp2("#4a4c63", 0.0016);
    const hemi = new THREE.HemisphereLight("#9fb3ff", "#3a3226", 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight("#ffc38a", 2.2);
    sun.position.set(-160, 120, -200);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -140, right: 200, top: 140, bottom: -120, near: 10, far: 700 });
    sun.shadow.bias = -0.0004;
    scene.add(sun);
    const fill = new THREE.DirectionalLight("#7f9bff", 0.35);
    fill.position.set(120, 60, 160);
    scene.add(fill);

    function canvasTex(w, h, draw, rep) {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      draw(c.getContext("2d"), w, h);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (rep) t.repeat.set(rep[0], rep[1]);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    }
    const groundTex = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = "#4b4d4a"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const v = 60 + Math.random() * 30; g.fillStyle = `rgba(${v},${v},${v - 4},.25)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      g.strokeStyle = "rgba(20,20,20,.45)"; g.lineWidth = 3;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * w / 4, 0); g.lineTo(i * w / 4, h); g.stroke(); g.beginPath(); g.moveTo(0, i * h / 4); g.lineTo(w, i * h / 4); g.stroke(); }
    }, [60, 60]);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95, metalness: 0 }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
    scene.add(ground);
    const grass = new THREE.Mesh(new THREE.RingGeometry(330, 1200, 64), new THREE.MeshStandardMaterial({ color: "#2f3a26", roughness: 1 }));
    grass.rotation.x = -Math.PI / 2; grass.position.y = 0.05;
    scene.add(grass);

    // ---------- materials ----------
    const M = {
      concrete: new THREE.MeshStandardMaterial({ color: "#bdb9b0", roughness: 0.92, side: THREE.DoubleSide }),
      concreteDark: new THREE.MeshStandardMaterial({ color: "#8d8a83", roughness: 0.95 }),
      steel: new THREE.MeshStandardMaterial({ color: "#8f9ba8", metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide }),
      stainless: new THREE.MeshStandardMaterial({ color: "#c9ced6", metalness: 0.75, roughness: 0.28 }),
      white: new THREE.MeshStandardMaterial({ color: "#e4e0d6", metalness: 0.1, roughness: 0.6 }),
      blue: new THREE.MeshStandardMaterial({ color: "#2f63a3", metalness: 0.4, roughness: 0.45 }),
      green: new THREE.MeshStandardMaterial({ color: "#2e7b6c", metalness: 0.35, roughness: 0.5 }),
      gen: new THREE.MeshStandardMaterial({ color: "#2c5a8a", metalness: 0.4, roughness: 0.45 }),
      dark: new THREE.MeshStandardMaterial({ color: "#2a2d33", metalness: 0.5, roughness: 0.6 }),
      yellow: new THREE.MeshStandardMaterial({ color: "#e5b53a", metalness: 0.3, roughness: 0.5 }),
      floor: new THREE.MeshStandardMaterial({ color: "#7c7f84", roughness: 0.85 }),
      glassWall: new THREE.MeshStandardMaterial({ color: "#9fb4c8", metalness: 0.2, roughness: 0.2, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
      water: new THREE.MeshStandardMaterial({ color: "#2f7fe0", emissive: "#0a3a9a", emissiveIntensity: 0.2, transparent: true, opacity: 0.42, roughness: 0.1, metalness: 0, depthWrite: false }),
      lamp: new THREE.MeshStandardMaterial({ color: "#fff2c4", emissive: "#ffd27a", emissiveIntensity: 3 }),
      red: new THREE.MeshStandardMaterial({ color: "#7a1f1f", emissive: "#ff2a2a", emissiveIntensity: 0 }),
    };
    const pickables = [];
    const reg = (mesh, comp) => { mesh.userData.comp = comp; pickables.push(mesh); return mesh; };
    const add = (mesh, parent = scene, shadow = true) => { if (shadow) { mesh.castShadow = true; mesh.receiveShadow = true; } parent.add(mesh); return mesh; };
    const cyl = (r, h, mat, pos, seg = 32, r2) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r2 ?? r, r, h, seg), mat); m.position.copy(pos); return m; };
    const box = (w, h, d, mat, pos) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.copy(pos); return m; };
    const sph = (r, mat, pos, seg = 24) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, seg / 2), mat); m.position.copy(pos); return m; };
    function tube(points, r, mat, seg = 64) {
      const curve = new THREE.CatmullRomCurve3(points.map((p) => new V3(...p)), false, "catmullrom", 0.2);
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, 14, false), mat);
      m.userData.curve = curve;
      return m;
    }
    // Angles: measured from +z toward +x, like CylinderGeometry's theta.
    const GAP_C = 0.62, GAP = 1.95;
    const TH0 = GAP_C + GAP / 2, THL = Math.PI * 2 - GAP;
    function sector(rIn, rOut, th0, thl, h, mat) {
      const sh = new THREE.Shape();
      const n = 48;
      for (let i = 0; i <= n; i++) { const t = th0 + (thl * i) / n; const x = rOut * Math.sin(t), y = -rOut * Math.cos(t); i ? sh.lineTo(x, y) : sh.moveTo(x, y); }
      for (let i = n; i >= 0; i--) { const t = th0 + (thl * i) / n; sh.lineTo(rIn * Math.sin(t), -rIn * Math.cos(t)); }
      const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 4 });
      g.rotateX(-Math.PI / 2);
      return new THREE.Mesh(g, mat);
    }

    // ---------- shield building and containment vessel ----------
    const cut = new THREE.Group(); scene.add(cut);
    const full = new THREE.Group(); scene.add(full); full.visible = false;
    function shell(group, th0, thl) {
      const sb = add(new THREE.Mesh(new THREE.CylinderGeometry(22.5, 22.5, 56, 64, 1, true, th0, thl), M.concrete), group);
      sb.position.y = 28; reg(sb, "shield");
      const band = add(new THREE.Mesh(new THREE.CylinderGeometry(22.6, 22.6, 3, 64, 1, true, th0, thl), M.dark), group, false);
      band.position.y = 52;
      const roof = add(new THREE.Mesh(new THREE.CylinderGeometry(13, 22.5, 10, 64, 1, true, th0, thl), M.concrete), group);
      roof.position.y = 61; reg(roof, "shield");
      const tank = add(new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 9, 64, 1, true, th0, thl), M.concrete), group);
      tank.position.y = 70.5; reg(tank, "pcs");
      const tankIn = add(new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 12, 48, 1, true, th0, thl), M.concrete), group);
      tankIn.position.y = 72; reg(tankIn, "pcs");
      const cv = add(new THREE.Mesh(new THREE.CylinderGeometry(19.8, 19.8, 44, 64, 1, true, th0, thl), M.steel), group);
      cv.position.y = 26; reg(cv, "containment");
      const dome = add(new THREE.Mesh(new THREE.SphereGeometry(19.8, 64, 24, th0 - Math.PI / 2 + Math.PI, thl, 0, Math.PI / 2), M.steel), group);
      dome.position.y = 48; dome.scale.y = 0.62; reg(dome, "containment");
      // SphereGeometry's phi is measured differently; rotate so its gap lines up with the cylinder's
      dome.rotation.y = 0;
      return { dome, cv };
    }
    const cutShell = shell(cut, TH0, THL);
    const fullShell = shell(full, 0, Math.PI * 2);
    // line the dome gap up with the cylinder gap (sphere phi starts at -x, cylinder theta at +z)
    cutShell.dome.geometry.dispose();
    cutShell.dome.geometry = new THREE.SphereGeometry(19.8, 64, 24, TH0 + Math.PI / 2, THL, 0, Math.PI / 2);
        // PCS water on the dome
    const pcsFilm = new THREE.Mesh(new THREE.SphereGeometry(19.95, 48, 18, TH0 + Math.PI / 2, THL, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#9fd8ff", emissive: "#3aa0ff", emissiveIntensity: 0.3, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    pcsFilm.position.y = 48; pcsFilm.scale.y = 0.63;
    cut.add(pcsFilm);
    const pcsWater = new THREE.Mesh(new THREE.CylinderGeometry(12.6, 12.6, 1, 48, 1, false, TH0, THL), M.water.clone());
    pcsWater.material.opacity = 0.6;
    cut.add(pcsWater);
    // floors (cut away on the open side)
    add(sector(0, 22.4, TH0, THL, 1.2, M.concreteDark), cut).position.y = -1.2;
    add(sector(4.2, 19.6, TH0 + 0.25, THL - 0.5, 0.6, M.floor), cut).position.y = 26;
    add(sector(4.2, 19.6, TH0 + 0.15, THL - 0.3, 0.5, M.floor), cut).position.y = 14;
    add(new THREE.Mesh(new THREE.CylinderGeometry(22.4, 22.4, 1.2, 64), M.concreteDark), full).position.y = -0.6;
    // biological shield around the vessel
    const pit = add(new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 12, 48, 1, true, TH0, THL), M.concrete), cut);
    pit.position.y = 6;
    // polar crane
    const crane = new THREE.Group(); cut.add(crane);
    add(new THREE.Mesh(new THREE.TorusGeometry(18.6, 0.45, 8, 80, THL), M.yellow), crane).rotation.set(Math.PI / 2, 0, -TH0 + Math.PI / 2);
    crane.position.y = 43;
    const bridge = add(box(36, 1.2, 1.4, M.yellow, new V3(0, 0.8, 0)), crane);
    bridge.rotation.y = 1.0;
    add(box(2.4, 1.4, 2.4, M.yellow, new V3(4, 0.2, -2.5)), crane);

    // ---------- reactor vessel and core ----------
    const VY = 3, VH = 12, VR = 2.25;
    const vessel = new THREE.Group(); scene.add(vessel);
    const vMat = M.steel.clone(); vMat.side = THREE.DoubleSide;
    const vShell = add(new THREE.Mesh(new THREE.CylinderGeometry(VR, VR, VH, 48, 1, true, TH0 + 0.4, THL - 0.8), vMat), vessel);
    vShell.position.y = VY + VH / 2; reg(vShell, "vessel");
    const lowerHead = add(new THREE.Mesh(new THREE.SphereGeometry(VR, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), vMat), vessel);
    lowerHead.position.y = VY; reg(lowerHead, "vessel");
    const upperHead = add(new THREE.Mesh(new THREE.SphereGeometry(VR, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2), vMat), vessel);
    upperHead.position.y = VY + VH; upperHead.scale.y = 0.7; reg(upperHead, "vessel");
    // nozzles
    for (const a of [Math.PI / 2, -Math.PI / 2]) add(cyl(0.6, 1.2, M.steel, new V3(Math.sin(a) * 2.6, 11, Math.cos(a) * 2.6)), vessel).rotation.z = Math.PI / 2;
    // CRDMs on the head
    const crdmGeo = new THREE.CylinderGeometry(0.06, 0.06, 4.2, 6);
    const crdms = new THREE.InstancedMesh(crdmGeo, M.dark, 69);
    const mtx = new THREE.Matrix4();
    let ci = 0;
    for (let i = -5; i <= 5 && ci < 69; i++) for (let j = -5; j <= 5 && ci < 69; j++) {
      if (i * i + j * j > 26) continue;
      mtx.makeTranslation(i * 0.26, VY + VH + 2.6, j * 0.26); crdms.setMatrixAt(ci++, mtx);
    }
    crdms.count = ci; vessel.add(crdms);
    const ihp = add(new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 4.8, 32, 1, true), new THREE.MeshStandardMaterial({ color: "#a4adb6", metalness: 0.7, roughness: 0.3, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false })), vessel, false);
    ihp.position.y = VY + VH + 2.6;
    // core: fuel assemblies
    const CORE_B = 4.6, CORE_H = 4.27, PITCH = 0.215;
    const asmPos = [];
    for (let i = -7; i <= 7; i++) for (let j = -7; j <= 7; j++) if ((i * i + j * j) <= 7.3 * 7.3 * 1.0 && !(Math.abs(i) + Math.abs(j) > 11)) asmPos.push([i, j]);
    const fuelMat = new THREE.MeshStandardMaterial({ color: "#3a4048", metalness: 0.6, roughness: 0.4, emissive: "#ffffff", emissiveIntensity: 1 });
    // instance colours drive the glow (emissive), not the diffuse colour
    fuelMat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <color_fragment>", "")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance *= vColor.rgb;\n#endif");
    };
    const fuel =new THREE.InstancedMesh(new THREE.BoxGeometry(PITCH * 0.92, CORE_H, PITCH * 0.92), fuelMat, asmPos.length);
    const fuelCol = new THREE.Color();
    asmPos.forEach(([i, j], k) => { mtx.makeTranslation(i * PITCH, CORE_B + CORE_H / 2, j * PITCH); fuel.setMatrixAt(k, mtx); fuel.setColorAt(k, fuelCol.set("#000000")); });
    reg(fuel, "core");
    vessel.add(fuel);
    const coreBarrel = add(new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 6.5, 40, 1, true, TH0 + 0.5, THL - 1.0), new THREE.MeshStandardMaterial({ color: "#9aa3ad", metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide })), vessel);
    coreBarrel.position.y = CORE_B + 2.6;
    // control rods (three banks)
    const rodGeo = new THREE.CylinderGeometry(0.045, 0.045, 4.6, 6);
    const rodMat = new THREE.MeshStandardMaterial({ color: "#16181c", metalness: 0.7, roughness: 0.35 });
    const banks = { sd: [], ctrl: [], ao: [] };
    asmPos.forEach(([i, j], k) => {
      if ((i + j) % 2 !== 0 || (i % 2) !== 0) return;
      const r = Math.hypot(i, j);
      const b = r > 5 ? "sd" : (Math.abs(i) + Math.abs(j)) % 4 === 0 ? "ctrl" : "ao";
      banks[b].push([i, j]);
    });
    const rodMeshes = {};
    for (const b in banks) {
      const im = new THREE.InstancedMesh(rodGeo, rodMat, banks[b].length);
      vessel.add(im); rodMeshes[b] = im;
    }
    // water inside the vessel
    const vWater = new THREE.Mesh(new THREE.CylinderGeometry(VR - 0.08, VR - 0.08, 1, 40, 1, false, TH0 + 0.4, THL - 0.8), M.water.clone());
    vWater.material.opacity = 0.32;
    vessel.add(vWater);
    const lhWater = new THREE.Mesh(new THREE.SphereGeometry(VR - 0.08, 40, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), vWater.material);
    lhWater.position.y = VY; vessel.add(lhWater);
    const cherenkov = new THREE.PointLight("#4fb6ff", 0, 30, 2);
    cherenkov.position.set(0, CORE_B + 2, 0); vessel.add(cherenkov);
    // corium
    const coriumMat = new THREE.MeshStandardMaterial({ color: "#3b1a0a", emissive: "#ff6a1a", emissiveIntensity: 3, roughness: 0.6 });
    const corium = new THREE.Mesh(new THREE.SphereGeometry(VR - 0.15, 40, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), coriumMat);
    corium.position.y = VY; corium.visible = false; vessel.add(corium);
    const floorCorium = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.5, 40), coriumMat);
    floorCorium.position.y = -0.2; floorCorium.visible = false; scene.add(floorCorium);
    const coriumLight = new THREE.PointLight("#ff6a1a", 0, 40, 2); coriumLight.position.set(0, 3, 0); scene.add(coriumLight);
    const cavityWater = new THREE.Mesh(new THREE.CylinderGeometry(4.1, 4.1, 1, 40, 1, false, TH0, THL), M.water.clone());
    cavityWater.visible = false; scene.add(cavityWater);

    // ---------- primary loops ----------
    // loop 0 on +x (with the PRHR), loop 1 on -x (with the pressurizer)
    const SGX = 9.2, SGB = 9;
    const sgs = [], pumps = [], hotLegs = [], coldLegs = [];
    const pipeMat = () => new THREE.MeshStandardMaterial({ color: "#c9ced6", metalness: 0.7, roughness: 0.3, emissive: "#000000" });
    for (let L = 0; L < 2; L++) {
      const sx = L === 0 ? 1 : -1;
      const g = new THREE.Group(); g.position.set(sx * SGX, 0, 0); scene.add(g);
      const mat = M.white.clone();
      const parts = [
        add(new THREE.Mesh(new THREE.SphereGeometry(2.15, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), mat), g),
        add(cyl(2.15, 12, mat, new V3(0, SGB + 6, 0)), g),
        add(cyl(2.15, 2.2, mat, new V3(0, SGB + 13.1, 0), 32, 2.95), g),
        add(cyl(2.95, 8, mat, new V3(0, SGB + 18.2, 0)), g),
      ];
      parts[0].position.y = SGB;
      const top = add(new THREE.Mesh(new THREE.SphereGeometry(2.95, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat), g);
      top.position.y = SGB + 22.2; top.scale.y = 0.55;
      parts.push(top);
      parts.forEach((p) => reg(p, "sg" + L));
      // secondary water (x-ray)
      const sw = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 1, 28), M.water.clone());
      sw.material.opacity = 0.55; sw.visible = false; g.add(sw);
      // tube bundle glow (x-ray)
      const bundle = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 9.5, 24, 1, true), new THREE.MeshBasicMaterial({ color: "#ff9a3c", transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      bundle.position.y = SGB + 5; g.add(bundle);
      sgs.push({ g, mat, parts, sw, bundle });
      // canned motor pumps hanging from the channel head
      for (let k = 0; k < 2; k++) {
        const z = k === 0 ? 1.1 : -1.1;
        const p = new THREE.Group(); p.position.set(sx * (SGX - 0.6), SGB - 4.2, z); scene.add(p);
        const body = add(cyl(0.75, 3.2, M.blue, new V3(0, 0, 0)), p);
        add(cyl(0.95, 0.6, M.dark, new V3(0, 1.8, 0)), p);
        reg(body, "rcp" + (L * 2 + k));
        const fan = add(box(1.6, 0.12, 0.25, M.stainless, new V3(0, -1.75, 0)), p, false);
        const warn = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), M.red.clone()); warn.position.y = 2.4; p.add(warn);
        pumps.push({ g: p, fan, warn, body });
        // cold leg from pump discharge to the vessel
        const cl = tube([[sx * (SGX - 1.2), SGB - 4, z], [sx * (SGX - 2.4), SGB - 3.2, z * 1.3], [sx * 6, 10.6, z * 1.5], [sx * 3.6, 11, z * 1.25], [sx * 2.2, 11, z * 1.0]], 0.36, pipeMat());
        add(cl); reg(cl, "coldleg" + L); coldLegs.push({ mesh: cl, loop: L });
      }
      // hot leg: vessel nozzle up into the channel head
      const hl = tube([[sx * 2.3, 11, 0], [sx * 4.5, 11, 0], [sx * 6.6, 10.6, 0], [sx * (SGX - 0.4), SGB - 0.6, 0]], 0.5, pipeMat());
      add(hl); reg(hl, "hotleg" + L); hotLegs.push({ mesh: hl, loop: L });
    }
    // pressurizer (on loop 1's hot leg)
    const PZ = new V3(-3.5, 0, -9.5);
    const pzrMat = M.white.clone();
    const pzr = new THREE.Group(); pzr.position.copy(PZ); scene.add(pzr);
    const pzrBody = add(cyl(1.4, 12, pzrMat, new V3(0, 22, 0)), pzr);
    const pzrTop = add(sph(1.4, pzrMat, new V3(0, 28, 0)), pzr);
    const pzrBot = add(sph(1.4, pzrMat, new V3(0, 16, 0)), pzr);
    [pzrBody, pzrTop, pzrBot].forEach((m) => reg(m, "pzr"));
    const pzrWater = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.32, 1, 24), M.water.clone()); pzrWater.visible = false; pzr.add(pzrWater);
    const surge = tube([[PZ.x, 15, PZ.z], [PZ.x - 0.5, 12.5, PZ.z + 3], [-4.6, 11.4, -2.5], [-5.5, 11, 0]], 0.18, pipeMat());
    add(surge); reg(surge, "pzr");
    const heaterGlow = new THREE.PointLight("#ff7a2a", 0, 6, 2); heaterGlow.position.set(PZ.x, 16.2, PZ.z); scene.add(heaterGlow);
    // ADS stages 1-3 valve package on top, and the line to the IRWST spargers
    const adsBox = add(box(2.2, 1.2, 1.4, M.dark, new V3(PZ.x, 30.2, PZ.z)), scene); reg(adsBox, "ads");
    const adsLine = tube([[PZ.x, 30.2, PZ.z], [PZ.x - 2, 31, PZ.z - 2], [-8, 25, -12], [-9, 18, -13]], 0.15, M.stainless);
    add(adsLine); reg(adsLine, "ads");
    const ads4 = [];
    for (const sx of [1, -1]) { const v = add(box(0.9, 0.9, 0.9, M.yellow, new V3(sx * 5.2, 12.1, 0)), scene); reg(v, "ads"); ads4.push(v); }
    // core makeup tanks and accumulators
    const tankWater = (r, h, pos, parent) => { const w = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r * 0.94, 1, 24), M.water.clone()); w.material.opacity = 0.6; w.visible = false; (parent || scene).add(w); return { w, r, h, pos }; };
    const cmts = [], accs = [];
    for (const [k, sx] of [[0, 1], [1, -1]]) {
      const p = new V3(sx * 8.5, 22, -8.5);
      const shellM = M.stainless.clone();
      const c = add(new THREE.Mesh(new THREE.CapsuleGeometry(2.2, 4.4, 8, 24), shellM)); c.position.copy(p); reg(c, "cmt" + k);
      cmts.push({ mesh: c, mat: shellM, water: tankWater(2.2, 8.8, p) });
      const ap = new V3(sx * 12.5, 6.5, 5.5);
      const aMat = M.stainless.clone();
      const a = add(sph(2.6, aMat, ap)); reg(a, "acc" + k);
      accs.push({ mesh: a, mat: aMat, water: tankWater(2.6, 5.2, ap) });
      add(tube([[p.x, p.y - 4.4, p.z], [p.x * 0.6, 14, p.z * 0.4], [sx * 2.6, 9.5, -1.5]], 0.13, M.stainless));
      add(tube([[ap.x, ap.y, ap.z], [sx * 7, 8, 3], [sx * 2.6, 9.5, 1.5]], 0.13, M.stainless));
    }
    // IRWST: a curved tank against the back of the containment wall, with PRHR inside
    const IR0 = Math.PI + 0.35, IRL = Math.PI * 0.85;
    const irShell = add(sector(11.5, 19.4, IR0, IRL, 10, new THREE.MeshStandardMaterial({ color: "#b8c0c8", metalness: 0.6, roughness: 0.35, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })), scene, false);
    irShell.position.y = 15.5; reg(irShell, "irwst");
    const irWater = sector(11.7, 19.2, IR0 + 0.02, IRL - 0.04, 1, M.water.clone());
    irWater.material.opacity = 0.5; irWater.position.y = 15.6; scene.add(irWater);
    const prhrMat = new THREE.MeshStandardMaterial({ color: "#c9ced6", metalness: 0.6, roughness: 0.3, emissive: "#000000" });
    const prhr = new THREE.Group(); scene.add(prhr);
    for (let k = 0; k < 6; k++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(2.2 + k * 0.18, 0.08, 6, 24, Math.PI), prhrMat);
      t.position.set(14.5, 19.5, -6 + k * 0.25); t.rotation.set(0, Math.PI / 2, Math.PI / 2); prhr.add(t); reg(t, "prhr");
    }
    add(tube([[SGX - 2, 11, 0], [12, 16, -3], [14.5, 21.7, -5.5]], 0.15, M.stainless));
    // floor drains / sump
    const sumpWater = new THREE.Mesh(new THREE.CylinderGeometry(19.5, 19.5, 1, 64, 1, false, TH0, THL), M.water.clone());
    sumpWater.material.opacity = 0.45; sumpWater.visible = false; scene.add(sumpWater);
    // containment steam fog
    const fogMat = new THREE.MeshBasicMaterial({ color: "#dfe7ee", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const ctFog = new THREE.Mesh(new THREE.CylinderGeometry(19.4, 19.4, 44, 48, 1, false, TH0, THL), fogMat);
    ctFog.position.y = 24; scene.add(ctFog);
    const ctFogDome = new THREE.Mesh(new THREE.SphereGeometry(19.4, 48, 16, TH0 + Math.PI / 2, THL, 0, Math.PI / 2), fogMat);
    ctFogDome.position.y = 46; ctFogDome.scale.y = 0.6; scene.add(ctFogDome);
    const burnLight = new THREE.PointLight("#ff8a3a", 0, 80, 2); burnLight.position.set(0, 35, 0); scene.add(burnLight);
    const alarmLight = new THREE.PointLight("#ff2020", 0, 60, 2); alarmLight.position.set(0, 30, 0); scene.add(alarmLight);

    // ---------- steam lines, valve house ----------
    const steamLines = [];
    for (const L of [0, 1]) {
      const sx = L === 0 ? 1 : -1;
      const z = L === 0 ? -4 : 5;
      const pts = L === 0 ? [[SGX, 32.6, 0], [SGX + 2, 34, -2], [16, 34, z], [24, 33.5, z], [30, 30, z], [40, 22, z], [52, 14, z * 0.6], [60, 12, z * 0.3]]
        : [[-SGX, 32.6, 0], [-SGX + 1, 34.2, 3], [0, 35, 6], [12, 34.5, z], [24, 33.5, z], [30, 30, z], [40, 22, z], [52, 14, z * 0.6], [60, 12, z * 0.3]];
      const sl = tube(pts, 0.42, pipeMat(), 120);
      add(sl); reg(sl, "steam" + L); steamLines.push(sl);
      const msiv = add(box(1.6, 1.6, 1.6, M.dark, new V3(27, 32.2, z)), scene); reg(msiv, "msiv" + L);
      const stack = add(cyl(0.35, 6, M.stainless, new V3(27, 36.5, z + (L ? 1.8 : -1.8))), scene); reg(stack, "relief" + L);
      steamLines[L].userData.stackTop = new V3(27, 39.6, z + (L ? 1.8 : -1.8));
      steamLines[L].userData.msiv = msiv;
    }
    add(box(10, 14, 18, M.concrete, new V3(28, 25, 0.5))).material = M.concrete;
    reg(scene.children[scene.children.length - 1], "valvehouse");

    // ---------- turbine building ----------
    const TB = new THREE.Group(); TB.position.set(92, 0, 0); scene.add(TB);
    add(box(90, 0.6, 40, M.floor, new V3(0, 8.3, 0)), TB);
    const tbWalls = new THREE.Group(); TB.add(tbWalls);
    add(box(90, 34, 0.5, M.concrete, new V3(0, 17, -20)), tbWalls);
    add(box(0.5, 34, 40, M.concrete, new V3(45, 17, 0)), tbWalls);
    add(box(0.5, 34, 40, M.glassWall, new V3(-45, 17, 0)), tbWalls, false);
    add(box(90, 34, 0.5, M.glassWall, new V3(0, 17, 20)), tbWalls, false);
    for (let x = -45; x <= 45; x += 10) add(box(0.8, 34, 0.8, M.dark, new V3(x, 17, 19.8)), tbWalls);
    for (let x = -45; x <= 45; x += 7.5) add(box(0.6, 1.2, 40, M.dark, new V3(x, 34, 0)), tbWalls);
    // turbine train
    const shaft = new THREE.Group(); shaft.position.set(-28, 12, 0); TB.add(shaft);
    const rotors = [];
    const addCasing = (len, r, mat, x, comp) => {
      const g = new THREE.Group(); g.position.x = x; shaft.add(g);
      const c = add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 36), mat), g); c.rotation.z = Math.PI / 2; reg(c, comp);
      const ring = add(new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, 0.12, 6, 36), M.dark), g, false); ring.rotation.y = Math.PI / 2;
      ring.position.x = len / 2 - 0.3; rotors.push(ring);
      const ring2 = ring.clone(); ring2.position.x = -len / 2 + 0.3; g.add(ring2); rotors.push(ring2);
      return g;
    };
    addCasing(7, 2.3, M.green, 0, "turbine");
    addCasing(9, 4.0, M.green, 11, "turbine");
    addCasing(9, 4.0, M.green, 23, "turbine");
    addCasing(9, 4.0, M.green, 35, "turbine");
    addCasing(13, 2.7, M.gen, 51, "generator");
    const shaftBar = add(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 66, 12), M.stainless), shaft, false); shaftBar.rotation.z = Math.PI / 2; shaftBar.position.x = 28;
    const coupling = []; for (const x of [5, 17, 29, 42]) { const c = add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.8, 0.4), M.yellow), shaft, false); c.position.x = x; coupling.push(c); }
    // condensers and MSRs
    for (const x of [11, 23, 35]) { const c = add(box(9, 7, 10, M.concreteDark, new V3(-28 + x, 4, 0)), TB); reg(c, "condenser"); }
    for (const z of [-11, 11]) { const m = add(new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 26, 24), M.stainless), TB); m.rotation.z = Math.PI / 2; m.position.set(-12, 14, z); reg(m, "msr"); }
    for (const x of [-38, -32]) { const p = add(cyl(1.0, 3, M.blue, new V3(x, 9.8, -12)), TB); p.rotation.z = Math.PI / 2; reg(p, "fwpump"); }
    const tbFire = new THREE.PointLight("#ff6a2a", 0, 70, 2); tbFire.position.set(0, 14, 0); TB.add(tbFire);
    // switchyard and lines
    const yard = new THREE.Group(); yard.position.set(160, 0, 0); scene.add(yard);
    for (const z of [-10, 0, 10]) { const t = add(box(6, 6, 5, M.dark, new V3(-15, 3, z)), yard); reg(t, "transformer"); add(cyl(0.3, 4, M.white, new V3(-15, 8, z + 1.5)), yard); add(cyl(0.3, 4, M.white, new V3(-15, 8, z - 1.5)), yard); }
    const pylonMat = new THREE.MeshStandardMaterial({ color: "#9aa0a8", metalness: 0.7, roughness: 0.4 });
    const pylonPos = [];
    for (let k = 0; k < 6; k++) {
      const p = new THREE.Group(); p.position.set(20 + k * 70, 0, k * 22); yard.add(p);
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.2, 38, 4), pylonMat), p).position.y = 19;
      add(box(16, 0.6, 0.6, pylonMat, new V3(0, 32, 0)), p); add(box(11, 0.6, 0.6, pylonMat, new V3(0, 26, 0)), p);
      pylonPos.push(p.position.clone().add(yard.position));
    }
    const lineMat = new THREE.MeshBasicMaterial({ color: "#2a2f36" });
    const lineGlowMat = new THREE.MeshBasicMaterial({ color: "#7fd0ff", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const powerLines = [];
    for (const dx of [-7, 0, 7]) {
      const pts = [new V3(150, 9, dx * 0.7)];
      for (const p of pylonPos) pts.push(new V3(p.x + dx, 31.5, p.z), new V3(p.x + dx + 35, 24, p.z + 11));
      pts.pop();
      const curve = new THREE.CatmullRomCurve3(pts);
      const l = new THREE.Mesh(new THREE.TubeGeometry(curve, 200, 0.1, 4), lineMat); scene.add(l);
      const lg = new THREE.Mesh(new THREE.TubeGeometry(curve, 200, 0.35, 5), lineGlowMat); scene.add(lg);
      powerLines.push(curve);
    }
    // cooling towers
    const towerPts = [];
    for (let i = 0; i <= 24; i++) { const y = (i / 24) * 150; const r = 44 - 23 * Math.sin((Math.PI * Math.min(y, 115)) / 230) + (y > 115 ? (y - 115) * 0.18 : 0); towerPts.push(new THREE.Vector2(r, y)); }
    const towerGeo = new THREE.LatheGeometry(towerPts, 64);
    const towers = [];
    for (const p of [[-150, -110], [-40, -190]]) {
      const t = add(new THREE.Mesh(towerGeo, new THREE.MeshStandardMaterial({ color: "#c8c4bb", roughness: 0.95, side: THREE.DoubleSide })), scene);
      t.position.set(p[0], 0, p[1]); reg(t, "tower"); towers.push(t);
      for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; add(box(1.2, 8, 1.2, M.concreteDark, new V3(p[0] + Math.cos(a) * 43, 4, p[1] + Math.sin(a) * 43)), scene, false); }
    }
    // auxiliary, annex, diesel buildings
    const aux = add(box(30, 22, 34, M.concrete, new V3(-40, 11, 10))); reg(aux, "aux");
    const annex = add(box(26, 16, 22, M.concrete, new V3(10, 8, 42))); reg(annex, "annex");
    const dgB = new THREE.Group(); dgB.position.set(-22, 0, 56); scene.add(dgB);
    const dgs = [];
    for (const k of [0, 1]) { const b = add(box(10, 7, 14, M.concreteDark, new V3(k * 13, 3.5, 0)), dgB); reg(b, "dg" + k); const st = add(cyl(0.7, 6, M.dark, new V3(k * 13 + 3, 10, -4)), dgB); dgs.push({ top: new V3(-22 + k * 13 + 3, 13.2, 52) }); }
    // site lights
    const lamps = [];
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      const p = new V3(Math.cos(a) * 70 + 20, 0, Math.sin(a) * 70);
      add(cyl(0.2, 12, M.dark, p.clone().setY(6)), scene, false);
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), M.lamp); l.position.copy(p).setY(12.2); scene.add(l); lamps.push(l);
    }

    // ---------- particles ----------
    function makeSystem(N, additive) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), alpha = new Float32Array(N);
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      geo.setAttribute("size", new THREE.BufferAttribute(size, 1));
      geo.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, vertexColors: true,
        uniforms: { scale: { value: 600 } },
        vertexShader: `attribute float size; attribute float alpha; varying float vA; varying vec3 vC; uniform float scale;
          void main(){ vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / max(-mv.z, 0.1); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `varying float vA; varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); a *= a; if (vA * a < 0.003) discard; gl_FragColor = vec4(vC, vA * a); }`,
      });
      const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; scene.add(pts);
      const P = { N, pos, col, size, alpha, vel: new Float32Array(N * 3), age: new Float32Array(N).fill(1e9), life: new Float32Array(N), s0: new Float32Array(N), s1: new Float32Array(N), a0: new Float32Array(N), buoy: new Float32Array(N), drag: new Float32Array(N), next: 0, geo, mat };
      return P;
    }
    const steamP = makeSystem(9000, false);
    const glowP = makeSystem(4000, true);
    const wind = new V3(2.2, 0, 0.9);
    const tmpC = new THREE.Color();
    function emit(P, n, o, dir, spread, speed, life, s0, s1, color, a0, buoy = 0, drag = 0.6) {
      tmpC.set(color);
      for (let k = 0; k < n; k++) {
        const i = P.next; P.next = (P.next + 1) % P.N;
        P.pos[i * 3] = o.x + (Math.random() - 0.5) * spread * 0.3; P.pos[i * 3 + 1] = o.y + (Math.random() - 0.5) * spread * 0.3; P.pos[i * 3 + 2] = o.z + (Math.random() - 0.5) * spread * 0.3;
        const sp = speed * (0.6 + Math.random() * 0.6);
        P.vel[i * 3] = (dir.x + (Math.random() - 0.5) * spread) * sp; P.vel[i * 3 + 1] = (dir.y + (Math.random() - 0.5) * spread) * sp; P.vel[i * 3 + 2] = (dir.z + (Math.random() - 0.5) * spread) * sp;
        P.age[i] = 0; P.life[i] = life * (0.7 + Math.random() * 0.6); P.s0[i] = s0; P.s1[i] = s1; P.a0[i] = a0; P.buoy[i] = buoy; P.drag[i] = drag;
        P.col[i * 3] = tmpC.r; P.col[i * 3 + 1] = tmpC.g; P.col[i * 3 + 2] = tmpC.b;
      }
    }
    function stepParticles(P, dt) {
      for (let i = 0; i < P.N; i++) {
        if (P.age[i] > P.life[i]) { if (P.alpha[i] !== 0) P.alpha[i] = 0; continue; }
        P.age[i] += dt;
        const t = P.age[i] / P.life[i];
        const d = Math.max(0, 1 - P.drag[i] * dt);
        P.vel[i * 3] = P.vel[i * 3] * d + wind.x * P.drag[i] * dt * (P.buoy[i] > 0 ? 1 : 0);
        P.vel[i * 3 + 1] = P.vel[i * 3 + 1] * d + P.buoy[i] * dt;
        P.vel[i * 3 + 2] = P.vel[i * 3 + 2] * d + wind.z * P.drag[i] * dt * (P.buoy[i] > 0 ? 1 : 0);
        P.pos[i * 3] += P.vel[i * 3] * dt; P.pos[i * 3 + 1] += P.vel[i * 3 + 1] * dt; P.pos[i * 3 + 2] += P.vel[i * 3 + 2] * dt;
        if (P.pos[i * 3 + 1] < 0.2) { P.pos[i * 3 + 1] = 0.2; P.vel[i * 3 + 1] *= -0.2; }
        P.size[i] = P.s0[i] + (P.s1[i] - P.s0[i]) * t;
        P.alpha[i] = P.a0[i] * Math.min(1, t * 6) * (1 - t);
      }
      for (const k of ["position", "size", "alpha", "color"]) P.geo.attributes[k].needsUpdate = true;
    }
    const acc = {};
    const rate = (key, perSec, dt) => { acc[key] = (acc[key] || 0) + perSec * dt; const n = Math.floor(acc[key]); acc[key] -= n; return n; };
    // coolant flow tracers (x-ray view)
    const flowPaths = [];
    for (const L of [0, 1]) {
      const hlc = hotLegs[L].mesh.userData.curve;
      const sx = L === 0 ? 1 : -1;
      const sgUp = new THREE.CatmullRomCurve3([new V3(sx * (SGX - 0.4), SGB - 0.6, 0), new V3(sx * (SGX - 0.8), SGB + 4, 0.5), new V3(sx * (SGX - 0.6), SGB + 10, 0.3), new V3(sx * SGX, SGB + 11.2, 0), new V3(sx * (SGX + 0.6), SGB + 10, -0.3), new V3(sx * (SGX + 0.8), SGB + 4, -0.5), new V3(sx * (SGX - 0.6), SGB - 2.5, 1.1)]);
      flowPaths.push({ L, kind: "hot", curve: hlc }, { L, kind: "sg", curve: sgUp });
      for (const c of coldLegs.filter((c) => c.loop === L)) flowPaths.push({ L, kind: "cold", curve: c.mesh.userData.curve });
    }
    const coreUp = new THREE.CatmullRomCurve3([new V3(0, VY - 1.5, 0), new V3(0, CORE_B, 0), new V3(0, CORE_B + CORE_H, 0), new V3(0, 11, 0)]);
    flowPaths.push({ L: -1, kind: "core", curve: coreUp });
    const tracerN = 900;
    const tracer = makeSystem(tracerN, true);
    const tracerState = Array.from({ length: tracerN }, (_, i) => ({ path: i % flowPaths.length, u: Math.random(), off: new V3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.5) }));

    // ---------- labels ----------
    const labelLayer = document.createElement("div");
    labelLayer.className = "r-labels";
    container.appendChild(labelLayer);
    const LABELS = [
      ["Reactor vessel", new V3(0, 19, 0), "vessel"], ["Steam generator 1", new V3(SGX, 36, 0), "sg0"], ["Steam generator 2", new V3(-SGX, 36, 0), "sg1"],
      ["Pressurizer", new V3(PZ.x, 31.8, PZ.z), "pzr"], ["Core makeup tanks", new V3(0, 26, -8.5), "cmt0"], ["IRWST + PRHR", new V3(-6, 27, -17), "irwst"],
      ["Accumulators", new V3(12.5, 10, 5.5), "acc0"], ["Reactor coolant pumps", new V3(SGX, 2.2, 3), "rcp0"], ["PCS water tank", new V3(0, 78, 0), "pcs"],
      ["Turbine-generator", new V3(92, 22, 0), "turbine"], ["Main steam relief", new V3(27, 41, 0), "relief0"], ["Cooling towers", new V3(-150, 160, -110), "tower"],
      ["Switchyard", new V3(145, 16, 0), "transformer"], ["Diesel generators", new V3(-16, 12, 56), "dg0"],
    ];
    const labelEls = LABELS.map(([t, p, comp]) => { const e = document.createElement("button"); e.className = "r-label"; e.textContent = t; e.onclick = () => pickCb && pickCb(comp); labelLayer.appendChild(e); return { e, p }; });

    // ---------- views ----------
    const VIEWS = {
      site: [[150, 110, 210], [30, 10, 0]],
      containment: [[78, 58, 104], [0, 16, 0]],
      core: [[9, 13, 12], [0, 8, 0]],
      loops: [[30, 22, 34], [0, 10, 0]],
      pzr: [[14, 30, 18], [-3, 22, -8]],
      dome: [[60, 110, 70], [0, 55, 0]],
      turbine: [[100, 45, 70], [92, 10, 0]],
      towers: [[-20, 60, 120], [-100, 60, -140]],
    };
    let flyFrom = null, flyT = 1;
    function view(name) {
      const v = VIEWS[name]; if (!v) return;
      flyFrom = { p: camera.position.clone(), t: controls.target.clone(), P: new V3(...v[0]), T: new V3(...v[1]) }; flyT = 0;
    }

    // ---------- options ----------
    const opt = { xray: false, cutaway: true, labels: true, thermal: true, quality: "high" };
    function set(k, v) {
      opt[k] = v;
      if (k === "cutaway") { cut.visible = v; full.visible = !v; }
      if (k === "labels") labelLayer.style.display = v ? "" : "none";
      if (k === "quality") { renderer.setPixelRatio(v === "low" ? 0.75 : Math.min(window.devicePixelRatio, 1.5)); renderer.shadowMap.enabled = v !== "low"; bloom.enabled = v !== "low"; resize(); }
      applyXray();
    }
    function applyXray() {
      const x = opt.xray;
      const see = (mat, o) => { mat.transparent = x; mat.opacity = x ? o : 1; mat.depthWrite = !x; mat.needsUpdate = true; };
      sgs.forEach((s) => see(s.mat, 0.22));
      see(pzrMat, 0.25); see(vMat, 0.3);
      hotLegs.concat(coldLegs).forEach((p) => see(p.mesh.material, 0.3));
      cmts.forEach((c) => see(c.mat, 0.25)); accs.forEach((c) => see(c.mat, 0.25));
      sgs.forEach((s) => (s.sw.visible = x)); pzrWater.visible = x;
      cmts.forEach((c) => (c.water.w.visible = x)); accs.forEach((c) => (c.water.w.visible = x));
      tracer.mat.visible = x;
    }
    applyXray();

    // ---------- picking ----------
    let pickCb = null;
    const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
    let downAt = null;
    renderer.domElement.addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]));
    renderer.domElement.addEventListener("pointerup", (e) => {
      if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const hits = ray.intersectObjects(pickables.filter((m) => m.visible && isShown(m)), false);
      if (hits.length && pickCb) pickCb(hits[0].object.userData.comp);
    });
    function isShown(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }

    // ---------- colour helpers ----------
    const cTmp = new THREE.Color(), cA = new THREE.Color(), cB = new THREE.Color();
    const TSTOPS = [[20, "#3b82f6"], [150, "#22d3ee"], [260, "#a3e635"], [300, "#fbbf24"], [330, "#f97316"], [400, "#ef4444"], [900, "#ff2a6a"]];
    function tempColor(T, out) {
      for (let i = 1; i < TSTOPS.length; i++) if (T <= TSTOPS[i][0] || i === TSTOPS.length - 1) {
        const t = clamp((T - TSTOPS[i - 1][0]) / (TSTOPS[i][0] - TSTOPS[i - 1][0]), 0, 1);
        return out.copy(cA.set(TSTOPS[i - 1][1])).lerp(cB.set(TSTOPS[i][1]), t);
      }
      return out;
    }
    function blackbody(T, out) {
      if (T < 500) return out.setRGB(0, 0, 0);
      const t = clamp((T - 500) / 2000, 0, 1);
      return out.setRGB(1.0 * Math.min(1, t * 3), 0.25 + 0.75 * Math.pow(t, 1.2), Math.pow(t, 2.5)).multiplyScalar(0.4 + t * 6);
    }

    // ---------- per-frame update ----------
    let clock = 0, rotorAng = 0, flash = 0, lastBurn = -1, lastFail = false, lastDestroyed = false, lastBreach = false;
    const debris = [];
    function update(dt) {
      const R = getSim(); if (!R) return;
      const s = R.s, C = R.consts;
      clock += dt;
      // camera fly
      if (flyT < 1 && flyFrom) {
        flyT = Math.min(1, flyT + dt / 1.4);
        const e = flyT < 0.5 ? 2 * flyT * flyT : 1 - Math.pow(-2 * flyT + 2, 2) / 2;
        camera.position.lerpVectors(flyFrom.p, flyFrom.P, e); controls.target.lerpVectors(flyFrom.t, flyFrom.T, e);
      }
      controls.update();
      const P = s.Pth / C.PNOM;
      const gone = s.dmg.coreGone;
      // core glow: Cherenkov under water, incandescence when dry
      const ln = clamp((Math.log10(Math.max(s.n, 1e-10)) + 6) / 6, 0, 1);
      const blue = ln * ln * 1.6 + clamp(s.Pdec / C.PNOM * 20, 0, 0.3);
      const wet = s.cov;
      const melt = s.dmg.melt;
      const ctrPct = s.pct;
      for (let k = 0; k < asmPos.length; k++) {
        const [i, j] = asmPos[k];
        const r = Math.hypot(i, j) / 7.3;
        const local = Math.cos(r * 1.3);
        const Tloc = s.T.core + (ctrPct - s.T.core) * local;
        if (wet > 0.97 && Tloc < 700) fuelCol.setRGB(0.03 * blue * local, 0.24 * blue * local, 0.8 * blue * local);
        else { blackbody(Tloc, fuelCol); fuelCol.r += 0.05 * blue * wet; fuelCol.b += 0.35 * blue * wet; }
        fuel.setColorAt(k, fuelCol);
        const slump = melt > 0 && r < Math.sqrt(melt) * 1.1 ? clamp(1 - (melt * 1.6 - r * 0.6), 0.15, 1) : 1;
        const vis = gone > 0 && r < Math.sqrt(gone) ? 0 : 1;
        mtx.makeScale(1, slump * vis + 1e-3, 1).setPosition(i * PITCH, CORE_B + (CORE_H * slump) / 2, j * PITCH);
        fuel.setMatrixAt(k, mtx);
      }
      fuel.instanceColor.needsUpdate = true; fuel.instanceMatrix.needsUpdate = true;
      cherenkov.intensity = blue * wet * 25 + (1 - wet) * clamp((ctrPct - 700) / 800, 0, 1) * 40;
      cherenkov.color.set(wet > 0.9 ? "#4fb6ff" : "#ff8a3a");
      // rods
      for (const b in banks) {
        const im = rodMeshes[b], pos = s.rods[b] / C.STEPS;
        banks[b].forEach(([i, j], k) => { mtx.makeTranslation(i * PITCH, CORE_B + 0.1 + pos * 4.6 + 2.3, j * PITCH); im.setMatrixAt(k, mtx); });
        im.instanceMatrix.needsUpdate = true;
      }
      // vessel water
      const full = !s.satMode;
      let wl;
      if (full) wl = VY + VH + 1.2;
      else if (s.stratified) wl = s.cov >= 1 ? lerp(VY + VH, CORE_B + CORE_H, clamp((s.alphaInv - 0.3) / 0.3, 0, 1)) : lerp(VY - 1.5, CORE_B + CORE_H, s.cov);
      else wl = VY + VH;
      if (s.dmg.breach) wl = VY - 1.6;
      const wlo = VY;
      vWater.visible = wl > wlo + 0.05;
      vWater.scale.y = Math.max(0.01, wl - wlo); vWater.position.y = (wl + wlo) / 2;
      lhWater.visible = wl > VY - 1.6;
      vWater.material.emissive.setRGB(0.02 + blue * 0.03, 0.08 + blue * 0.2, 0.3 + blue * 0.5);
      vWater.material.emissiveIntensity = 0.3 + blue * 0.4;
      // corium
      corium.visible = s.dmg.relocated && !s.dmg.breach;
      corium.scale.y = clamp(melt, 0.15, 1);
      coriumMat.emissiveIntensity = 2 + Math.sin(clock * 3) * 0.4;
      floorCorium.visible = s.dmg.breach;
      if (s.dmg.breach) { const r = 1.5 + Math.min(6, (s.t - s.dmg.breachT) / 120); floorCorium.scale.set(r, 1, r); floorCorium.position.y = -0.2 - Math.min(3, s.dmg.mcci) ; }
      coriumLight.intensity = (corium.visible || floorCorium.visible) ? 80 : clamp((ctrPct - 900) / 1000, 0, 1) * 40;
      cavityWater.visible = s.cavity.M > 1000;
      { const h = clamp(s.cavity.M / 9e5, 0, 1) * 9; cavityWater.scale.y = Math.max(0.01, h); cavityWater.position.y = h / 2 - 1; }
      // loops: temperatures, pumps
      const showT = opt.thermal;
      for (const L of [0, 1]) {
        const hm = hotLegs[L].mesh.material;
        if (showT) { tempColor(s.T.hl[L], hm.emissive); hm.emissiveIntensity = 0.55; } else hm.emissive.setRGB(0, 0, 0);
        for (const c of coldLegs.filter((c) => c.loop === L)) { const m = c.mesh.material; if (showT) { tempColor(s.T.cl[L], m.emissive); m.emissiveIntensity = 0.55; } else m.emissive.setRGB(0, 0, 0); }
        const g = s.sg[L], sg = sgs[L];
        if (showT) { tempColor(g.T, sg.mat.emissive); sg.mat.emissiveIntensity = 0.12; } else sg.mat.emissive.setRGB(0, 0, 0);
        const lvl = clamp(g.M / 160000, 0, 1) * 21;
        sg.sw.scale.y = Math.max(0.01, lvl); sg.sw.position.y = SGB + lvl / 2;
        sg.bundle.material.opacity = opt.xray ? clamp((s.T.hl[L] - g.T) / 60, 0, 1) * 0.35 : 0;
        const sl = steamLines[L].material;
        if (showT) { tempColor(g.T, sl.emissive); sl.emissiveIntensity = 0.3 * (g.msiv ? 1 : 0.3); } else sl.emissive.setRGB(0, 0, 0);
        steamLines[L].userData.msiv.material = g.msiv ? M.dark : M.red;
      }
      s.pumps.forEach((p, k) => {
        const pm = pumps[k];
        pm.fan.rotation.y += p.w * dt * 40;
        pm.warn.material.emissiveIntensity = p.locked ? 3 + Math.sin(clock * 8) * 2 : (!p.on ? 0.8 : p.wear > 0.3 ? 1.5 * Math.abs(Math.sin(clock * 4)) : 0);
        pm.g.position.x = (k < 2 ? 1 : -1) * (SGX - 0.6) + (p.wear > 0.3 && p.w > 0.3 ? Math.sin(clock * 90) * 0.02 * p.wear : 0);
      });
      // pressurizer
      { const lvl = clamp(s.pzrLevel, 0, 1) * 14.2; pzrWater.scale.y = Math.max(0.01, lvl); pzrWater.position.y = 15.4 + lvl / 2; }
      heaterGlow.intensity = (s.heaterQ / 1.6e6) * 30;
      if (showT) { tempColor(s.Tpz, pzrMat.emissive); pzrMat.emissiveIntensity = 0.12; } else pzrMat.emissive.setRGB(0, 0, 0);
      // tanks
      s.cmt.forEach((c, k) => { const t = cmts[k], f = c.M / C.CMT0; const h = f * 8.8; t.water.w.scale.y = Math.max(0.01, h); t.water.w.position.set(t.water.pos.x, t.water.pos.y - 4.4 + h / 2, t.water.pos.z); t.mat.emissive.set(c.act ? "#1a6a3a" : "#000000"); t.mat.emissiveIntensity = c.act ? 0.6 : 0; });
      s.acc.forEach((a, k) => { const t = accs[k], f = a.M / C.ACC0; const h = Math.max(0.01, f * 5.2); t.water.w.scale.y = h; t.water.w.position.set(t.water.pos.x, t.water.pos.y - 2.6 + h / 2, t.water.pos.z); t.mat.emissive.set(a.W > 0 ? "#1a6a3a" : "#000000"); t.mat.emissiveIntensity = a.W > 0 ? 0.8 : 0; });
      { const h = clamp(s.irwst.M / C.IRWST0, 0, 1.15) * 9.6; irWater.scale.y = Math.max(0.01, h); irWater.material.emissive.set(s.irwst.T > 95 ? "#6a3a1a" : "#0a3a9a"); }
      prhrMat.emissive.copy(s.prhr.Q + (s.prhr.Qs || 0) > 1e6 ? tempColor(s.T.hl[0], cTmp) : cTmp.setRGB(0, 0, 0)); prhrMat.emissiveIntensity = clamp((s.prhr.Q + (s.prhr.Qs || 0)) / 1e8, 0, 1) * 1.5;
      ads4.forEach((v) => (v.material = s.ads[3] > 0 ? M.red : M.yellow));
      { const sm = s.ct.sump + Math.max(0, s.irwst.M - C.IRWST0); const h = clamp(sm / 2.5e6, 0, 1) * 10; sumpWater.visible = s.ct.sump > 2e4; sumpWater.scale.y = Math.max(0.01, h); sumpWater.position.y = h / 2; }
      // PCS
      pcsWater.scale.y = Math.max(0.01, clamp(s.pcs.M / C.PCS0, 0, 1) * 8); pcsWater.position.y = 66.3 + pcsWater.scale.y / 2;
      pcsFilm.material.opacity = s.pcs.W > 0 ? 0.25 + 0.08 * Math.sin(clock * 2) : 0;
      // containment atmosphere
      const steamFrac = clamp((s.ct.stpct - 3) / 40, 0, 1);
      fogMat.opacity = steamFrac * 0.35;
      // hydrogen burns
      if (s.ct.burnT !== lastBurn && s.ct.burnT > 0) { lastBurn = s.ct.burnT; flash = s.ct.bigBurn === 2 ? 3 : 1.6; }
      flash = Math.max(0, flash - dt * 0.8);
      burnLight.intensity = flash * 900 + (s.ct.burning ? 30 + Math.random() * 40 : 0);
      if (flash > 0.5) emit(glowP, rate("burn", 600, dt), new V3((Math.random() - 0.5) * 30, 15 + Math.random() * 30, (Math.random() - 0.5) * 30), new V3(0, 0.5, 0), 2, 6, 1.6, 3, 14, "#ff7a2a", 0.9, 2, 0.5);
      if (s.ct.burning) emit(glowP, rate("ign", 30, dt), new V3((Math.random() - 0.5) * 34, 10 + Math.random() * 35, (Math.random() - 0.5) * 34), new V3(0, 1, 0), 0.5, 1, 0.6, 0.6, 1.5, "#ff9a3a", 0.9, 1, 1);
      // alarm beacon
      const anyBad = s.tripped || s.S || s.atws;
      alarmLight.intensity = anyBad ? (Math.sin(clock * 6) > 0 ? 40 : 0) : 0;
      // site lights and blackout
      const power = s.acSafe || s.dc;
      lamps.forEach((l) => (l.visible = s.acSafe));
      M.lamp.emissiveIntensity = s.acMain ? 3 : 1.2;
      hemi.intensity = 0.9; skyMat.uniforms.glow.value = 1;
      // turbine
      rotorAng += s.turb.speed * dt * 6;
      for (const r of rotors) r.rotation.x = rotorAng;
      for (const c of coupling) c.rotation.x = rotorAng;
      shaft.position.y = 12 + (s.turb.speed > 1.05 ? Math.sin(clock * 120) * 0.05 * (s.turb.speed - 1) * 10 : 0);
      if (s.turb.destroyed && !lastDestroyed) {
        lastDestroyed = true;
        for (let k = 0; k < 40; k++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.3 + Math.random() * 1.2, 0.2 + Math.random() * 0.6, 0.3 + Math.random()), M.green); m.position.set(92 - 28 + 11 + Math.random() * 30, 12, (Math.random() - 0.5) * 6); m.userData.v = new V3((Math.random() - 0.5) * 40, 10 + Math.random() * 35, (Math.random() - 0.5) * 50); m.userData.w = new V3(Math.random() * 10, Math.random() * 10, Math.random() * 10); scene.add(m); debris.push(m); }
      }
      for (const m of debris) {
        if (m.position.y <= 0.3 && m.userData.v.y <= 0) continue;
        m.userData.v.y -= 9.8 * dt; m.position.addScaledVector(m.userData.v, dt); m.rotation.x += m.userData.w.x * dt; m.rotation.y += m.userData.w.y * dt;
        if (m.position.y < 0.3) { m.position.y = 0.3; m.userData.v.set(0, 0, 0); }
      }
      tbFire.intensity = s.turb.destroyed ? 200 + Math.random() * 200 : 0;
      if (s.turb.destroyed) {
        emit(glowP, rate("tfire", 120, dt), new V3(92 - 10 + Math.random() * 30, 10, (Math.random() - 0.5) * 8), new V3(0, 1, 0), 0.6, 5, 1.4, 2, 5, "#ff7a2a", 0.9, 4, 0.8);
        emit(steamP, rate("tsmoke", 40, dt), new V3(92 + Math.random() * 20, 30, (Math.random() - 0.5) * 10), new V3(0, 1, 0), 0.4, 4, 14, 6, 26, "#2a2a2a", 0.55, 1.5, 0.2);
      }
      // power lines
      const mw = s.turb.mwe / C.MWE;
      lineGlowMat.opacity = clamp(mw, 0, 1) * (0.25 + 0.15 * Math.sin(clock * 5));
      // ---------- steam and smoke emitters ----------
      const plume = clamp(s.qReject / 2.3e9, 0, 1.2);
      for (const t of towers) emit(steamP, rate("tw" + t.id, plume * 90, dt), new V3(t.position.x + (Math.random() - 0.5) * 40, 150, t.position.z + (Math.random() - 0.5) * 40), new V3(0, 1, 0), 0.4, 7, 24, 16, 70, "#e8ecf2", 0.42, 1.2, 0.08);
      for (const L of [0, 1]) {
        const g = s.sg[L];
        const top = steamLines[L].userData.stackTop;
        const W = (s.jets.porv?.[L] || 0) + (s.jets.safety?.[L] || 0);
        if (W > 1) emit(steamP, rate("relief" + L, Math.min(250, 20 + W * 0.6), dt), top, new V3(0, 1, 0), 0.25, 18 + Math.min(40, W * 0.05), 5, 1.5, 22, g.Wwater > 0.2 ? "#c9d6e2" : "#ffffff", 0.6, 3, 0.35);
        if ((s.jets.mslIn?.[L] || 0) > 1) emit(steamP, rate("mslin" + L, 260, dt), new V3((L ? -1 : 1) * SGX, 33, 1.5), new V3(L ? -1 : 1, 0.3, 0.5), 0.6, 30, 2.5, 1, 9, "#ffffff", 0.55, 1, 1.2);
      }
      if ((s.jets.hdrBreak || 0) > 1) emit(steamP, rate("hdr", 200, dt), new V3(60 + Math.random() * 20, 14, 0), new V3(0, 1, 0.3), 0.8, 20, 6, 2, 22, "#ffffff", 0.6, 3, 0.4);
      // dump steam -> condenser glow; turbine hall vents
      // breaks and relief inside containment
      const jetAt = (loc) => loc === "hl" ? new V3(5.5, 11.2, 0.4) : loc === "pzr" ? new V3(PZ.x, 30.5, PZ.z) : loc === "vessel" ? new V3(0, 5, 2.2) : new V3(-5.5, 10.8, 2);
      for (const b of s.jets.brk || []) {
        if (b.W < 1) continue;
        const o = jetAt(b.loc);
        emit(steamP, rate("brk" + b.loc, Math.min(500, 40 + b.W * 0.08), dt), o, new V3(0.4, 0.6, 1), 0.9, 8 + Math.min(30, Math.sqrt(b.W)), 3, 0.6, 9, "#f2f6fa", 0.6, 1.5, 0.9);
      }
      if (s.psv.some((x) => x > 0)) emit(steamP, rate("psv", 220, dt), new V3(PZ.x + 0.8, 30.5, PZ.z + 0.8), new V3(0.3, 1, 0.5), 0.6, 22, 3, 0.6, 10, "#ffffff", 0.6, 1.5, 0.8);
      if (s.ads[3] > 0 && s.P > s.ct.P + 0.01) for (const sx of [1, -1]) emit(steamP, rate("ads4" + sx, 120 * clamp((s.P - s.ct.P) * 5, 0.2, 1), dt), new V3(sx * 5.2, 12.6, 0), new V3(0, 1, 0.2), 0.7, 14, 3, 0.8, 10, "#ffffff", 0.55, 1.5, 0.8);
      if (s.ads[0] > 0 && (s.jets.ads13 || 0) > 1) emit(steamP, rate("sparge", 80, dt), new V3(-9 + (Math.random() - 0.5) * 4, 16 + Math.random() * clamp(s.irwst.M / C.IRWST0, 0, 1) * 9, -14 + (Math.random() - 0.5) * 3), new V3(0, 1, 0), 0.6, 2, 1.2, 0.3, 1.2, "#e6f2ff", 0.6, 2, 1.5);
      if ((s.irwst.boil || 0) > 0.5) emit(steamP, rate("irwboil", 40 + s.irwst.boil, dt), new V3(-10 + (Math.random() - 0.5) * 14, 26, -12 + (Math.random() - 0.5) * 6), new V3(0, 1, 0), 0.5, 3, 4, 1, 8, "#ffffff", 0.4, 1.2, 0.6);
      // boiling in the core (x-ray / cutaway)
      if (s.satMode || s.alphaCore > 0.02) emit(steamP, rate("coreboil", 30 + 200 * clamp(s.alphaCore, 0, 1), dt), new V3((Math.random() - 0.5) * 2.6, CORE_B + Math.random() * Math.max(0.5, wl - CORE_B), (Math.random() - 0.5) * 2.6), new V3(0, 1, 0), 0.3, 1.5, 1.2, 0.08, 0.35, "#e0f0ff", 0.7, 3, 1.5);
      // PCS evaporation off the shield building
      if (s.pcs.W > 0 && s.ct.Tsh > 45) emit(steamP, rate("pcs", 40 * clamp((s.ct.Tsh - 45) / 40, 0.1, 1), dt), new V3((Math.random() - 0.5) * 8, 76, (Math.random() - 0.5) * 8), new V3(0, 1, 0), 0.3, 5, 10, 4, 20, "#f4f6f8", 0.35, 1.5, 0.2);
      // diesels
      s.dg.forEach((d, k) => { if (d.st === "running" || d.st === "starting") emit(steamP, rate("dg" + k, 25, dt), dgs[k].top, new V3(0, 1, 0), 0.3, 6, 6, 1, 7, "#3a3a3a", 0.5, 1, 0.3); });
      // containment failure and releases
      if (s.ct.failed && !lastFail) { lastFail = true; flash = 2; }
      if (s.ct.failed) emit(steamP, rate("ctfail", 60 + Math.min(200, (s.ct.P - 0.1) * 2000), dt), new V3(13, 58, 10), new V3(0.5, 1, 0.4), 0.6, 12, 12, 4, 26, "#d8d8c8", 0.55, 1.5, 0.25);
      const relRate = s.fp.rate || 0;
      if (relRate > 1e-4) {
        const src = s.ct.failed || s.fp.ct > 1e-4 ? new V3(0, 62, 0) : steamLines[s.fp.sg[0] > s.fp.sg[1] ? 0 : 1].userData.stackTop;
        emit(glowP, rate("rad", clamp(10 + Math.log10(relRate * 1e4) * 40, 5, 220), dt), src, new V3(0.6, 0.6, 0.3), 1.2, 4, 60, 6, 60, "#9dff6a", 0.12, 0.4, 0.05);
      }
      if (s.dmg.breach && !lastBreach) { lastBreach = true; flash = 1.2; }
      // flow tracers
      if (opt.xray) {
        const tp = tracer;
        const Wn = (L) => clamp(s.W[L] / C.WLOOP, 0, 1.2);
        for (let k = 0; k < tracerN; k++) {
          const st = tracerState[k], fp = flowPaths[st.path];
          const sp = fp.L < 0 ? (Wn(0) + Wn(1)) / 2 : Wn(fp.L);
          st.u += dt * sp * 0.35 / (fp.kind === "sg" ? 3 : 1);
          if (st.u > 1) st.u -= 1;
          const p = fp.curve.getPointAt(st.u);
          tp.pos[k * 3] = p.x + st.off.x; tp.pos[k * 3 + 1] = p.y + st.off.y; tp.pos[k * 3 + 2] = p.z + st.off.z;
          const T = fp.kind === "hot" ? s.T.hl[fp.L] : fp.kind === "cold" ? s.T.cl[fp.L] : fp.kind === "core" ? lerp(s.Tin, s.T.core, st.u) : lerp(s.T.hl[fp.L], s.T.sg[fp.L], st.u);
          tempColor(T, cTmp);
          tp.col[k * 3] = cTmp.r; tp.col[k * 3 + 1] = cTmp.g; tp.col[k * 3 + 2] = cTmp.b;
          tp.size[k] = 0.32; tp.alpha[k] = 0.25 + 0.75 * Math.min(1, sp * 3);
        }
        for (const key of ["position", "size", "alpha", "color"]) tp.geo.attributes[key].needsUpdate = true;
      }
      stepParticles(steamP, dt);
      stepParticles(glowP, dt);
      // labels
      if (opt.labels) {
        const w = container.clientWidth, h = container.clientHeight;
        const v = new V3();
        for (const L of labelEls) {
          v.copy(L.p).project(camera);
          const on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
          L.e.style.display = on ? "" : "none";
          if (on) L.e.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
        }
      }
      steamP.mat.uniforms.scale.value = glowP.mat.uniforms.scale.value = tracer.mat.uniforms.scale.value = container.clientHeight * 0.9;
      composer.render();
    }
    function resize() {
      const w = container.clientWidth, h = container.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = w + "px"; renderer.domElement.style.height = h + "px";
      composer.setSize(w, h);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    window.addEventListener("resize", resize);
    resize();
    return { update, view, set, resize, onPick: (cb) => (pickCb = cb), opt, camera, renderer, scene };
  };
})();
