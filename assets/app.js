(() => {
  "use strict";

  const experiments = Array.isArray(window.__EXPERIMENTS__) ? window.__EXPERIMENTS__ : [];
  const app = document.getElementById("app");
  const searchInput = document.getElementById("search-input");
  const breadcrumb = document.getElementById("breadcrumb");
  const footerCount = document.getElementById("footer-count");
  const filters = { physics: "all", "chemistry/macro": "all", "chemistry/micro": "all" };

  const subjects = {
    physics: {
      code: "01 / PHYSICS",
      title: "物理",
      english: "PHYSICS",
      description: "从天体运行到光、电与力学，把经典原理放进可以观察、调整和操作的三维实验。",
      accent: "var(--physics)",
      rgb: "157, 180, 255",
      breadcrumb: "01 / PHYSICS / EXPERIMENTS",
    },
    "chemistry/macro": {
      code: "02A / CHEMISTRY · MACRO",
      title: "化学 · 宏观实验",
      english: "MACROSCOPIC LAB",
      description: "以真实装置、器材和操作流程为核心，观察气体制备、压强变化、燃烧与物质性质。",
      accent: "var(--macro)",
      rgb: "255, 177, 124",
      breadcrumb: "02 / CHEMISTRY / MACRO",
    },
    "chemistry/micro": {
      code: "02B / CHEMISTRY · MICRO",
      title: "化学 · 微观实验",
      english: "MOLECULAR LAB",
      description: "进入原子、电子云、分子结构与反应机理，观察断键成键和有机化学中的微观变化。",
      accent: "var(--micro)",
      rgb: "98, 226, 194",
      breadcrumb: "02 / CHEMISTRY / MICRO",
    },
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

  function cardHTML(item, index) {
    const number = String(index + 1).padStart(2, "0");
    const tags = item.tags.slice(0, 3);
    const body = `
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
      </div>`;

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

  function subjectSwitchHTML(active) {
    return `<nav class="subject-switch" aria-label="化学实验分类">
      <a href="#/chemistry/macro" ${active === "chemistry/macro" ? 'aria-current="page"' : ""}>
        <span>宏观实验 · 装置与操作</span><span class="switch-code">MACRO ↗</span>
      </a>
      <a href="#/chemistry/micro" ${active === "chemistry/micro" ? 'aria-current="page"' : ""}>
        <span>微观实验 · 分子与机理</span><span class="switch-code">MICRO ↗</span>
      </a>
    </nav>`;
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
      ${route.startsWith("chemistry/") ? subjectSwitchHTML(route) : ""}
      ${filtersHTML(route, allItems)}
      <div id="experiment-results">${gridHTML(visibleItems)}</div>
      <p class="pending-note">“待接入”表示实验资料已登记，页面源码尚未合入当前仓库。</p>
    </div>`;
  }

  function renderHome() {
    const physicsCount = countFor("physics");
    const macroCount = countFor("chemistry/macro");
    const microCount = countFor("chemistry/micro");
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
        <a class="sector-row" href="#/physics" style="--sector-color: var(--physics); --sector-rgb: var(--physics-rgb)">
          <span class="sector-number">01</span>
          <h2 class="sector-title">物理<small>PHYSICS</small></h2>
          <p class="sector-summary">经典实验直接陈列。光学、电学、力学、天体物理以标签区分，不增加多余层级。<span class="subflow">${String(physicsCount).padStart(2, "0")} EXPERIMENTS / ALL TOPICS</span></p>
          <span class="sector-arrow" aria-hidden="true">↗</span>
        </a>
        <a class="sector-row" href="#/chemistry/macro" style="--sector-color: var(--macro); --sector-rgb: var(--macro-rgb)">
          <span class="sector-number">02A</span>
          <h2 class="sector-title">化学 · 宏观<small>MACROSCOPIC</small></h2>
          <p class="sector-summary">三维装置、实验器材、药品与操作流程。<span class="subflow">${String(macroCount).padStart(2, "0")} EXPERIMENTS / APPARATUS & OPERATIONS</span></p>
          <span class="sector-arrow" aria-hidden="true">↗</span>
        </a>
        <a class="sector-row" href="#/chemistry/micro" style="--sector-color: var(--micro); --sector-rgb: var(--micro-rgb)">
          <span class="sector-number">02B</span>
          <h2 class="sector-title">化学 · 微观<small>MICROSCOPIC</small></h2>
          <p class="sector-summary">分子结构、电子云、有机化学与反应机理。<span class="subflow">${String(microCount).padStart(2, "0")} EXPERIMENTS / MOLECULES & MECHANISMS</span></p>
          <span class="sector-arrow" aria-hidden="true">↗</span>
        </a>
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

  function renderExperiment(id) {
    const item = experiments.find((experiment) => experiment.id === id);
    if (!item || item.status !== "ready" || !item.entry) {
      app.innerHTML = `<div class="empty-state"><span class="empty-mark">!</span><h2>实验暂不可用</h2><p>该实验尚未接入或入口文件不存在。</p></div>`;
      return;
    }
    const backRoute = item.subject === "physics" ? "physics" : `chemistry/${item.group}`;
    app.innerHTML = `<div class="experiment-frame-page">
      <div class="frame-toolbar">
        <a class="frame-back" href="#/${backRoute}">← 返回实验目录</a>
        <h1 class="frame-title">${escapeHTML(item.title)}</h1>
        <a class="frame-open" href="${escapeHTML(item.entry)}" target="_blank" rel="noreferrer">新窗口打开 ↗</a>
      </div>
      <iframe class="experiment-frame" src="${escapeHTML(item.entry)}" title="${escapeHTML(item.title)}" loading="lazy"></iframe>
    </div>`;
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
    footerCount.textContent = `${String(experiments.length).padStart(2, "0")} EXPERIMENTS`;

    const labels = {
      home: "INDEX / OVERVIEW",
      physics: subjects.physics.breadcrumb,
      "chemistry/macro": subjects["chemistry/macro"].breadcrumb,
      "chemistry/micro": subjects["chemistry/micro"].breadcrumb,
      search: "INDEX / SEARCH",
      experiment: "INDEX / EXPERIMENT",
      "not-found": "404 / NOT FOUND",
    };
    breadcrumb.textContent = labels[route.name] || labels.home;
    document.title = route.name.startsWith("chemistry/")
      ? `${subjects[route.name].title} · Visual Experiment Platform`
      : route.name === "physics"
        ? "物理实验 · Visual Experiment Platform"
        : "Visual Experiment Platform · 可视化实验库";
  }

  let previousRoute = "";

  function render() {
    const route = parseRoute();
    if (previousRoute && route.name !== previousRoute) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    previousRoute = route.name;
    setAccent(route.name);
    updateChrome(route);

    if (route.name === "home") renderHome();
    else if (route.name === "physics" || route.name.startsWith("chemistry/")) renderCollection(route.name);
    else if (route.name === "search") {
      searchInput.value = route.query;
      renderSearch(route.query);
    } else if (route.name === "experiment") renderExperiment(route.id);
    else {
      app.innerHTML = `<div class="empty-state"><span class="empty-mark">404</span><h2>没有这个页面</h2><p><a class="frame-back" href="#/home">返回平台总览 →</a></p></div>`;
    }
  }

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
    if (event.key === "/" && document.activeElement !== searchInput && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      searchInput.focus();
    }
    if (event.key === "Escape" && document.activeElement === searchInput) {
      searchInput.blur();
    }
  });

  window.addEventListener("hashchange", render);
  render();
})();
