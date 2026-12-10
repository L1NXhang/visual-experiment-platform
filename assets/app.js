(() => {
  "use strict";

  const experiments = Array.isArray(window.__EXPERIMENTS__) ? window.__EXPERIMENTS__ : [];
  const app = document.getElementById("app");
  const searchInput = document.getElementById("search-input");
  const lab = document.getElementById("lab");
  const labFrame = document.getElementById("lab-frame");
  const edge = document.getElementById("edge");
  const drawer = document.getElementById("drawer");
  const backButton = document.getElementById("drawer-back");
  const themeToggle = document.getElementById("theme-toggle");
  const drawerThemeToggle = document.getElementById("drawer-theme-toggle");
  const metaThemeColor = document.getElementById("meta-theme-color");
  const drawerLab = document.getElementById("drawer-lab");
  const drawerLabTitle = document.getElementById("drawer-lab-title");
  const drawerLabOpen = document.getElementById("drawer-lab-open");
  const chem39 = window.__CHEM39__ || { categories: [], experiments: [] };
  const holoCatalog = window.__HOLO_CATALOG__ || { categories: [], experiments: [] };
  const experimentArt = window.__EXPERIMENT_ART__?.items || {};
  const holoLaunch = (id) => `#/experiment/physics.holo-phys-lab${id ? `?exp=${encodeURIComponent(id)}` : ""}`;
  // 旧的 39 合集深链：#/experiment/chemistry.macro.chem-virtual-lab?exp=<slug>
  // 现在每个实验都是独立路由，自动跳转。
  const legacyChemSlugs = new Map();
  chem39.experiments.forEach((item) => legacyChemSlugs.set(item.slug, `chemistry.macro.${item.slug}`));
  const moleculeRoutes = {
    "chemistry/inorganic": "chemistry.micro.molecule-lab",
    "chemistry/organic": "chemistry.micro.organic-chemistry",
  };
  const legacySectionRoutes = {
    "chemistry/micro": "chemistry/inorganic",
  };
  const holoGuide = {
    mechanics: {
      range: "混沌、碰撞、转动与波动",
      description: "从双摆的初值敏感出发，经过动量、能量与角动量，再进入振动、波动和刚体运动。",
      examples: ["chaos", "cradle", "foucault"],
      span: "01—08 · 31—32",
    },
    electromagnetism: {
      range: "场、电路与带电粒子",
      description: "从库仑定律与惠斯通电桥出发，观察电磁感应、谐振、霍尔效应，以及粒子在电磁场中的运动。",
      examples: ["coulomb", "oscilloscope", "cyclotron"],
      span: "11 · 13—14 · 20—22 · 26 · 33—34",
    },
    optics: {
      range: "成像、干涉、衍射与光谱",
      description: "由透镜与折射走进波动光学，用干涉条纹、衍射光栅和偏振现象测量光的波长与物质结构。",
      examples: ["doubleslit", "michelson", "grating"],
      span: "15—19 · 24 · 35 · 37—39",
    },
    atomic: {
      range: "量子、原子与核物理",
      description: "从光电效应和能级量子化，到物质波、康普顿散射与原子核衰变，连接近代物理的关键实验。",
      examples: ["photoelectric", "rutherford", "decay"],
      span: "12 · 23 · 25 · 27—29 · 36 · 40—42",
    },
    thermo: {
      range: "分子运动与热机循环",
      description: "从气体分子的速率分布理解压强与温度，再通过斯特林热机和 p–V 循环认识功、热量与卡诺极限。",
      examples: ["gas", "heatengine"],
      span: "09—10",
    },
    relativity: {
      range: "接近光速的碰撞与能量",
      description: "把速度推近光速，比较经典动量与相对论动量，观察高速碰撞中的能量、质量与守恒关系。",
      examples: ["relativity"],
      span: "30",
    },
  };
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
    "physics": {
      code: "01 / PHYSICS WORLD",
      title: "物理世界",
      english: "PHYSICS",
      latin: "Access the Physical World",
      verse: "星轨循道，万物皆理",
      description: "从星河运转到毫末之微，从经典装置到近代物理。观察力、光、电、热如何在同一条自然法则下彼此相连。",
      accent: "var(--physics)",
      rgb: "201, 196, 184",
      statValue: 45,
      statLabel: "EXPERIMENT ENTRIES",
      art: "assets/art/solar-system.png",
    },
    "chemistry": {
      code: "02 / CHEMISTRY WORLD",
      title: "化学世界",
      english: "CHEMISTRY",
      latin: "Access the Chemical World",
      verse: "物遇而变，元合呈微",
      description: "观瓶中万象之变，探原子离合之因。由宏观反应装置走入分子、电子云与有机结构，看见物质变化的表里。",
      accent: "var(--macro)",
      rgb: "195, 154, 103",
      statValue: 45,
      statLabel: "EXPERIMENT ENTRIES",
      art: "assets/art/molecule-lab.png",
    },
    "physics/holo": {
      code: "01A / PHYSICS · HOLO",
      title: "全息物理实验室",
      english: "HOLO-PHYS LAB",
      verse: "器以载道，万象可探",
      description: "42 个三维实验站，从混沌双摆、碰撞与电路，一路走到干涉光谱、量子效应、原子核与相对论碰撞。每个实验都可调节参数、观察实时曲线并阅读原理。",
      accent: "var(--physics)",
      rgb: "201, 196, 184",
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
      description: "9 个高中引力模型与太阳系全景，可观察卫星变轨、双星、三星与行星运动；另设知识导览。",
      accent: "var(--physics)",
      rgb: "201, 196, 184",
      statValue: 9,
      statLabel: "GRAVITY MODELS",
      homeCount: 9,
      art: "assets/art/solar-system.png",
    },
    "physics/general": {
      code: "01C / PHYSICS · SCHOOL",
      title: "中学物理实验室",
      english: "MIDDLE SCHOOL PHYSICS",
      verse: "动静相因，力运其常；光行有径，振而成声",
      description: "43 个按中学课程组织的装置实验，覆盖力学、电磁学、光学、热学、声学、近代物理与电路搭建。",
      accent: "var(--physics)",
      rgb: "201, 196, 184",
      statValue: 43,
      statLabel: "SCHOOL EXPERIMENTS",
      homeCount: 43,
      art: "assets/art/student-mechanics.png",
    },
    "chemistry/macro": {
      code: "02C / CHEMISTRY · SCHOOL",
      title: "中学化学实验室",
      english: "SCHOOL CHEMISTRY",
      verse: "物遇而变，化演其形",
      description: "43 个可独立进入的三维化学实验，覆盖气体制备、燃烧、溶液、离子检验、电化学、有机化学与反应原理；另有无机与有机分子实验室。",
      accent: "var(--macro)",
      rgb: "195, 154, 103",
      statValue: 43,
      statLabel: "SCHOOL EXPERIMENTS",
      homeCount: 43,
      art: "assets/art/macro-overview.png",
    },
    "chemistry/micro": {
      code: "02A / CHEMISTRY · INORGANIC",
      title: "无机分子实验室",
      english: "INORGANIC MOLECULAR LAB",
      verse: "元质相契，离合有则",
      description: "从元素与电子结构出发，观察电子云、分子几何、成键过程和无机反应网络。",
      accent: "var(--micro)",
      rgb: "207, 195, 168",
      homeCount: 1,
      art: "assets/art/molecule-lab.png",
    },
    "chemistry/organic": {
      code: "02B / CHEMISTRY · ORGANIC",
      title: "有机分子实验室",
      english: "ORGANIC MOLECULAR LAB",
      verse: "碳链成构，万变攸生",
      description: "进入有机分子库，观察碳链、官能团、空间构型与典型有机反应机理。",
      accent: "var(--micro)",
      rgb: "207, 195, 168",
      homeCount: 1,
      art: "assets/art/organic-chemistry.png",
    },
  };
  subjects["chemistry/inorganic"] = subjects["chemistry/micro"];

  const sectorArt = {
    "physics/holo": "assets/art/holo-phys-lab.png",
    "physics/astro": "assets/art/solar-system.png",
    "physics/general": "assets/art/student-mechanics.png",
    "chemistry/macro": "assets/art/macro-overview.png",
    "chemistry/micro": "assets/art/molecule-lab.png",
    "chemistry/organic": "assets/art/organic-chemistry.png",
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

  function parentSectionFor(item) {
    if (!item) return "home";
    if (item.subject === "physics") return `physics/${item.group}`;
    if (item.id === "chemistry.micro.molecule-lab") return "chemistry/inorganic";
    if (item.id === "chemistry.micro.organic-chemistry") return "chemistry/organic";
    return `chemistry/${item.group}`;
  }

  const setAccent = (route) => {
    const config = subjects[route];
    if (config) {
      document.documentElement.style.setProperty("--page-accent", config.accent);
      document.documentElement.style.setProperty("--page-rgb", config.rgb);
    } else {
      document.documentElement.style.setProperty("--page-accent", "var(--accent)");
      document.documentElement.style.setProperty("--page-rgb", "195, 176, 138");
    }
  };

  const statusLabel = (status) => status === "ready" ? "可运行" : "待接入";

  const artHTML = (src, className, route = "", item = null) => {
    const realArt = item && experimentArt[item.artKey || item.id];
    const artFile = realArt?.file || (item?.artCover ? src : "");
    if (artFile) {
      return `<span class="${className} real-experiment-art"><img src="${escapeHTML(artFile)}" alt="${escapeHTML(item.title)}实验画面" loading="lazy" width="640" height="640"></span>`;
    }
    if (src === "assets/art/solar-system.png") {
      return `<span class="${className} astro-visual-art"><canvas data-astro-visual="solar" role="img" aria-label="行星、卫星与轨道运动示意"></canvas></span>`;
    }
    if (route === "physics/general" || src === "assets/art/student-mechanics.png") {
      return `<span class="${className} astro-visual-art"><canvas data-astro-visual="pendulum" role="img" aria-label="摆动的双摆与阴影示意"></canvas></span>`;
    }
    if (src === "assets/art/holo-phys-lab.png" && (!item || item.id === "physics.holo-phys-lab")) {
      return `<span class="${className} chaos-pendulum-art"><canvas data-chaos-pendulum role="img" aria-label="混沌双摆与初值敏感轨迹"></canvas><small>CHAOS / 双摆初值敏感示意</small></span>`;
    }
    return src
      ? `<span class="${className}"><img src="${escapeHTML(src)}" alt="" loading="lazy" width="480" height="480"></span>`
      : "";
  };

  function cardHTML(item, index, options = {}) {
    const inferredNo = item.id.split(".").pop().match(/^(?:student-)?(\d{2})-/)?.[1];
    const number = String(options.no ?? item.no ?? inferredNo ?? index + 1).padStart(2, "0");
    const tags = (item.tags || []).slice(0, 3);
    const kicker = options.kicker || item.kicker || item.id.split(".").at(-1).toUpperCase();
    const href = options.href || item.href || `#/experiment/${encodeURIComponent(item.id)}`;
    const external = options.external ?? item.external ?? false;
    const body = `
      <div class="card-body">
        <div class="card-top">
          <span class="card-index">${escapeHTML(number)} / ${escapeHTML(kicker)}</span>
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
      <div class="card-art-wrap">
        ${artHTML(item.art, "card-art", item.group || "", item)}
        ${item.status === "ready" ? '<span class="access-word" aria-hidden="true">Access</span>' : ""}
      </div>`;

    if (item.status === "ready" && (item.entry || item.href)) {
      return `<a class="experiment-card" href="${escapeHTML(href)}" aria-label="打开实验：${escapeHTML(item.title)}"${external ? ' target="_blank" rel="noreferrer"' : ""}>${body}</a>`;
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

  function filtersHTML(route, items, orderedTags = null) {
    const tags = orderedTags || [...new Set(items.flatMap((item) => item.tags))].sort((a, b) => a.localeCompare(b, "zh-CN"));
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
      ${config.art ? `<figure class="lab-head-art">${artHTML(config.art, "lab-head-art-inner", route)}${route === "physics/holo" ? "<figcaption>从确定性方程，看见不可预测的轨迹</figcaption>" : route === "physics/astro" ? "<figcaption>从万有引力，到行星与卫星的运行</figcaption>" : ""}</figure>` : ""}
    </header>`;
  }

  function groupNavHTML(route) {
    const isPhysics = route === "physics" || route.startsWith("physics/");
    const links = isPhysics
      ? [
          ["physics", "物理世界"],
          ["physics/astro", "天体物理"],
          ["physics/holo", "全息物理"],
          ["physics/general", "中学物理"],
        ]
      : [
          ["chemistry", "化学世界"],
          ["chemistry/inorganic", "无机分子"],
          ["chemistry/organic", "有机分子"],
          ["chemistry/macro", "中学化学"],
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

  const chem39View = {
    mode: (() => {
      try { return localStorage.getItem("vep.chem39-view") === "list" ? "list" : "grid"; }
      catch { return "grid"; }
    })(),
  };

  function holoGuideHTML() {
    if (!holoCatalog.experiments.length) return "";
    const byId = new Map(holoCatalog.experiments.map((item) => [item.id, item]));
    const countByCategory = new Map();
    holoCatalog.experiments.forEach((item) => {
      countByCategory.set(item.category, (countByCategory.get(item.category) || 0) + 1);
    });

    const domains = holoCatalog.categories.map((category) => {
      const guide = holoGuide[category.id];
      if (!guide) return "";
      const examples = guide.examples.map((id) => {
        const station = byId.get(id);
        return station ? `<a href="${holoLaunch(station.id)}">${escapeHTML(station.name)}<span aria-hidden="true">↗</span></a>` : "";
      }).join("");
      return `<article class="holo-domain" data-holo-domain="${escapeHTML(category.id)}">
        <div class="holo-domain-top">
          <span class="holo-domain-en">${escapeHTML(category.en)}</span>
          <span class="holo-domain-count">${String(countByCategory.get(category.id) || 0).padStart(2, "0")} 站</span>
        </div>
        <h3>${escapeHTML(category.name)}<small>${escapeHTML(guide.range)}</small></h3>
        <p>${escapeHTML(guide.description)}</p>
        <div class="holo-domain-examples">${examples}</div>
        <span class="holo-domain-range">STATIONS / ${escapeHTML(guide.span)}</span>
      </article>`;
    }).join("");

    const groups = holoCatalog.categories.map((category) => {
      const stations = holoCatalog.experiments.filter((item) => item.category === category.id);
      const items = stations.map((station) => `<a class="holo-station-link" href="${holoLaunch(station.id)}" data-holo-station data-category="${escapeHTML(station.category)}" data-search="${escapeHTML(`${station.no} ${station.name} ${station.en} ${station.tagline}`.toLowerCase())}">
        <span class="holo-station-no">${String(station.no).padStart(2, "0")}</span>
        <span class="holo-station-copy"><strong>${escapeHTML(station.name)}</strong><small>${escapeHTML(station.tagline || station.en)}</small></span>
        <span class="holo-station-arrow" aria-hidden="true">↗</span>
      </a>`).join("");
      return `<section class="holo-station-group" data-holo-group="${escapeHTML(category.id)}">
        <header><h3>${escapeHTML(category.name)}</h3><span>${String(stations.length).padStart(2, "0")} STATIONS</span></header>
        <div class="holo-station-grid">${items}</div>
      </section>`;
    }).join("");

    return `<section class="holo-guide" aria-label="全息物理实验站导览">
      <header class="holo-guide-head">
        <div>
          <p class="section-label">42 STATIONS / 从经典到近代</p>
          <h2>从一只混沌双摆，走进完整的物理图景</h2>
          <p>不是 42 个孤立的演示动画：从可触摸的经典装置出发，逐步进入场与波、量子与原子核、高速相对论世界。每个实验都保留可调参数、实时读数和原理说明。</p>
        </div>
        <div class="holo-range" aria-label="实验内容跨度">
          <span><b>01</b> 混沌与经典力学</span>
          <i aria-hidden="true"></i>
          <span><b>42</b> 衰变与核物理</span>
        </div>
      </header>
      <div class="holo-domain-grid">${domains}</div>

      <section class="holo-station-catalog" id="holo-stations" aria-labelledby="holo-station-title">
        <header class="holo-station-head">
          <div>
            <p class="section-label">STATION INDEX / 实验站索引</p>
            <h2 id="holo-station-title">42 个实验站，按领域查阅</h2>
          </div>
          <span class="holo-station-total" id="holo-station-count">42 / 42 STATIONS</span>
        </header>
        <div class="holo-station-tools">
          <div class="holo-station-filters" role="group" aria-label="按领域筛选实验站">
            <button type="button" class="filter-chip" data-holo-filter="all" aria-pressed="true">全部 42</button>
            ${holoCatalog.categories.map((category) => `<button type="button" class="filter-chip" data-holo-filter="${escapeHTML(category.id)}" aria-pressed="false">${escapeHTML(category.name)} ${countByCategory.get(category.id) || 0}</button>`).join("")}
          </div>
          <label class="holo-station-search">
            <span class="sr-only">搜索全息实验站</span>
            <input id="holo-station-search" type="search" placeholder="搜索实验名称，如双缝、回旋、相对论…" autocomplete="off">
          </label>
        </div>
        <div id="holo-station-list">${groups}</div>
        <p class="holo-station-empty" id="holo-station-empty" hidden>没有找到对应实验站，试试“干涉”“粒子”或“能量”。</p>
      </section>

      <section class="holo-how" aria-label="实验站使用方式">
        <article><span>01 / ENTER</span><h3>进入任意实验站</h3><p>点击领域推荐或下方编号目录直接进入；也可以在实验室顶部切换实验站，无需返回门户。</p></article>
        <article><span>02 / OPERATE</span><h3>调参数，看实时变化</h3><p>左侧选择预设、调节器材与初始条件；中央可拖拽器材，右侧同步显示读数、曲线和实验数据。</p></article>
        <article><span>03 / UNDERSTAND</span><h3>完成探究，再读原理</h3><p>在“探究任务”“原理”和“举一反三”中验证猜想；时间轴支持暂停、单步与回溯，部分实验可导出 CSV。</p></article>
      </section>
    </section>`;
  }

  let holoStationCategory = "all";
  let holoStationQuery = "";

  function applyHoloStationFilter(category = holoStationCategory, query = holoStationQuery) {
    const catalog = document.getElementById("holo-stations");
    if (!catalog) return;
    holoStationCategory = category;
    holoStationQuery = query.trim().toLocaleLowerCase("zh-CN");
    let visible = 0;
    catalog.querySelectorAll("[data-holo-station]").forEach((link) => {
      const matchesCategory = category === "all" || link.dataset.category === category;
      const matchesQuery = !holoStationQuery || link.dataset.search.includes(holoStationQuery);
      link.hidden = !(matchesCategory && matchesQuery);
      if (!link.hidden) visible++;
    });
    catalog.querySelectorAll("[data-holo-group]").forEach((group) => {
      group.hidden = !group.querySelector("[data-holo-station]:not([hidden])");
    });
    const count = document.getElementById("holo-station-count");
    if (count) count.textContent = `${visible} / 42 STATIONS`;
    const empty = document.getElementById("holo-station-empty");
    if (empty) empty.hidden = visible !== 0;
    document.querySelectorAll("[data-holo-filter]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.holoFilter === category));
    });
    document.querySelectorAll("[data-holo-domain]").forEach((card) => {
      card.classList.toggle("is-dimmed", category !== "all" && card.dataset.holoDomain !== category);
    });
  }

  function astroGuideHTML() {
    const topics = [
      { no: "01", title: "万有引力与天体运动", en: "GRAVITATION", text: "从 F = GMm/r² 与圆周运动出发，理解重力、环绕速度、中心天体质量和轨道半径之间的关系。", tags: ["万有引力定律", "宇宙速度", "卫星与变轨"] },
      { no: "02", title: "开普勒三定律", en: "KEPLER'S LAWS", text: "观察椭圆轨道、相等时间扫过的面积，以及周期与半长轴的关系；理解行星速度为何随轨道位置变化。", tags: ["椭圆轨道", "面积定律", "周期定律"] },
      { no: "03", title: "太阳系与五大行星", en: "SOLAR SYSTEM", text: "认识太阳、八大行星与卫星，重点比较水星、金星、火星、木星、土星这五颗肉眼可见行星的公转周期、轨道尺度与观测特征。", tags: ["类地行星", "巨行星", "公转与自转"] },
      { no: "04", title: "从双星到三体", en: "N-BODY GRAVITY", text: "由两两吸引的双星系统进入三星与引力弹弓模型，观察理想周期轨道和对初值敏感的长期运动。", tags: ["双星", "三星系统", "引力弹弓"] },
    ];
    return `<section class="astro-guide" aria-label="天体物理知识导览">
      <header class="astro-guide-head">
        <div><p class="section-label">FROM CLASSICAL GRAVITY TO COSMOS / 从课堂到星空</p>
        <h2>先用高中物理读懂轨道，再把视野推向太阳系</h2></div>
        <a class="button button-primary" href="#/experiment/physics.solar-system">进入太阳系全景 <span>↗</span></a>
      </header>
      <div class="astro-topic-grid">${topics.map((topic) => `<article class="astro-topic">
        <span class="astro-topic-no">${topic.no} / ${escapeHTML(topic.en)}</span>
        <h3>${escapeHTML(topic.title)}</h3><p>${escapeHTML(topic.text)}</p>
        <div>${topic.tags.map((tag) => `<span>${escapeHTML(tag)}</span>`).join("")}</div>
      </article>`).join("")}</div>
      <div class="astro-model-note">
        <span><strong>01</strong> 太阳系全景：八大行星、太阳、卫星、日期与轨道线</span>
        <span><strong>09</strong> 高中引力模型：开普勒、宇宙速度、变轨、双星、三星等</span>
        <a href="#/experiment/physics.solar-system?exp=M1">从引力模型开始 →</a>
      </div>
    </section>`;
  }

  function collectionItems(route) {
    if (route === "physics/holo") {
      const categoryName = new Map(holoCatalog.categories.map((cat) => [cat.id, cat.name]));
      return holoCatalog.experiments.map((station) => ({
        id: `holo.${station.id}`,
        no: station.no,
        kicker: `HOLO · ${station.id.toUpperCase()}`,
        title: station.name,
        subtitle: station.en,
        description: `${station.tagline || station.en}。可调节参数、观察实时曲线与读数，并阅读原理说明。`,
        tags: [categoryName.get(station.category) || "全息物理"],
        status: "ready",
        href: holoLaunch(station.id),
        art: `assets/holo-thumbs/${station.id}.webp`,
        artCover: true,
      }));
    }
    const items = byRoute(route).slice();
    if (route === "chemistry/macro") {
      const schoolNo = (item) => Number(item.id.split(".").pop().match(/^(\d{2})-/)?.[1] || 0);
      return items.map((item) => schoolNo(item) ? item : {
        ...item,
        tags: [...new Set([...item.tags, "拓展实验"])],
      }).sort((a, b) => {
        const na = schoolNo(a), nb = schoolNo(b);
        if (na && nb) return na - nb;
        if (na !== nb) return na ? -1 : 1;
        return (a.order ?? 999) - (b.order ?? 999);
      });
    }
    return items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  }

  function collectionFilterTags(route, items) {
    if (route === "chemistry/macro") {
      return [...chem39.categories.map((category) => category.name), "拓展实验"];
    }
    if (route === "physics/holo") return holoCatalog.categories.map((category) => category.name);
    return null;
  }

  function renderCollection(route) {
    const allItems = collectionItems(route);
    const activeTag = filters[route] || "all";
    const visibleItems = activeTag === "all"
      ? allItems
      : allItems.filter((item) => item.tags.includes(activeTag));
    app.innerHTML = `<div class="page-enter">
      ${pageHeadHTML(route)}
      ${filtersHTML(route, allItems, collectionFilterTags(route, allItems))}
      <div id="experiment-results">${visibleItems.length ? `<div class="experiment-grid${route === "physics/holo" ? " holo-card-grid" : ""}">${visibleItems.map(cardHTML).join("")}</div>` : gridHTML([])}</div>
      ${route === "physics/astro" ? astroGuideHTML() : ""}
    </div>`;
    const unit = route === "physics/holo" ? "STATIONS" : "EXPERIMENTS";
    const count = document.getElementById("filter-count");
    if (count) count.textContent = `${visibleItems.length} ${unit}`;
  }

  function chem39HTML(collection) {
    if (!chem39.experiments.length) return "";
    const categoryName = new Map(chem39.categories.map((cat) => [cat.id, cat.name]));
    const items = chem39.experiments.map((item) => `<a class="chem39-item" href="#/experiment/${encodeURIComponent(collection.id)}?exp=${encodeURIComponent(item.slug)}" data-chem-cat="${escapeHTML(item.category)}" data-chem39-slug="${escapeHTML(item.slug)}">
      <span class="chem39-num">${escapeHTML(item.num)}</span>
      <span class="chem39-copy">
        <strong class="chem39-title">${escapeHTML(item.title)}</strong>
        <small class="chem39-cat">${escapeHTML(item.categoryName || categoryName.get(item.category) || "")}</small>
      </span>
      <span class="chem39-open">进入实验</span>
      <span class="chem39-arrow" aria-hidden="true">↗</span>
    </a>`).join("");

    return `<section class="chem39" id="chem39-catalog" data-view="${chem39View.mode}">
      <header class="catalog-head">
        <div>
          <p class="section-label">FULL CATALOG / 完整实验目录</p>
          <h2>39 个化学实验</h2>
          <p>点击任意实验全屏进入；将鼠标移到窗口最左侧，可随时呼出导航并返回上一级。</p>
        </div>
        <div class="view-switch" role="group" aria-label="目录视图">
          <button type="button" data-chem39-view="grid" aria-pressed="${chem39View.mode === "grid"}" title="网格视图">
            <span aria-hidden="true">▦</span> 网格
          </button>
          <button type="button" data-chem39-view="list" aria-pressed="${chem39View.mode === "list"}" title="列表视图">
            <span aria-hidden="true">☰</span> 列表
          </button>
        </div>
      </header>
      <div class="chem39-toolbar">
        <div class="chem39-cats" aria-label="39 实验分类">
          <button type="button" class="filter-chip" data-chem39-filter="all" aria-pressed="true">全部 39</button>
          ${chem39.categories.map((cat) => `<button type="button" class="filter-chip" data-chem39-filter="${escapeHTML(cat.id)}" aria-pressed="false">${escapeHTML(cat.name)}</button>`).join("")}
        </div>
        <label class="chem39-search">
          <span class="sr-only">筛选 39 实验目录</span>
          <input id="chem39-search" type="search" placeholder="搜索 39 个实验…" autocomplete="off">
        </label>
      </div>
      <div class="chem39-status"><span id="chem39-count">${chem39.experiments.length} EXPERIMENTS</span></div>
      <div class="chem39-grid" id="chem39-grid">${items}</div>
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
      { title: "中学化学", english: "SCHOOL CHEMISTRY", verse: "物遇而变，化演其形", route: "chemistry/macro" },
      { title: "无机分子与反应", english: "INORGANIC", verse: "元质相契，离合有则", route: "chemistry/inorganic" },
      { title: "有机化学", english: "ORGANIC", verse: "碳链成构，万变攸生", route: "chemistry/organic" },
    ],
  };

  function sigilHTML(kind = "origin") {
    return `<canvas class="science-sigil" data-sigil="${kind}" role="img" aria-label="科学结构三维粒子图腾"></canvas>`;
  }

  const sigilRuntime = { instances: new Set() };

  function sigilPointCloud(kind) {
    const points = [];
    const add = (x, y, z, a, s, fx, n) => points.push({ xyz: [x, y, z], a, s, fx: fx || null, n: n || null });
    const tilt = (x, y, z, ax, az) => {
      const cx = Math.cos(ax), sx = Math.sin(ax);
      const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
      const cz = Math.cos(az), sz = Math.sin(az);
      return [x * cz - y1 * sz, x * sz + y1 * cz, z1];
    };
    const ring = (r, ax, az, n, a, s = 1) => {
      for (let i = 0; i < n; i += 1) {
        const th = (i / n) * Math.PI * 2;
        const [x, y, z] = tilt(Math.cos(th) * r, 0, Math.sin(th) * r, ax, az);
        add(x, y, z, a, s);
      }
    };
    const line = (p1, p2, n, a, s = 0.9) => {
      for (let i = 0; i <= n; i += 1) {
        const f = i / n;
        add(p1[0] + (p2[0] - p1[0]) * f, p1[1] + (p2[1] - p1[1]) * f, p1[2] + (p2[2] - p1[2]) * f, a, s);
      }
    };
    const sphere = (cx, cy, cz, r, n, a, s, seed, center) => {
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < n; i += 1) {
        const y = 1 - (2 * (i + 0.5)) / n;
        const rad = Math.sqrt(1 - y * y);
        const th = golden * i + seed;
        const nx = Math.cos(th) * rad, nz = Math.sin(th) * rad;
        if (center) {
          add(0, 0, 0, a, s, (t) => {
            const c = center(t);
            return [c[0] + nx * r, c[1] + y * r, c[2] + nz * r];
          }, [nx, y, nz]);
        } else {
          add(cx + nx * r, cy + y * r, cz + nz * r, a, s, null, [nx, y, nz]);
        }
      }
    };

    // 共用外环：刻度环 + 细环（水平面，随整体旋转产生透视）
    for (let i = 0; i < 240; i += 1) {
      const th = (i / 240) * Math.PI * 2;
      const major = i % 20 === 0;
      add(Math.cos(th), 0, Math.sin(th), major ? 0.45 : 0.15, major ? 1.3 : 0.9);
    }
    ring(0.88, 0, 0, 160, 0.08, 0.8);

    if (kind === "physics") {
      // 牛顿摆：支架 + 五个小球 + 吊线，两端小球交替摆动
      const topY = 0.5, halfW = 0.8, depth = 0.3, legY = -0.58, L = 0.62;
      [[-halfW, depth], [-halfW, -depth], [halfW, depth], [halfW, -depth]].forEach(([x, z]) => line([x, topY, z], [x, legY, z], 44, 0.46, 1));
      line([-halfW, topY, depth], [halfW, topY, depth], 64, 0.5, 1);
      line([-halfW, topY, -depth], [halfW, topY, -depth], 64, 0.5, 1);
      line([-halfW, topY, depth], [-halfW, topY, -depth], 22, 0.4, 0.95);
      line([halfW, topY, depth], [halfW, topY, -depth], 22, 0.4, 0.95);
      line([-halfW, legY, depth], [halfW, legY, depth], 64, 0.34, 0.9);
      line([-halfW, legY, -depth], [halfW, legY, -depth], 64, 0.34, 0.9);
      [-0.4, -0.2, 0, 0.2, 0.4].forEach((x, index) => {
        const theta = (t) => {
          const wave = Math.sin(t * 1.5);
          return index === 0 ? Math.max(0, wave) * 0.55 : index === 4 ? Math.min(0, wave) * 0.55 : 0;
        };
        const pos = (t) => {
          const th = theta(t);
          return [x + Math.sin(th) * L, topY - Math.cos(th) * L, 0];
        };
        sphere(0, 0, 0, 0.095, 190, 0.92, 1.45, x * 10, pos);
        for (let i = 1; i < 20; i += 1) {
          const f = i / 20;
          [depth, -depth].forEach((z) => {
            add(0, 0, 0, 0.42, 0.85, (t) => {
              const c = pos(t);
              return [x + (c[0] - x) * f, topY + (c[1] + 0.09 - topY) * f, z * (1 - f)];
            });
          });
        }
      });
      return points;
    }

    if (kind === "chemistry") {
      // 苯分子球棍模型：六个碳 + 六个氢 + 共轭双键
      const R = 0.36;
      const carbons = [];
      for (let i = 0; i < 6; i += 1) {
        const th = (i / 6) * Math.PI * 2;
        carbons.push([Math.cos(th) * R, 0, Math.sin(th) * R]);
      }
      carbons.forEach((c, i) => {
        const th = (i / 6) * Math.PI * 2;
        const h = [Math.cos(th) * 0.68, 0, Math.sin(th) * 0.68];
        sphere(c[0], c[1], c[2], 0.09, 170, 0.92, 1.5, i * 3.3);
        sphere(h[0], h[1], h[2], 0.056, 100, 0.8, 1.2, i * 5.1);
        line(c, h, 16, 0.4, 0.95);
        line(c, carbons[(i + 1) % 6], 18, 0.5, 1);
      });
      for (let i = 0; i < 6; i += 2) {
        const a = carbons[i], b = carbons[(i + 1) % 6];
        line([a[0] * 0.8, 0, a[2] * 0.8], [b[0] * 0.8, 0, b[2] * 0.8], 12, 0.34, 0.85);
      }
      return points;
    }

    // origin：太阳系仪 —— 太阳 + 六条轨道 + 行星（其中一颗带环）
    sphere(0, 0, 0, 0.14, 320, 0.9, 1.55, 0);
    const orbits = [0.3, 0.42, 0.55, 0.68, 0.82, 0.95];
    orbits.forEach((r) => ring(r, 0.1, 0.06, Math.round(90 + r * 130), 0.13, 0.8));
    [
      { r: 0.3, size: 0.03, speed: 1.5, phase: 0.3, n: 80 },
      { r: 0.42, size: 0.038, speed: 1.1, phase: 2.1, n: 100 },
      { r: 0.55, size: 0.042, speed: 0.85, phase: 4.0, n: 110 },
      { r: 0.68, size: 0.034, speed: 0.65, phase: 1.2, n: 90 },
      { r: 0.82, size: 0.064, speed: 0.45, phase: 5.2, n: 170, ringed: true },
      { r: 0.95, size: 0.048, speed: 0.32, phase: 3.1, n: 120 },
    ].forEach((pl) => {
      const center = (t) => {
        const th = t * pl.speed + pl.phase;
        return tilt(Math.cos(th) * pl.r, 0, Math.sin(th) * pl.r, 0.1, 0.06);
      };
      sphere(0, 0, 0, pl.size, pl.n, 0.92, 1.4, pl.phase * 10, center);
      if (pl.ringed) {
        for (let i = 0; i < 110; i += 1) {
          const th = (i / 110) * Math.PI * 2;
          const lx = Math.cos(th) * pl.size * 1.75, lz = Math.sin(th) * pl.size * 1.75;
          add(0, 0, 0, 0.5, 0.9, (t) => {
            const c = center(t);
            return [c[0] + lx, c[1] + lz * 0.22, c[2] + lz];
          });
        }
      }
    });
    return points;
  }

  function sigilMount(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const points = sigilPointCloud(canvas.dataset.sigil || "origin");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, time = 0, visible = true, width = 1, height = 1, dpr = 1;
    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    let spin = 0, dragging = false, lastX = 0;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.round(rect.width * dpr));
      height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    }

    function draw() {
      const cx = width / 2, cy = height / 2;
      const radius = Math.min(width, height) / 2;
      ctx.clearRect(0, 0, width, height);
      const ry = time * 0.3 + spin + current.x * 0.9;
      const rx = -0.42 + current.y * 0.5;
      const cosY = Math.cos(ry), sinY = Math.sin(ry);
      const cosX = Math.cos(rx), sinX = Math.sin(rx);
      const projected = [];
      for (const p of points) {
        const src = p.fx ? p.fx(time) : p.xyz;
        const x1 = src[0] * cosY + src[2] * sinY;
        const z1 = -src[0] * sinY + src[2] * cosY;
        const y2 = src[1] * cosX - z1 * sinX;
        const z2 = src[1] * sinX + z1 * cosX;
        const depth = (z2 + 1) / 2;
        const persp = 0.72 + depth * 0.42;
        let shade = 1;
        if (p.n) {
          const nx1 = p.n[0] * cosY + p.n[2] * sinY;
          const nz1 = -p.n[0] * sinY + p.n[2] * cosY;
          const ny2 = p.n[1] * cosX - nz1 * sinX;
          const nz2 = p.n[1] * sinX + nz1 * cosX;
          shade = 0.22 + 0.78 * Math.max(0, nx1 * -0.45 + ny2 * 0.55 + nz2 * 0.7);
        }
        projected.push({
          x: cx + x1 * radius * 0.84 * persp,
          y: cy - y2 * radius * 0.84 * persp,
          depth,
          a: Math.min(1, p.a * (0.4 + depth * 0.6) * 2 * shade),
          s: p.s * dpr * (0.75 + depth * 0.95) * (0.8 + shade * 0.3),
        });
      }
      projected.sort((a, b) => a.depth - b.depth);
      ctx.fillStyle = getComputedStyle(canvas).color || "#c3b08a";
      ctx.globalCompositeOperation = "lighter";
      for (const q of projected) {
        ctx.globalAlpha = q.a;
        ctx.beginPath();
        ctx.arc(q.x, q.y, Math.max(0.55, q.s * 0.72), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }

    function frame() {
      if (!visible) { raf = 0; return; }
      current.x += (target.x - current.x) * 0.08;
      current.y += (target.y - current.y) * 0.08;
      time += 0.006;
      draw();
      raf = window.requestAnimationFrame(frame);
    }

    // 每个图腾只响应自己区域内的指针：悬停转向、按住拖拽旋转
    function onMove(event) {
      const rect = canvas.getBoundingClientRect();
      if (dragging) {
        spin += (event.clientX - lastX) * 0.008;
        lastX = event.clientX;
      }
      target.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      target.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    }
    function onLeave() {
      if (!dragging) { target.x = 0; target.y = 0; }
    }
    function onDown(event) {
      dragging = true;
      lastX = event.clientX;
      if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
    }
    function onUp(event) {
      dragging = false;
      if (canvas.releasePointerCapture && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    }

    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);

    resize();
    draw();
    if (!reduce) raf = window.requestAnimationFrame(frame);

    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible && !raf && !reduce) raf = window.requestAnimationFrame(frame);
    }, { threshold: 0.02 });
    observer.observe(canvas);

    const instance = {
      dispose() {
        if (raf) window.cancelAnimationFrame(raf);
        observer.disconnect();
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerleave", onLeave);
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointerup", onUp);
        canvas.removeEventListener("pointercancel", onUp);
        sigilRuntime.instances.delete(instance);
      },
    };
    sigilRuntime.instances.add(instance);
    return instance;
  }

  function initSigils() {
    sigilRuntime.instances.forEach((instance) => instance.dispose());
    sigilRuntime.instances.clear();
    app.querySelectorAll("canvas[data-sigil]").forEach((canvas) => sigilMount(canvas));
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
    const agent = window.VEPAgentClient;
    const cloud = agent && !agent.isPages;
    app.innerHTML = `<div class="page-enter home-page learning-home">
      <section class="learning-hero">
        <div class="learning-hero-copy">
          <p class="eyebrow">YOUR LAB, YOUR QUESTIONS / 智能实验学习台</p>
          <h1>今天你想学点什么？</h1>
          <p class="learning-lead">从一个问题出发，让原理、实验与数据互相印证。</p>
          <form class="learning-ask" id="learning-ask-form">
            <label class="sr-only" for="learning-question">${cloud ? "输入你的学习问题" : "搜索实验、原理或标签"}</label>
            <textarea id="learning-question" rows="2" maxlength="4000" placeholder="${cloud ? "例如：为什么探究加速度与力的关系时，小车质量要保持不变？" : "搜索实验、原理或标签，例如：牛顿第二定律"}"></textarea>
            <button class="button button-primary" type="submit">${cloud ? "开始学习" : "搜索实验"} <span>↗</span></button>
          </form>
          <div class="learning-actions">
            ${cloud ? `
            <button type="button" class="learning-action" data-learning-action="principle"><span>✦</span><strong>问实验原理</strong><small>结合真实实验资料解释</small></button>
            <button type="button" class="learning-action" data-learning-action="paper"><span>▤</span><strong>用题库组卷</strong><small>按条件生成标准练习卷</small></button>
            ` : `
            <a class="learning-action" href="#/physics/holo"><span>✦</span><strong>全息物理</strong><small>42 个交互实验站</small></a>
            <a class="learning-action" href="#/chemistry/macro"><span>▤</span><strong>化学实验</strong><small>中学化学与分子实验室</small></a>
            `}
            <a class="learning-action" href="#/physics/general"><span>⌁</span><strong>探索实验</strong><small>从 90 个实验入口开始</small></a>
          </div>
          <p class="learning-session-note" id="learning-session-note">${cloud ? "登录后保存对话、试卷与实验进度" : "当前为静态演示版，可自由浏览全部实验"}</p>
        </div>
        <div class="learning-hero-art" aria-hidden="true">${sigilHTML("origin")}</div>
      </section>
      <section class="learning-shortcuts" aria-label="学习入口">
        ${cloud ? `<a href="#/learn" data-learning-route="learn"><span>01 / CONTINUE</span><strong>我的学习</strong><small>对话、试卷与实验进度</small><b>→</b></a>
        <a href="#/learn/conversations" data-learning-route="conversations"><span>02 / DIALOGUES</span><strong>最近对话</strong><small>接着上次的问题继续</small><b>→</b></a>` : ""}
        <a href="#/chemistry/macro"><span>03 / LAB LIBRARY</span><strong>实验库</strong><small>物理、化学、全息与天体</small><b>→</b></a>
      </section>
    </div>`;
    window.__vepLearning?.mountHome?.();
  }

  function renderLegacyHome() {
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
    const metric = `${String(config.homeCount ?? countFor(route)).padStart(2, "0")} ${config.statLabel || (moleculeRoutes[route] ? "MOLECULAR LAB" : "EXPERIMENTS")}`;
    const href = route === "chemistry/micro"
      ? "#/chemistry/inorganic"
      : moleculeRoutes[route]
        ? `#/experiment/${moleculeRoutes[route]}`
        : `#/${route}`;
    return `<a class="lab-portal" href="${href}" style="--lab-accent:${config.accent};--lab-rgb:${config.rgb}">
      <span class="lab-portal-index">${number}</span>
      <span class="lab-portal-copy">
        <span class="lab-portal-code">${escapeHTML(config.english)}</span>
        <strong>${escapeHTML(config.title)}</strong>
        <i>${escapeHTML(config.verse)}</i>
        <small>${escapeHTML(summary)}</small>
        <span class="lab-portal-meta">${escapeHTML(metric)}</span>
        <span class="access-word" aria-hidden="true">Access</span>
      </span>
      ${artHTML(sectorArt[route], "lab-portal-art", route)}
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
          ["physics/astro", "01A", "太阳系全景与 9 个引力、轨道、双星和三星模型。"],
          ["physics/holo", "01B", "42 个经典装置实验站，覆盖力学、电磁学、光学、近代物理与相对论。"],
          ["physics/general", "01C", "43 个中学课程实验，按力学、电学、光学、热学、声学、近代物理与电路组织。"],
        ]
      : [
          ["chemistry/micro", "02A", "从元素、电子云与球棍模型出发，探索无机分子结构、成键与反应网络。"],
          ["chemistry/organic", "02B", "进入有机分子库，观察烷烃、烯烃、芳香烃、官能团与有机反应机理。"],
          ["chemistry/macro", "02C", "43 个可独立进入的三维化学实验，覆盖气体制备、燃烧、溶液、检验、电化学与有机化学。"],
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
            <span>${isPhysics ? "42 STATIONS / 09 GRAVITY MODELS" : "43 SCHOOL EXPERIMENTS / 02 MOLECULAR LABS"}</span>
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
    const registryResults = terms.length ? experiments.filter((item) => {
      const haystack = [item.title, item.subtitle, item.description, item.id, ...item.tags]
        .join(" ")
        .toLocaleLowerCase("zh-CN");
      return terms.every((term) => haystack.includes(term));
    }) : [];
    const holoResults = terms.length ? holoCatalog.experiments.flatMap((station) => {
      const haystack = [station.name, station.en, station.tagline, station.id].join(" ").toLocaleLowerCase("zh-CN");
      if (!terms.every((term) => haystack.includes(term))) return [];
      const categoryName = holoCatalog.categories.find((cat) => cat.id === station.category)?.name || "全息物理";
      return [{
        id: `holo.${station.id}`,
        no: station.no,
        kicker: `HOLO · ${station.id.toUpperCase()}`,
        title: station.name,
        subtitle: station.en,
        description: station.tagline,
        tags: [categoryName],
        status: "ready",
        href: holoLaunch(station.id),
        art: `assets/holo-thumbs/${station.id}.webp`,
        artCover: true,
      }];
    }) : [];
    const results = [...holoResults, ...registryResults];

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
  function currentTheme() {
    return document.documentElement.dataset.theme === "light" ? "light" : "dark";
  }

  function updateThemeChrome() {
    const theme = currentTheme();
    const light = theme === "light";
    if (themeToggle) {
      themeToggle.setAttribute("aria-label", light ? "切换到暗色模式" : "切换到亮色模式");
      themeToggle.title = light ? "切换到暗色模式" : "切换到亮色模式";
      const icon = themeToggle.querySelector(".theme-icon");
      const label = themeToggle.querySelector(".theme-label");
      if (icon) icon.textContent = light ? "☾" : "☀";
      if (label) label.textContent = light ? "暗色" : "亮色";
    }
    if (drawerThemeToggle) {
      drawerThemeToggle.querySelector(".drawer-theme-icon").textContent = light ? "☾" : "☀";
      drawerThemeToggle.querySelector(".drawer-theme-label").textContent = light ? "切换暗色" : "切换亮色";
      drawerThemeToggle.setAttribute("aria-label", light ? "切换到暗色模式" : "切换到亮色模式");
    }
    if (metaThemeColor) metaThemeColor.content = light ? "#f5f5f7" : "#07080a";
    labFrame.contentWindow?.postMessage({ source: "vep-theme", type: "change", theme }, "*");
  }

  function setTheme(theme, persist = true) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    if (persist) {
      try { localStorage.setItem("vep.theme", next); } catch {}
    }
    updateThemeChrome();
    window.__vepAstroVisuals?.refresh(app);
  }

  [themeToggle, drawerThemeToggle].forEach((button) => button?.addEventListener("click", (event) => {
    event.stopPropagation();
    setTheme(currentTheme() === "light" ? "dark" : "light");
  }));
  window.addEventListener("storage", (event) => {
    if (event.key === "vep.theme") setTheme(event.newValue, false);
  });

  let labPanelPromise = null;
  function attachLabPanel(item, expSlug) {
    if (window.VEPAgentClient?.isPages || !(item.capability || item.capabilities?.length)) {
      window.VEPLabBridge?.detach();
      return;
    }
    labPanelPromise ||= import('./lab-bridge/panel.js?v=20261210f').catch((error) => {
      console.warn('实验控制面板加载失败', error);
      return null;
    });
    labPanelPromise.then(() => {
      if (labFrame.dataset.id !== item.id) return;
      window.VEPLabBridge?.attach({
        frame: labFrame, experimentId: item.id, variantId: expSlug || '',
      });
      const pending = sessionStorage.getItem('vep.pendingLabAction');
      if (pending) {
        sessionStorage.removeItem('vep.pendingLabAction');
        try { window.VEPLabBridge?.propose(JSON.parse(pending)); } catch {}
      }
    });
  }

  function enterLab(item, expSlug) {
    const theme = currentTheme();
    const separator = item.entry.includes("?") ? "&" : "?";
    // A hash-only variant change would reuse the same iframe document. Holo and
    // solar deliberately destroy the old variant bridge on that transition, so
    // force a full document load whenever the selected child changes.
    const variantQuery = expSlug ? `&vep-variant=${encodeURIComponent(expSlug)}` : "";
    const entryWithTheme = `${item.entry}${separator}vep-theme=${encodeURIComponent(theme)}${variantQuery}`;
    const target = expSlug ? `${entryWithTheme}#${encodeURIComponent(expSlug)}` : entryWithTheme;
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
    window.setTimeout(updateThemeChrome, 300);
    attachLabPanel(item, expSlug);
  }

  function leaveLab() {
    // Hash navigation can arrive here after body mode was already changed by
    // another render; bridge cleanup must be idempotent and unconditional.
    window.VEPLabBridge?.detach();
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
        from: query.get("from") || "",
      };
    }
    if (path === "search") {
      return { name: "search", query: query.get("q") || "" };
    }
    if (path === "login") {
      return { name: "login", next: query.get("next") || "#/home" };
    }
    if (segments[0] === "chat" && segments[1]) {
      return { name: "chat", id: decodeURIComponent(segments[1]) };
    }
    if (path === "learn" || path.startsWith("learn/")) {
      const id = segments.length > 2 ? decodeURIComponent(segments.slice(2).join("/")) : "";
      return {
        name: segments.length > 1 ? `learn/${segments[1]}` : "learn", id,
        compose: query.get("compose") === "1",
      };
    }
    if (["home", "physics", "physics/holo", "physics/astro", "physics/general", "chemistry", "chemistry/macro", "chemistry/micro", "chemistry/inorganic", "chemistry/organic"].includes(path)) {
      return { name: path, tag: query.get("tag") || "" };
    }
    return { name: "not-found" };
  }

  const legacyExperimentRoutes = {
    "chemistry.macro.chlorine-preparation": "chemistry.macro.chlorine-properties",
  };

  function updateChrome(route) {
    const activeItem = route.name === "experiment"
      ? experiments.find((experiment) => experiment.id === route.id)
      : null;
    const parentRoute = activeItem
      ? (route.from === "chemistry/inorganic" || route.from === "chemistry/organic"
        ? route.from
        : parentSectionFor(activeItem))
      : "";
    const chromeRoute = route.name === "experiment"
      ? (parentRoute ? { name: parentRoute } : route)
      : route;

    document.body.dataset.route = chromeRoute.name;
    document.body.dataset.subject = chromeRoute.name.startsWith("physics")
      ? "physics"
      : chromeRoute.name.startsWith("chemistry") ? "chemistry" : "home";

    document.querySelectorAll(".server-only-nav").forEach((link) => {
      link.hidden = Boolean(window.VEPAgentClient?.isPages);
    });
    document.querySelectorAll("[data-route]").forEach((link) => {
      const active = link.dataset.route === chromeRoute.name;
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });

    const navCountOverrides = { "physics/holo": 42, "physics/astro": 9 };
    ["physics", "chemistry", "physics/holo", "physics/astro", "physics/general", "chemistry/macro", "chemistry/micro"].forEach((key) => {
      const element = document.getElementById(`nav-count-${key.replace("/", "-")}`);
      if (element) element.textContent = String(navCountOverrides[key] ?? countFor(key)).padStart(2, "0");
    });
    backButton.disabled = chromeRoute.name === "home";
    document.querySelectorAll("[data-nav-section]").forEach((section) => {
      section.classList.toggle("is-current", section.dataset.navSection === chromeRoute.name.split("/")[0]);
    });

    if (route.name === "home" || route.name === "learn" || route.name.startsWith("learn/") || route.name === "chat" || route.name === "login") {
      document.documentElement.style.setProperty("--page-accent", "var(--accent)");
      document.documentElement.style.setProperty("--page-rgb", "195, 176, 138");
    }
    const config = subjects[route.name] || subjects[chromeRoute.name];
    document.title = activeItem
      ? `${activeItem.title} · Visual Experiment Platform`
      : config
        ? `${config.title} · Visual Experiment Platform`
        : "Visual Experiment Platform · 可视化实验库";
  }

  /* ------------------------------------------------------------ 路由与返回 */
  let previousRoute = "";

  function parentHash() {
    const route = parseRoute();
    if (route.name === "experiment") {
      if (route.from === "chemistry/inorganic" || route.from === "chemistry/organic") return "#/chemistry";
      const item = experiments.find((experiment) => experiment.id === route.id);
      if (item) return `#/${parentSectionFor(item)}`;
    }
    if (route.name === "chat") return "#/learn/conversations";
    if (route.name.startsWith("learn")) return "#/learn";
    if (route.name === "login") return "#/home";
    if (route.name === "chemistry/inorganic" || route.name === "chemistry/organic") return "#/chemistry";
    if (route.name.startsWith("physics/")) return "#/physics";
    if (route.name.startsWith("chemistry/")) return "#/chemistry";
    return "#/home";
  }

  function goBack() {
    location.hash = parentHash();
  }

  function render() {
    let route = parseRoute();
    if (legacySectionRoutes[route.name]) {
      location.replace(`#/${legacySectionRoutes[route.name]}`);
      route = { ...route, name: legacySectionRoutes[route.name] };
    }
    if (moleculeRoutes[route.name]) {
      const moleculeId = moleculeRoutes[route.name];
      history.replaceState(null, "", `#/experiment/${moleculeId}?from=${encodeURIComponent(route.name)}`);
      route = { name: "experiment", id: moleculeId, exp: "", from: route.name };
    }
    if (route.name === "experiment" && route.id === "chemistry.macro.chem-virtual-lab") {
      const replacement = legacyChemSlugs.get(route.exp);
      if (replacement) {
        location.replace(`#/experiment/${encodeURIComponent(replacement)}`);
        route = { ...route, id: replacement, exp: "" };
      } else {
        location.replace("#/chemistry/macro");
        return;
      }
    }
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
    if (["login", "chat", "learn", "learn/conversations", "learn/papers", "learn/progress"].includes(route.name)
      || (route.name === "learn/papers" && route.id)) {
      window.__vepLearning?.render(route);
      return;
    }
    if (route.name === "home") renderHome();
    else if (route.name === "physics" || route.name === "chemistry") renderWorld(route.name);
    else if (route.name.startsWith("physics/") || route.name.startsWith("chemistry/")) renderCollection(route.name);
    else if (route.name === "search") {
      searchInput.value = route.query;
      renderSearch(route.query);
    } else renderNotFound();
    initSigils();
    window.__vepChaosPendulum?.refresh(app);
    window.__vepAstroVisuals?.refresh(app);
  }

  /* ------------------------------------------------------------ 左边缘直接呼出完整导航 */
  let closeTimer = 0;
  const drawerDocked = () => document.body.dataset.mode !== "lab"
    && window.matchMedia("(min-width: 1180px)").matches;

  function openDrawer() {
    window.clearTimeout(closeTimer);
    document.body.classList.add("drawer-open");
    edge.setAttribute("aria-expanded", "true");
  }

  function closeAll() {
    window.clearTimeout(closeTimer);
    document.body.classList.remove("drawer-open");
    edge.setAttribute("aria-expanded", String(drawerDocked()));
  }

  function closeSoon() {
    window.clearTimeout(closeTimer);
    if (drawer.matches(":hover")) return;
    closeTimer = window.setTimeout(() => {
      if (drawer.matches(":hover")) return;
      closeAll();
    }, 280);
  }

  let pointerFrame = 0;
  let lastPointer = { x: 0.5, y: 0.5 };
  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse" && event.clientX <= 26) openDrawer();
    if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    lastPointer = { x: event.clientX / window.innerWidth - 0.5, y: event.clientY / window.innerHeight - 0.5 };
    if (pointerFrame) return;
    pointerFrame = window.requestAnimationFrame(() => {
      document.documentElement.style.setProperty("--pointer-shift-x", `${(lastPointer.x * 14).toFixed(2)}px`);
      document.documentElement.style.setProperty("--pointer-shift-y", `${(lastPointer.y * 10).toFixed(2)}px`);
      pointerFrame = 0;
    });
  });
  drawer.addEventListener("pointerenter", () => window.clearTimeout(closeTimer));
  drawer.addEventListener("pointerleave", closeSoon);
  edge.addEventListener("focus", openDrawer);
  edge.addEventListener("click", (event) => {
    event.stopPropagation();
    openDrawer();
  });
  backButton.addEventListener("click", () => {
    goBack();
    closeAll();
  });
  document.getElementById("drawer-close").addEventListener("click", closeAll);

  document.addEventListener("pointerdown", (event) => {
    if (drawer.contains(event.target) || event.target === edge) return;
    closeAll();
  });
  drawer.addEventListener("click", (event) => {
    if (event.target.closest("a")) closeAll();
  });

  // 实验页通过 postMessage 报告左边缘悬停；接收端同样直接展开完整抽屉。
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== "vep-lab" || data.type !== "rail") return;
    if (data.open) openDrawer();
    else closeSoon();
  });

  window.addEventListener("blur", closeSoon);
  window.matchMedia("(min-width: 1180px)").addEventListener("change", closeAll);

  /* ------------------------------------------------------------ 39 合集目录筛选 */
  function applyChem39Filter() {
    const catalog = document.getElementById("chem39-catalog");
    if (!catalog) return;
    const active = catalog.querySelector("[data-chem39-filter][aria-pressed='true']");
    const category = active ? active.dataset.chem39Filter : "all";
    const input = document.getElementById("chem39-search");
    const query = (input ? input.value : "").trim().toLocaleLowerCase("zh-CN");
    let visible = 0;
    catalog.querySelectorAll(".chem39-item").forEach((item) => {
      const matchesCategory = category === "all" || item.dataset.chemCat === category;
      const matchesQuery = !query || item.textContent.toLocaleLowerCase("zh-CN").includes(query);
      const show = matchesCategory && matchesQuery;
      item.hidden = !show;
      if (show) visible++;
    });
    const empty = document.getElementById("chem39-empty");
    if (empty) empty.hidden = visible !== 0;
    const count = document.getElementById("chem39-count");
    if (count) count.textContent = `${String(visible).padStart(2, "0")} EXPERIMENTS`;
  }

  app.addEventListener("input", (event) => {
    if (event.target && event.target.id === "chem39-search") applyChem39Filter();
    if (event.target && event.target.id === "holo-station-search") {
      applyHoloStationFilter(holoStationCategory, event.target.value);
    }
  });

  /* ------------------------------------------------------------ 筛选与搜索 */
  app.addEventListener("click", (event) => {
    const scrollButton = event.target.closest("[data-scroll-target]");
    if (scrollButton) {
      document.getElementById(scrollButton.dataset.scrollTarget)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const holoFilter = event.target.closest("[data-holo-filter]");
    if (holoFilter) {
      applyHoloStationFilter(holoFilter.dataset.holoFilter, holoStationQuery);
      return;
    }

    const viewButton = event.target.closest("[data-chem39-view]");
    if (viewButton) {
      const mode = viewButton.dataset.chem39View === "list" ? "list" : "grid";
      chem39View.mode = mode;
      const catalog = document.getElementById("chem39-catalog");
      if (catalog) catalog.dataset.view = mode;
      app.querySelectorAll("[data-chem39-view]").forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.chem39View === mode));
      });
      try { localStorage.setItem("vep.chem39-view", mode); } catch { /* 隐私模式忽略 */ }
      return;
    }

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
    const allItems = collectionItems(route.name);
    const visibleItems = tag === "all" ? allItems : allItems.filter((item) => item.tags.includes(tag));
    app.querySelectorAll("[data-filter-tag]").forEach((chip) => {
      chip.setAttribute("aria-pressed", String(chip === button));
    });
    document.getElementById("experiment-results").innerHTML = visibleItems.length
      ? `<div class="experiment-grid${route.name === "physics/holo" ? " holo-card-grid" : ""}">${visibleItems.map(cardHTML).join("")}</div>`
      : gridHTML([]);
    const unit = route.name === "physics/holo" ? "STATIONS" : "EXPERIMENTS";
    document.getElementById("filter-count").textContent = `${visibleItems.length} ${unit}`;
    if (route.name === "physics/holo" || window.innerWidth <= 760) {
      document.getElementById("experiment-results").scrollIntoView({ behavior: "smooth", block: "start" });
    }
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
  const initialClient = window.VEPAgentClient;
  if (initialClient && !initialClient.isPages && initialClient.state.status === "loading") {
    let settled = false;
    const release = () => {
      if (settled) return;
      settled = true;
      render();
    };
    let unsubscribe = () => {};
    unsubscribe = initialClient.subscribe((state) => {
      if (state.status === "loading") return;
      unsubscribe();
      release();
    });
    // Public pages must never wait indefinitely for a stalled API probe.
    setTimeout(release, 2500);
    render();
  } else {
    render();
  }
})();

/* 光标氛围层：暗色像一束光跟随指针，亮色像一片阴影被指针拖拽。
   亮色用更慢的跟随系数，阴影会略微滞后，形成“拖拽”的手感。 */
(() => {
  const fx = document.getElementById("cursor-fx");
  if (!fx || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const isCoarse = window.matchMedia("(pointer: coarse)").matches;
  if (isCoarse) return;

  let tx = window.innerWidth * 0.5;
  let ty = window.innerHeight * 0.35;
  let cx = tx;
  let cy = ty;
  let raf = 0;

  const step = () => {
    raf = 0;
    const light = document.documentElement.dataset.theme === "light";
    const ease = light ? 0.11 : 0.3;
    cx += (tx - cx) * ease;
    cy += (ty - cy) * ease;
    fx.style.setProperty("--cx", `${cx.toFixed(1)}px`);
    fx.style.setProperty("--cy", `${cy.toFixed(1)}px`);
    if (Math.abs(tx - cx) > 0.5 || Math.abs(ty - cy) > 0.5) raf = requestAnimationFrame(step);
  };

  window.addEventListener("pointermove", (event) => {
    tx = event.clientX;
    ty = event.clientY;
    fx.classList.add("is-active");
    if (!raf) raf = requestAnimationFrame(step);
  }, { passive: true });

  document.addEventListener("mouseleave", () => fx.classList.remove("is-active"));
  window.addEventListener("blur", () => fx.classList.remove("is-active"));
})();
