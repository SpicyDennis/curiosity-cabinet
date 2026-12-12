// A fold-out settings drawer for full-screen exhibits (the ones that don't use the Studio panel).
//   const tw = Tweaks.make(stageElement);           // adds a "Settings" button and drawer
//   tw.section("Wind");
//   tw.slider({ label, min, max, step, value, fmt, onInput });
//   tw.toggle({ label, value, onToggle });
//   tw.choice({ label, options, value, onPick });   // options: values or { value, label }
//   tw.buttons([[label, fn], ...]);
//   tw.note("text");
// Every control returns { set(v) } so code can move it.
(function () {
  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function make(stage, o = {}) {
    // { inline: true } puts the drawer in the page flow (for pages that already have a side panel).
    const wrap = el("div", "tweaks" + (o.side === "right" ? " right" : "") + (o.inline ? " inline" : ""));
    const btn = el("button", "tweaks-btn", "⚙ " + (o.title || "Settings"));
    const box = el("div", "tweaks-box");
    wrap.append(btn, box);
    stage.appendChild(wrap);
    btn.onclick = () => wrap.classList.toggle("open");
    if (o.open) wrap.classList.add("open");
    // { top, bottom } in px keep the drawer clear of a page's own title or control bar.
    if (o.top != null || o.bottom != null) {
      const top = o.top ?? 18, bottom = o.bottom ?? 18;
      wrap.style.top = top + "px"; wrap.style.maxHeight = `calc(100% - ${top + bottom}px)`;
    }
    // Keys typed into the drawer shouldn't reach the exhibit's own shortcuts.
    box.addEventListener("keydown", (e) => e.stopPropagation());
    box.addEventListener("pointerdown", (e) => e.stopPropagation());
    let parent = box, secTitle = "";
    // Each control is saved under its section and label (Prefs, from site.js). Pass save: false to opt out.
    const P = window.Prefs;
    const remember = (o, apply) => (o.save === false || !P || P.auto === false) ? Object.assign(() => {}, { sync() {} }) : P.control(P.key(secTitle, o.label), apply);

    return {
      el: wrap,
      section(title) { secTitle = title; const h = el("h4", null, title); box.appendChild(h); parent = box; return h; },
      slider(o) {
        const fmt = o.fmt || ((v) => v);
        const w = el("label", "tw-slider", `<span>${o.label}</span><output></output>`);
        const inp = el("input");
        Object.assign(inp, { type: "range", min: o.min, max: o.max, step: o.step || 1, value: o.value });
        const out = w.querySelector("output");
        out.textContent = fmt(+inp.value);
        const save = remember(o, (v) => { inp.value = v; out.textContent = fmt(+inp.value); o.onInput && o.onInput(+inp.value); o.onChange && o.onChange(+inp.value); });
        inp.addEventListener("input", () => { out.textContent = fmt(+inp.value); o.onInput && o.onInput(+inp.value); save(+inp.value); });
        if (o.onChange) inp.addEventListener("change", () => o.onChange(+inp.value));
        w.appendChild(inp);
        parent.appendChild(w);
        return { input: inp, get value() { return +inp.value; }, set(v) { inp.value = v; out.textContent = fmt(+inp.value); save.sync(+inp.value); } };
      },
      toggle(o) {
        const w = el("label", "tw-toggle", `<input type="checkbox"><span>${o.label}</span>`);
        const inp = w.querySelector("input");
        inp.checked = !!o.value;
        const save = remember(o, (v) => { inp.checked = !!v; o.onToggle(inp.checked); });
        inp.addEventListener("change", () => { o.onToggle(inp.checked); save(inp.checked); });
        parent.appendChild(w);
        return { set(v) { inp.checked = v; save.sync(!!v); }, get value() { return inp.checked; } };
      },
      choice(o) {
        const w = el("div", "tw-choice");
        if (o.label) w.appendChild(el("span", null, o.label));
        const row = el("div", "tw-row");
        const btns = o.options.map((opt) => {
          const v = typeof opt === "object" ? opt.value : opt, t = typeof opt === "object" ? opt.label : opt;
          const b = el("button", null, t);
          b.dataset.v = v;
          b.onclick = () => { set(v); o.onPick(v); save(v); };
          row.appendChild(b);
          return b;
        });
        function set(v) { btns.forEach((b) => b.classList.toggle("on", b.dataset.v === String(v))); }
        const vals = o.options.map((opt) => typeof opt === "object" ? opt.value : opt);
        const save = remember(o, (v) => { const m = vals.find((x) => String(x) === String(v)); if (m === undefined) return; set(m); o.onPick(m); });
        set(o.value);
        w.appendChild(row);
        parent.appendChild(w);
        return { set(v) { set(v); save.sync(v); } };
      },
      color(o) {
        const w = el("label", "tw-toggle", `<input type="color"><span>${o.label}</span>`);
        const inp = w.querySelector("input");
        inp.value = o.value;
        const save = remember(o, (v) => { inp.value = v; o.onPick(inp.value); });
        inp.addEventListener("input", () => { o.onPick(inp.value); save(inp.value); });
        parent.appendChild(w);
        return { set(v) { inp.value = v; save.sync(v); } };
      },
      buttons(list) {
        const row = el("div", "tw-row");
        for (const [label, fn] of list) { const b = el("button", null, label); b.onclick = fn; row.appendChild(b); }
        parent.appendChild(row);
        return row;
      },
      note(text) { parent.appendChild(el("p", "tw-note", text)); },
    };
  }

  window.Tweaks = { make };
})();
