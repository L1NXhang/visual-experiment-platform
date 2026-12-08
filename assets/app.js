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
      rgb: "201, 196, 184",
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
      rgb: "195, 154, 103",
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
      description: "太阳系全景与 9 个高中引力模型，观察行星轨道、卫星变轨、双星与三星系统。",
      accent: "var(--physics)",
      rgb: "201, 196, 184",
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
      rgb: "201, 196, 184",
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
      rgb: "195, 154, 103",
      art: "assets/art/macro-overview.png",
    },
    "chemistry/micro": {
      code: "02B / CHEMISTRY · MICRO",
      title: "微观分子实验室",
      english: "MOLECULAR LAB",
      verse: "元质相契，离合有则；碳链成构，万变攸生",
      description: "进入原子、电子云、分子结构与反应机理，观察断键成键和有机化学中的微观变化。",
      accent: "var(--micro)",
      rgb: "207, 195, 168",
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
      document.documentElement.style.setProperty("--page-rgb", "195, 176, 138");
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

  const chem39View = {
    mode: (() => {
      try { return localStorage.getItem("vep.chem39-view") === "list" ? "list" : "grid"; }
      catch { return "grid"; }
    })(),
  };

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
      { title: "宏观化学", english: "MACROSCOPIC", verse: "物遇而变，化演其形", route: "chemistry/macro" },
      { title: "无机分子与反应", english: "INORGANIC", verse: "元质相契，离合有则", route: "chemistry/micro", tag: "球棍模型" },
      { title: "有机化学", english: "ORGANIC", verse: "碳链成构，万变攸生", route: "chemistry/micro", tag: "有机分子" },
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
    const activeItem = route.name === "experiment"
      ? experiments.find((experiment) => experiment.id === route.id)
      : null;
    const parentRoute = activeItem
      ? (activeItem.subject === "physics" ? `physics/${activeItem.group}` : `chemistry/${activeItem.group}`)
      : "";
    const chromeRoute = route.name === "experiment"
      ? (parentRoute ? { name: parentRoute } : route)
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

    document.querySelectorAll(".drawer-lab-nav").forEach((link) => link.remove());
    if (activeItem && parentRoute) {
      const parent = subjects[parentRoute];
      const current = document.createElement("a");
      current.className = "nav-link drawer-lab-nav";
      current.href = `#/${parentRoute}`;
      current.innerHTML = `<span class="nav-index">↳</span><span>${escapeHTML(activeItem.title)}</span>`;
      current.setAttribute("aria-current", "page");
      const parentLink = drawer.querySelector(`.nav-link[data-route="${parentRoute}"]`);
      if (parentLink) parentLink.after(current);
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
    initSigils();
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

  // 实验页（含 39 合集的嵌套 srcdoc）通过 postMessage 报告左边缘悬停。
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== "vep-lab" || data.type !== "rail") return;
    if (data.open) openRail();
    else closeSoon();
  });

  window.addEventListener("blur", closeSoon);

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
  });

  /* ------------------------------------------------------------ 筛选与搜索 */
  app.addEventListener("click", (event) => {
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
