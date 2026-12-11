// Ground Zero: the 3D view.
// Speed: every moving thing (buildings, debris, cloud, shock, trails) is a pure function of time evaluated
// in a vertex shader, so a frame costs one uniform update and about ten draw calls whatever the speed,
// and scrubbing backwards is as cheap as playing. Units are metres; x = east, z = south, y = up.
window.GZScene = (() => {
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const QUALITY = {
    low: { buildings: 6000, cloud: 3500, debris: 1500, groundPx: 1024, dpr: 1, aa: false },
    medium: { buildings: 16000, cloud: 7000, debris: 4000, groundPx: 2048, dpr: 1.25, aa: true },
    high: { buildings: 32000, cloud: 12000, debris: 8000, groundPx: 4096, dpr: 2, aa: true },
  };

  // Blackbody colour (Tanner Helland's fit), linear-ish RGB 0..1.
  function blackbody(T) {
    T = clamp(T, 800, 40000) / 100;
    let r, g, b;
    if (T <= 66) { r = 255; g = 99.47 * Math.log(T) - 161.12; b = T <= 19 ? 0 : 138.52 * Math.log(T - 10) - 305.04; }
    else { r = 329.7 * Math.pow(T - 60, -0.1332); g = 288.12 * Math.pow(T - 60, -0.0755); b = 255; }
    return [r, g, b].map((v) => Math.pow(clamp(v, 0, 255) / 255, 2.2));
  }

  const COMMON = /* glsl */`
    uniform float uTime;
    uniform vec3 uSun, uSunCol, uAmb, uFbPos, uFbCol, uFogCol;
    uniform float uFbR, uFogD, uExpo;
    float hash1(float n){ return fract(sin(n) * 43758.5453); }
    float hash3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
    float noise3(vec3 p){
      vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    vec3 lightAt(vec3 n, vec3 w){
      vec3 c = uAmb * (0.65 + 0.35 * n.y) + uSunCol * max(dot(n, uSun), 0.0);
      vec3 d = uFbPos - w; float l2 = dot(d, d);
      c += uFbCol * max(dot(n, d * inversesqrt(l2 + 1.0)), 0.0) * (uFbR * uFbR) / (l2 + uFbR * uFbR);
      return c;
    }
    vec3 finish(vec3 c, vec3 w){
      float f = 1.0 - exp(-length(w - cameraPosition) * uFogD);
      c = mix(c, uFogCol, f);
      c = vec3(1.0) - exp(-c * uExpo);
      return pow(c, vec3(0.4545));
    }`;

  function create(THREE, host, quality = "medium") {
    const Q = QUALITY[quality] || QUALITY.medium;
    const renderer = new THREE.WebGLRenderer({ antialias: Q.aa, powerPreference: "high-performance", alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr));
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(55, 1, 1, 1.2e6);

    const U = {
      uTime: { value: 0 }, uSun: { value: new THREE.Vector3(-0.45, 0.62, -0.64).normalize() },
      uSunCol: { value: new THREE.Color(2.4, 2.25, 2.0) }, uAmb: { value: new THREE.Color(0.42, 0.48, 0.6) },
      uFbPos: { value: new THREE.Vector3() }, uFbCol: { value: new THREE.Color(0, 0, 0) }, uFbR: { value: 100 },
      uFogCol: { value: new THREE.Color(0.62, 0.7, 0.8) }, uFogD: { value: 1 / 60000 }, uExpo: { value: 1 },
    };
    const SKY_H = new THREE.Color(0.62, 0.7, 0.8), SKY_Z = new THREE.Color(0.16, 0.32, 0.62);
    const mat = (o) => new THREE.ShaderMaterial({ ...o, uniforms: { ...U, ...(o.uniforms || {}) } });

    // ---------- sky ----------
    const skyU = { uZen: { value: SKY_Z.clone() }, uHor: { value: SKY_H.clone() } };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1e6, 32, 16), mat({
      uniforms: skyU, side: THREE.BackSide, depthWrite: false,
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
      fragmentShader: COMMON + `uniform vec3 uZen, uHor; varying vec3 vD;
        void main(){
          float e = max(vD.y, 0.0);
          vec3 c = mix(uHor, uZen, pow(e, 0.55));
          float s = max(dot(vD, uSun), 0.0);
          c += vec3(1.0, 0.92, 0.75) * (pow(s, 900.0) * 30.0 + pow(s, 12.0) * 0.25);
          c += uFbCol * 0.0004 * (0.4 + 0.6 * pow(max(dot(vD, normalize(uFbPos - cameraPosition)), 0.0), 6.0));
          if (vD.y < 0.0) c = mix(c, uFogCol * 0.8, clamp(-vD.y * 6.0, 0.0, 1.0));
          c = vec3(1.0) - exp(-c * uExpo);
          gl_FragColor = vec4(pow(c, vec3(0.4545)), 1.0);
        }`,
    }));
    sky.frustumCulled = false; sky.renderOrder = -10;
    scene.add(sky);

    // ---------- ground: a polar grid, fine at the centre (for the crater) and coarse to the horizon ----------
    const groundGeo = (() => {
      const NR = 150, NS = 128, pos = [], idx = [];
      pos.push(0, 0, 0);
      for (let i = 1; i <= NR; i++) {
        const r = 8 * Math.pow(400000 / 8, (i - 1) / (NR - 1));
        for (let j = 0; j < NS; j++) { const a = j / NS * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
      }
      for (let j = 0; j < NS; j++) idx.push(0, 1 + ((j + 1) % NS), 1 + j);
      for (let i = 1; i < NR; i++) for (let j = 0; j < NS; j++) {
        const a = 1 + (i - 1) * NS + j, b = 1 + (i - 1) * NS + ((j + 1) % NS), c = a + NS, d = b + NS;
        idx.push(a, b, d, a, d, c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      return g;
    })();
    const groundU = {
      uMap: { value: null }, uHas: { value: 0 }, uG: { value: 5000 }, uLand: { value: new THREE.Color(0.32, 0.31, 0.27) },
      uCrR: { value: 0 }, uCrD: { value: 0 }, uCrT: { value: 0 }, uBurnR: { value: 0 }, uFireR: { value: 0 }, uTm: { value: 0.1 },
      uShockG: { value: 0 }, uVitR: { value: 0 },
    };
    const ground = new THREE.Mesh(groundGeo, mat({
      uniforms: groundU,
      vertexShader: COMMON + `uniform float uCrR, uCrD, uCrT; varying vec3 vW; varying vec3 vN;
        float crater(float r){
          if (uCrR <= 0.0) return 0.0;
          float k = smoothstep(uCrT, uCrT * 6.0, uTime);
          float x = r / uCrR;
          float y = x < 1.0 ? -uCrD * (1.0 - x * x) : 0.0;
          y += uCrD * 0.28 * exp(-pow((x - 1.05) / 0.32, 2.0));
          return y * k;
        }
        void main(){
          vec3 p = position;
          float r = length(p.xz);
          p.y = crater(r);
          float e = max(r * 0.01, 2.0);
          float dy = crater(r + e) - crater(max(r - e, 0.0));
          vec2 dir = r > 0.01 ? p.xz / r : vec2(1.0, 0.0);
          vN = normalize(vec3(-dir.x * dy / (2.0 * e), 1.0, -dir.y * dy / (2.0 * e)));
          vW = (modelMatrix * vec4(p, 1.0)).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: COMMON + `uniform sampler2D uMap; uniform float uHas, uG, uBurnR, uFireR, uTm, uShockG, uVitR, uCrR; uniform vec3 uLand;
        varying vec3 vW; varying vec3 vN;
        void main(){
          vec2 uv = vW.xz / (2.0 * uG) + 0.5;
          float edge = max(abs(vW.x), abs(vW.z)) / uG;
          vec3 base = uLand * (0.85 + 0.3 * noise3(vec3(vW.xz / 900.0, 0.0)));
          if (uHas > 0.5 && edge < 1.0) base = mix(texture2D(uMap, uv).rgb, base, smoothstep(0.9, 1.0, edge));
          float r = length(vW.xz);
          float tb = smoothstep(uTm, uTm * 8.0, uTime);
          base *= 1.0 - 0.75 * tb * smoothstep(uBurnR, uBurnR * 0.55, r);         // charred by the thermal pulse
          base = mix(base, vec3(0.05, 0.045, 0.04), tb * smoothstep(uVitR, uVitR * 0.8, r)); // fused under the fireball
          if (uCrR > 0.0) base = mix(base, vec3(0.2, 0.17, 0.14), smoothstep(uCrR * 1.5, uCrR * 1.1, r) * smoothstep(uTm, uTm * 6.0, uTime));
          base = mix(base, base * vec3(0.9, 0.8, 0.68), 0.35 * step(r, uShockG));   // dust after the shock passes
          vec3 c = base * lightAt(normalize(vN), vW);
          // fires in the ignition zone, flickering cell by cell
          vec2 cell = floor(vW.xz / 55.0);
          float h = hash3(vec3(cell, 3.0));
          float fireOn = step(0.82, h) * step(r, uFireR) * smoothstep(2.0 + 30.0 * hash3(vec3(cell, 9.0)), 12.0 + 40.0 * h, uTime);
          vec2 f = fract(vW.xz / 55.0) - 0.5;
          c += vec3(4.0, 1.4, 0.3) * fireOn * (0.6 + 0.4 * sin(uTime * 7.0 + h * 40.0)) * smoothstep(0.5, 0.1, length(f));
          gl_FragColor = vec4(finish(c, vW), 1.0);
        }`,
    }));
    ground.frustumCulled = false;
    scene.add(ground);

    // ---------- buildings (one instanced draw) ----------
    const boxGeo = new THREE.BoxGeometry(1, 1, 1); boxGeo.translate(0, 0.5, 0);
    const bGeo = new THREE.InstancedBufferGeometry();
    bGeo.index = boxGeo.index;
    bGeo.setAttribute("position", boxGeo.getAttribute("position"));
    bGeo.setAttribute("normal", boxGeo.getAttribute("normal"));
    const bAttr = { iA: new THREE.InstancedBufferAttribute(new Float32Array(Q.buildings * 4), 4), iB: new THREE.InstancedBufferAttribute(new Float32Array(Q.buildings * 4), 4), iC: new THREE.InstancedBufferAttribute(new Float32Array(Q.buildings * 4), 4) };
    for (const k in bAttr) bGeo.setAttribute(k, bAttr[k]);
    bGeo.instanceCount = 0;
    const bU = { uQ3: { value: 8 }, uTm: { value: 0.1 } };
    const buildings = new THREE.Mesh(bGeo, mat({
      uniforms: bU,
      vertexShader: COMMON + `attribute vec4 iA, iB, iC; uniform float uQ3, uTm;
        varying vec3 vW, vN, vAlb; varying vec2 vF; varying float vAO, vFire, vChar, vGlow;
        vec3 rotY(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
        void main(){
          float seed = iA.w, ta = iC.x, psi = iC.y, q = iC.z, tv = iC.w;
          if (uTime >= tv) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // vaporized by the fireball
          float tt = uTime - ta;
          // each building has its own strength: light frame houses fail at ~3 psi, concrete towers at ~12
          float strength = mix(2.5, 12.0, hash1(seed * 6.1) * smoothstep(4.0, 60.0, iB.y) * 0.7 + 0.3 * hash1(seed * 8.3));
          float sev = smoothstep(strength, strength * 2.2, psi);
          float fall = 0.35 + sqrt(iB.y / 4.9) * (0.8 + 0.6 * hash1(seed * 3.1));
          float k = tt > 0.0 ? smoothstep(0.0, fall, tt) : 0.0;
          float hs = mix(1.0, 1.0 - sev * (0.8 + 0.17 * hash1(seed * 7.7)), k);
          float tilt = k * 0.45 * smoothstep(strength * 0.5, strength, psi) * (1.0 - sev) * hash1(seed * 5.3);
          vec3 lp = vec3(position.x * iB.x, position.y * iB.y * hs, position.z * iB.z);
          vec3 ln = normal;
          vF = vec2(position.x * iB.x + position.z * iB.z, position.y * iB.y);
          vAO = mix(0.55, 1.0, clamp(lp.y / 14.0, 0.0, 1.0));
          lp = rotY(lp, iA.z); ln = rotY(ln, iA.z);
          // lean away from ground zero, pivoting on the base
          vec2 rad = normalize(iA.xy + vec2(1e-3));
          float al = dot(lp.xz, rad), ca = cos(tilt), sa = sin(tilt);
          float nal = al * ca + lp.y * sa, nup = -al * sa + lp.y * ca;
          lp.xz += rad * (nal - al); lp.y = nup;
          float nl = dot(ln.xz, rad); float nnl = nl * ca + ln.y * sa; ln.y = -nl * sa + ln.y * ca; ln.xz += rad * (nnl - nl);
          vec3 w = vec3(iA.x, 0.0, iA.y) + lp;
          w.xz += rad * k * sev * (4.0 + 10.0 * hash1(seed));
          vW = w; vN = normalize(ln);
          float s = hash1(seed * 1.7);
          vAlb = s < 0.55 ? vec3(0.55, 0.53, 0.5) : s < 0.8 ? vec3(0.62, 0.56, 0.46) : s < 0.93 ? vec3(0.36, 0.42, 0.48) : vec3(0.5, 0.36, 0.3);
          vAlb *= 0.85 + 0.3 * hash1(seed * 9.1);
          float tb = smoothstep(uTm, uTm * 8.0, uTime);
          vChar = tb * smoothstep(uQ3 * 0.8, uQ3 * 3.0, q);
          vGlow = smoothstep(uQ3 * 25.0, uQ3 * 90.0, q) * exp(-max(uTime - uTm, 0.0) / (uTm * 25.0 + 2.0)) * step(uTm * 0.3, uTime);
          float tf = 3.0 + 40.0 * hash1(seed * 2.3);
          vFire = step(0.7, hash1(seed * 4.4)) * smoothstep(uQ3 * 1.1, uQ3 * 1.6, q) * smoothstep(tf, tf + 15.0, uTime);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: COMMON + `varying vec3 vW, vN, vAlb; varying vec2 vF; varying float vAO, vFire, vChar, vGlow;
        void main(){
          vec3 n = normalize(vN);
          vec3 alb = vAlb;
          float win = 0.0;
          if (abs(n.y) < 0.5) {
            win = step(0.42, fract(vF.y / 3.4)) * step(0.28, fract(vF.x / 3.1));
            alb = mix(alb, vec3(0.16, 0.2, 0.24), win * 0.75);
          }
          alb *= 1.0 - 0.82 * vChar;
          vec3 c = alb * lightAt(n, vW) * vAO;
          // fire behind some windows, flickering floor by floor
          float fl = floor(vF.y / 3.4) + floor(vF.x / 3.1) * 7.0;
          float burning = vFire * win * step(0.55, hash1(fl + vW.x * 0.013));
          c += vec3(3.2, 1.2, 0.25) * burning * (0.55 + 0.45 * sin(uTime * (6.0 + 5.0 * hash1(fl)) + fl));
          c += vec3(6.0, 2.6, 0.9) * vGlow;
          gl_FragColor = vec4(finish(c, vW), 1.0);
        }`,
    }));
    buildings.frustumCulled = false;
    scene.add(buildings);

    // ---------- debris (points thrown by the blast, ballistic) ----------
    const dGeo = new THREE.BufferGeometry();
    const dO = new Float32Array(Q.debris * 4), dV = new Float32Array(Q.debris * 4);
    dGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Q.debris * 3), 3));
    dGeo.setAttribute("aO", new THREE.BufferAttribute(dO, 4));
    dGeo.setAttribute("aV", new THREE.BufferAttribute(dV, 4));
    dGeo.setDrawRange(0, 0);
    const uProj = { value: 600 };
    const debris = new THREE.Points(dGeo, mat({
      uniforms: { uProj },
      vertexShader: COMMON + `attribute vec4 aO, aV; uniform float uProj; varying vec3 vW; varying float vA;
        void main(){
          float tau = uTime - aO.w;
          if (tau <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          // flight time to the ground
          float tg = (aV.y + sqrt(aV.y * aV.y + 19.6 * aO.y)) / 9.8;
          float tc = min(tau, tg);
          vec3 p = aO.xyz + aV.xyz * tc + vec3(0.0, -4.9 * tc * tc, 0.0);
          vW = p; vA = 1.0;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aV.w * uProj / -mv.z, 1.2, 24.0);
        }`,
      fragmentShader: COMMON + `varying vec3 vW; varying float vA;
        void main(){ vec3 c = vec3(0.16, 0.14, 0.12) * lightAt(vec3(0.0, 1.0, 0.0), vW); gl_FragColor = vec4(finish(c, vW), 1.0); }`,
    }));
    debris.frustumCulled = false;
    scene.add(debris);

    // ---------- fireball ----------
    const fbU = { uT: { value: new THREE.Color() }, uI: { value: 0 }, uA: { value: 1 }, uSeedT: { value: 0 } };
    const fireball = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), mat({
      uniforms: fbU, transparent: true,
      vertexShader: `varying vec3 vN, vW, vL; void main(){ vL = position; vN = normalize(normalMatrix * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: COMMON + `uniform vec3 uT; uniform float uI, uA, uSeedT; varying vec3 vN, vW, vL;
        void main(){
          vec3 v = normalize(cameraPosition - vW);
          vec3 wn = normalize(vW - uFbPos);
          float mu = clamp(dot(wn, v), 0.0, 1.0);
          float n = noise3(vL * 5.0 + vec3(0.0, -uSeedT, 0.0)) * 0.6 + noise3(vL * 13.0 + uSeedT) * 0.4;
          float lumpy = mix(0.3, 1.45, n * n * (3.0 - 2.0 * n));
          float limb = 0.35 + 0.65 * pow(mu, 0.6);
          float bottom = mix(0.6, 1.0, smoothstep(-0.8, 0.3, vL.y));
          vec3 c = uT * uI * lumpy * limb * bottom;
          gl_FragColor = vec4(finish(c, vW), uA * smoothstep(0.0, 0.25, mu + 0.15));
        }`,
    }));
    fireball.visible = false;
    scene.add(fireball);

    // soft glow around the fireball (fake bloom)
    const glowTex = (() => {
      const c = document.createElement("canvas"); c.width = c.height = 128;
      const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.2, "rgba(255,255,255,0.45)"); gr.addColorStop(0.5, "rgba(255,255,255,0.12)"); gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c); return t;
    })();
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, color: 0xffffff }));
    glow.visible = false; glow.renderOrder = 5;
    scene.add(glow);

    // ---------- shock front and condensation (Wilson) cloud ----------
    const shU = { uA: { value: 0 }, uC: { value: new THREE.Color(1, 1, 1) }, uCloudy: { value: 0 } };
    const shellFS = COMMON + `uniform float uA, uCloudy; uniform vec3 uC; varying vec3 vW, vL;
      void main(){
        if (vW.y < 0.0) discard;
        vec3 v = normalize(cameraPosition - vW);
        float mu = abs(dot(normalize(vL), v));
        float a = uCloudy > 0.5 ? (0.35 + 0.65 * noise3(vL * 9.0)) * pow(1.0 - mu, 0.7) : pow(1.0 - mu, 4.0);
        vec3 c = uC * lightAt(normalize(vL), vW);
        gl_FragColor = vec4(finish(c, vW), a * uA);
      }`;
    const shellVS = `varying vec3 vW, vL; void main(){ vL = position; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
    const shock = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat({ uniforms: shU, vertexShader: shellVS, fragmentShader: shellFS, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const wcU = { uA: { value: 0 }, uC: { value: new THREE.Color(1.1, 1.1, 1.1) }, uCloudy: { value: 1 } };
    const wilson = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat({ uniforms: wcU, vertexShader: shellVS, fragmentShader: shellFS, transparent: true, depthWrite: false }));
    shock.visible = wilson.visible = false; shock.renderOrder = wilson.renderOrder = 3;
    scene.add(shock, wilson);

    // ---------- mushroom cloud, base surge, stem, smoke (one point cloud) ----------
    const puffTex = (() => {
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d");
      for (let i = 0; i < 14; i++) {
        const a = Math.random() * 6.28, d = Math.random() * 14, r = 10 + Math.random() * 14, x = 32 + Math.cos(a) * d, y = 32 + Math.sin(a) * d;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, "rgba(255,255,255,0.5)"); gr.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      }
      return new THREE.CanvasTexture(c);
    })();
    const cGeo = new THREE.BufferGeometry();
    const cP = new Float32Array(Q.cloud * 4), cS = new Float32Array(Q.cloud * 4);
    cGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Q.cloud * 3), 3));
    cGeo.setAttribute("aP", new THREE.BufferAttribute(cP, 4));
    cGeo.setAttribute("aS", new THREE.BufferAttribute(cS, 4));
    const cU = {
      uProj, uPuff: { value: puffTex }, uCap: { value: new THREE.Vector3() }, uCapR: { value: 1 }, uCapV: { value: 1 }, uTop: { value: 1000 },
      uStemR: { value: 100 }, uStemFill: { value: 0 }, uSurge: { value: 0 }, uSurgeMax: { value: 1000 }, uDirt: { value: 0 },
      uCA: { value: 0 }, uGlowC: { value: new THREE.Color() }, uGlowA: { value: 0 }, uWind: { value: new THREE.Vector2() },
      uRoll: { value: 0 }, uHob: { value: 0 }, uFireR: { value: 0 }, uPile: { value: 0 }, uRise: { value: 100 }, uEarly: { value: 0 },
    };
    const cloud = new THREE.Points(cGeo, mat({
      uniforms: cU, transparent: true, depthWrite: false,
      vertexShader: COMMON + `attribute vec4 aP, aS;
        uniform float uProj, uCapR, uCapV, uTop, uStemR, uStemFill, uSurge, uSurgeMax, uDirt, uCA, uGlowA, uRoll, uHob, uFireR, uPile, uRise, uEarly;
        uniform vec3 uCap, uGlowC; uniform vec2 uWind;
        varying vec3 vW, vCol; varying float vA, vRot;
        void main(){
          float kind = aP.x, a = aP.y, b = aP.z, c = aP.w, seed = aS.x;
          vec3 p; float size; float alpha = uCA; float shade = 1.0; float glow = 0.0;
          vec3 dust = mix(vec3(0.78, 0.76, 0.74), vec3(0.5, 0.42, 0.34), uDirt);
          vec3 col = dust;
          if (kind < 0.5) {            // cap: a rolling torus
            float phi = a * 6.2832;
            float th = b * 6.2832 - uRoll * (0.6 + 0.4 * c);
            float Rm = uCapR * 0.55, rm = uCapR * 0.48 * sqrt(c);
            float rad = Rm + rm * cos(th);
            p = uCap + vec3(cos(phi) * rad, rm * sin(th) * (uCapV / max(uCapR * 0.48, 1.0)), sin(phi) * rad);
            size = uCapR * (0.3 + 0.25 * aS.y);
            shade = 0.55 + 0.45 * smoothstep(-1.0, 1.0, sin(th));
            glow = 1.0 - c * 0.6;
            col = mix(vec3(0.86, 0.84, 0.82), vec3(0.58, 0.5, 0.42), uDirt);
          } else if (kind < 1.5) {     // dome filling the top of the cap
            float phi = a * 6.2832, e = b * 1.45;
            p = uCap + vec3(cos(phi) * sin(e) * uCapR * 0.78, cos(e) * uCapV * 1.05, sin(phi) * sin(e) * uCapR * 0.78) * (0.55 + 0.45 * c);
            size = uCapR * (0.32 + 0.2 * aS.y);
            shade = 0.75 + 0.35 * cos(e);
            glow = 1.0;
            col = mix(vec3(0.9, 0.88, 0.86), vec3(0.62, 0.54, 0.46), uDirt);
          } else if (kind < 2.5) {     // stem: dust and debris drawn up into the cloud
            float bottomY = 0.0, topY = max(uCap.y - uCapV * 0.6, 1.0);
            float y = fract(a + uTime * uRise / max(topY, 1.0) * 0.25) * topY;
            float base = exp(-y / max(topY * 0.08, 1.0));
            float r = uStemR * (0.35 + 0.65 * sqrt(b)) * (1.0 + 2.2 * base);
            float ang = c * 6.2832 + y * 0.002;
            float lift = smoothstep(0.0, 0.4, y / topY);
            p = vec3(cos(ang) * r, y, sin(ang) * r);
            size = uStemR * (0.9 + 0.7 * aS.y) * (1.0 + base);
            alpha *= step(y, uStemFill) * smoothstep(0.0, 0.08, y / topY + 0.08) * (0.55 + 0.45 * uDirt);
            shade = 0.65 + 0.2 * aS.z;
            col = mix(vec3(0.7, 0.66, 0.62), vec3(0.45, 0.38, 0.3), max(uDirt, 0.5));
            glow = 0.3 * smoothstep(0.6, 1.0, y / topY);
          } else if (kind < 3.5) {     // base surge: a dust ring kicked up by the shock, later drawn inward
            float r0 = sqrt(a) * uSurgeMax;
            float seen = smoothstep(r0, r0 * 1.04 + 25.0, uSurge);
            float pull = 1.0 - 0.45 * smoothstep(15.0, 150.0, uTime) * (1.0 - a * 0.5);
            float ang = b * 6.2832;
            float hgt = (18.0 + r0 * 0.06) * c * (0.6 + smoothstep(0.0, 60.0, uTime));
            p = vec3(cos(ang) * r0 * pull, hgt, sin(ang) * r0 * pull);
            size = (30.0 + r0 * 0.07) * (0.8 + 0.6 * aS.y);
            alpha *= seen * (1.0 - 0.6 * smoothstep(240.0, 900.0, uTime)) * (0.45 + 0.4 * uDirt);
            col = mix(vec3(0.66, 0.62, 0.56), vec3(0.5, 0.42, 0.33), uDirt);
            shade = 0.7 + 0.3 * c;
          } else if (kind < 4.5) {     // pileus ice cap above the rising cloud
            float phi = a * 6.2832, rr = sqrt(b);
            p = uCap + vec3(cos(phi) * rr * uCapR * 1.4, uCapV * (1.3 + 0.25 * (1.0 - rr * rr)) + c * uCapV * 0.06, sin(phi) * rr * uCapR * 1.4);
            size = uCapR * 0.28;
            alpha = uPile * 0.32 * (1.0 - rr * 0.8);
            col = vec3(1.0); shade = 1.05;
          } else {                     // smoke from fires
            float phi = a * 6.2832, r0 = sqrt(b) * uFireR;
            float t0 = 15.0 + 60.0 * c;
            float age = uTime - t0;
            float h = max(age, 0.0) * (6.0 + 6.0 * aS.y);
            p = vec3(cos(phi) * r0, h, sin(phi) * r0) + vec3(uWind.x, 0.0, uWind.y) * 0.002 * h;
            size = 60.0 + h * 0.4;
            alpha = step(0.0, age) * smoothstep(0.0, 20.0, age) * 0.5 * (1.0 - smoothstep(1500.0, 4000.0, h));
            col = vec3(0.22, 0.2, 0.19); shade = 0.8;
          }
          if (kind < 1.5) col = mix(col, vec3(0.62, 0.34, 0.2), uEarly); // nitrogen dioxide browns the young cloud
          if (kind < 2.5) p.xz += uWind * (p.y / max(uTop, 1.0));
          vW = p;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(size * uProj / -mv.z, 1.0, 420.0);
          vec3 lit = lightAt(vec3(0.0, 1.0, 0.0), p) * shade;
          vCol = col * lit + uGlowC * uGlowA * glow;
          vA = alpha;
          vRot = seed * 6.2832;
        }`,
      fragmentShader: COMMON + `uniform sampler2D uPuff; varying vec3 vW, vCol; varying float vA, vRot;
        void main(){
          vec2 q = gl_PointCoord - 0.5; float cs = cos(vRot), sn = sin(vRot);
          q = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y) + 0.5;
          float a = texture2D(uPuff, q).a * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(finish(vCol, vW), a);
        }`,
    }));
    cloud.frustumCulled = false; cloud.renderOrder = 4;
    scene.add(cloud);

    // ---------- delivery: bomber + bomb, or a re-entry vehicle with a plasma trail ----------
    const solid = (r, g, b) => mat({
      uniforms: { uCol: { value: new THREE.Color(r, g, b) } },
      vertexShader: `varying vec3 vN, vW; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: COMMON + `uniform vec3 uCol; varying vec3 vN, vW; void main(){ gl_FragColor = vec4(finish(uCol * lightAt(normalize(vN), vW), vW), 1.0); }`,
    });
    const metal = solid(0.62, 0.64, 0.66), dark = solid(0.18, 0.19, 0.2);
    const plane = new THREE.Group();
    {
      const fus = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.2, 30, 12), metal); fus.rotation.z = Math.PI / 2;
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.5, 12, 8), metal); nose.position.x = 15;
      const wing = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.4, 43), metal); wing.position.x = 2;
      const tail = new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 13), metal); tail.position.x = -13;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(3.5, 8, 0.3), metal); fin.position.set(-13.5, 4, 0);
      plane.add(fus, nose, wing, tail, fin);
      for (const z of [-14, -7, 7, 14]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 4, 8), dark); e.rotation.z = Math.PI / 2; e.position.set(4.5, -0.6, z); plane.add(e); }
    }
    const bomb = new THREE.Mesh(new THREE.CapsuleGeometry(0.37, 2.3, 4, 10), dark); bomb.rotation.z = Math.PI / 2;
    const bombG = new THREE.Group(); bombG.add(bomb);
    const rv = new THREE.Mesh(new THREE.ConeGeometry(0.7, 3.2, 14), dark);
    const rvG = new THREE.Group(); rvG.add(rv);
    const rvGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(1, 0.6, 0.3) }));
    rvGlow.scale.set(60, 60, 1);
    rvG.add(rvGlow);
    const trailN = 90;
    const trGeo = new THREE.BufferGeometry();
    const trK = new Float32Array(trailN); for (let i = 0; i < trailN; i++) trK[i] = i;
    trGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(trailN * 3), 3));
    trGeo.setAttribute("aK", new THREE.BufferAttribute(trK, 1));
    const trU = { uDir: { value: new THREE.Vector3() }, uTgt: { value: new THREE.Vector3() }, uV: { value: 3500 }, uProj };
    const trail = new THREE.Points(trGeo, mat({
      uniforms: trU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: COMMON + `attribute float aK; uniform vec3 uDir, uTgt; uniform float uV, uProj; varying float vA; varying vec3 vW;
        void main(){
          float tt = uTime - aK * 0.045;
          vec3 p = uTgt + uDir * uV * (-tt);
          vW = p; vA = (1.0 - aK / 90.0) * step(tt, 0.0);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((14.0 + aK * 1.2) * uProj / -mv.z, 1.0, 200.0);
        }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA; gl_FragColor = vec4(vec3(1.0, 0.55, 0.25) * a, a); }`,
    }));
    trail.frustumCulled = false;
    scene.add(plane, bombG, rvG, trail);

    // ---------- state set by setup() ----------
    let fx = null, opt = {}, G = 5000, deliv = null;
    const cam = { target: new THREE.Vector3(), yaw: 0, pitch: 0.2, dist: 5000, fov: 55, view: "street", free: false };
    const camPos = new THREE.Vector3(), tmp = new THREE.Vector3();
    let camAz = 0; // azimuth the scripted views look from (radians)

    // Ground texture: tile classes painted in realistic colours.
    function paintGround(reg, density) {
      if (!reg || !reg.ok || !reg.clean) { groundU.uHas.value = 0; return null; }
      const { canvas, ctx, size, mpp } = reg;
      const img = ctx.getImageData(0, 0, size, size), d = img.data;
      const cls = new Uint8Array(size * size);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const c = GZMap.classify(d[i], d[i + 1], d[i + 2]);
        cls[p] = c;
        const n = (Math.sin(p * 12.9898) * 43758.5453) % 1 * 0.08;
        let r, g, b;
        if (c === 1) { r = 0.11; g = 0.17; b = 0.22; }
        else if (c === 2) { r = 0.22; g = 0.3; b = 0.16; }
        else if (c === 3) { r = 0.2; g = 0.2; b = 0.21; }
        else if (c === 4) { r = 0.46; g = 0.44; b = 0.41; }
        else { r = 0.36; g = 0.35; b = 0.31; }
        d[i] = (r + n) * 255; d[i + 1] = (g + n) * 255; d[i + 2] = (b + n) * 255;
      }
      const out = document.createElement("canvas"); out.width = out.height = size;
      out.getContext("2d").putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(out);
      tex.flipY = false; tex.anisotropy = 4; tex.colorSpace = THREE.NoColorSpace;
      tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
      if (groundU.uMap.value) groundU.uMap.value.dispose();
      groundU.uMap.value = tex; groundU.uHas.value = 1;
      return { cls, size, mpp };
    }

    // Seeded random so a scene rebuilds identically.
    function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

    function setup(f, o) {
      fx = f; opt = o;
      const rr = fx.rings;
      G = clamp(Math.max(rr.psi1 * 1.15, rr.psi5 * 2.2, 2500), 2500, 45000);
      groundU.uG.value = G;
      const geo = o.region ? paintGround(o.region, o.density) : (groundU.uHas.value = 0, null);
      const rand = rng(Math.round(o.lat * 1e4) ^ Math.round(o.lon * 1e4) * 31);
      const gauss = () => { const u = rand() || 1e-9, v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2832 * v); };

      // buildings: importance-sampled toward ground zero so the detail is where the action is
      const N = Q.buildings, A = bAttr.iA.array, B = bAttr.iB.array, C = bAttr.iC.array;
      const r0 = 30, lnG = Math.log(G / r0), Rf = fx.Rfb, top = fx.rings;
      const gridAng = (o.gridDeg || 0) * Math.PI / 180;
      let n = 0;
      const fbTimeTo = (dist) => { // first time the fireball reaches a point dist from the burst
        if (dist > Rf * 1.12) return 1e9;
        let lo = 0, hi = 30 * fx.tMax;
        if (fx.fireballR(hi) < dist) return 1e9;
        for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (fx.fireballR(m) >= dist) hi = m; else lo = m; }
        return hi;
      };
      for (let tries = 0; n < N && tries < N * 10; tries++) {
        const u = rand();
        const r = u < 0.7 ? G * Math.sqrt(rand()) : r0 * Math.exp(lnG * rand());
        const th = rand() * 6.2832, x = Math.cos(th) * r, z = Math.sin(th) * r;
        if (geo) {
          const px = Math.floor(x / geo.mpp + geo.size / 2), py = Math.floor(z / geo.mpp + geo.size / 2);
          if (px < 0 || py < 0 || px >= geo.size || py >= geo.size) continue;
          const c = geo.cls[py * geo.size + px];
          if (c === 1 || c === 2 || (c === 3 && geo.mpp < 12)) continue;
        }
        const dens = o.density(x, -z); // people / km² (north = -z)
        if (rand() > clamp(dens / 5000, 0.03, 1)) continue;
        const nloc = N * (0.7 / (Math.PI * G * G) + 0.3 / (2 * Math.PI * Math.max(r, r0) ** 2 * lnG));
        const fp = clamp(0.55 / Math.sqrt(nloc), 10, 160);
        const w = fp * (0.55 + 0.55 * rand()), dpt = fp * (0.55 + 0.55 * rand());
        const hMed = 7 + 38 * clamp(dens / 18000, 0, 1.6);
        let h = clamp(hMed * Math.exp(0.55 * gauss()), 4, 380);
        if (dens > 12000 && rand() < 0.07) h = clamp(h * 3, 60, 440);
        const rot = rand() < 0.7 ? gridAng + (rand() - 0.5) * 0.12 : rand() * 3.1416;
        const psi = fx.pGround(r), q = fx.Q(r);
        const dist = Math.hypot(r, Math.max(fx.hob - Math.min(h, fx.hob), 0));
        A.set([x, z, rot, rand() * 100], n * 4);
        B.set([w, h, dpt, 0], n * 4);
        C.set([fx.arrivalGround(r), psi, q, fbTimeTo(dist)], n * 4);
        n++;
      }
      bGeo.instanceCount = n;
      for (const k in bAttr) bAttr[k].needsUpdate = true;
      bU.uQ3.value = fx.Q3; bU.uTm.value = fx.tMax;

      // debris from the buildings that took more than 6 psi
      let m = 0;
      for (let i = 0; i < n && m < Q.debris; i++) {
        const psi = C[i * 4 + 1];
        if (psi < 6) continue;
        const per = Math.min(4, 1 + Math.floor(psi / 15));
        for (let j = 0; j < per && m < Q.debris; j++, m++) {
          const x = A[i * 4], z = A[i * 4 + 1], h = B[i * 4 + 1] * rand();
          const r = Math.hypot(x, z) || 1, sp = (8 + 9 * Math.sqrt(psi)) * (0.3 + rand());
          dO.set([x + (rand() - 0.5) * B[i * 4], h, z + (rand() - 0.5) * B[i * 4 + 2], C[i * 4] + rand() * 0.3], m * 4);
          dV.set([x / r * sp + (rand() - 0.5) * 8, 4 + rand() * 25, z / r * sp + (rand() - 0.5) * 8, 0.6 + rand() * 2.5], m * 4);
        }
      }
      dGeo.attributes.aO.needsUpdate = dGeo.attributes.aV.needsUpdate = true;
      dGeo.setDrawRange(0, m);

      // cloud particles: [kind, a, b, c] and [seed, size, shade, -]
      const NC = Q.cloud;
      const split = [0.36, 0.16, 0.2, 0.18, 0.04, 0.06];
      let k = 0;
      split.forEach((fr, kind) => {
        const cnt = Math.round(NC * fr);
        for (let i = 0; i < cnt && k < NC; i++, k++) {
          cP.set([kind, rand(), rand(), rand()], k * 4);
          cS.set([rand(), rand(), rand(), 0], k * 4);
        }
      });
      cGeo.attributes.aP.needsUpdate = cGeo.attributes.aS.needsUpdate = true;
      cGeo.setDrawRange(0, k);
      cU.uTop.value = fx.top;
      cU.uDirt.value = clamp(fx.contact * 1.3, 0, 1);
      cU.uHob.value = fx.hob;
      cU.uSurgeMax.value = Math.min(rr.psi3 * 1.1 + 200, G);
      cU.uFireR.value = Math.min(rr.burn3 * 0.85, G);
      cU.uRise.value = 80 + 40 * Math.pow(fx.W / 1000, 0.1);

      groundU.uCrR.value = fx.craterR; groundU.uCrD.value = fx.craterD; groundU.uCrT.value = fx.tMax * 0.5;
      groundU.uBurnR.value = fx.rings.burn3 * 0.9; groundU.uFireR.value = Math.min(rr.burn3 * 0.85, G);
      groundU.uTm.value = fx.tMax; groundU.uVitR.value = fx.hob < fx.Rfb ? Math.sqrt(Math.max(0, fx.Rfb ** 2 - fx.hob ** 2)) * 0.9 : 0;

      // delivery geometry
      camAz = (o.windDeg || 0) * Math.PI / 180 + Math.PI / 2; // look across the wind
      const hob = fx.hob;
      if (o.delivery === "icbm") {
        const gamma = 24 * Math.PI / 180, az = camAz + 2.2;
        const dir = new THREE.Vector3(Math.cos(az) * Math.cos(gamma), Math.sin(gamma), Math.sin(az) * Math.cos(gamma));
        deliv = { kind: "icbm", dir, v: 3400, t0: -22, tgt: new THREE.Vector3(0, hob, 0) };
        trU.uDir.value.copy(dir); trU.uTgt.value.set(0, hob, 0); trU.uV.value = 3400;
      } else {
        const H = Math.max(9450, hob + 1500), vp = 145, vt = 330, tauH = 40;
        const yb = (tau) => H - vt * vt / 9.81 * Math.log(Math.cosh(9.81 * tau / vt));
        let lo = 0, hi = 400; // fall time
        for (let i = 0; i < 50; i++) { const mm = (lo + hi) / 2; if (yb(mm) > hob) lo = mm; else hi = mm; }
        const T = hi, xb = (tau) => vp * tauH * (1 - Math.exp(-tau / tauH)), X = xb(T);
        const az = camAz + 0.6;
        deliv = { kind: "plane", H, vp, T, X, xb, yb, az, ux: Math.cos(az), uz: Math.sin(az), t0: -T - 6 };
      }
      deliv.tEnd = fx.endT;
      setView(cam.view);
    }

    // Where things are at time t.
    function deliveryAt(t, out) {
      if (!deliv) return null;
      if (deliv.kind === "icbm") {
        out.copy(deliv.dir).multiplyScalar(deliv.v * -t).add(deliv.tgt);
        return out;
      }
      const tau = t + deliv.T; // time since release
      const along = tau < 0 ? -deliv.X + deliv.vp * tau : -deliv.X + deliv.xb(tau);
      const y = tau < 0 ? deliv.H - 3 : deliv.yb(tau);
      return out.set(deliv.ux * along, Math.max(y, fx.hob), deliv.uz * along);
    }

    // ---------- camera ----------
    function setView(v) {
      cam.view = v; cam.free = false;
      if (!fx) return;
      const rr = fx.rings, top = fx.top;
      const dir = (d, h) => [Math.cos(camAz) * d, h, Math.sin(camAz) * d];
      if (v === "street") {
        const d = clamp(Math.max(rr.psi1 * 0.85, rr.burn1 * 0.7), 1500, 40000);
        cam.pos = dir(d, 45); cam.look = [0, Math.min(top * 0.3, d * 0.3), 0]; cam.fov = 64;
      } else if (v === "distant") {
        const d = clamp(Math.max(top * 2.1, rr.psi1 * 1.3), 4000, 160000);
        cam.pos = dir(d, 400); cam.look = [0, top * 0.5, 0]; cam.fov = 50;
      } else if (v === "aerial") {
        const d = clamp(rr.psi5 * 2.6, 1200, 40000);
        cam.pos = [Math.cos(camAz + 0.5) * d, d * 0.95, Math.sin(camAz + 0.5) * d]; cam.look = [0, 0, 0]; cam.fov = 55;
      } else if (v === "close") {
        const d = clamp(Math.max(rr.psi20 * 1.6, fx.Rfb * 3.5), 600, 30000);
        cam.pos = dir(d, 30); cam.look = [0, Math.max(fx.hob, fx.Rfb * 0.6), 0]; cam.fov = 60;
      }
      const p = new THREE.Vector3(...cam.pos), l = new THREE.Vector3(...cam.look);
      const off = p.clone().sub(l);
      cam.target.copy(l); cam.dist = off.length();
      cam.yaw = Math.atan2(off.z, off.x); cam.pitch = Math.asin(clamp(off.y / cam.dist, -1, 1));
    }
    // drag to orbit, wheel to zoom
    {
      const el = renderer.domElement; let drag = null;
      el.addEventListener("pointerdown", (e) => { drag = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
      el.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; drag = [e.clientX, e.clientY];
        if (Math.abs(dx) + Math.abs(dy) > 0) { cam.free = true; api.onUser && api.onUser(); }
        cam.yaw += dx * 0.005; cam.pitch = clamp(cam.pitch + dy * 0.004, -0.05, 1.5);
      });
      el.addEventListener("pointerup", () => { drag = null; });
      el.addEventListener("wheel", (e) => {
        e.preventDefault(); cam.free = true; api.onUser && api.onUser();
        cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 50, 400000);
      }, { passive: false });
    }

    let shake = 0;
    const dPos = new THREE.Vector3();
    function placeCamera(t) {
      let inDelivery = deliv && t < -0.05 && !cam.free;
      if (inDelivery) {
        const p = deliveryAt(t, dPos);
        if (deliv.kind === "icbm") {
          // ride just behind the re-entry vehicle, looking down its path at the city
          camPos.copy(p).addScaledVector(deliv.dir, 140); camPos.y += 22;
          camPos.x += Math.cos(camAz) * 30; camPos.z += Math.sin(camAz) * 30;
          tmp.set(0, fx.hob * 0.5, 0).lerp(p, 0.15);
        } else {
          camPos.set(p.x - deliv.ux * 70 + Math.cos(deliv.az + 1.57) * 35, p.y + 22, p.z - deliv.uz * 70 + Math.sin(deliv.az + 1.57) * 35);
          tmp.copy(p);
          const k = smooth(-deliv.T * 0.8, -deliv.T * 0.35, t);
          tmp.lerp(new THREE.Vector3(0, 0, 0), k * 0.85);
        }
        camera.fov = 50;
        camera.position.copy(camPos);
        camera.lookAt(tmp);
      } else {
        camPos.set(Math.cos(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.sin(cam.yaw) * Math.cos(cam.pitch)).multiplyScalar(cam.dist).add(cam.target);
        camPos.y = Math.max(camPos.y, 2);
        camera.position.copy(camPos);
        camera.fov = cam.fov;
        camera.lookAt(cam.target);
      }
      // shake when the blast reaches the camera
      if (fx && t > 0) {
        const rc = Math.hypot(camera.position.x, camera.position.z);
        const ta = fx.arrival(Math.hypot(rc, camera.position.y - fx.hob));
        const dt = t - ta;
        const p = fx.pAir(Math.hypot(rc, camera.position.y - fx.hob));
        shake = dt > 0 && dt < 6 ? clamp(Math.log(1 + p * 4) * 0.012, 0, 0.05) * Math.exp(-dt * 1.2) : 0;
        if (shake > 0) { camera.rotation.x += (Math.sin(t * 91) + Math.sin(t * 57)) * shake; camera.rotation.y += Math.sin(t * 73) * shake; }
      }
      const dist = camera.position.length();
      camera.near = clamp(Math.min(dist, camera.position.y + 50) * 0.004, 0.5, 300);
      camera.far = 1.2e6;
      camera.updateProjectionMatrix();
    }

    // ---------- per-frame ----------
    const fbColor = new THREE.Color();
    function update(t) {
      if (!fx) return;
      U.uTime.value = t;
      // delivery objects
      const showD = deliv && t < 0.5;
      plane.visible = bombG.visible = rvG.visible = trail.visible = false;
      if (deliv) {
        if (deliv.kind === "plane") {
          const tau = t + deliv.T;
          const along = -deliv.X + deliv.vp * tau;
          plane.visible = true;
          plane.position.set(deliv.ux * along, deliv.H, deliv.uz * along);
          plane.rotation.set(0, -deliv.az, tau > 0 ? -0.25 * smooth(0, 10, tau) : 0);
          if (t < 0) {
            bombG.visible = true;
            deliveryAt(t, bombG.position);
            const pitch = tau > 0 ? -Math.atan2(-(deliv.yb(tau + 0.1) - deliv.yb(tau)), deliv.xb(tau + 0.1) - deliv.xb(tau)) : 0;
            bombG.rotation.set(0, -deliv.az, pitch);
          }
        } else if (t < 0) {
          rvG.visible = trail.visible = true;
          deliveryAt(t, rvG.position);
          rvG.lookAt(tmp.copy(rvG.position).sub(deliv.dir));
          rv.rotation.x = Math.PI / 2;
          rvGlow.scale.setScalar(clamp(40 + (-t) * 2, 20, 120));
        }
      }
      void showD;

      // fireball
      const R = fx.fireballR(t), P = fx.power(t), T = fx.temperature(t);
      const cl = fx.cloud(t);
      const fbY = t < 12 * fx.tMax ? fx.hob : Math.max(fx.hob, cl.cy - cl.v * 0.1);
      const fadeA = 1 - smooth(10 * fx.tMax, 45 * fx.tMax, t);
      fireball.visible = t > 0 && fadeA > 0.01;
      if (fireball.visible) {
        fireball.position.set(0, fbY, 0);
        fireball.scale.set(R, R * (t > 3 * fx.tMax ? 0.9 : 1), R);
        const [r, g, b] = blackbody(T);
        const I = (1.6 + 9 * Math.sqrt(P)) * (0.35 + 0.65 * fadeA);
        fbU.uT.value.setRGB(r, g, b); fbU.uI.value = I; fbU.uA.value = Math.min(1, fadeA * 1.4); fbU.uSeedT.value = t * 0.6 / Math.max(fx.tMax, 0.05);
      }
      // the fireball as a light source (and the sky / exposure response)
      const [lr, lg, lb] = blackbody(Math.max(T, 1200));
      const L = t > 0 ? (P * 900 + 4 * fadeA) : 0;
      fbColor.setRGB(lr * L, lg * L, lb * L);
      U.uFbCol.value.copy(fbColor); U.uFbPos.value.set(0, fbY, 0); U.uFbR.value = Math.max(fx.Rfb, 1);
      // eye / camera adaptation: what the fireball delivers at the camera, relative to sunlight
      const dc = Math.max(camera.position.distanceTo(U.uFbPos.value), fx.Rfb);
      const irr = L * (fx.Rfb * fx.Rfb) / (dc * dc + fx.Rfb * fx.Rfb);
      U.uExpo.value = 1 / (1 + irr * 0.35);
      U.uFogCol.value.copy(SKY_H).multiplyScalar(1 + irr * 0.05);

      glow.visible = t > 0 && (P > 0.002 || fadeA > 0.05);
      if (glow.visible) {
        glow.position.set(0, fbY, 0);
        const s = R * (2.4 + 10 * Math.min(P, 1.2));
        glow.scale.set(s, s, 1);
        glow.material.color.setRGB(lr, lg * 0.95, lb * 0.9).multiplyScalar(clamp(0.25 + P * 1.4, 0, 1.6) * (0.4 + 0.6 * fadeA) * U.uExpo.value * 1.6);
      }

      // shock and Wilson cloud
      const Rs = fx.shockR(t), ps = fx.pAir(Rs);
      shock.visible = t > 0 && Rs > R * 1.02 && ps > 0.3;
      if (shock.visible) {
        shock.position.set(0, fx.hob, 0); shock.scale.setScalar(Rs);
        shU.uA.value = clamp(Math.log10(ps + 1) * 0.35, 0, 0.6);
      }
      const tW0 = fx.arrival(fx.rings.psi5 * 0.6 + fx.Rfb), tW1 = fx.arrival(Math.max(fx.rings.psi3, fx.Rfb * 2.5) * 1.2);
      wilson.visible = opt.humid && fx.hob > fx.RfbAir * 0.5 && t > tW0 && t < tW1 * 2.2;
      if (wilson.visible) {
        wilson.position.set(0, fx.hob, 0); wilson.scale.setScalar(Math.max(Rs * 0.82, fx.Rfb * 1.6));
        wcU.uA.value = smooth(tW0, tW0 * 1.4 + 0.05, t) * (1 - smooth(tW1, tW1 * 2.2, t)) * 0.75;
      }
      groundU.uShockG.value = Math.sqrt(Math.max(0, Rs * Rs - fx.hob * fx.hob));

      // cloud
      const wind = (opt.windKmh || 0) / 3.6 * Math.max(t, 0) * 0.55;
      const wa = (opt.windDeg || 0) * Math.PI / 180; // toward; north = -z
      cU.uWind.value.set(Math.sin(wa) * wind, -Math.cos(wa) * wind);
      cU.uCap.value.set(0, cl.cy, 0);
      cU.uCapR.value = cl.r; cU.uCapV.value = cl.v;
      cU.uStemR.value = Math.max(cl.r * 0.16, fx.Rfb * 0.25) * (0.7 + 0.5 * fx.contact);
      cU.uStemFill.value = t > 2 * fx.tMax ? (t - 2 * fx.tMax) * cU.uRise.value * 1.3 : 0;
      cU.uSurge.value = groundU.uShockG.value;
      cU.uCA.value = smooth(4 * fx.tMax, 25 * fx.tMax, t) * 0.75;
      cU.uRoll.value = Math.log(1 + Math.max(t, 0) / (0.15 * fx.riseTau + 0.5)) * 2.6;
      const tg = 3 + 4 * Math.pow(fx.W, 0.2);
      const [gr, gg, gb] = blackbody(clamp(1800 * Math.exp(-t / tg) + 900, 900, 4000));
      cU.uGlowC.value.setRGB(gr, gg * 0.8, gb * 0.5).multiplyScalar(4.0);
      cU.uGlowA.value = Math.exp(-t / tg) * smooth(3 * fx.tMax, 8 * fx.tMax, t) + 0.06 * Math.exp(-t / (tg * 4));
      cU.uEarly.value = 0.75 * Math.exp(-t / (tg * 3));
      cU.uPile.value = opt.humid ? smooth(0.06 * fx.riseTau, 0.15 * fx.riseTau, t) * (1 - smooth(0.4 * fx.riseTau, 1.2 * fx.riseTau, t)) : 0;
      cloud.visible = t > 0;
      debris.visible = buildings.visible = true;

      placeCamera(t);
      const vh = renderer.domElement.height / renderer.getPixelRatio();
      uProj.value = vh / (2 * Math.tan(camera.fov * Math.PI / 360));
      U.uFogD.value = 1 / (90000 + 3 * fx.top);
      skyU.uHor.value.copy(U.uFogCol.value);
    }

    function render() { renderer.render(scene, camera); }
    function resize() {
      const r = host.getBoundingClientRect();
      renderer.setSize(Math.max(1, r.width), Math.max(1, r.height), false);
      renderer.domElement.style.width = r.width + "px"; renderer.domElement.style.height = r.height + "px";
      camera.aspect = r.width / Math.max(1, r.height);
      camera.updateProjectionMatrix();
    }
    function dispose() { renderer.dispose(); renderer.domElement.remove(); }

    const api = {
      setup, update, render, resize, setView, dispose, renderer, camera, cam,
      get deliveryStart() { return deliv ? deliv.t0 : 0; },
      get free() { return cam.free; },
      cameraState() { // distance to the burst and what the blast will do at the camera
        if (!fx) return null;
        const p = camera.position, rc = Math.hypot(p.x, p.z), R = Math.hypot(rc, p.y - fx.hob);
        return { R, rc, arrival: fx.arrival(R), psi: fx.pAir(R) };
      },
      stats() { return { buildings: bGeo.instanceCount, debris: dGeo.drawRange.count, cloud: cGeo.drawRange.count, calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; },
    };
    window.addEventListener("resize", resize);
    resize();
    return api;
  }

  return { create, blackbody };
})();
