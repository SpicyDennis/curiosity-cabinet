// Shared bits for every page: the top bar, the wing tiles on the home page,
// and the searchable gallery on the home page and each wing page.
(function () {
  const inPages = /\/pages\//.test(location.pathname.replace(/\\/g, "/"));
  const root = inPages ? "../" : "";
  const here = location.pathname.split("/").pop().replace(".html", "") || "index";
  const pages = () => window.PAGES || [];
  const wings = () => window.WINGS || [];
  const wingOf = (id) => wings().find((w) => w.id === id);

  // Which wing this page belongs to: a wing page names it on <body data-wing>, an exhibit via the registry.
  function currentWing() {
    const own = document.body.dataset.wing;
    if (own) return own;
    const p = pages().find((x) => x.slug === here);
    return inPages && p ? p.wing : null;
  }

  function bar() {
    const el = document.createElement("header");
    el.className = "site-bar";
    const wing = currentWing();
    const links = wings().map((w) =>
      `<a class="wing-link${w.id === wing ? " on" : ""}" href="${root}${w.id}.html" style="--wing:${w.accent}">${w.name}</a>`).join("");

    let right = "";
    if (inPages) {
      const same = pages().filter((p) => p.wing === wing);
      const idx = same.findIndex((p) => p.slug === here);
      if (idx >= 0 && same.length > 1) right += `<a class="nav" href="${same[(idx + 1) % same.length].slug}.html">Next in ${wingOf(wing).name} →</a>`;
    } else {
      right += `<a class="nav" href="#" id="random-page">Random</a>`;
    }
    el.innerHTML = `
      <a class="brand" href="${root}index.html"><span class="dot"></span><span class="brand-name">Curiosity Cabinet</span></a>
      <nav class="wings">${links}</nav>
      <span class="spacer"></span>${right}`;
    document.body.prepend(el);

    // Release badge: version.js is rewritten by the release workflow on each deploy.
    const vs = document.createElement("script");
    vs.src = `${root}assets/version.js?t=${Date.now()}`; // never a stale badge
    vs.onload = () => {
      const v = window.SITE_VERSION;
      if (!v) return;
      const b = document.createElement(v.url ? "a" : "span");
      b.className = "release";
      b.textContent = v.tag + (v.date ? ` · ${v.date}` : "");
      if (v.url) { b.href = v.url; b.title = "Release notes"; }
      el.querySelector(".brand").after(b);
    };
    document.head.appendChild(vs);

    const r = el.querySelector("#random-page");
    if (r) r.addEventListener("click", (e) => {
      e.preventDefault();
      const pool = wing ? pages().filter((p) => p.wing === wing) : pages();
      const p = pool[Math.floor(Math.random() * pool.length)];
      location.href = `${root}pages/${p.slug}.html`;
    });
  }

  // Home page: one big tile per wing.
  function wingTiles() {
    const box = document.getElementById("wings");
    if (!box) return;
    box.innerHTML = wings().map((w) => {
      const mine = pages().filter((p) => p.wing === w.id);
      return `
        <a class="wing-tile" href="${w.id}.html" style="--wing:${w.accent}">
          <div class="wing-count">${mine.length}</div>
          <h2>${w.name}</h2>
          <p>${w.line}</p>
          <div class="wing-peek">${mine.slice(0, 4).map((p) => `<span>${p.title}</span>`).join("")}${mine.length > 4 ? `<span>+${mine.length - 4} more</span>` : ""}</div>
        </a>`;
    }).join("");
  }

  // Wing page: fill the hero from the WINGS entry.
  function wingHero() {
    const id = document.body.dataset.wing, w = wingOf(id);
    if (!w) return;
    document.body.style.setProperty("--accent", w.accent);
    document.title = `${w.name} · Curiosity Cabinet`;
    const h = document.getElementById("wing-hero");
    if (h) h.innerHTML = `<div class="eyebrow">Curiosity Cabinet</div><h1><span class="wing-name">${w.name}</span></h1><p>${w.line}</p>`;
  }

  const EXPORT_LABEL = { png: "PNG", svg: "SVG", wav: "WAV", txt: "TXT", html: "HTML", webm: "Video" };
  function card(p, showWing) {
    const w = wingOf(p.wing);
    const exp = (p.exports || []).map((x) => `<span class="fmt">${EXPORT_LABEL[x] || x}</span>`).join("");
    return `
      <a class="card" href="${root}pages/${p.slug}.html" style="--card-accent:${p.accent || "var(--accent)"}">
        ${showWing && w ? `<span class="card-wing" style="--wing:${w.accent}">${w.name}</span>` : ""}
        <h2>${p.title}</h2>
        <p>${p.blurb}</p>
        ${exp ? `<div class="exports" title="You can save what you make">⤓ ${exp}</div>` : ""}
        <div class="meta">${(p.tags || []).map((t) => `<span class="tag">#${t}</span>`).join("")}</div>
      </a>`;
  }

  function gallery() {
    const grid = document.getElementById("grid");
    if (!grid) return;
    const wing = document.body.dataset.wing || null;
    const list = pages().filter((p) => !wing || p.wing === wing);
    const search = document.getElementById("search");
    const chipsEl = document.getElementById("chips");
    const allTags = [...new Set(list.flatMap((p) => p.tags || []))].sort();
    let activeTag = null;

    if (chipsEl) {
      chipsEl.innerHTML = allTags.map((t) => `<button class="chip" data-tag="${t}">#${t}</button>`).join("");
      chipsEl.addEventListener("click", (e) => {
        const b = e.target.closest(".chip");
        if (!b) return;
        activeTag = activeTag === b.dataset.tag ? null : b.dataset.tag;
        chipsEl.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c.dataset.tag === activeTag));
        render();
      });
    }
    if (search) search.addEventListener("input", render);

    function render() {
      const q = search ? search.value.trim().toLowerCase() : "";
      const shown = list.filter((p) => {
        if (activeTag && !(p.tags || []).includes(activeTag)) return false;
        if (!q) return true;
        return [p.title, p.blurb, p.wing, ...(p.tags || []), ...(p.exports || [])].join(" ").toLowerCase().includes(q);
      });
      grid.innerHTML = shown.map((p) => card(p, !wing)).join("") +
        (shown.length ? "" : `<div class="empty">No matches</div>`);
    }
    render();
  }

  document.addEventListener("DOMContentLoaded", () => { bar(); wingHero(); wingTiles(); gallery(); autoInputs(); resetLink(); });

  // ---------- saved settings ----------
  // Every exhibit's settings are kept in this browser and come back on the next visit.
  //   Prefs.get(key, fallback) / Prefs.set(key, value)   one value for this page
  //   Prefs.state(obj, keys)          copy saved values into obj; returns save() to call after obj changes
  //   Prefs.control(key, apply)       for control builders: restores a saved value through apply(v)
  //                                   once the page has set up; returns save(v)
  //   Prefs.reset()                   forget this page's settings and reload
  // Plain <input>/<select> elements with an id on an exhibit page are saved automatically;
  // put data-nosave on any that shouldn't be. A link in the URL (#...) still wins over saved values.
  const STORE = "cabinet:prefs:" + here;
  let store = null, touched = false;
  function load() {
    if (store) return store;
    try { store = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { store = {}; }
    return store;
  }
  let saveT = 0;
  function flush() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(store)); } catch (e) { /* storage full or blocked */ } }, 150);
  }
  function whenReady(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(fn, 0));
    else setTimeout(fn, 0);
  }
  const used = new Set();
  const Prefs = {
    enabled: inPages,
    auto: true,  // a page that saves its whole state itself sets Prefs.auto = false before building controls
    get(key, fallback) { const s = load(); return key in s ? s[key] : fallback; },
    has(key) { return key in load(); },
    set(key, value) {
      if (!inPages) return;
      const s = load();
      if (s[key] === value) return;
      s[key] = value; touched = true; flush(); showReset();
    },
    state(obj, keys) {
      keys = keys || Object.keys(obj);
      const s = load();
      for (const k of keys) if (("s:" + k) in s && typeof s["s:" + k] === typeof obj[k]) obj[k] = s["s:" + k];
      return () => { for (const k of keys) Prefs.set("s:" + k, obj[k]); };
    },
    // A unique key for a control from its section and label.
    key(section, label) {
      const strip = (t) => String(t || "").replace(/<[^>]*>/g, "").trim();
      let k = "c:" + strip(section) + "|" + strip(label), n = 2;
      while (used.has(k)) k = k.replace(/#\d+$/, "") + "#" + n++;
      used.add(k);
      return k;
    },
    control(key, apply) {
      if (inPages && Prefs.has(key)) { const v = Prefs.get(key); whenReady(() => { try { apply(v); } catch (e) { console.warn("Couldn't restore setting", key, e); } }); }
      const save = (v) => Prefs.set(key, v);
      // Code moving a control (a preset, say) keeps its saved value current, once you've set it yourself.
      save.sync = (v) => { if (Prefs.has(key)) Prefs.set(key, v); };
      return save;
    },
    reset() {
      try { localStorage.removeItem(STORE); } catch (e) { /* ignore */ }
      store = {}; clearTimeout(saveT);
      location.href = location.pathname + location.search;
    },
    whenReady,
  };
  window.Prefs = Prefs;

  // Plain inputs with an id: restore, then let the page's own handlers see the value.
  function autoInputs() {
    if (!inPages || Prefs.auto === false) return;
    const SKIP = /^(file|button|submit|reset|search|password|hidden)$/;
    document.querySelectorAll("input[id], select[id], textarea[id]").forEach((inp) => {
      if (inp.hasAttribute("data-nosave") || inp.closest("[data-nosave]") || SKIP.test(inp.type)) return;
      const key = "i:" + inp.id, check = inp.type === "checkbox" || inp.type === "radio";
      if (Prefs.has(key)) {
        const v = Prefs.get(key);
        if (check) inp.checked = !!v; else inp.value = v;
        if ((check ? inp.checked === !!v : inp.value === String(v))) {
          inp.dispatchEvent(new Event("input", { bubbles: true }));
          inp.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      const save = () => Prefs.set(key, check ? inp.checked : inp.value);
      inp.addEventListener("input", save);
      inp.addEventListener("change", save);
    });
  }

  // "Reset settings" in the top bar, shown once this page has anything saved.
  let resetEl = null;
  function resetLink() {
    if (!inPages) return;
    const bar = document.querySelector(".site-bar");
    if (!bar) return;
    resetEl = document.createElement("a");
    resetEl.className = "nav reset-prefs";
    resetEl.href = "#";
    resetEl.textContent = "↺ Reset settings";
    resetEl.title = "Forget the settings saved for this exhibit and start fresh";
    resetEl.addEventListener("click", (e) => { e.preventDefault(); Prefs.reset(); });
    bar.querySelector(".spacer").after(resetEl);
    showReset();
  }
  function showReset() {
    if (resetEl) resetEl.style.display = touched || Object.keys(load()).length ? "" : "none";
  }
})();
