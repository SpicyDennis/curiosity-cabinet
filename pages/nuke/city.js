// Ground Zero: the city and the land around it, for the 3D view.
//   Terrain    real elevation (fine grid near ground zero, coarse to the horizon), displaced on the GPU.
//   Ground     OpenStreetMap land classes painted as water, parks and forest, fields, open country,
//              streets and built-up land, with detail noise, slopes and reflective water.
//   Buildings  real OSM footprints (with courtyards) extruded to their mapped heights. Walls are cut into
//              pieces a couple of floors tall; when the blast arrives each piece either stays, drops into
//              the rubble pile, or is thrown and tumbles to the ground, all computed in the vertex shader
//              from the time and a per-building record in a float texture.
//   Filler     where real data runs out: one building per quadtree cell, checked against an occupancy
//              raster of everything already placed, so no two buildings overlap.
//   Trees      in parks, forests and streets; stripped and blown down by the blast, scorched by the heat.
window.GZCity = (() => {
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const extent = (fx) => {
    const r = fx.rings, G = clamp(Math.max(r.psi1 * 1.15, r.psi5 * 2.2, 2500), 2500, 45000);
    return { G, Gw: clamp(G * 5, 25000, 150000) };
  };
  const CLASS_A = (c) => 255 - 25 * c; // land class stored in the ground texture's alpha

  function create(THREE, scene, K) {
    const { U, mat, COMMON, Q, uProj } = K;

    // ---------- ground ----------
    const groundGeo = (() => {
      const NR = 240, NS = 256, pos = [], idx = [];
      pos.push(0, 0, 0);
      for (let i = 1; i <= NR; i++) {
        const r = 6 * Math.pow(400000 / 6, (i - 1) / (NR - 1));
        for (let j = 0; j < NS; j++) { const a = (j + (i & 1) * 0.5) / NS * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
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
    const blank = new THREE.DataTexture(new Uint8Array([90, 95, 60, CLASS_A(6)]), 1, 1); blank.needsUpdate = true;
    const blankH = new THREE.DataTexture(new Uint16Array([0]), 1, 1, THREE.RedFormat, THREE.HalfFloatType); blankH.needsUpdate = true;
    const gU = {
      uMap: { value: blank }, uWide: { value: blank }, uHasF: { value: 0 }, uHasW: { value: 0 }, uG: { value: 5000 }, uGw: { value: 25000 },
      uHF: { value: blankH }, uHW: { value: blankH }, uHasHF: { value: 0 }, uHasHW: { value: 0 }, uHFe: { value: 5000 }, uHWe: { value: 25000 },
      uCrR: { value: 0 }, uCrD: { value: 0 }, uCrT: { value: 0 }, uBurnR: { value: 0 }, uFireR: { value: 0 }, uTm: { value: 0.1 },
      uShockG: { value: 0 }, uVitR: { value: 0 }, uZen: { value: new THREE.Color(0.16, 0.32, 0.62) },
    };
    const TERRAIN = `
      uniform sampler2D uHF, uHW; uniform float uHasHF, uHasHW, uHFe, uHWe, uCrR, uCrD, uCrT;
      float edgeW(vec2 p, float e){ vec2 q = abs(p) / e; return 1.0 - smoothstep(0.86, 0.985, max(q.x, q.y)); }
      float terr(vec2 p){
        float h = 0.0;
        if (uHasHW > 0.5) h = texture2D(uHW, p / (2.0 * uHWe) + 0.5).r * edgeW(p, uHWe);
        if (uHasHF > 0.5) { float w = edgeW(p, uHFe); if (w > 0.0) h = mix(h, texture2D(uHF, p / (2.0 * uHFe) + 0.5).r, w); }
        return h;
      }
      float crater(float r){
        if (uCrR <= 0.0) return 0.0;
        float k = smoothstep(uCrT, uCrT * 6.0, uTime), x = r / uCrR;
        float y = x < 1.0 ? -uCrD * (1.0 - x * x) : 0.0;
        return (y + uCrD * 0.28 * exp(-pow((x - 1.05) / 0.32, 2.0))) * k;
      }
      float height(vec2 p){ return terr(p) + crater(length(p)); }`;
    const ground = new THREE.Mesh(groundGeo, mat({
      uniforms: gU,
      vertexShader: COMMON + TERRAIN + `varying vec3 vW; varying vec3 vN;
        void main(){
          vec2 p = position.xz;
          float r = length(p), e = max(r * 0.004, 3.0);
          float h = height(p);
          vec3 n = normalize(vec3(height(p - vec2(e, 0.0)) - height(p + vec2(e, 0.0)), 2.0 * e, height(p - vec2(0.0, e)) - height(p + vec2(0.0, e))));
          vN = n;
          vW = vec3(p.x, h, p.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: COMMON + `uniform sampler2D uMap, uWide; uniform float uHasF, uHasW, uG, uGw, uBurnR, uFireR, uTm, uShockG, uVitR, uCrR; uniform vec3 uZen;
        varying vec3 vW; varying vec3 vN;
        void main(){
          vec2 xz = vW.xz; float m = max(abs(xz.x), abs(xz.y)), r = length(xz);
          vec4 tex = vec4(0.30, 0.33, 0.19, (255.0 - 150.0) / 255.0);
          if (uHasW > 0.5 && m < uGw) tex = texture2D(uWide, xz / (2.0 * uGw) + 0.5);
          if (uHasF > 0.5 && m < uG) tex = mix(tex, texture2D(uMap, xz / (2.0 * uG) + 0.5), 1.0 - smoothstep(0.93 * uG, uG, m));
          float cls = floor((1.0 - tex.a) * 255.0 / 25.0 + 0.5);
          vec3 base = tex.rgb;
          float n1 = noise3(vec3(xz / 23.0, 1.0)), n2 = noise3(vec3(xz / 170.0, 2.0)), n3 = noise3(vec3(xz / 900.0, 3.0)), n4 = noise3(vec3(xz / 6.0, 4.0));
          vec3 N = normalize(vN);
          vec3 c;
          if (cls > 0.5 && cls < 1.5) {
            // water: a dark body with sky reflected at glancing angles and a sun glint
            vec3 V = normalize(cameraPosition - vW);
            vec3 wn = normalize(vec3((noise3(vec3(xz / 17.0, 5.0)) - 0.5) * 0.06, 1.0, (noise3(vec3(xz / 13.0, 6.0)) - 0.5) * 0.06));
            float fres = 0.03 + 0.9 * pow(1.0 - max(dot(wn, V), 0.0), 5.0);
            vec3 R = reflect(-V, wn);
            vec3 sky = mix(uFogCol, uZen, pow(max(R.y, 0.0), 0.5));
            c = mix(vec3(0.015, 0.04, 0.05) * lightAt(wn, vW), sky, fres);
            c += uSunCol * pow(max(dot(R, uSun), 0.0), 400.0) * 6.0;
            vec3 Lf = normalize(uFbPos - vW);
            c += uFbCol * pow(max(dot(R, Lf), 0.0), 60.0) * (uFbR * uFbR) / (dot(uFbPos - vW, uFbPos - vW) + uFbR * uFbR) * 2.0;
          } else {
            if (cls < 0.5) base *= (0.8 + 0.35 * n1) * (0.88 + 0.24 * hash3(vec3(floor(xz / 70.0), 7.0)));         // built-up
            else if (cls < 2.5) base *= (0.62 + 0.55 * n1 * n2 + 0.25 * n4) * (0.85 + 0.3 * n3);                  // parks and forest
            else if (cls < 3.5) base *= 0.9 + 0.2 * n4;                                                          // streets
            else if (cls < 4.5) base *= 0.85 + 0.25 * n1;                                                        // under buildings
            else if (cls < 5.5) {                                                                                // fields
              vec2 cell = floor((xz + vec2(n3 * 90.0)) / vec2(240.0, 160.0));
              float h = hash3(vec3(cell, 11.0));
              vec3 f = h < 0.25 ? vec3(0.36, 0.38, 0.16) : h < 0.5 ? vec3(0.46, 0.41, 0.22) : h < 0.75 ? vec3(0.26, 0.33, 0.13) : vec3(0.40, 0.33, 0.22);
              float rows = 0.92 + 0.08 * sin((h > 0.5 ? xz.x : xz.y) * 0.9);
              base = f * rows * (0.85 + 0.3 * n1);
            } else base = mix(vec3(0.25, 0.31, 0.14), vec3(0.38, 0.36, 0.22), n2) * (0.75 + 0.45 * n1) * (0.9 + 0.2 * n4); // open country
            float steep = 1.0 - N.y;
            base = mix(base, vec3(0.34, 0.31, 0.28) * (0.75 + 0.5 * n1), smoothstep(0.22, 0.5, steep));
            float tb = smoothstep(uTm, uTm * 8.0, uTime);
            base *= 1.0 - 0.75 * tb * smoothstep(uBurnR, uBurnR * 0.55, r);
            base = mix(base, vec3(0.05, 0.045, 0.04), tb * smoothstep(uVitR, uVitR * 0.8, r));
            if (uCrR > 0.0) base = mix(base, vec3(0.2, 0.17, 0.14), smoothstep(uCrR * 1.5, uCrR * 1.1, r) * smoothstep(uTm, uTm * 6.0, uTime));
            base = mix(base, base * vec3(0.9, 0.8, 0.68), 0.35 * step(r, uShockG));
            c = base * lightAt(N, vW);
            vec2 cell = floor(xz / 55.0);
            float h = hash3(vec3(cell, 3.0));
            float fireOn = step(0.82, h) * step(r, uFireR) * smoothstep(2.0 + 30.0 * hash3(vec3(cell, 9.0)), 12.0 + 40.0 * h, uTime);
            vec2 f = fract(xz / 55.0) - 0.5;
            c += vec3(4.0, 1.4, 0.3) * fireOn * (0.6 + 0.4 * sin(uTime * 7.0 + h * 40.0)) * smoothstep(0.5, 0.1, length(f));
          }
          gl_FragColor = vec4(finish(c, vW), 1.0);
        }`,
    }));
    ground.frustumCulled = false;
    scene.add(ground);

    // ---------- buildings: one mesh of breakable pieces ----------
    const BW = 1024; // data texture width (3 texels per building)
    const bU = { uB: { value: null }, uQ3: { value: 8 }, uTm: { value: 0.1 } };
    const bMat = mat({
      uniforms: bU, side: THREE.DoubleSide,
      vertexShader: COMMON + `uniform highp sampler2D uB; uniform float uQ3, uTm;
        attribute vec4 aFrag; attribute vec2 aUV;
        varying vec3 vW, vN, vAlb; varying vec2 vUV; varying float vFire, vChar, vGlow, vBroken, vRoof, vInner;
        vec4 bt(int k){ int i = int(aFrag.w + 0.5) * 3 + k; return texelFetch(uB, ivec2(i % ${BW}, i / ${BW}), 0); }
        vec3 rotA(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
        void main(){
          vec4 t0 = bt(0), t1 = bt(1), t2 = bt(2);
          float ta = t1.x, psi = t1.y, q = t1.z, tv = t1.w, seed = t2.x, strength = t2.y;
          if (uTime >= tv) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // vaporized
          vec3 c = aFrag.xyz, off = position - c, n = normal;
          float base = t0.z, H = max(t0.w - base, 1.0), tt = uTime - ta;
          float f1 = hash3(c * 0.173 + seed), f2 = hash3(c * 0.311 + seed * 1.7), f3 = hash3(c * 0.057 + seed * 2.3);
          float sev = smoothstep(strength, strength * 2.2, psi);
          float relH = clamp((c.y - base) / H, 0.0, 1.0);
          vec2 rad = normalize(t0.xy + vec2(1e-3));
          float pFly = sev * clamp(0.12 + 0.6 * smoothstep(8.0, 40.0, psi) + 0.35 * relH * smoothstep(4.0, 15.0, psi), 0.0, 0.96);
          vec3 pos = position;
          if (tt > 0.0 && f1 < pFly) {
            // thrown: ballistic, tumbling, stops when it lands
            float tau = max(tt - f2 * 0.2, 0.0);
            float sp = (3.0 + 2.8 * sqrt(psi)) * (0.35 + 0.9 * f3) * (0.55 + 0.6 * relH);
            vec3 v = vec3(rad.x * sp + (f2 - 0.5) * sp * 0.6, (1.0 + 9.0 * f2) * (0.4 + relH), rad.y * sp + (f3 - 0.5) * sp * 0.6);
            float drop = max(c.y - base, 0.0);
            float tg = (v.y + sqrt(v.y * v.y + 19.6 * drop)) / 9.8;
            float tc = min(tau, tg);
            vec3 cc = c + v * tc + vec3(0.0, -4.9 * tc * tc, 0.0);
            vec3 ax = normalize(vec3(f1 - 0.5, f2 - 0.5, f3 - 0.5) + 1e-3);
            float ang = (2.0 + 7.0 * f2) * tc;
            off = rotA(off, ax, ang); n = rotA(n, ax, ang);
            pos = cc + off;
          } else if (tt > 0.0 && sev > 0.0) {
            // collapses into the rubble pile: drops under gravity, slumps outward and tilts
            float tau = max(tt - 0.1 - f2 * 0.35, 0.0);
            float target = base + (c.y - base) * mix(0.28, 0.05, sev) * (0.55 + 0.9 * f3);
            float fall = max(c.y - target, 0.01);
            float d = min(4.9 * tau * tau, fall), prog = d / fall;
            vec3 cc = c - vec3(0.0, d, 0.0);
            cc.xz += (rad * (2.0 + 9.0 * f3) + vec2(f1 - 0.5, f2 - 0.5) * 7.0) * prog * sev;
            vec3 ax = normalize(vec3(f2 - 0.5, 0.0, f3 - 0.5) + 1e-3);
            float ang = prog * sev * (0.25 + 1.3 * f1);
            off = rotA(off, ax, ang); n = rotA(n, ax, ang);
            pos = cc + off;
          } else if (tt > 0.0) {
            // still standing: leans a little away from the blast
            float lean = smoothstep(0.45 * strength, strength, psi) * 0.07 * hash1(seed * 5.3) * smoothstep(0.0, 1.5, tt);
            vec2 d = pos.xz - t0.xy; float al = dot(d, rad), up = pos.y - base, ca = cos(lean), sa = sin(lean);
            float nal = al * ca + up * sa; pos.y = base - al * sa + up * ca; pos.xz += rad * (nal - al);
            float nl = dot(n.xz, rad), nn = nl * ca + n.y * sa; n.y = -nl * sa + n.y * ca; n.xz += rad * (nn - nl);
          }
          vW = pos; vN = normalize(n); vUV = aUV;
          vRoof = aUV.y < -0.5 ? 1.0 : 0.0;
          float s = hash1(seed * 1.7);
          vAlb = s < 0.45 ? vec3(0.58, 0.56, 0.52) : s < 0.7 ? vec3(0.66, 0.58, 0.47) : s < 0.85 ? vec3(0.42, 0.47, 0.52) : s < 0.95 ? vec3(0.55, 0.38, 0.3) : vec3(0.75, 0.74, 0.7);
          vAlb *= 0.85 + 0.3 * hash1(seed * 9.1);
          float tb = smoothstep(uTm, uTm * 8.0, uTime);
          vChar = tb * smoothstep(uQ3 * 0.8, uQ3 * 3.0, q);
          vGlow = smoothstep(uQ3 * 25.0, uQ3 * 90.0, q) * exp(-max(uTime - uTm, 0.0) / (uTm * 25.0 + 2.0)) * step(uTm * 0.3, uTime);
          float tf = 3.0 + 40.0 * hash1(seed * 2.3);
          vFire = step(0.65, hash1(seed * 4.4)) * smoothstep(uQ3 * 1.1, uQ3 * 1.6, q) * smoothstep(tf, tf + 15.0, uTime);
          vBroken = step(0.0, tt) * smoothstep(0.4, 1.5, psi);
          gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
        }`,
      fragmentShader: COMMON + `varying vec3 vW, vN, vAlb; varying vec2 vUV; varying float vFire, vChar, vGlow, vBroken, vRoof;
        void main(){
          vec3 n = normalize(vN);
          if (!gl_FrontFacing) n = -n;
          vec3 alb = vAlb; float win = 0.0;
          if (vRoof > 0.5) alb = mix(vec3(0.33, 0.33, 0.32), vAlb * 0.7, 0.5) * (0.85 + 0.3 * noise3(vW * 0.3));
          else if (gl_FrontFacing) {
            win = step(0.4, fract(vUV.y / 3.3)) * step(0.3, fract(vUV.x / 3.0)) * step(2.6, vUV.y);
            alb = mix(alb, mix(vec3(0.2, 0.25, 0.3), vec3(0.03), vBroken), win * 0.8);
          } else alb *= 0.45; // the inside of a wall
          alb *= 1.0 - 0.82 * vChar;
          float ao = mix(0.6, 1.0, clamp(vUV.y / 12.0, 0.0, 1.0));
          vec3 c = alb * lightAt(n, vW) * (vRoof > 0.5 ? 1.0 : ao);
          float fl = floor(vUV.y / 3.3) + floor(vUV.x / 3.0) * 7.0;
          c += vec3(3.2, 1.2, 0.25) * vFire * win * step(0.55, hash1(fl + vAlb.x * 31.0)) * (0.55 + 0.45 * sin(uTime * (6.0 + 5.0 * hash1(fl)) + fl));
          c += vec3(6.0, 2.6, 0.9) * vGlow;
          gl_FragColor = vec4(finish(c, vW), 1.0);
        }`,
    });
    let bMesh = null;

    // ---------- trees ----------
    const treeGeo = (() => {
      const trunk = new THREE.CylinderGeometry(0.12, 0.2, 2.4, 5).translate(0, 1.2, 0).toNonIndexed();
      const crown = new THREE.IcosahedronGeometry(1.35, 1).scale(1, 1.25, 1).translate(0, 3.4, 0).toNonIndexed();
      const g = new THREE.InstancedBufferGeometry();
      const pos = new Float32Array([...trunk.attributes.position.array, ...crown.attributes.position.array]);
      const nor = new Float32Array([...trunk.attributes.normal.array, ...crown.attributes.normal.array]);
      const part = new Float32Array(pos.length / 3); part.fill(1, trunk.attributes.position.count);
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      g.setAttribute("aPart", new THREE.BufferAttribute(part, 1));
      return g;
    })();
    const tA = new THREE.InstancedBufferAttribute(new Float32Array(Q.trees * 4), 4), tB = new THREE.InstancedBufferAttribute(new Float32Array(Q.trees * 4), 4);
    treeGeo.setAttribute("tA", tA); treeGeo.setAttribute("tB", tB);
    treeGeo.instanceCount = 0;
    const trees = new THREE.Mesh(treeGeo, mat({
      uniforms: bU,
      vertexShader: COMMON + `uniform float uQ3, uTm; attribute vec4 tA, tB; attribute float aPart;
        varying vec3 vW, vN, vCol; varying float vFire;
        void main(){
          float ta = tB.x, psi = tB.y, q = tB.z, tv = tB.w;
          if (uTime >= tv) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float seed = hash3(vec3(tA.xz * 0.131, 1.0)), tt = uTime - ta;
          vec3 p = position * tA.w, n = normal;
          float strip = smoothstep(2.0, 6.0, psi) * smoothstep(0.0, 0.4, tt);
          if (aPart > 0.5) { vec3 cc = vec3(0.0, 3.4 * tA.w, 0.0); p = cc + (p - cc) * (1.0 - 0.8 * strip); }
          float ang = min(smoothstep(3.0, 9.0, psi) * (0.9 + 0.6 * seed) * smoothstep(0.0, 1.0 + seed, tt), 1.52);
          ang += step(0.0, tt) * 0.14 * smoothstep(0.4, 3.0, psi) * sin(tt * 7.0 + seed * 6.0) * exp(-max(tt, 0.0) * 0.8);
          vec2 rad = normalize(tA.xz + vec2(1e-3));
          float al = dot(p.xz, rad), ca = cos(ang), sa = sin(ang);
          float nal = al * ca + p.y * sa; p.y = -al * sa + p.y * ca; p.xz += rad * (nal - al);
          float nl = dot(n.xz, rad), nn = nl * ca + n.y * sa; n.y = -nl * sa + n.y * ca; n.xz += rad * (nn - nl);
          vW = tA.xyz + p; vN = normalize(n);
          float tb = smoothstep(uTm, uTm * 8.0, uTime), ch = tb * smoothstep(uQ3 * 0.7, uQ3 * 2.5, q);
          vec3 leaf = mix(vec3(0.13, 0.22, 0.07), vec3(0.24, 0.3, 0.1), seed) * (0.8 + 0.4 * hash3(position * 3.1));
          leaf = mix(leaf, vec3(0.28, 0.2, 0.1), smoothstep(uQ3 * 0.4, uQ3, q) * tb);   // leaves scorched brown
          vCol = aPart > 0.5 ? leaf : vec3(0.2, 0.15, 0.1);
          vCol *= 1.0 - 0.85 * ch;
          vFire = aPart * step(0.6, seed) * smoothstep(uQ3 * 1.2, uQ3 * 2.0, q) * smoothstep(4.0 + 30.0 * seed, 14.0 + 30.0 * seed, uTime) * (1.0 - strip * 0.7);
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: COMMON + `varying vec3 vW, vN, vCol; varying float vFire;
        void main(){
          vec3 c = vCol * lightAt(normalize(vN), vW);
          c += vec3(3.0, 1.1, 0.2) * vFire * (0.5 + 0.5 * sin(uTime * 9.0 + vW.x));
          gl_FragColor = vec4(finish(c, vW), 1.0);
        }`,
    }));
    trees.frustumCulled = false;
    scene.add(trees);

    // ---------- small debris chips ----------
    const dGeo = new THREE.BufferGeometry();
    const dO = new Float32Array(Q.debris * 4), dV = new Float32Array(Q.debris * 4);
    dGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Q.debris * 3), 3));
    dGeo.setAttribute("aO", new THREE.BufferAttribute(dO, 4));
    dGeo.setAttribute("aV", new THREE.BufferAttribute(dV, 4));
    dGeo.setDrawRange(0, 0);
    const debris = new THREE.Points(dGeo, mat({
      uniforms: { uProj },
      vertexShader: COMMON + `attribute vec4 aO, aV; uniform float uProj; varying vec3 vW;
        void main(){
          float tau = uTime - aO.w;
          if (tau <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          float h0 = fract(aV.w) * 400.0;           // height above its landing ground
          float tg = (aV.y + sqrt(aV.y * aV.y + 19.6 * h0)) / 9.8, tc = min(tau, tg);
          vec3 p = aO.xyz + vec3(aV.x, 0.0, aV.z) * tc + vec3(0.0, aV.y * tc - 4.9 * tc * tc, 0.0);
          vW = p;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(floor(aV.w) * 0.5 * uProj / -mv.z, 1.2, 20.0);
        }`,
      fragmentShader: COMMON + `varying vec3 vW; void main(){ gl_FragColor = vec4(finish(vec3(0.17, 0.15, 0.13) * lightAt(vec3(0.0, 1.0, 0.0), vW), vW), 1.0); }`,
    }));
    debris.frustumCulled = false;
    scene.add(debris);

    // ---------- helpers ----------
    function halfTex(g) {
      const n = g.size * g.size, u = new Uint16Array(n);
      for (let i = 0; i < n; i++) u[i] = THREE.DataUtils.toHalfFloat(g.h[i]);
      const t = new THREE.DataTexture(u, g.size, g.size, THREE.RedFormat, THREE.HalfFloatType);
      t.minFilter = t.magFilter = THREE.LinearFilter; t.flipY = false; t.needsUpdate = true;
      return t;
    }
    // Paint a map raster as ground: realistic base colour in RGB, land class in alpha.
    function paint(reg) {
      if (!reg || !reg.ok || !reg.clean) return null;
      const { ctx, size, mpp } = reg;
      const d = ctx.getImageData(0, 0, size, size).data, out = new Uint8Array(size * size * 4), cls = new Uint8Array(size * size);
      const PAL = [[0.31, 0.30, 0.28], [0.07, 0.13, 0.17], [0.05, 0.09, 0.035], [0.16, 0.16, 0.17], [0.30, 0.29, 0.27], [0.40, 0.39, 0.2], [0.29, 0.33, 0.17]];
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const c = GZMap.classify(d[i], d[i + 1], d[i + 2]);
        cls[p] = c;
        const col = PAL[c];
        out[i] = col[0] * 255; out[i + 1] = col[1] * 255; out[i + 2] = col[2] * 255; out[i + 3] = CLASS_A(c);
      }
      const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
      t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8;
      t.needsUpdate = true;
      return { tex: t, cls, size, mpp };
    }

    let terrainAt = () => 0, tops = new Float32Array(0);
    let stats = { buildings: 0, real: 0, filler: 0, pieces: 0, trees: 0 };

    // ---------- setup ----------
    function setup(fx, o, rand) {
      const { G, Gw } = extent(fx);
      const rr = fx.rings;
      // terrain
      for (const k of ["uHF", "uHW"]) if (gU[k].value !== blankH) gU[k].value.dispose();
      gU.uHF.value = o.terr ? halfTex(o.terr) : blankH; gU.uHasHF.value = o.terr ? 1 : 0; gU.uHFe.value = o.terr ? o.terr.size * o.terr.mpp / 2 : 1;
      gU.uHW.value = o.terrW ? halfTex(o.terrW) : blankH; gU.uHasHW.value = o.terrW ? 1 : 0; gU.uHWe.value = o.terrW ? o.terrW.size * o.terrW.mpp / 2 : 1;
      terrainAt = GZWorld.sampler(o.terr, o.terrW);
      // ground
      for (const k of ["uMap", "uWide"]) if (gU[k].value !== blank) gU[k].value.dispose();
      const geo = paint(o.region), wide = paint(o.wide);
      gU.uMap.value = geo ? geo.tex : blank; gU.uHasF.value = geo ? 1 : 0; gU.uG.value = geo ? geo.size * geo.mpp / 2 : G;
      gU.uWide.value = wide ? wide.tex : blank; gU.uHasW.value = wide ? 1 : 0; gU.uGw.value = wide ? wide.size * wide.mpp / 2 : Gw;
      gU.uCrR.value = fx.craterR; gU.uCrD.value = fx.craterD; gU.uCrT.value = fx.tMax * 0.5;
      gU.uBurnR.value = rr.burn3 * 0.9; gU.uFireR.value = Math.min(rr.burn3 * 0.85, G); gU.uTm.value = fx.tMax;
      gU.uVitR.value = fx.hob < fx.Rfb ? Math.sqrt(Math.max(0, fx.Rfb ** 2 - fx.hob ** 2)) * 0.9 : 0;

      // occupancy raster: real footprints first, then each filler building as it is placed
      const occN = geo ? geo.size : 1024, occM = geo ? geo.mpp : 2 * G / 1024;
      const occ = (() => {
        const c = document.createElement("canvas"); c.width = c.height = occN;
        const g = c.getContext("2d", { willReadFrequently: true });
        g.fillStyle = "#fff";
        for (const b of (o.real ? o.real.list : [])) {
          g.beginPath();
          for (let i = 0; i < b.outer.length; i += 2) { const x = b.outer[i] / occM + occN / 2, y = b.outer[i + 1] / occM + occN / 2; i ? g.lineTo(x, y) : g.moveTo(x, y); }
          g.closePath(); g.fill();
        }
        const d = g.getImageData(0, 0, occN, occN).data, a = new Uint8Array(occN * occN);
        for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] > 20 ? 1 : 0;
        return a;
      })();
      const occAt = (x, z) => { const px = Math.floor(x / occM + occN / 2), py = Math.floor(z / occM + occN / 2); return px < 0 || py < 0 || px >= occN || py >= occN ? 0 : occ[py * occN + px]; };
      const occFree = (x0, z0, x1, z1) => {
        const a = Math.floor(x0 / occM + occN / 2), b = Math.floor(z0 / occM + occN / 2), c = Math.ceil(x1 / occM + occN / 2), d = Math.ceil(z1 / occM + occN / 2);
        if (a < 0 || b < 0 || c >= occN || d >= occN) return false;
        for (let y = b; y <= d; y++) for (let x = a; x <= c; x++) if (occ[y * occN + x]) return false;
        return true;
      };
      const occFill = (x0, z0, x1, z1) => {
        const a = Math.floor(x0 / occM + occN / 2), b = Math.floor(z0 / occM + occN / 2), c = Math.ceil(x1 / occM + occN / 2), d = Math.ceil(z1 / occM + occN / 2);
        for (let y = Math.max(b, 0); y <= Math.min(d, occN - 1); y++) for (let x = Math.max(a, 0); x <= Math.min(c, occN - 1); x++) occ[y * occN + x] = 1;
      };
      const clsAt = (x, z) => { if (!geo) return 0; const px = Math.floor(x / geo.mpp + geo.size / 2), py = Math.floor(z / geo.mpp + geo.size / 2); return px < 0 || py < 0 || px >= geo.size || py >= geo.size ? 6 : geo.cls[py * geo.size + px]; };
      const gauss = () => { const u = rand() || 1e-9, v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2832 * v); };
      const typicalH = (x, z) => { const dens = o.density(x, -z); return clamp((1 + Math.round(clamp(dens / 3500, 0, 6) * Math.exp(0.45 * gauss()))) * 3.3, 3.5, 60); };

      // real buildings (heights from OSM; where OSM has none, a typical height for the neighbourhood)
      const list = [];
      for (const b of (o.real ? o.real.list : [])) {
        let h = b.h;
        if (b.est) h = b.area < 60 ? 3.5 : Math.max(h, typicalH(b.cx, b.cz));
        list.push({ outer: b.outer, holes: b.holes, h, minH: b.minH, cx: b.cx, cz: b.cz, real: 1 });
      }
      const nReal = list.length;
      // filler: a quadtree of cells sized to the distance, one building per free cell
      const covered = o.real ? o.real.covered : 0, want = Q.buildings + Q.filler - nReal;
      const cellFor = (r) => clamp(16 + r * 0.011, 24, 170);
      const stack = [[-G, -G, 2 * G]];
      const leaves = [];
      while (stack.length) {
        const [x0, z0, s] = stack.pop();
        const cx = x0 + s / 2, cz = z0 + s / 2;
        const near = Math.max(0, Math.hypot(cx, cz) - s * 0.71), far = Math.hypot(cx, cz) + s * 0.71;
        if (far < covered || near > G) continue;
        if (s > cellFor(Math.max(near, 1)) * 1.4) { const h = s / 2; stack.push([x0, z0, h], [x0 + h, z0, h], [x0, z0 + h, h], [x0 + h, z0 + h, h]); continue; }
        const r = Math.hypot(cx, cz);
        if (r < covered || r > G) continue;
        leaves.push([x0, z0, s, r]);
      }
      for (let i = leaves.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [leaves[i], leaves[j]] = [leaves[j], leaves[i]]; }
      leaves.sort((a, b) => a[3] - b[3]);
      let nFill = 0;
      for (const [x0, z0, s, r] of leaves) {
        if (nFill >= want) break;
        const cx = x0 + s / 2, cz = z0 + s / 2, c = clsAt(cx, cz);
        if (c === 1 || c === 2 || c === 3) continue;
        const dens = o.density(cx, -cz);
        const p = (c === 5 || c === 6) ? 0.03 : clamp(dens / 2500, 0.08, 0.95);
        if (rand() > p) continue;
        // real-world sizes: houses in the suburbs, blocks downtown; big cells get several
        const size = dens > 9000 ? 22 + 26 * rand() : dens > 3500 ? 13 + 15 * rand() : 8 + 8 * rand();
        const per = Math.max(1, Math.min(4, Math.floor(s / (size * 1.8)) ** 2));
        const sub = per >= 4 ? s / 2 : s;
        for (let q = 0; q < per && nFill < want; q++) {
          const sx = per >= 4 ? x0 + (q & 1) * sub : x0, sz = per >= 4 ? z0 + (q >> 1) * sub : z0;
          const w = Math.min(size * (0.8 + 0.4 * rand()), sub * 0.8), d = Math.min(size * (0.7 + 0.5 * rand()), sub * 0.8);
          const bx0 = sx + (sub - w) * (0.1 + 0.8 * rand()), bz0 = sz + (sub - d) * (0.1 + 0.8 * rand());
          const qc = clsAt(bx0 + w / 2, bz0 + d / 2);
          if (qc === 1 || qc === 2 || qc === 3) continue;
          if (!occFree(bx0 - 2, bz0 - 2, bx0 + w + 2, bz0 + d + 2)) continue;
          occFill(bx0, bz0, bx0 + w, bz0 + d);
          let h = typicalH(bx0, bz0);
          if (dens < 3500) h = Math.min(h, 4 + 4 * rand());
          if (dens > 12000 && rand() < 0.06) h = clamp(h * 3, 50, 300);
          list.push({ outer: new Float32Array([bx0, bz0, bx0 + w, bz0, bx0 + w, bz0 + d, bx0, bz0 + d]), holes: [], h, minH: 0, cx: bx0 + w / 2, cz: bz0 + d / 2, real: 0 });
          nFill++;
        }
      }

      // blast, heat and fireball for each building
      const fbTimeTo = (dist) => {
        if (dist > fx.Rfb * 1.12) return 1e9;
        let lo = 0, hi = 30 * fx.tMax;
        if (fx.fireballR(hi) < dist) return 1e9;
        for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (fx.fireballR(m) >= dist) hi = m; else lo = m; }
        return hi;
      };
      const hasT = !!(o.terr || o.terrW);
      const los = (x, y, z) => { // hills between the fireball and this point block the heat
        if (!hasT) return 1;
        const by = fx.hob + 2;
        for (let i = 1; i < 18; i++) { const f = i / 18; if (terrainAt(x * f, z * f) > by + (y - by) * f + 3) return 0.1; }
        return 1;
      };
      const N = list.length;
      const data = new Float32Array(BW * Math.ceil(N * 3 / BW + 1) * 4);
      const B = []; // per building: base, top, breakable
      let estBreak = 0, estStatic = 0;
      const SEG0 = 7, PIECE0 = 6.5;
      for (let i = 0; i < N; i++) {
        const b = list[i];
        let base = Infinity;
        const step = Math.max(2, (b.outer.length >> 3) << 1);
        for (let k = 0; k < b.outer.length; k += step) base = Math.min(base, terrainAt(b.outer[k], b.outer[k + 1]));
        if (!isFinite(base)) base = terrainAt(b.cx, b.cz);
        const r = Math.hypot(b.cx, b.cz), top = base + b.h;
        const psi = fx.pGround(r), ta = fx.arrivalGround(r), q = fx.Q(r) * los(b.cx, base + b.h * 0.5, b.cz);
        const vap = fbTimeTo(Math.hypot(r, Math.max(fx.hob - Math.min(top, fx.hob), 0) + base * 0));
        const strength = (b.real ? 2.5 : 2.2) + 9.5 * (rand() * sm(4, 60, b.h) * 0.7 + 0.3 * rand());
        const breakable = vap > 1e8 && psi >= strength * 0.8;
        let per = 0, edges = 0;
        for (const ring of [b.outer, ...b.holes]) for (let k = 0; k < ring.length; k += 2) {
          const j = (k + 2) % ring.length, L = Math.hypot(ring[j] - ring[k], ring[j + 1] - ring[k + 1]);
          per += Math.ceil(L / SEG0) * Math.ceil((b.h - b.minH) / PIECE0); edges++;
        }
        if (breakable) estBreak += per; else estStatic += edges;
        B.push({ base, top, breakable });
        data.set([b.cx, b.cz, base, top, ta, psi, q, vap, rand() * 100, strength, b.minH, b.real], i * 12);
      }
      const k = estBreak > 0 ? Math.max(1, Math.sqrt(estBreak / Math.max(Q.pieces - estStatic, Q.pieces * 0.25))) : 1;
      const SEG = SEG0 * k, PIECE = PIECE0 * k;

      // geometry, two passes: count, then fill
      const tri = [];
      let nv = 0, ni = 0;
      for (let i = 0; i < N; i++) {
        const b = list[i], bb = B[i];
        const contour = [], holes = [];
        for (let k2 = 0; k2 < b.outer.length; k2 += 2) contour.push(new THREE.Vector2(b.outer[k2], b.outer[k2 + 1]));
        for (const h of b.holes) { const hh = []; for (let k2 = 0; k2 < h.length; k2 += 2) hh.push(new THREE.Vector2(h[k2], h[k2 + 1])); holes.push(hh); }
        let faces = [];
        try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { faces = []; }
        tri.push({ faces, pts: contour.concat(...holes) });
        for (const ring of [b.outer, ...b.holes]) for (let k2 = 0; k2 < ring.length; k2 += 2) {
          if (bb.breakable) {
            const j = (k2 + 2) % ring.length, L = Math.hypot(ring[j] - ring[k2], ring[j + 1] - ring[k2 + 1]);
            const q = Math.ceil(L / SEG) * Math.min(Math.ceil((b.h - b.minH) / PIECE), 60);
            nv += q * 4; ni += q * 6;
          } else { nv += 4; ni += 6; }
        }
        nv += bb.breakable ? faces.length * 3 : contour.length + holes.reduce((a, h) => a + h.length, 0);
        ni += faces.length * 3;
      }
      const P = new Float32Array(nv * 3), Nn = new Float32Array(nv * 3), F = new Float32Array(nv * 4), UV = new Float32Array(nv * 2);
      const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let v = 0, ix = 0;
      const vert = (x, y, z, nx, ny, nz, fx_, fy, fz, id, u, w) => {
        P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; Nn[v * 3] = nx; Nn[v * 3 + 1] = ny; Nn[v * 3 + 2] = nz;
        F[v * 4] = fx_; F[v * 4 + 1] = fy; F[v * 4 + 2] = fz; F[v * 4 + 3] = id; UV[v * 2] = u; UV[v * 2 + 1] = w; return v++;
      };
      let pieces = 0;
      for (let i = 0; i < N; i++) {
        const b = list[i], bb = B[i], y0 = b.minH > 0 ? bb.base + b.minH : bb.base - 3, y1 = bb.top;
        let uAcc = 0;
        const rings = [b.outer, ...b.holes];
        rings.forEach((ring, ri) => {
          let a2 = 0; for (let q = 0; q < ring.length; q += 2) { const j = (q + 2) % ring.length; a2 += ring[q] * ring[j + 1] - ring[j] * ring[q + 1]; }
          const sgn = (ri === 0 ? 1 : -1) * Math.sign(a2 || 1);
          for (let q = 0; q < ring.length; q += 2) {
            const j = (q + 2) % ring.length;
            const ax = ring[q], az = ring[q + 1], bx = ring[j], bz = ring[j + 1];
            const L = Math.hypot(bx - ax, bz - az) || 1e-3, nx = sgn * (bz - az) / L, nz = -sgn * (bx - ax) / L;
            const ns = bb.breakable ? Math.ceil(L / SEG) : 1, nh = bb.breakable ? Math.min(Math.ceil((b.h - b.minH) / PIECE), 60) : 1;
            for (let s = 0; s < ns; s++) {
              const f0 = s / ns, f1 = (s + 1) / ns;
              const x0 = ax + (bx - ax) * f0, z0 = az + (bz - az) * f0, x1 = ax + (bx - ax) * f1, z1 = az + (bz - az) * f1;
              for (let hh = 0; hh < nh; hh++) {
                const ya = hh === 0 ? y0 : bb.base + b.minH + (b.h - b.minH) * hh / nh, yb = bb.base + b.minH + (b.h - b.minH) * (hh + 1) / nh;
                const fcx = (x0 + x1) / 2, fcy = (ya + yb) / 2, fcz = (z0 + z1) / 2;
                const u0 = uAcc + L * f0, u1 = uAcc + L * f1;
                const A = vert(x0, ya, z0, nx, 0, nz, fcx, fcy, fcz, i, u0, ya - bb.base);
                const Bv = vert(x1, ya, z1, nx, 0, nz, fcx, fcy, fcz, i, u1, ya - bb.base);
                const C = vert(x1, yb, z1, nx, 0, nz, fcx, fcy, fcz, i, u1, yb - bb.base);
                const D = vert(x0, yb, z0, nx, 0, nz, fcx, fcy, fcz, i, u0, yb - bb.base);
                // wind so the outside is the front face: triangle ABC faces (-dz, 0, dx)
                if (-(z1 - z0) * nx + (x1 - x0) * nz > 0) { I[ix++] = A; I[ix++] = Bv; I[ix++] = C; I[ix++] = A; I[ix++] = C; I[ix++] = D; }
                else { I[ix++] = A; I[ix++] = C; I[ix++] = Bv; I[ix++] = A; I[ix++] = D; I[ix++] = C; }
                pieces++;
              }
            }
            uAcc += L;
          }
        });
        // roof
        const { faces, pts } = tri[i];
        if (bb.breakable) {
          for (const [a, b2, c] of faces) {
            const pa = pts[a], pb = pts[b2], pc = pts[c];
            const fcx = (pa.x + pb.x + pc.x) / 3, fcz = (pa.y + pb.y + pc.y) / 3;
            const up = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x) < 0;
            const A = vert(pa.x, y1, pa.y, 0, 1, 0, fcx, y1, fcz, i, 0, -1), Bv = vert(pb.x, y1, pb.y, 0, 1, 0, fcx, y1, fcz, i, 0, -1), C = vert(pc.x, y1, pc.y, 0, 1, 0, fcx, y1, fcz, i, 0, -1);
            if (up) { I[ix++] = A; I[ix++] = Bv; I[ix++] = C; } else { I[ix++] = A; I[ix++] = C; I[ix++] = Bv; }
            pieces++;
          }
        } else if (faces.length) {
          const start = v;
          for (const p of pts) vert(p.x, y1, p.y, 0, 1, 0, b.cx, y1, b.cz, i, 0, -1);
          for (const [a, b2, c] of faces) {
            const pa = pts[a], pb = pts[b2], pc = pts[c];
            const up = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x) < 0;
            if (up) { I[ix++] = start + a; I[ix++] = start + b2; I[ix++] = start + c; } else { I[ix++] = start + a; I[ix++] = start + c; I[ix++] = start + b2; }
          }
          pieces++;
        } else v += pts.length; // keep the count in step if triangulation failed
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(P, 3));
      geom.setAttribute("normal", new THREE.BufferAttribute(Nn, 3));
      geom.setAttribute("aFrag", new THREE.BufferAttribute(F, 4));
      geom.setAttribute("aUV", new THREE.BufferAttribute(UV, 2));
      geom.setIndex(new THREE.BufferAttribute(I, 1));
      geom.setDrawRange(0, ix);
      if (bMesh) { scene.remove(bMesh); bMesh.geometry.dispose(); }
      if (bU.uB.value) bU.uB.value.dispose();
      const dt = new THREE.DataTexture(data, BW, data.length / 4 / BW, THREE.RGBAFormat, THREE.FloatType);
      dt.minFilter = dt.magFilter = THREE.NearestFilter; dt.needsUpdate = true;
      bU.uB.value = dt; bU.uQ3.value = fx.Q3; bU.uTm.value = fx.tMax;
      bMesh = new THREE.Mesh(geom, bMat);
      bMesh.frustumCulled = false;
      scene.add(bMesh);

      // trees: parks and forests mostly, a few along streets, never on a building
      const TA = tA.array, TB = tB.array, NT = Q.trees, Rt = Math.min(G, 4500);
      let nt = 0;
      for (let tries = 0; nt < NT && tries < NT * 12; tries++) {
        const rr2 = rand() < 0.65 ? Rt * Math.sqrt(rand()) : G * Math.sqrt(rand());
        const th = rand() * 6.2832, x = Math.cos(th) * rr2, z = Math.sin(th) * rr2;
        const c = clsAt(x, z);
        const p = c === 2 ? 1 : c === 6 ? 0.22 : c === 0 ? 0.06 : c === 5 ? 0.02 : 0;
        if (rand() > p || occAt(x, z)) continue;
        const y = terrainAt(x, z), r = Math.hypot(x, z), s = c === 2 ? 2.2 + rand() * 2.8 : 1.6 + rand() * 2.2;
        TA.set([x, y - 0.2, z, s], nt * 4);
        TB.set([fx.arrivalGround(r), fx.pGround(r), fx.Q(r) * los(x, y + 5, z), fbTimeTo(Math.hypot(r, Math.max(fx.hob - y, 0)))], nt * 4);
        nt++;
      }
      treeGeo.instanceCount = nt;
      tA.needsUpdate = tB.needsUpdate = true;

      // debris chips and collapse dust from the buildings that fail
      let m = 0;
      const dust = [];
      for (let i = 0; i < N; i++) {
        const o4 = i * 12, psi = data[o4 + 5], strength = data[o4 + 9], ta = data[o4 + 4];
        if (data[o4 + 7] < 1e8 || psi < strength) continue;
        const b = list[i], h = B[i].top - B[i].base;
        if (dust.length < Q.dust && rand() < 0.5) dust.push([b.cx, b.cz, ta, Math.sqrt(Math.max(h, 4)) * 6, B[i].base]);
        const per = Math.min(4, 1 + Math.floor(psi / 12));
        for (let j = 0; j < per && m < Q.debris; j++, m++) {
          const r = Math.hypot(b.cx, b.cz) || 1, sp = (6 + 8 * Math.sqrt(psi)) * (0.3 + rand()), hh = h * rand();
          dO.set([b.cx + (rand() - 0.5) * 20, B[i].base + hh, b.cz + (rand() - 0.5) * 20, ta + rand() * 0.3], m * 4);
          dV.set([b.cx / r * sp + (rand() - 0.5) * 8, 3 + rand() * 20, b.cz / r * sp + (rand() - 0.5) * 8, Math.floor(1 + rand() * 5) + Math.min(hh, 399) / 400], m * 4);
        }
      }
      dGeo.attributes.aO.needsUpdate = dGeo.attributes.aV.needsUpdate = true;
      dGeo.setDrawRange(0, m);

      // footprint circles, so cameras can be kept out of buildings
      tops = new Float32Array(N * 4);
      for (let i = 0; i < N; i++) {
        const b = list[i]; let rad = 0;
        for (let q = 0; q < b.outer.length; q += 2) rad = Math.max(rad, Math.hypot(b.outer[q] - b.cx, b.outer[q + 1] - b.cz));
        tops.set([b.cx, b.cz, rad, B[i].top], i * 4);
      }
      stats = { buildings: N, real: nReal, filler: nFill, pieces, trees: nt, found: o.real ? o.real.found : 0, covered };
      return { dust };
    }

    return {
      setup,
      terrainAt: (x, z) => terrainAt(x, z),
      // can a camera at (x, y, z) see the point (tx, ty, tz) over the hills?
      sees(x, y, z, tx, ty, tz) {
        for (let i = 1; i < 40; i++) { const f = i / 40; if (terrainAt(x + (tx - x) * f, z + (tz - z) * f) > y + (ty - y) * f - 2) return false; }
        return true;
      },
      // highest roof within `margin` metres of a point (or the ground there)
      clearAt(x, z, margin) {
        let h = terrainAt(x, z);
        for (let i = 0; i < tops.length; i += 4) if (Math.hypot(tops[i] - x, tops[i + 1] - z) < tops[i + 2] + margin) h = Math.max(h, tops[i + 3]);
        return h;
      },
      setShockGround(r) { gU.uShockG.value = r; },
      setZenith(c) { gU.uZen.value.copy(c); },
      stats: () => stats,
    };
  }

  return { create, extent };
})();
