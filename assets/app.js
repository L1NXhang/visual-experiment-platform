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
  const chem39 = window.__CHEM39__ || { categories: [], experiments: [] };
  const filters = {
    physics: "all",
    "physics/holo": "all",
    "physics/astro": "all",
    "physics/general": "all",
    chemistry: "all",
    "chemistry/macro": "all",
    "chemistry/micro": "all",
  };

  const subjects = {
    physics: {
      code: "01 / PHYSICS WORLD",
      title: "物理世界",
      english: "PHYSICS",
      latin: "Access the Physical World",
      verse: "星轨循道，万物皆理",
      description: "从星河运转到毫末之微，从经典装置到近代物理。观察力、光、电、热如何在同一条自然法则下彼此相连。",
      accent: "var(--physics)",
      rgb: "157, 180, 255",
      statValue: 36,
      statLabel: "EXPERIMENT ENTRIES",
      art: "assets/art/solar-system.png",
    },
    chemistry: {
      code: "02 / CHEMISTRY WORLD",
      title: "化学世界",
      english: "CHEMISTRY",
      latin: "Access the Chemical World",
      verse: "物遇而变，元合呈微",
      description: "观瓶中万象之变，探原子离合之因。由宏观反应装置走入分子、电子云与有机结构，看见物质变化的表里。",
      accent: "var(--macro)",
      rgb: "255, 177, 124",
      statValue: 7,
      statLabel: "EXPERIMENT ENTRIES",
      art: "assets/art/molecule-lab.png",
    },
    "physics/holo": {
      code: "01A / PHYSICS · HOLO",
      title: "全息物理实验室",
      english: "HOLO-PHYS LAB",
      verse: "器以载道，万象可探",
      description: "42 个初高中经典装置的三维仿真实验站，覆盖力学、电磁学、光学、原子与核、热学与相对论。",
      accent: "var(--physics)",
      rgb: "157, 180, 255",
      statValue: 42,
      statLabel: "EXPERIMENT STATIONS",
      homeCount: 42,
      art: "assets/art/holo-phys-lab.png",
    },
    "physics/astro": {
      code: "01B / PHYSICS · ASTRO",
      title: "天体物理实验室",
      english: "ASTRO PHYSICS",
      verse: "星轨循道，寰宇可观",
      description: "太阳系全景与 9 个高中引力模型，观察行星轨道、卫星变轨、双星与三星系统。",
      accent: "var(--physics)",
      rgb: "157, 180, 255",
      statValue: 9,
      statLabel: "GRAVITY MODELS",
      homeCount: 9,
      art: "assets/art/solar-system.png",
    },
    "physics/general": {
      code: "01C / PHYSICS · GENERAL",
      title: "普通物理实验室",
      english: "GENERAL PHYSICS",
      verse: "动静相因，力运其常；光行有径，振而成声",
      description: "34 个按中学课程组织的装置实验，覆盖力学、电磁学、光学、热学、声学与近代物理。",
      accent: "var(--physics)",
      rgb: "157, 180, 255",
      statValue: 34,
      statLabel: "STUDENT EXPERIMENTS",
      homeCount: 34,
      art: "assets/art/student-mechanics.png",
    },
    "chemistry/macro": {
      code: "02A / CHEMISTRY · MACRO",
      title: "宏观化学实验室",
      english: "MACROSCOPIC LAB",
      verse: "物遇而变，化演其形",
      description: "以真实装置、器材和操作流程为核心，观察气体制备、压强变化、燃烧与物质性质，并收录 39 个完整实验目录。",
      accent: "var(--macro)",
      rgb: "255, 177, 124",
      art: "assets/art/macro-overview.png",
    },
    "chemistry/micro": {
      code: "02B / CHEMISTRY · MICRO",
      title: "微观分子实验室",
      english: "MOLECULAR LAB",
      verse: "元质相契，离合有则；碳链成构，万变攸生",
      description: "进入原子、电子云、分子结构与反应机理，观察断键成键和有机化学中的微观变化。",
      accent: "var(--micro)",
      rgb: "98, 226, 194",
      art: "assets/art/molecule-lab.png",
    },
  };

  const sectorArt = {
    "physics/holo": "assets/art/holo-phys-lab.png",
    "physics/astro": "assets/art/solar-system.png",
    "physics/general": "assets/art/student-mechanics.png",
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
    if (route === "physics" || route === "chemistry") {
      return experiments.filter((item) => item.subject === route);
    }
    if (route.startsWith("physics/")) {
      const group = route.split("/")[1];
      return experiments.filter((item) => item.subject === "physics" && item.group === group);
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
        ${item.status === "ready" ? '<span class="access-word" aria-hidden="true">Access</span>' : ""}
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
    const visibleCount = active === "all" ? items.length : items.filter((item) => item.tags.includes(active)).length;
    return `<div class="filter-bar" aria-label="按标签筛选">
      <button type="button" class="filter-chip" data-filter-tag="all" aria-pressed="${active === "all"}">全部</button>
      ${tags.map((tag) => `<button type="button" class="filter-chip" data-filter-tag="${escapeHTML(tag)}" aria-pressed="${active === tag}">${escapeHTML(tag)}</button>`).join("")}
      <span class="filter-count" id="filter-count">${visibleCount} EXPERIMENTS</span>
    </div>`;
  }

  function pageHeadHTML(route) {
    const config = subjects[route];
    return `<header class="page-head lab-head">
      <div class="page-head-copy">
        <p class="eyebrow">${escapeHTML(config.code)}</p>
        <h1 class="page-title">${escapeHTML(config.title)}</h1>
        ${config.verse ? `<p class="page-verse">${escapeHTML(config.verse)}</p>` : ""}
        <p class="page-description">${escapeHTML(config.description)}</p>
        <div class="page-meta">
          <span><strong>${String(config.statValue ?? countFor(route)).padStart(2, "0")}</strong> ${escapeHTML(config.statLabel || "EXPERIMENTS")}</span>
          <span>独立模块 / 静态页面接入</span>
          <span>浏览器运行</span>
        </div>
      </div>
      ${config.art ? `<figure class="lab-head-art">${artHTML(config.art, "lab-head-art-inner")}</figure>` : ""}
    </header>`;
  }

  function groupNavHTML(route) {
    const isPhysics = route === "physics" || route.startsWith("physics/");
    const links = isPhysics
      ? [
          ["physics", "物理世界"],
          ["physics/holo", "全息物理"],
          ["physics/astro", "天体物理"],
          ["physics/general", "普通物理"],
        ]
      : [
          ["chemistry", "化学世界"],
          ["chemistry/macro", "宏观实验"],
          ["chemistry/micro", "微观实验"],
        ];
    return `<nav class="group-switch" aria-label="实验分组">
      ${links.map(([key, label]) => {
        const value = subjects[key]?.homeCount ?? countFor(key);
        return `<a href="#/${key}" ${route === key ? 'aria-current="page"' : ""}>
          <span>${label}</span><small>${String(value).padStart(2, "0")}</small>
        </a>`;
      }).join("")}
    </nav>`;
  }

  function renderCollection(route) {
    const allItems = byRoute(route);
    const activeTag = filters[route] || "all";
    const isMacro = route === "chemistry/macro";
    const collection39 = isMacro
      ? allItems.find((item) => item.id === "chemistry.macro.chem-virtual-lab")
      : null;
    const standaloneItems = collection39 ? allItems.filter((item) => item !== collection39) : allItems;
    const sourceItems = collection39 ? standaloneItems : allItems;
    const visibleItems = activeTag === "all"
      ? sourceItems
      : sourceItems.filter((item) => item.tags.includes(activeTag));
    app.innerHTML = `<div class="page-enter">
      ${pageHeadHTML(route)}
      ${groupNavHTML(route)}
      ${filtersHTML(route, sourceItems)}
      <div id="experiment-results">${gridHTML(visibleItems)}</div>
      ${collection39 ? chem39HTML(collection39) : ""}
    </div>`;
  }

  function chem39HTML(collection) {
    if (!chem39.experiments.length) return "";
    const groups = chem39.categories.map((category) => {
      const items = chem39.experiments.filter((item) => item.category === category.id);
      return `<section class="chem39-group" data-chem-cat="${escapeHTML(category.id)}">
        <header class="chem39-group-head">
          <h3><i style="--cat-color:${escapeHTML(category.color || "var(--macro)")}"></i>${escapeHTML(category.name)}</h3>
          <span>${String(items.length).padStart(2, "0")}</span>
        </header>
        <div class="chem39-list">
          ${items.map((item) => `<a class="chem39-item" href="#/experiment/${encodeURIComponent(collection.id)}?exp=${encodeURIComponent(item.slug)}" data-chem39-slug="${escapeHTML(item.slug)}">
            <span class="chem39-num">${escapeHTML(item.num)}</span>
            <span class="chem39-title">${escapeHTML(item.title)}</span>
            <span class="chem39-arrow" aria-hidden="true">↗</span>
          </a>`).join("")}
        </div>
      </section>`;
    }).join("");

    return `<section class="chem39" id="chem39-catalog">
      <header class="catalog-head">
        <div>
          <p class="section-label">FULL CATALOG / 合集完整目录</p>
          <h2>39 个化学实验</h2>
          <p>全部来自「${escapeHTML(collection.title)}」。点击任意实验直接进入，无需先打开合集列表。</p>
        </div>
        <a class="button" href="#/experiment/${encodeURIComponent(collection.id)}">打开合集 <span>↗</span></a>
      </header>
      <div class="chem39-toolbar">
        <div class="chem39-cats" aria-label="39 实验分类">
          <button type="button" class="filter-chip" data-chem39-filter="all" aria-pressed="true">全部 39</button>
          ${chem39.categories.map((cat) => `<button type="button" class="filter-chip" data-chem39-filter="${escapeHTML(cat.id)}" aria-pressed="false">${escapeHTML(cat.name)}</button>`).join("")}
        </div>
        <label class="chem39-search">
          <span class="sr-only">筛选 39 实验目录</span>
          <input id="chem39-search" type="search" placeholder="在 39 个实验中筛选…" autocomplete="off">
        </label>
      </div>
      <div class="chem39-groups" id="chem39-groups">${groups}</div>
      <p class="chem39-empty" id="chem39-empty" hidden>没有匹配的实验，换个关键词或分类试试。</p>
    </section>`;
  }

  const principleGroups = {
    physics: [
      { title: "天体物理", english: "COSMOS", verse: "星垂寰宇，轨循其常", route: "physics/astro" },
      { title: "力学", english: "MECHANICS", verse: "动静相因，力运其常", route: "physics/general", tag: "力学" },
      { title: "光学", english: "OPTICS", verse: "光行有径，明晦成章", route: "physics/general", tag: "光学" },
      { title: "电磁学", english: "ELECTROMAGNETISM", verse: "电流幽隐，感应无形", route: "physics/general", tag: "电磁学" },
      { title: "声学", english: "ACOUSTICS", verse: "振而生响，声寄于波", route: "physics/general", tag: "声学" },
      { title: "热学", english: "THERMAL", verse: "寒暑有序，微粒藏机", route: "physics/general", tag: "热学" },
    ],
    chemistry: [
      { title: "宏观化学", english: "MACROSCOPIC", verse: "物遇而变，化演其形", route: "chemistry/macro" },
      { title: "无机分子与反应", english: "INORGANIC", verse: "元质相契，离合有则", route: "chemistry/micro", tag: "球棍模型" },
      { title: "有机化学", english: "ORGANIC", verse: "碳链成构，万变攸生", route: "chemistry/micro", tag: "有机分子" },
    ],
  };

  function sigilTicks() {
    return Array.from({ length: 120 }, (_, index) => {
      const long = index % 10 === 0;
      const mid = index % 5 === 0;
      return `<line x1="320" y1="30" x2="320" y2="${long ? 47 : mid ? 42 : 37}" transform="rotate(${index * 3} 320 320)" class="${long ? "tick-long" : ""}"/>`;
    }).join("");
  }

  function sigilHTML(kind = "origin") {
    const uid = `sigil-${kind}`;
    return `<svg class="science-sigil" viewBox="0 0 640 640" fill="none" role="img" aria-label="科学轨道与物质结构抽象图腾">
      <defs>
        <radialGradient id="${uid}-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="currentColor" stop-opacity=".2"/>
          <stop offset="46%" stop-color="currentColor" stop-opacity=".055"/>
          <stop offset="100%" stop-color="currentColor" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="${uid}-arc" x1="110" y1="90" x2="530" y2="560" gradientUnits="userSpaceOnUse">
          <stop stop-color="currentColor" stop-opacity=".08"/>
          <stop offset=".48" stop-color="currentColor" stop-opacity=".8"/>
          <stop offset="1" stop-color="currentColor" stop-opacity=".12"/>
        </linearGradient>
        <path id="${uid}-textcircle" d="M320,62 a258,258 0 1,1 -0.1,0"/>
      </defs>
      <circle cx="320" cy="320" r="286" fill="url(#${uid}-halo)"/>
      <g class="sigil-etch">
        <circle cx="320" cy="320" r="298" stroke="currentColor" stroke-opacity=".16"/>
        <circle cx="320" cy="320" r="272" stroke="currentColor" stroke-opacity=".2"/>
        <circle cx="320" cy="320" r="226" stroke="currentColor" stroke-opacity=".1"/>
        <circle cx="320" cy="320" r="174" stroke="currentColor" stroke-opacity=".13" stroke-dasharray="2 9"/>
        <circle cx="320" cy="320" r="116" stroke="currentColor" stroke-opacity=".17"/>
        <g class="sigil-ticks" stroke="currentColor" stroke-opacity=".34">${sigilTicks()}</g>
      </g>
      <g class="sigil-rotate slow" stroke="url(#${uid}-arc)">
        <circle cx="320" cy="320" r="250" stroke-width="1.4" stroke-dasharray="150 72 18 110"/>
        <circle cx="320" cy="320" r="202" stroke-width="1" stroke-dasharray="4 15 86 130"/>
        <path d="M104 320h34M502 320h34M320 104v34M320 502v34" stroke="currentColor" stroke-opacity=".45"/>
      </g>
      <g class="sigil-rotate reverse" stroke="currentColor">
        <ellipse cx="320" cy="320" rx="194" ry="78" stroke-opacity=".26" transform="rotate(-24 320 320)"/>
        <ellipse cx="320" cy="320" rx="194" ry="78" stroke-opacity=".13" transform="rotate(36 320 320)"/>
        <circle cx="492" cy="242" r="4.5" fill="currentColor" class="sigil-satellite"/>
      </g>
      <g class="sigil-core" stroke="currentColor">
        <circle cx="320" cy="320" r="54" stroke-opacity=".32"/>
        <circle cx="320" cy="320" r="7" fill="currentColor" stroke="none"/>
        <ellipse cx="320" cy="320" rx="104" ry="38" stroke-opacity=".52"/>
        <ellipse cx="320" cy="320" rx="104" ry="38" stroke-opacity=".34" transform="rotate(60 320 320)"/>
        <ellipse cx="320" cy="320" rx="104" ry="38" stroke-opacity=".2" transform="rotate(120 320 320)"/>
        <circle cx="418" cy="294" r="5" fill="currentColor" stroke="none"/>
        ${kind === "chemistry" ? `
          <path d="M294 286h52M302 286v28l-22 38c-5 9 1 18 11 18h58c10 0 16-9 11-18l-22-38v-28" stroke-opacity=".68"/>
          <path d="M293 346h54" stroke-opacity=".4"/>
          <circle cx="311" cy="356" r="3" fill="currentColor" stroke="none"/>
          <circle cx="333" cy="365" r="2.5" fill="currentColor" stroke="none"/>` : kind === "physics" ? `
          <path d="M320 246v88M286 252h68M320 252l-48 76M320 252l48 76" stroke-opacity=".38"/>
          <circle cx="272" cy="334" r="10" fill="currentColor" fill-opacity=".12"/>
          <circle cx="368" cy="334" r="10" fill="currentColor" fill-opacity=".12"/>` : ""}
      </g>
      <g class="sigil-type">
        <text><textPath href="#${uid}-textcircle" startOffset="2%">OBSERVE · INTERACT · VERIFY · VISUAL EXPERIMENT PLATFORM · OPENLAB ·</textPath></text>
      </g>
      <g class="sigil-cross" stroke="currentColor" stroke-opacity=".45">
        <path d="M58 320h18M564 320h18M320 58v18M320 564v18"/>
      </g>
    </svg>`;
  }

  function worldPortalHTML(route, number) {
    const config = subjects[route];
    return `<a class="world-portal" href="#/${route}" style="--world-accent:${config.accent};--world-rgb:${config.rgb}">
      <span class="world-number">${number}</span>
      <span class="world-visual">${sigilHTML(route)}</span>
      <span class="world-content">
        <span class="world-code">${escapeHTML(config.code)}</span>
        <span class="world-title">${escapeHTML(config.title)}<i>${escapeHTML(config.english)}</i></span>
        <span class="world-verse">${escapeHTML(config.verse)}</span>
        <span class="world-description">${escapeHTML(config.description)}</span>
        <span class="world-access"><em>${escapeHTML(config.latin)}</em><b>↗</b></span>
      </span>
    </a>`;
  }

  function renderHome() {
    app.innerHTML = `<div class="page-enter home-page">
      <section class="hero home-hero">
        <div class="hero-copy">
          <p class="eyebrow">OPENLAB / VISUAL EXPERIMENT PLATFORM</p>
          <h1 class="hero-title">
            <span class="line">观象于形，</span>
            <span class="line">探微于幽。</span>
          </h1>
          <p class="hero-lead">把抽象的原理，变成可操作的实验。</p>
          <p class="hero-description">从星河轨道到分子反应，从宏观装置到微观机理。在浏览器中观察、交互与验证，让自然法则不再只是纸上的公式。</p>
          <div class="hero-actions">
            <a class="button button-primary" href="#/physics">物理世界 <span>↘</span></a>
            <a class="button" href="#/chemistry">化学世界 <span>↘</span></a>
          </div>
        </div>
        <div class="hero-instrument home-sigil" aria-hidden="true">
          ${sigilHTML("origin")}
          <span class="instrument-label one"><strong>02 WORLDS</strong>PHYSICS / CHEMISTRY</span>
          <span class="instrument-label two"><strong>${String(experiments.length).padStart(2, "0")} MODULES</strong>MACRO / MICRO / COSMOS</span>
        </div>
      </section>

      <div class="sector-index world-index">
        <p class="section-label">CHOOSE A WORLD / 选择你的世界</p>
        <p class="section-label">观 物 · 穷 理 · 探 微 ↓</p>
      </div>
      <div class="world-list">
        ${worldPortalHTML("physics", "01")}
        ${worldPortalHTML("chemistry", "02")}
      </div>
      <div class="home-note">
        <span>宏观现象与微观机理并置，经典装置与前沿模型共存。</span>
        <span class="home-note-latin">NATURE IS WRITTEN IN MATHEMATICAL LANGUAGE.</span>
      </div>
    </div>`;
  }

  function labPortalHTML(route, number, summary) {
    const config = subjects[route];
    const metric = route === "chemistry/macro"
      ? "05 MODULES + 39 EXPERIMENTS"
      : route === "chemistry/micro"
        ? "02 MOLECULAR LABS"
        : `${String(config.homeCount ?? countFor(route)).padStart(2, "0")} ${config.statLabel}`;
    return `<a class="lab-portal" href="#/${route}" style="--lab-accent:${config.accent};--lab-rgb:${config.rgb}">
      <span class="lab-portal-index">${number}</span>
      <span class="lab-portal-copy">
        <span class="lab-portal-code">${escapeHTML(config.english)}</span>
        <strong>${escapeHTML(config.title)}</strong>
        <i>${escapeHTML(config.verse)}</i>
        <small>${escapeHTML(summary)}</small>
        <span class="lab-portal-meta">${escapeHTML(metric)}</span>
        <span class="access-word" aria-hidden="true">Access</span>
      </span>
      ${artHTML(sectorArt[route], "lab-portal-art")}
      <span class="lab-portal-arrow" aria-hidden="true">↗</span>
    </a>`;
  }

  function principleCardHTML(item) {
    const query = item.tag ? `?tag=${encodeURIComponent(item.tag)}` : "";
    return `<a class="principle-card" href="#/${item.route}${query}">
      <span class="principle-english">${escapeHTML(item.english)}</span>
      <strong>${escapeHTML(item.title)}</strong>
      <i>${escapeHTML(item.verse)}</i>
      <span class="principle-arrow" aria-hidden="true">↗</span>
    </a>`;
  }

  function renderWorld(route) {
    const config = subjects[route];
    const isPhysics = route === "physics";
    const labs = isPhysics
      ? [
          ["physics/holo", "01A", "42 个经典装置实验站，覆盖力学、电磁学、光学、近代物理与相对论。"],
          ["physics/astro", "01B", "太阳系全景与 9 个引力、轨道、双星和三星模型。"],
          ["physics/general", "01C", "34 个中学课程实验，按力学、电学、光学、热学、声学与近代物理组织。"],
        ]
      : [
          ["chemistry/macro", "02A", "气体制备、燃烧、胶体与离子检验，并完整收录 39 个三维化学实验。"],
          ["chemistry/micro", "02B", "电子云、分子结构、有机化学与反应机理，看见宏观变化背后的微观秩序。"],
        ];
    app.innerHTML = `<div class="page-enter world-page" style="--world-accent:${config.accent};--world-rgb:${config.rgb}">
      <section class="world-hero">
        <div class="world-hero-copy">
          <p class="eyebrow">${escapeHTML(config.code)}</p>
          <p class="world-hero-english">${escapeHTML(config.english)}</p>
          <h1 class="world-hero-title">${escapeHTML(config.title)}</h1>
          <p class="world-hero-verse">${escapeHTML(config.verse)}</p>
          <p class="page-description">${escapeHTML(config.description)}</p>
          <div class="page-meta">
            <span><strong>${String(countFor(route)).padStart(2, "0")}</strong> EXPERIMENT ENTRIES</span>
            <span>${isPhysics ? "42 STATIONS / 09 GRAVITY MODELS" : "39 CATALOG EXPERIMENTS / 02 MOLECULAR LABS"}</span>
          </div>
        </div>
        <div class="world-hero-sigil" aria-hidden="true">${sigilHTML(route)}</div>
      </section>
      <section class="labs-section">
        <header class="section-head">
          <p class="section-label">LABORATORIES / 实验室</p>
          <h2>择一馆，入其境</h2>
        </header>
        <div class="lab-portal-list">${labs.map(([key, number, summary]) => labPortalHTML(key, number, summary)).join("")}</div>
      </section>
      <section class="principles-section">
        <header class="section-head">
          <p class="section-label">PRINCIPLES / 原理分门</p>
          <h2>${isPhysics ? "万物之理，各有其章" : "离合之妙，皆有其则"}</h2>
        </header>
        <div class="principle-grid ${isPhysics ? "six" : "three"}">
          ${principleGroups[route].map(principleCardHTML).join("")}
        </div>
      </section>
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
  function enterLab(item, expSlug) {
    const target = expSlug ? `${item.entry}#${encodeURIComponent(expSlug)}` : item.entry;
    if (labFrame.dataset.id !== item.id || labFrame.dataset.exp !== (expSlug || "")) {
      labFrame.dataset.id = item.id;
      labFrame.dataset.exp = expSlug || "";
      labFrame.src = target;
    }
    labFrame.title = item.title;
    lab.hidden = false;
    document.body.dataset.mode = "lab";
    drawerLab.hidden = false;
    drawerLabTitle.textContent = item.title;
    drawerLabOpen.href = target;
  }

  function leaveLab() {
    if (document.body.dataset.mode !== "lab") return;
    document.body.dataset.mode = "browse";
    lab.hidden = true;
    labFrame.removeAttribute("src");
    delete labFrame.dataset.id;
    delete labFrame.dataset.exp;
    drawerLab.hidden = true;
  }

  function renderExperiment(route) {
    const item = experiments.find((experiment) => experiment.id === route.id);
    if (!item || item.status !== "ready" || !item.entry) {
      leaveLab();
      app.innerHTML = `<div class="empty-state"><span class="empty-mark">!</span><h2>实验暂不可用</h2><p>该实验尚未接入或入口文件不存在。</p></div>`;
      return;
    }
    enterLab(item, route.exp);
  }

  function parseRoute() {
    const raw = (location.hash || "#/home").replace(/^#\/?/, "");
    const [pathPart, queryPart = ""] = raw.split("?");
    const query = new URLSearchParams(queryPart);
    const path = pathPart.replace(/\/+$/, "") || "home";
    const segments = path.split("/");
    if (segments[0] === "experiment") {
      return {
        name: "experiment",
        id: decodeURIComponent(segments.slice(1).join("/")),
        exp: query.get("exp") || "",
      };
    }
    if (path === "search") {
      return { name: "search", query: query.get("q") || "" };
    }
    if (["home", "physics", "physics/holo", "physics/astro", "physics/general", "chemistry", "chemistry/macro", "chemistry/micro"].includes(path)) {
      return { name: path, tag: query.get("tag") || "" };
    }
    return { name: "not-found" };
  }

  const legacyExperimentRoutes = {
    "chemistry.macro.chlorine-preparation": "chemistry.macro.chlorine-properties",
  };

  function updateChrome(route) {
    const chromeRoute = route.name === "experiment"
      ? (() => {
          const item = experiments.find((experiment) => experiment.id === route.id);
          if (!item) return route;
          return { name: item.subject === "physics" ? `physics/${item.group}` : `chemistry/${item.group}` };
        })()
      : route;

    document.body.dataset.route = chromeRoute.name;
    document.body.dataset.subject = chromeRoute.name.startsWith("physics")
      ? "physics"
      : chromeRoute.name.startsWith("chemistry") ? "chemistry" : "home";

    document.querySelectorAll("[data-route]").forEach((link) => {
      const active = link.dataset.route === chromeRoute.name;
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });

    ["physics", "chemistry", "physics/holo", "physics/astro", "physics/general", "chemistry/macro", "chemistry/micro"].forEach((key) => {
      const element = document.getElementById(`nav-count-${key.replace("/", "-")}`);
      if (element) element.textContent = String(countFor(key)).padStart(2, "0");
    });

    const config = subjects[route.name] || subjects[chromeRoute.name];
    document.title = config
      ? `${config.title} · Visual Experiment Platform`
      : "Visual Experiment Platform · 可视化实验库";
  }

  /* ------------------------------------------------------------ 路由与返回 */
  let previousRoute = "";

  function parentHash() {
    const route = parseRoute();
    if (route.name === "experiment") {
      const item = experiments.find((experiment) => experiment.id === route.id);
      if (item) return item.subject === "physics"
        ? `#/physics/${item.group}`
        : `#/chemistry/${item.group}`;
    }
    if (route.name.startsWith("physics/")) return "#/physics";
    if (route.name.startsWith("chemistry/")) return "#/chemistry";
    return "#/home";
  }

  function goBack() {
    location.hash = parentHash();
  }

  function render() {
    let route = parseRoute();
    if (route.name === "experiment" && legacyExperimentRoutes[route.id]) {
      const replacement = legacyExperimentRoutes[route.id];
      location.replace(`#/experiment/${encodeURIComponent(replacement)}`);
      route = { ...route, id: replacement };
    }
    if (previousRoute && route.name !== previousRoute) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    const fromWorld = previousRoute === "physics" || previousRoute === "chemistry";
    previousRoute = route.name;
    if (route.tag && filters[route.name]) {
      const validTag = byRoute(route.name).some((item) => item.tags.includes(route.tag));
      filters[route.name] = validTag ? route.tag : "all";
    } else if (fromWorld && filters[route.name]) {
      filters[route.name] = "all";
    }
    setAccent(route.name.startsWith("physics/") ? "physics" : route.name === "chemistry" ? "chemistry" : route.name);
    updateChrome(route);

    if (route.name === "experiment") {
      renderExperiment(route);
      return;
    }

    leaveLab();
    if (route.name === "home") renderHome();
    else if (route.name === "physics" || route.name === "chemistry") renderWorld(route.name);
    else if (route.name.startsWith("physics/") || route.name.startsWith("chemistry/")) renderCollection(route.name);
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

  let pointerFrame = 0;
  let lastPointer = { x: 0.5, y: 0.5 };
  document.addEventListener("pointermove", (event) => {
    if (event.clientX <= 26) openRail();
    if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    lastPointer = { x: event.clientX / window.innerWidth - 0.5, y: event.clientY / window.innerHeight - 0.5 };
    if (pointerFrame) return;
    pointerFrame = window.requestAnimationFrame(() => {
      document.documentElement.style.setProperty("--pointer-shift-x", `${(lastPointer.x * 14).toFixed(2)}px`);
      document.documentElement.style.setProperty("--pointer-shift-y", `${(lastPointer.y * 10).toFixed(2)}px`);
      pointerFrame = 0;
    });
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

  /* ------------------------------------------------------------ 39 合集目录筛选 */
  function applyChem39Filter() {
    const catalog = document.getElementById("chem39-catalog");
    if (!catalog) return;
    const active = catalog.querySelector("[data-chem39-filter][aria-pressed='true']");
    const category = active ? active.dataset.chem39Filter : "all";
    const input = document.getElementById("chem39-search");
    const query = (input ? input.value : "").trim().toLocaleLowerCase("zh-CN");
    let visible = 0;
    catalog.querySelectorAll(".chem39-group").forEach((group) => {
      let groupCount = 0;
      group.querySelectorAll(".chem39-item").forEach((item) => {
        const matchesCategory = category === "all" || group.dataset.chemCat === category;
        const matchesQuery = !query || item.textContent.toLocaleLowerCase("zh-CN").includes(query);
        const show = matchesCategory && matchesQuery;
        item.hidden = !show;
        if (show) groupCount++;
      });
      group.hidden = groupCount === 0;
      visible += groupCount;
    });
    const empty = document.getElementById("chem39-empty");
    if (empty) empty.hidden = visible !== 0;
  }

  app.addEventListener("input", (event) => {
    if (event.target && event.target.id === "chem39-search") applyChem39Filter();
  });

  /* ------------------------------------------------------------ 筛选与搜索 */
  app.addEventListener("click", (event) => {
    const chemButton = event.target.closest("[data-chem39-filter]");
    if (chemButton) {
      const catalog = chemButton.closest("#chem39-catalog");
      catalog.querySelectorAll("[data-chem39-filter]").forEach((button) => {
        button.setAttribute("aria-pressed", String(button === chemButton));
      });
      applyChem39Filter();
      return;
    }

    const button = event.target.closest("[data-filter-tag]");
    if (!button) return;
    const route = parseRoute();
    if (!filters[route.name]) return;
    const tag = button.dataset.filterTag;
    filters[route.name] = tag;
    const allItems = byRoute(route.name);
    const collection = route.name === "chemistry/macro"
      ? allItems.find((item) => item.id === "chemistry.macro.chem-virtual-lab")
      : null;
    const sourceItems = collection ? allItems.filter((item) => item !== collection) : allItems;
    const visibleItems = tag === "all" ? sourceItems : sourceItems.filter((item) => item.tags.includes(tag));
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
