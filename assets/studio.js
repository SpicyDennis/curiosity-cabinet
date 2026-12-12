// Shared kit for Studio exhibits: a control panel builder (UI) and file export (Export).
// Load after site.js on any page that makes something you can take home.
(function () {
  // ---------- export ----------
  function toast(msg) {
    let t = document.querySelector(".studio-toast");
    if (!t) { t = document.createElement("div"); t.className = "studio-toast"; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove("show"), 1800);
  }

  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(`Saved ${name}`);
  }

  function wavBlob(buffer) {
    const ch = buffer.numberOfChannels, len = buffer.length, rate = buffer.sampleRate;
    const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
    str(0, "RIFF"); data.setUint32(4, 36 + len * ch * 2, true); str(8, "WAVE");
    str(12, "fmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
    data.setUint32(24, rate, true); data.setUint32(28, rate * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
    str(36, "data"); data.setUint32(40, len * ch * 2, true);
    const chans = [...Array(ch)].map((_, i) => buffer.getChannelData(i));
    let o = 44;
    for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      data.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;
    }
    return new Blob([data], { type: "audio/wav" });
  }

  const Export = {
    toast,
    blob: download,
    canvas(cv, name) { cv.toBlob((b) => Export.blob(b, name), "image/png"); },
    // Draw a fresh canvas at any size with draw(ctx, w, h) and save it as PNG.
    render(w, h, draw, name) {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      draw(c.getContext("2d"), w, h);
      Export.canvas(c, name);
    },
    svg(str, name) { Export.blob(new Blob([str], { type: "image/svg+xml" }), name); },
    text(str, name, type = "text/plain") { Export.blob(new Blob([str], { type: type + ";charset=utf-8" }), name); },
    json(obj, name) { Export.text(JSON.stringify(obj, null, 2), name, "application/json"); },
    wav(buffer, name) { Export.blob(wavBlob(buffer), name); },
    stamp() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`; },
  };

  // ---------- seeded random ----------
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // ---------- control panel ----------
  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  // Each control is saved under its section title and label (Prefs, from site.js). Pass save: false to opt out.
  function remember(parent, o, apply) {
    const P = window.Prefs;
    if (o.save === false || !P || P.auto === false) { const f = () => {}; f.sync = f; return f; }
    const sec = parent && parent.closest ? parent.closest(".ctl-section") : null;
    const h = sec && sec.querySelector("h3");
    return P.control(P.key(h ? h.textContent : "", o.label), apply);
  }

  const UI = {
    el,
    // Size a canvas to the largest box of the given aspect (w/h) that fits its stage.
    fit(cv, aspect) {
      const st = cv.parentElement, cs = getComputedStyle(st);
      const aw = st.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const ah = st.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 18;
      let w = aw, h = aw / aspect;
      if (h > ah) { h = ah; w = ah * aspect; }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.style.width = Math.floor(w) + "px";
      cv.style.height = Math.floor(h) + "px";
      cv.width = Math.round(Math.floor(w) * dpr);
      cv.height = Math.round(Math.floor(h) * dpr);
      return { w: cv.width, h: cv.height, dpr };
    },
    // Pointer position on a canvas as 0..1 fractions of its width and height.
    at(cv, e) {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    },
    onResize(fn) { let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(fn, 150); }); },
    // A titled group of controls. Pass { fold: true } to let the title fold it open and shut,
    // or { closed: true } to start it shut.
    section(parent, title, o = {}) {
      const s = el("div", "ctl-section");
      if (title) {
        const h = el("h3", null, title);
        s.appendChild(h);
        if (o.fold || o.closed) {
          s.classList.add("fold");
          if (o.closed) s.classList.add("shut");
          h.onclick = () => s.classList.toggle("shut");
        }
      }
      parent.appendChild(s);
      return s;
    },
    slider(parent, o) {
      const fmt = o.fmt || ((v) => v);
      const w = el("div", "ctl");
      const lab = el("label", null, `<span>${o.label}</span><output></output>`);
      const inp = el("input");
      Object.assign(inp, { type: "range", min: o.min, max: o.max, step: o.step || 1, value: o.value });
      const out = lab.querySelector("output");
      out.textContent = fmt(+inp.value);
      const save = remember(parent, o, (v) => { inp.value = v; out.textContent = fmt(+inp.value); o.onInput && o.onInput(+inp.value); o.onChange && o.onChange(+inp.value); });
      inp.addEventListener("input", () => { out.textContent = fmt(+inp.value); o.onInput && o.onInput(+inp.value); save(+inp.value); });
      if (o.onChange) inp.addEventListener("change", () => o.onChange(+inp.value));
      w.append(lab, inp);
      parent.appendChild(w);
      return {
        input: inp, el: w,
        get value() { return +inp.value; },
        set(v) { inp.value = v; out.textContent = fmt(+inp.value); save.sync(+inp.value); },
        label(t) { lab.querySelector("span").textContent = t; },
      };
    },
    // A dropdown. options: values, or { value, label } objects.
    select(parent, o) {
      const w = el("div", "ctl");
      if (o.label) w.appendChild(el("label", null, `<span>${o.label}</span>`));
      const s = el("select", "sel");
      for (const opt of o.options) {
        const op = el("option", null, typeof opt === "object" ? opt.label : opt);
        op.value = typeof opt === "object" ? opt.value : opt;
        s.appendChild(op);
      }
      s.value = o.value;
      const save = remember(parent, o, (v) => { if (![...s.options].some((x) => x.value === String(v))) return; s.value = v; o.onPick(s.value); });
      s.addEventListener("change", () => { o.onPick(s.value); save(s.value); });
      w.appendChild(s);
      parent.appendChild(w);
      return { input: s, el: w, set(v) { s.value = v; save.sync(s.value); }, get value() { return s.value; } };
    },
    // A colour picker; onPick gets "#rrggbb" while dragging.
    color(parent, o) {
      const lab = el("label", "colour", `<input type="color"><span>${o.label || ""}</span>`);
      const inp = lab.querySelector("input");
      inp.value = o.value;
      const save = remember(parent, o, (v) => { inp.value = v; o.onPick(inp.value); });
      inp.addEventListener("input", () => { o.onPick(inp.value); save(inp.value); });
      parent.appendChild(lab);
      return { input: inp, el: lab, set(v) { inp.value = v; }, get value() { return inp.value; } };
    },
    choice(parent, o) {
      const w = el("div", "ctl");
      if (o.label) w.appendChild(el("label", null, `<span>${o.label}</span>`));
      const row = el("div", "row");
      const btns = o.options.map((opt) => {
        const v = typeof opt === "object" ? opt.value : opt, t = typeof opt === "object" ? opt.label : opt;
        const b = el("button", "btn", t);
        b.dataset.v = v;
        b.onclick = () => { set(v); o.onPick(v); save(v); };
        row.appendChild(b);
        return b;
      });
      function set(v) { btns.forEach((b) => b.classList.toggle("on", b.dataset.v === String(v))); }
      const vals = o.options.map((opt) => typeof opt === "object" ? opt.value : opt);
      const save = remember(parent, o, (v) => { const m = vals.find((x) => String(x) === String(v)); if (m === undefined) return; set(m); o.onPick(m); });
      set(o.value);
      w.appendChild(row);
      parent.appendChild(w);
      return { set(v) { set(v); save.sync(v); }, el: w };
    },
    swatches(parent, o) {
      const w = el("div", "ctl");
      if (o.label) w.appendChild(el("label", null, `<span>${o.label}</span>`));
      const row = el("div", "row swatches");
      const btns = Object.entries(o.palettes).map(([name, cols]) => {
        const b = el("button", "sw");
        b.title = name;
        b.dataset.v = name;
        b.style.background = `linear-gradient(135deg, ${cols.join(",")})`;
        b.onclick = () => { set(name); o.onPick(name); save(name); };
        row.appendChild(b);
        return b;
      });
      function set(v) { btns.forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
      const save = remember(parent, o, (v) => { if (!(v in o.palettes)) return; set(v); o.onPick(v); });
      set(o.value);
      w.appendChild(row);
      parent.appendChild(w);
      return { set(v) { set(v); save.sync(v); }, el: w };
    },
    toggle(parent, o) {
      const lab = el("label", "toggle", `<input type="checkbox"><span>${o.label}</span>`);
      const inp = lab.querySelector("input");
      inp.checked = !!o.value;
      const save = remember(parent, o, (v) => { inp.checked = !!v; o.onToggle(inp.checked); });
      inp.addEventListener("change", () => { o.onToggle(inp.checked); save(inp.checked); });
      parent.appendChild(lab);
      return { set(v) { inp.checked = v; save.sync(!!v); }, get value() { return inp.checked; } };
    },
    buttons(parent, list) {
      const row = el("div", "row");
      for (const [label, fn, cls] of list) {
        const b = el("button", "btn" + (cls ? " " + cls : ""), label);
        b.onclick = fn;
        row.appendChild(b);
      }
      parent.appendChild(row);
      return row;
    },
    // The export block: a size picker (optional) and one button per format.
    exporter(parent, o) {
      const s = UI.section(parent, "Take it home");
      s.classList.add("export");
      let size = o.sizes ? o.sizes[o.sizeDefault || 0] : null;
      if (o.sizes) {
        UI.choice(s, {
          options: o.sizes.map((z, i) => ({ value: i, label: z.label })),
          value: o.sizeDefault || 0,
          onPick: (i) => { size = o.sizes[i]; },
        });
      }
      UI.buttons(s, o.formats.map(([label, fn]) => [label, () => fn(size), "primary"]));
      if (o.note) s.appendChild(el("p", "note", o.note));
      return s;
    },
  };

  window.Export = Export;
  window.UI = UI;
  window.seeded = rng;
})();
