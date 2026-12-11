// Ground Zero: a small slippy map (no library) and map-tile helpers.
// Tiles: © OpenStreetMap contributors (tile.openstreetmap.org sends CORS headers, so the pixels can be read
// to find water, parks and streets). The 2D map shows them recoloured dark.
window.GZMap = (() => {
  const TILE = 256;
  // Raster sources: the OSM map, and Terrarium elevation (AWS open data) for the 3D terrain.
  const SRC = {
    osm: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZ: 18 },
    terrain: { url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, maxZ: 14 },
  };
  const lon2x = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
  const lat2y = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z; };
  const x2lon = (x, z) => x / (TILE * 2 ** z) * 360 - 180;
  const y2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / (TILE * 2 ** z); return 180 / Math.PI * Math.atan(Math.sinh(n)); };
  const mPerPx = (lat, z) => 156543.034 * Math.cos(lat * Math.PI / 180) / 2 ** z;

  // A shared tile cache with a cap, so panning around the world doesn't grow memory forever.
  const cache = new Map();
  function tile(z, x, y, onload, src = "osm") {
    const n = 2 ** z; x = ((x % n) + n) % n;
    if (y < 0 || y >= n) return null;
    const key = src === "osm" ? `${z}/${x}/${y}` : `${src}/${z}/${x}/${y}`;
    let t = cache.get(key);
    if (t) { cache.delete(key); cache.set(key, t); return t; } // move to most-recent
    t = { img: new Image(), ok: false, err: false, dark: null, waiters: [] };
    t.img.crossOrigin = "anonymous";
    t.img.decoding = "async";
    const done = () => { for (const w of t.waiters.splice(0)) w(); };
    t.img.onload = () => { t.ok = true; done(); };
    t.img.onerror = () => { t.err = true; done(); };
    if (onload) t.waiters.push(onload);
    t.img.src = SRC[src].url(z, x, y);
    cache.set(key, t);
    if (cache.size > 600) cache.delete(cache.keys().next().value);
    return t;
  }

  // Stitch a square of tiles around a point into one canvas. Resolves when every tile has loaded or failed.
  // Returns { canvas, mpp (metres per pixel), ok (some tiles loaded), clean (pixels readable) }.
  function region(lat, lon, radiusM, maxPx, src = "osm") {
    let z = SRC[src].maxZ;
    while (z > 2 && (2 * radiusM) / mPerPx(lat, z) > maxPx) z--;
    const mpp = mPerPx(lat, z);
    const size = Math.ceil(2 * radiusM / mpp);
    const cx = lon2x(lon, z), cy = lat2y(lat, z);
    const x0 = cx - size / 2, y0 = cy - size / 2;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const tx0 = Math.floor(x0 / TILE), ty0 = Math.floor(y0 / TILE), tx1 = Math.floor((x0 + size) / TILE), ty1 = Math.floor((y0 + size) / TILE);
    const jobs = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push(new Promise((res) => {
        const t = tile(z, tx, ty, null, src);
        if (!t) res(null); else if (t.ok || t.err) res(t); else t.waiters.push(() => res(t));
        setTimeout(() => res(t), 9000);
      }).then((t) => ({ t, tx, ty })));
    }
    return Promise.all(jobs).then((list) => {
      let ok = 0;
      for (const { t, tx, ty } of list) if (t && t.ok) { ctx.drawImage(t.img, tx * TILE - x0, ty * TILE - y0); ok++; }
      let clean = ok > 0;
      try { ctx.getImageData(0, 0, 1, 1); } catch (e) { clean = false; }
      return { canvas, ctx, mpp, size, ok: ok > 0, clean, z };
    });
  }

  // Classify an OpenStreetMap "standard" pixel: 0 built-up land, 1 water, 2 park/forest/grass, 3 street,
  // 4 building footprint, 5 farmland, 6 open country.
  // Water #aad3df, parks #c8facc / #add19e, buildings #d9d0c9, roads white, yellow, orange or pink.
  function classify(r, g, b) {
    if (b > r + 25 && g > r + 15) return 1;
    if (g > r + 12 && g > b + 5) return 2;
    if (r > 245 && g > 245 && b > 245) return 3;
    if (r > 240 && g > 200 && b < 200) return 3;            // primary / secondary roads
    if (r > 215 && g < 175 && b > 130 && b < 185) return 3; // motorways
    if (r > 200 && r < 226 && r - b > 10 && r - b < 24 && r - g < 14) return 4;
    if (g >= r - 2 && r - b > 16 && g - b > 18 && r > 200) return 5;                      // farmland #eef0d5
    if (r > 236 && g > 231 && b > 222 && r - b < 14 && r - b > 4) return 6;              // open country #f2efe9
    return 0;
  }

  // A dark copy of a tile for the 2D map: invert the lightness, keep (softened) colour,
  // and keep streets a little lighter than the land around them. Done once per tile.
  function darken(t) {
    const c = document.createElement("canvas"); c.width = c.height = TILE;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(t.img, 0, 0);
    try {
      const im = g.getImageData(0, 0, TILE, TILE), d = im.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], gg = d[i + 1], b = d[i + 2], y = 0.299 * r + 0.587 * gg + 0.114 * b;
        const y2 = y > 244 ? 30 + (y - 244) * 4.5 : 17 + (255 - y) * 0.24;
        d[i] = y2 + (r - y) * 0.55; d[i + 1] = y2 + (gg - y) * 0.55; d[i + 2] = y2 + (b - y) * 0.55 + 3;
      }
      g.putImageData(im, 0, 0);
    } catch (e) { g.fillStyle = "rgba(10,12,18,.72)"; g.fillRect(0, 0, TILE, TILE); }
    return c;
  }

  // The interactive map.
  function create(canvas, opts) {
    const ctx = canvas.getContext("2d");
    const st = { lat: opts.lat, lon: opts.lon, z: opts.z || 11, w: 0, h: 0, dpr: 1 };
    let dirty = true, overlay = null, pendingFit = null;
    const want = () => { dirty = true; };

    function resize() {
      const r = canvas.getBoundingClientRect();
      st.dpr = Math.min(window.devicePixelRatio || 1, 2);
      st.w = r.width; st.h = r.height;
      canvas.width = Math.max(1, Math.round(r.width * st.dpr));
      canvas.height = Math.max(1, Math.round(r.height * st.dpr));
      dirty = true;
      if (pendingFit && st.w >= 10 && st.h >= 10) api.fit(...pendingFit);
    }
    // screen (css px) <-> lat/lon
    const toScreen = (lat, lon) => [lon2x(lon, st.z) - lon2x(st.lon, st.z) + st.w / 2, lat2y(lat, st.z) - lat2y(st.lat, st.z) + st.h / 2];
    const toLatLon = (sx, sy) => [y2lat(lat2y(st.lat, st.z) + sy - st.h / 2, st.z), x2lon(lon2x(st.lon, st.z) + sx - st.w / 2, st.z)];
    const metersToPx = (m) => m / mPerPx(st.lat, st.z);

    function draw() {
      if (!dirty) return false;
      dirty = false;
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      ctx.fillStyle = "#0d0f14";
      ctx.fillRect(0, 0, st.w, st.h);
      const zi = Math.max(1, Math.min(19, Math.round(st.z)));
      const sc = 2 ** (st.z - zi);
      const cx = lon2x(st.lon, zi), cy = lat2y(st.lat, zi);
      const ts = TILE * sc;
      const left = cx - st.w / 2 / sc, top = cy - st.h / 2 / sc;
      const tx0 = Math.floor(left / TILE), ty0 = Math.floor(top / TILE);
      const tx1 = Math.floor((left + st.w / sc) / TILE), ty1 = Math.floor((top + st.h / sc) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
        const t = tile(zi, tx, ty, want);
        const sx = (tx * TILE - left) * sc, sy = (ty * TILE - top) * sc;
        if (t && t.ok) { if (!t.dark) t.dark = darken(t); ctx.drawImage(t.dark, sx, sy, ts + 0.5, ts + 0.5); }
        else if (t && !t.err) {
          // stand in with the parent tile while this one loads
          const n = 2 ** (zi - 1), p = cache.get(`${zi - 1}/${(((tx >> 1) % n) + n) % n}/${ty >> 1}`);
          if (p && p.dark) ctx.drawImage(p.dark, (tx & 1) * 128, (ty & 1) * 128, 128, 128, sx, sy, ts + 0.5, ts + 0.5);
        }
      }
      if (overlay) { ctx.save(); overlay(ctx, api); ctx.restore(); }
      return true;
    }

    // pointer: drag to pan, wheel / pinch to zoom, click to pick
    const ptrs = new Map();
    let downAt = null, moved = 0, pinch = null;
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (ptrs.size === 1) { downAt = [e.offsetX, e.offsetY]; moved = 0; }
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: st.z }; }
    });
    canvas.addEventListener("pointermove", (e) => {
      const prev = ptrs.get(e.pointerId);
      if (!prev) return;
      const cur = [e.offsetX, e.offsetY];
      ptrs.set(e.pointerId, cur);
      if (ptrs.size === 2 && pinch) {
        const [a, b] = [...ptrs.values()];
        st.z = Math.max(2, Math.min(18, pinch.z + Math.log2(Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d)));
        moved = 99; dirty = true; return;
      }
      const dx = cur[0] - prev[0], dy = cur[1] - prev[1];
      moved += Math.abs(dx) + Math.abs(dy);
      const [lat, lon] = toLatLon(st.w / 2 - dx, st.h / 2 - dy);
      st.lat = Math.max(-84, Math.min(84, lat)); st.lon = lon;
      dirty = true;
    });
    const up = (e) => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 0 && downAt && moved < 6 && opts.onPick) opts.onPick(...toLatLon(e.offsetX, e.offsetY));
      if (ptrs.size === 0) downAt = null;
    };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [la, lo] = toLatLon(e.offsetX, e.offsetY);
      st.z = Math.max(2, Math.min(18, st.z - e.deltaY * (e.deltaMode ? 0.05 : 0.0022)));
      // keep the point under the cursor fixed
      const [sx, sy] = toScreen(la, lo);
      const [nla, nlo] = toLatLon(st.w / 2 + sx - e.offsetX, st.h / 2 + sy - e.offsetY);
      st.lat = nla; st.lon = nlo;
      dirty = true;
    }, { passive: false });

    const api = {
      st, resize, draw, toScreen, toLatLon, metersToPx, invalidate: want,
      setOverlay(fn) { overlay = fn; dirty = true; },
      view(lat, lon, z) { st.lat = lat; st.lon = lon; if (z != null) st.z = z; dirty = true; },
      fit(lat, lon, radiusM) {
        if (st.w < 10 || st.h < 10) { pendingFit = [lat, lon, radiusM]; st.lat = lat; st.lon = lon; return; } // hidden: fit once shown
        pendingFit = null;
        let z = 17;
        while (z > 2 && 2.2 * radiusM / mPerPx(lat, z) > Math.min(st.w, st.h)) z -= 0.25;
        api.view(lat, lon, z);
      },
    };
    resize();
    return api;
  }

  return { create, region, classify, mPerPx, lon2x, lat2y };
})();
