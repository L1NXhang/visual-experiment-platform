(() => {
  "use strict";

  const experiments = Array.isArray(window.__EXPERIMENTS__) ? window.__EXPERIMENTS__ : [];
  const app = document.getElementById("app");
  const searchInput = document.getElementById("search-input");
  const lab = document.getElementById("lab");
  const labFrame = document.getElementById("lab-frame");
  const edge = document.getElementById("edge");
  const rail = document.getElementById("rail");
  const drawer = document.getElementById("drawer");
  const menuButton = document.getElementById("rail-menu");
  const backButton = document.getElementById("rail-back");
  const drawerLab = document.getElementById("drawer-lab");
  const drawerLabTitle = document.getElementById("drawer-lab-title");
  const drawerLabOpen = document.getElementById("drawer-lab-open");
  const filters = { physics: "all", "chemistry/macro": "all", "chemistry/micro": "all" };

  const subjects = {
    physics: {
      code: "01 / PHYSICS",
      title: "物理",
      english: "PHYSICS",
      description: "从天体运行到光、电与力学，把经典原理放进可以观察、调整和操作的三维实验。",
      accent: "var(--physics)",
      rgb: "157, 180, 255",
    },
    "chemistry/macro": {
      code: "02A / CHEMISTRY · MACRO",
      title: "化学 · 宏观实验",
      english: "MACROSCOPIC LAB",
      description: "以真实装置、器材和操作流程为核心，观察气体制备、压强变化、燃烧与物质性质。",
      accent: "var(--macro)",
      rgb: "255, 177, 124",
    },
    "chemistry/micro": {
      code: "02B / CHEMISTRY · MICRO",
      title: "化学 · 微观实验",
      english: "MOLECULAR LAB",
      description: "进入原子、电子云、分子结构与反应机理，观察断键成键和有机化学中的微观变化。",
      accent: "var(--micro)",
      rgb: "98, 226, 194",
    },
  };

  const sectorArt = {
    physics: "assets/art/physics-overview.png",
    "chemistry/macro": "assets/art/macro-overview.png",
    "chemistry/micro": "assets/art/molecule-lab.png",
  };

  const escapeHTML = (value) => String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

  const byRoute = (route) => {
    if (route === "physics") {
      return experiments.filter((item) => item.subject === "physics");
    }
    if (route === "chemistry/macro" || route === "chemistry/micro") {
      const group = route.split("/")[1];
      return experiments.filter((item) => item.subject === "chemistry" && item.group === group);
    }
    return experiments;
  };

  const countFor = (route) => byRoute(route).length;

  const setAccent = (route) => {
    const config = subjects[route];
    if (config) {
      document.documentElement.style.setProperty("--page-accent", config.accent);
      document.documentElement.style.setProperty("--page-rgb", config.rgb);
    } else {
      document.documentElement.style.setProperty("--page-accent", "var(--accent)");
      document.documentElement.style.setProperty("--page-rgb", "215, 242, 139");
    }
  };

  const statusLabel = (status) => status === "ready" ? "可运行" : "待接入";

  const artHTML = (src, className) => (src
    ? `<span class="${className}"><img src="${escapeHTML(src)}" alt="" loading="lazy" width="480" height="480"></span>`
    : "");

  function cardHTML(item, index) {
    const number = String(index + 1).padStart(2, "0");
    const tags = item.tags.slice(0, 3);
    const body = `
      <div class="card-body">
        <div class="card-top">
          <span class="card-index">${escapeHTML(number)} / ${escapeHTML(item.id.split(".").at(-1).toUpperCase())}</span>
          <span class="card-status ${item.status === "ready" ? "ready" : ""}">${statusLabel(item.status)}</span>
        </div>
        <h3 class="card-title">${escapeHTML(item.title)}</h3>
        ${item.subtitle ? `<p class="card-subtitle">${escapeHTML(item.subtitle)}</p>` : ""}
        <p class="card-description">${escapeHTML(item.description)}</p>
        <div class="card-bottom">
          <div class="tag-list">${tags.map((tag) => `<span class="tag">${escapeHTML(tag)}</span>`).join("")}</div>
          <span class="card-arrow" aria-hidden="true">${item.status === "ready" ? "↗" : "＋"}</span>
        </div>
      </div>
      ${artHTML(item.art, "card-art")}`;

    if (item.status === "ready" && item.entry) {
      return `<a class="experiment-card" href="#/experiment/${encodeURIComponent(item.id)}" aria-label="打开实验：${escapeHTML(item.title)}">${body}</a>`;
    }
    return `<article class="experiment-card" aria-label="${escapeHTML(item.title)}，${statusLabel(item.status)}">${body}</article>`;
  }

  function gridHTML(items) {
    if (!items.length) {
      return `<div class="empty-state">
        <span class="empty-mark" aria-hidden="true">∅</span>
        <h2>这个筛选下还没有实验</h2>
        <p>选择其他标签，或等待新的实验模块接入。</p>
      </div>`;
    }
    return `<div class="experiment-grid">${items.map(cardHTML).join("")}</div>`;
  }

  function filtersHTML(route, items) {
    const tags = [...new Set(items.flatMap((item) => item.tags))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    const active = filters[route] || "all";
    return `<div class="filter-bar" aria-label="按标签筛选">
      <button type="button" class="filter-chip" data-filter-tag="all" aria-pressed="${active === "all"}">全部</button>
      ${tags.map((tag) => `<button type="button" class="filter-chip" data-filter-tag="${escapeHTML(tag)}" aria-pressed="${active === tag}">${escapeHTML(tag)}</button>`).join("")}
      <span class="filter-count" id="filter-count">${items.length} EXPERIMENTS</span>
    </div>`;
  }

  function pageHeadHTML(route) {
    const config = subjects[route];
    return `<header class="page-head">
      <p class="eyebrow">${escapeHTML(config.code)}</p>
      <h1 class="page-title">${escapeHTML(config.title)}</h1>
      <p class="page-description">${escapeHTML(config.description)}</p>
      <div class="page-meta">
        <span><strong>${String(countFor(route)).padStart(2, "0")}</strong> EXPERIMENTS</span>
        <span>独立模块 / 静态页面接入</span>
        <span>浏览器运行</span>
      </div>
    </header>`;
  }

  function renderCollection(route) {
    const allItems = byRoute(route);
    const activeTag = filters[route] || "all";
    const visibleItems = activeTag === "all" ? allItems : allItems.filter((item) => item.tags.includes(activeTag));
    app.innerHTML = `<div class="page-enter">
      ${pageHeadHTML(route)}
      ${filtersHTML(route, allItems)}
      <div id="experiment-results">${gridHTML(visibleItems)}</div>
    </div>`;
  }

  function sectorRowHTML(route, number, title, english, summary) {
    const config = subjects[route];
    return `<a class="sector-row" href="#/${route}" style="--sector-color: ${config.accent}; --sector-rgb: ${config.rgb}">
      <span class="sector-number">${number}</span>
      <h2 class="sector-title">${title}<small>${english}</small></h2>
      <p class="sector-summary">${summary}<span class="subflow">${String(countFor(route)).padStart(2, "0")} EXPERIMENTS</span></p>
      ${artHTML(sectorArt[route], "sector-art")}
      <span class="sector-arrow" aria-hidden="true">↗</span>
    </a>`;
  }

  function renderHome() {
    app.innerHTML = `<div class="page-enter">
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">OPEN LAB / VISUAL EXPERIMENT PLATFORM</p>
          <h1 class="hero-title">
            <span class="line">把抽象的原理，</span>
            <span class="line">变成可操作的实验。</span>
          </h1>
          <p class="hero-description">物理与化学可视化实验库。从天体轨道到分子反应，从宏观装置到微观机理，在浏览器中直接观察、交互与验证。</p>
          <div class="hero-actions">
            <a class="button button-primary" href="#/physics">进入物理实验 <span>↘</span></a>
            <a class="button" href="#/chemistry/macro">化学宏观实验 <span>↘</span></a>
          </div>
        </div>
        <div class="hero-instrument" aria-hidden="true">
          <div class="orbit"><span class="orbit-ring"><i class="orbit-satellite"></i></span></div>
          <span class="instrument-label one"><strong>02 SUBJECTS</strong>PHYSICS / CHEMISTRY</span>
          <span class="instrument-label two"><strong>${String(experiments.length).padStart(2, "0")} MODULES</strong>INDEPENDENT EXPERIMENTS</span>
        </div>
      </section>

      <div class="sector-index">
        <p class="section-label">EXPERIMENT INDEX / 实验目录</p>
        <p class="section-label">SELECT A SECTOR ↓</p>
      </div>
      <div class="sector-list">
        ${sectorRowHTML("physics", "01", "物理", "PHYSICS", "经典实验直接陈列。光学、电学、力学、天体物理以标签区分，不增加多余层级。")}
        ${sectorRowHTML("chemistry/macro", "02A", "化学 · 宏观", "MACROSCOPIC", "三维装置、实验器材、药品与操作流程。")}
        ${sectorRowHTML("chemistry/micro", "02B", "化学 · 微观", "MICROSCOPIC", "分子结构、电子云、有机化学与反应机理。")}
      </div>
      <div class="home-note">
        <span>每个实验独立目录、独立清单；新增实验不需要改动首页。</span>
        <code>experiments/&lt;subject&gt;/…/experiment.json</code>
      </div>
    </div>`;
  }

  function renderSearch(query) {
    const normalized = query.trim().toLocaleLowerCase("zh-CN");
    const terms = normalized.split(/\s+/).filter(Boolean);
    const results = terms.length ? experiments.filter((item) => {
      const haystack = [item.title, item.subtitle, item.description, item.id, ...item.tags]
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      return terms.every((term) => haystack.includes(term));
    }) : [];

    app.innerHTML = `<div class="page-enter">
      <header class="search-head">
        <p class="eyebrow">SEARCH / 实验检索</p>
        <h1 class="page-title">${terms.length ? "检索结果" : "搜索实验"}</h1>
        <p class="page-description">${terms.length ? `关键词“<span class="search-query">${escapeHTML(query)}</span>”共找到 ${results.length} 个实验。` : "输入实验名称、原理或标签，然后按 Enter。"}</p>
      </header>
      <div id="experiment-results">${terms.length ? gridHTML(results) : `<div class="empty-state"><span class="empty-mark" aria-hidden="true">⌕</span><h2>查找一个实验</h2><p>例如：氯气、光学、开普勒、有机化学。</p></div>`}</div>
    </div>`;
  }

  function renderNotFound() {
    app.innerHTML = `<div class="empty-state"><span class="empty-mark">404</span><h2>没有这个页面</h2><p><a class="frame-back" href="#/home">返回平台总览 →</a></p></div>`;
  }

  /* ------------------------------------------------------------ 实验室全屏 */
  function enterLab(item) {
    if (labFrame.dataset.id !== item.id) {
      labFrame.dataset.id = item.id;
      labFrame.src = item.entry;
    }
    labFrame.title = item.title;
    lab.hidden = false;
    document.body.dataset.mode = "lab";
    drawerLab.hidden = false;
    drawerLabTitle.textContent = item.title;
    drawerLabOpen.href = item.entry;
  }

  function leaveLab() {
    if (document.body.dataset.mode !== "lab") return;
    document.body.dataset.mode = "browse";
    lab.hidden = true;
    labFrame.removeAttribute("src");
    delete labFrame.dataset.id;
    drawerLab.hidden = true;
  }

  function renderExperiment(id) {
    const item = experiments.find((experiment) => experiment.id === id);
    if (!item || item.status !== "ready" || !item.entry) {
      leaveLab();
      app.innerHTML = `<div class="empty-state"><span class="empty-mark">!</span><h2>实验暂不可用</h2><p>该实验尚未接入或入口文件不存在。</p></div>`;
      return;
    }
    enterLab(item);
  }

  function parseRoute() {
    const raw = (location.hash || "#/home").replace(/^#\/?/, "");
    const [pathPart, queryPart = ""] = raw.split("?");
    const path = pathPart.replace(/\/+$/, "") || "home";
    const segments = path.split("/");
    if (segments[0] === "experiment") {
      return { name: "experiment", id: decodeURIComponent(segments.slice(1).join("/")) };
    }
    if (path === "search") {
      return { name: "search", query: new URLSearchParams(queryPart).get("q") || "" };
    }
    if (["home", "physics", "chemistry/macro", "chemistry/micro"].includes(path)) {
      return { name: path };
    }
    return { name: "not-found" };
  }

  function updateChrome(route) {
    document.querySelectorAll("[data-route]").forEach((link) => {
      const active = link.dataset.route === route.name;
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });

    ["physics", "chemistry/macro", "chemistry/micro"].forEach((key) => {
      const element = document.getElementById(`nav-count-${key.replace("/", "-")}`);
      if (element) element.textContent = String(countFor(key)).padStart(2, "0");
    });

    document.title = route.name.startsWith("chemistry/")
      ? `${subjects[route.name].title} · Visual Experiment Platform`
      : route.name === "physics"
        ? "物理实验 · Visual Experiment Platform"
        : "Visual Experiment Platform · 可视化实验库";
  }

  /* ------------------------------------------------------------ 路由与返回 */
  let previousRoute = "";

  function parentHash() {
    const route = parseRoute();
    if (route.name === "experiment") {
      const item = experiments.find((experiment) => experiment.id === route.id);
      if (item) return item.subject === "physics" ? "#/physics" : `#/chemistry/${item.group}`;
    }
    return "#/home";
  }

  function goBack() {
    location.hash = parentHash();
  }

  function render() {
    const route = parseRoute();
    if (previousRoute && route.name !== previousRoute) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    previousRoute = route.name;
    setAccent(route.name);
    updateChrome(route);

    if (route.name === "experiment") {
      renderExperiment(route.id);
      return;
    }

    leaveLab();
    if (route.name === "home") renderHome();
    else if (route.name === "physics" || route.name.startsWith("chemistry/")) renderCollection(route.name);
    else if (route.name === "search") {
      searchInput.value = route.query;
      renderSearch(route.query);
    } else renderNotFound();
  }

  /* ------------------------------------------------------------ 左边缘呼出条 */
  let closeTimer = 0;

  function openRail() {
    window.clearTimeout(closeTimer);
    document.body.classList.add("rail-open");
  }

  function closeAll() {
    window.clearTimeout(closeTimer);
    document.body.classList.remove("rail-open", "drawer-open");
    menuButton.setAttribute("aria-expanded", "false");
  }

  function closeSoon() {
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(closeAll, 280);
  }

  document.addEventListener("pointermove", (event) => {
    if (event.clientX <= 26) openRail();
  });
  rail.addEventListener("pointerenter", openRail);
  rail.addEventListener("pointerleave", closeSoon);
  drawer.addEventListener("pointerenter", () => window.clearTimeout(closeTimer));
  drawer.addEventListener("pointerleave", closeSoon);

  menuButton.addEventListener("pointerenter", () => {
    openRail();
    document.body.classList.add("drawer-open");
    menuButton.setAttribute("aria-expanded", "true");
  });
  menuButton.addEventListener("click", () => {
    const open = document.body.classList.toggle("drawer-open");
    menuButton.setAttribute("aria-expanded", String(open));
  });
  backButton.addEventListener("click", goBack);
  edge.addEventListener("click", () => {
    document.body.classList.toggle("rail-open");
  });

  document.addEventListener("pointerdown", (event) => {
    if (rail.contains(event.target) || drawer.contains(event.target) || event.target === edge) return;
    closeAll();
  });
  drawer.addEventListener("click", (event) => {
    if (event.target.closest("a")) closeAll();
  });

  labFrame.addEventListener("load", () => {
    try {
      const frameDocument = labFrame.contentWindow && labFrame.contentWindow.document;
      if (!frameDocument) return;
      frameDocument.addEventListener("pointermove", (event) => {
        if (event.clientX <= 26) openRail();
      });
    } catch {
      // 跨源嵌入时无法监听，忽略即可。
    }
  });

  /* ------------------------------------------------------------ 筛选与搜索 */
  app.addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter-tag]");
    if (!button) return;
    const route = parseRoute();
    if (!filters[route.name]) return;
    const tag = button.dataset.filterTag;
    filters[route.name] = tag;
    const allItems = byRoute(route.name);
    const visibleItems = tag === "all" ? allItems : allItems.filter((item) => item.tags.includes(tag));
    app.querySelectorAll("[data-filter-tag]").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip === button));
    });
    document.getElementById("experiment-results").innerHTML = gridHTML(visibleItems);
    document.getElementById("filter-count").textContent = `${visibleItems.length} EXPERIMENTS`;
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const query = searchInput.value.trim();
    if (query) location.hash = `#/search?q=${encodeURIComponent(query)}`;
  });

  document.addEventListener("keydown", (event) => {
    const inField = event.target instanceof HTMLElement
      && event.target.closest("input, textarea, select, [contenteditable]");
    if (event.key === "/" && document.activeElement !== searchInput && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (inField) return;
      event.preventDefault();
      searchInput.focus();
    }
    if (event.key === "Escape") {
      if (document.activeElement === searchInput) searchInput.blur();
      else closeAll();
    }
  });

  window.addEventListener("hashchange", render);
  render();
})();
