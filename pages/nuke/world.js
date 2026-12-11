// Ground Zero: real-world data for the 3D view.
//   Buildings  OpenStreetMap footprints and heights from OpenFreeMap vector tiles (OpenMapTiles schema,
//              zoom 14), decoded here with a small protobuf reader. No library, no API key.
//   Terrain    Mapzen/AWS "Terrarium" elevation tiles: height = R·256 + G + B/256 − 32768 metres.
// Coordinates returned are metres from ground zero: x = east, z = south.
window.GZWorld = (() => {
  const M = window.GZMap;

  // ---------- a minimal protobuf reader for Mapbox Vector Tiles ----------
  class Pbf {
    constructor(buf) { this.b = buf; this.p = 0; this.end = buf.length; }
    varint() { let r = 0, s = 1, b; do { b = this.b[this.p++]; r += (b & 0x7f) * s; s *= 128; } while (b & 0x80); return r; }
    svarint() { const n = this.varint(); return n % 2 === 1 ? (n + 1) / -2 : n / 2; }
    skip(wt) {
      if (wt === 0) this.varint(); else if (wt === 1) this.p += 8; else if (wt === 2) this.p += this.varint(); else if (wt === 5) this.p += 4;
      else throw new Error("bad wire type " + wt);
    }
    bytes() { const n = this.varint(), s = this.p; this.p += n; return [s, this.p]; }
    string() { const [s, e] = this.bytes(); return dec.decode(this.b.subarray(s, e)); }
    packed() { const e = this.varint() + this.p, out = []; while (this.p < e) out.push(this.varint()); return out; }
  }
  const dec = new TextDecoder();
  const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

  function readValue(pb, end) {
    let v = null;
    while (pb.p < end) {
      const tag = pb.varint(), f = tag >> 3, wt = tag & 7;
      if (f === 1) v = pb.string();
      else if (f === 2) { v = view(pb.b).getFloat32(pb.p, true); pb.p += 4; }
      else if (f === 3) { v = view(pb.b).getFloat64(pb.p, true); pb.p += 8; }
      else if (f === 4 || f === 5) v = pb.varint();
      else if (f === 6) v = pb.svarint();
      else if (f === 7) v = !!pb.varint();
      else pb.skip(wt);
    }
    return v;
  }

  // Polygons of one layer: [{ rings: [[x,y,...]], props }], tile coordinates 0..extent.
  function decodeLayer(buf, want) {
    const pb = new Pbf(buf), out = [];
    while (pb.p < pb.end) {
      const tag = pb.varint();
      if (tag >> 3 !== 3) { pb.skip(tag & 7); continue; }
      const [ls, le] = pb.bytes();
      // first pass: the layer's name
      const lp = new Pbf(buf); lp.p = ls; lp.end = le;
      let name = "", extent = 4096; const keys = [], values = [], feats = [];
      while (lp.p < le) {
        const t = lp.varint(), f = t >> 3;
        if (f === 1) name = lp.string();
        else if (f === 3) keys.push(lp.string());
        else if (f === 4) { const [s, e] = lp.bytes(); const vp = new Pbf(buf); vp.p = s; values.push(readValue(vp, e)); }
        else if (f === 5) extent = lp.varint();
        else if (f === 2) feats.push(lp.bytes());
        else lp.skip(t & 7);
      }
      if (name !== want) continue;
      for (const [s, e] of feats) {
        const fp = new Pbf(buf); fp.p = s; fp.end = e;
        let tags = [], type = 0, geom = null;
        while (fp.p < e) {
          const t = fp.varint(), f = t >> 3;
          if (f === 2) tags = fp.packed(); else if (f === 3) type = fp.varint(); else if (f === 4) geom = fp.packed(); else fp.skip(t & 7);
        }
        if (type !== 3 || !geom) continue;
        const props = {};
        for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
        // geometry commands
        const rings = []; let ring = null, x = 0, y = 0;
        for (let i = 0; i < geom.length;) {
          const cmd = geom[i] & 7, cnt = geom[i] >> 3; i++;
          if (cmd === 1 || cmd === 2) {
            for (let k = 0; k < cnt; k++) {
              const a = geom[i++], b = geom[i++];
              x += (a >> 1) ^ -(a & 1); y += (b >> 1) ^ -(b & 1);
              if (cmd === 1) { ring = [x, y]; rings.push(ring); } else ring.push(x, y);
            }
          }
        }
        out.push({ rings, props, extent });
      }
    }
    return out;
  }

  const area2 = (r) => { let a = 0; for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return a; };

  // Sutherland–Hodgman clip of a flat ring to the box [0,E]², so features split across tiles meet exactly.
  function clipRing(r, E) {
    let pts = r;
    const edges = [[0, 0, 1], [0, E, -1], [1, 0, 1], [1, E, -1]]; // [axis, value, sign]
    for (const [ax, v, sg] of edges) {
      const out = [], n = pts.length;
      if (!n) break;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        const a = pts[i + ax], b = pts[j + ax];
        const ina = sg * (a - v) >= 0, inb = sg * (b - v) >= 0;
        if (ina) out.push(pts[i], pts[i + 1]);
        if (ina !== inb) {
          const t = (v - a) / (b - a);
          out.push(pts[i] + (pts[j] - pts[i]) * t, pts[i + 1] + (pts[j + 1] - pts[i + 1]) * t);
        }
      }
      pts = out;
    }
    return pts.length >= 6 ? pts : null;
  }

  // Drop repeated points and near-straight corners.
  function tidy(r) {
    const out = [];
    for (let i = 0; i < r.length; i += 2) {
      const n = out.length;
      if (n && Math.abs(out[n - 2] - r[i]) < 0.3 && Math.abs(out[n - 1] - r[i + 1]) < 0.3) continue;
      out.push(r[i], r[i + 1]);
    }
    if (out.length >= 4 && Math.abs(out[0] - out[out.length - 2]) < 0.3 && Math.abs(out[1] - out[out.length - 1]) < 0.3) out.length -= 2;
    return out.length >= 6 ? out : null;
  }

  let tileUrl = null;
  async function vectorUrl() {
    if (!tileUrl) { const j = await (await fetch("https://tiles.openfreemap.org/planet")).json(); tileUrl = j.tiles[0]; }
    return tileUrl;
  }
  const vcache = new Map();
  function vtile(url, z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (!vcache.has(key)) {
      vcache.set(key, fetch(url.replace("{z}", z).replace("{x}", x).replace("{y}", y)).then((r) => r.ok ? r.arrayBuffer() : null).then((b) => b && new Uint8Array(b)).catch(() => null));
      if (vcache.size > 80) vcache.delete(vcache.keys().next().value);
    }
    return vcache.get(key);
  }

  // Real buildings within radius, nearest first, at most maxCount. Each: { outer, holes, h, minH, cx, cz, r, est }.
  async function buildings(lat, lon, radius, maxCount, progress) {
    const z = 14, url = await vectorUrl();
    const mt = M.mPerPx(lat, z) * 256; // metres per tile
    const cx = M.lon2x(lon, z) / 256, cy = M.lat2y(lat, z) / 256;
    const rt = radius / mt, tiles = [];
    for (let ty = Math.floor(cy - rt); ty <= Math.floor(cy + rt); ty++) for (let tx = Math.floor(cx - rt); tx <= Math.floor(cx + rt); tx++) {
      const dx = Math.max(tx - cx, 0, cx - tx - 1), dy = Math.max(ty - cy, 0, cy - ty - 1);
      if (Math.hypot(dx, dy) <= rt) tiles.push([tx, ty, Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy)]);
    }
    tiles.sort((a, b) => a[2] - b[2]);
    const all = [];
    let done = 0;
    await Promise.all(tiles.map(async ([tx, ty]) => {
      const buf = await vtile(url, z, tx, ty);
      done++;
      progress && progress(done, tiles.length);
      if (!buf) return;
      for (const f of decodeLayer(buf, "building")) {
        if (f.props.hide_3d) continue;
        const E = f.extent, k = mt / E;
        let cur = null;
        for (const raw of f.rings) {
          const a = area2(raw);
          if (a === 0) continue;
          const isOuter = cur === null || Math.sign(a) === Math.sign(cur.sign);
          let r = clipRing(raw, E);
          if (!r) continue;
          // to metres around ground zero
          const w = new Float32Array(r.length);
          for (let i = 0; i < r.length; i += 2) { w[i] = (tx + r[i] / E - cx) * mt; w[i + 1] = (ty + r[i + 1] / E - cy) * mt; }
          const t = tidy(w);
          if (!t) continue;
          if (isOuter) {
            const ar = Math.abs(area2(t)) / 2;
            if (ar < 10) { cur = { sign: a, skip: true }; continue; }
            let sx = 0, sz = 0; for (let i = 0; i < t.length; i += 2) { sx += t[i]; sz += t[i + 1]; }
            sx /= t.length / 2; sz /= t.length / 2;
            const hRaw = +f.props.render_height || 0, minH = +f.props.render_min_height || 0;
            cur = { sign: a, outer: Float32Array.from(t), holes: [], h: Math.max(hRaw, minH + 2.5), minH, cx: sx, cz: sz, r: Math.hypot(sx, sz), area: ar, est: !hRaw || hRaw === 5 };
            all.push(cur);
          } else if (cur && !cur.skip) cur.holes.push(Float32Array.from(t));
        }
      }
    }));
    all.sort((a, b) => a.r - b.r);
    const inside = all.filter((b) => b.r <= radius);
    const kept = inside.slice(0, maxCount);
    const covered = inside.length > maxCount ? kept[kept.length - 1].r : radius;
    return { list: kept, covered, found: inside.length, tiles: tiles.length };
  }

  // Elevation around a point: { size, mpp, h (Float32, metres relative to ground zero), h0 }.
  async function terrain(lat, lon, radius, maxPx, h0In) {
    const reg = await M.region(lat, lon, radius, maxPx, "terrain");
    if (!reg.ok || !reg.clean) return null;
    const d = reg.ctx.getImageData(0, 0, reg.size, reg.size).data, n = reg.size * reg.size, h = new Float32Array(n);
    for (let i = 0, p = 0; p < n; i += 4, p++) h[p] = Math.max(0, d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768);
    // smooth tile seams / noise with one 3×3 box pass
    const s = reg.size, sm = new Float32Array(n);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      let a = 0, c = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const xx = x + i, yy = y + j; if (xx >= 0 && yy >= 0 && xx < s && yy < s) { a += h[yy * s + xx]; c++; } }
      sm[y * s + x] = a / c;
    }
    const c0 = Math.floor(s / 2) * s + Math.floor(s / 2), h0 = h0In != null ? h0In : sm[c0];
    for (let p = 0; p < n; p++) sm[p] -= h0;
    return { size: s, mpp: reg.mpp, h: sm, h0 };
  }

  // Bilinear height lookup over one or two grids (fine near ground zero, coarse to the horizon).
  function sampler(fine, wide) {
    const one = (g, x, z) => {
      const fx = x / g.mpp + g.size / 2 - 0.5, fz = z / g.mpp + g.size / 2 - 0.5;
      if (fx < 0 || fz < 0 || fx >= g.size - 1 || fz >= g.size - 1) return null;
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, s = g.size, h = g.h;
      const a = h[iz * s + ix], b = h[iz * s + ix + 1], c = h[(iz + 1) * s + ix], e = h[(iz + 1) * s + ix + 1];
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + e * tx) * tz;
    };
    return (x, z) => {
      let v = fine ? one(fine, x, z) : null;
      if (v == null && wide) v = one(wide, x, z);
      return v == null ? 0 : v;
    };
  }

  return { buildings, terrain, sampler, decodeLayer };
})();
