// Shared bits for every page: the top bar and, on the home page, the gallery.
(function () {
  const inPages = /\/pages\//.test(location.pathname.replace(/\\/g, "/"));
  const root = inPages ? "../" : "";

  function bar() {
    const el = document.createElement("header");
    el.className = "site-bar";
    const pages = window.PAGES || [];
    const here = location.pathname.split("/").pop().replace(".html", "");
    const idx = pages.findIndex((p) => p.slug === here);
    let nav = "";
    if (idx >= 0 && pages.length > 1) {
      const next = pages[(idx + 1) % pages.length];
      nav = `<a class="nav" href="${next.slug}.html">Next: ${next.title} →</a>`;
    }
    const randomBtn = pages.length > 1 && !inPages
      ? `<a class="nav" href="#" id="random-page">Surprise me ⤳</a>` : "";
    el.innerHTML = `
      <a class="brand" href="${root}index.html"><span class="dot"></span>Curiosity Cabinet</a>
      <span class="spacer"></span>${randomBtn}${nav}
      ${inPages ? `<a class="nav" href="${root}index.html">All pages</a>` : ""}`;
    document.body.prepend(el);

    // Release badge: version.js is rewritten by the release workflow on each deploy.
    const vs = document.createElement("script");
    vs.src = `${root}assets/version.js`;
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
      const p = pages[Math.floor(Math.random() * pages.length)];
      location.href = `pages/${p.slug}.html`;
    });
  }

  function gallery() {
    const grid = document.getElementById("grid");
    if (!grid) return;
    const pages = (window.PAGES || []).slice();
    const search = document.getElementById("search");
    const chipsEl = document.getElementById("chips");
    const allTags = [...new Set(pages.flatMap((p) => p.tags || []))].sort();
    let activeTag = null;

    chipsEl.innerHTML = allTags.map((t) => `<button class="chip" data-tag="${t}">#${t}</button>`).join("");
    chipsEl.addEventListener("click", (e) => {
      const b = e.target.closest(".chip");
      if (!b) return;
      activeTag = activeTag === b.dataset.tag ? null : b.dataset.tag;
      chipsEl.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c.dataset.tag === activeTag));
      render();
    });
    search.addEventListener("input", render);

    function render() {
      const q = search.value.trim().toLowerCase();
      const shown = pages.filter((p) => {
        if (activeTag && !(p.tags || []).includes(activeTag)) return false;
        if (!q) return true;
        return [p.title, p.blurb, ...(p.tags || [])].join(" ").toLowerCase().includes(q);
      });
      grid.innerHTML = shown.map((p) => `
        <a class="card" href="pages/${p.slug}.html" style="--card-accent:${p.accent || "var(--accent)"}">
          <h2>${p.title}</h2>
          <p>${p.blurb}</p>
          <div class="meta">${(p.tags || []).map((t) => `<span class="tag">#${t}</span>`).join("")}
            <span class="date">${p.added || ""}</span></div>
        </a>`).join("") +
        (shown.length ? "" : `<div class="empty">Nothing matches. Yet.</div>`) +
        (q || activeTag ? "" : `
        <div class="card placeholder">
          <div>Next exhibit goes here.<br><small>Copy <code>pages/_template.html</code>, add it to <code>assets/pages.js</code>.</small></div>
        </div>`);
      document.getElementById("count").textContent =
        `${pages.length} exhibit${pages.length === 1 ? "" : "s"}`;
    }
    render();
  }

  document.addEventListener("DOMContentLoaded", () => { bar(); gallery(); });
})();
