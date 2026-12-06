/**
 * netView.js — 反应网络图（Canvas 2D 力导向）
 *
 * 节点 = 物质（单质 / 化合物），边 = 反应。
 * 不同反应类型用不同颜色和线型；未解锁的边画虚线。
 */
import { INORGANIC_REACTIONS as REACTIONS, SUBSTANCES, REACTION_TYPES, elementsOf } from './reactions.js';
import { BY_SYM } from './elements.js';
import { fillStudio2D } from './studio.js';

export class NetView {
  constructor(canvas, { onNode, onEdge } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onNode = onNode;
    this.onEdge = onEdge;

    this.nodes = [];
    this.edges = [];
    this.unlocked = new Set();     // 已解锁的反应 id
    this.showAll = false;
    this.hover = null;
    this.selected = null;

    this.scale = 1;
    this.offX = 0;
    this.offY = 0;
    this._drag = null;
    this._dragNode = null;

    this._build();
    this._bind();
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  /* ------------------------------------------------------------ 建图 */
  _build() {
    const ids = new Set();
    for (const r of REACTIONS) { r.react.forEach((x) => ids.add(x)); r.prod.forEach((x) => ids.add(x)); }

    const els = {};
    this.nodes = [...ids].map((id, i) => {
      const s = SUBSTANCES[id];
      const e = elementsOf(id);
      // 元素决定节点基础色；单质用元素色
      const isSimple = /^[A-Z][a-z]?\d*$/.test(id) || /^(H2|O2|N2|Cl2|Br2|I2|P4|S8)$/.test(id);
      let color = '#888780';
      if (isSimple && e[0] && BY_SYM[e[0]]) color = BY_SYM[e[0]].color;
      else if (s) color = s.color;
      if (color === '#ffffff') color = '#d8d8d8';
      const n = {
        id, label: s ? s.formula : id, name: s ? s.name : id,
        state: s ? s.state : 'solid', color, elements: e,
        // 初始位置：按元素排布，让相关物质靠近
        x: 0, y: 0, vx: 0, vy: 0, r: 15, deg: 0,
      };
      for (const el of e) (els[el] = els[el] || []).push(n);
      return n;
    });

    const byId = Object.fromEntries(this.nodes.map((n) => [n.id, n]));

    // 边：**每个反应只画一条**，连接「主反应物 → 主产物」。
    // 早期版本把每个反应展开成「反应物 × 产物」全连接，119 个反应变成 425 条边，
    // 最大节点度数高达 87——典型的无标度网络，17 个枢纽把绝大多数边吸到中心，
    // 力导向布局必然把枢纽拉成一团、标签互相重叠。
    // 只画主边后边数降到 119，枢纽度数回到可读范围，网络结构也真正能看清。
    // 完整的反应物/产物关系在右侧「节点详情」里列出，不丢信息。
    this.edges = [];
    const seen = new Set();
    for (const r of REACTIONS) {
      const a = r.react[0], b = r.prod[0];
      if (!a || !b || a === b) continue;
      const key = a < b ? `${a}|${b}|${r.id}` : `${b}|${a}|${r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      this.edges.push({ a: byId[a], b: byId[b], rx: r });
    }
    for (const n of this.nodes) n.deg = this.edges.filter((e) => e.a === n || e.b === n).length;
    for (const n of this.nodes) n.r = Math.min(24, 11 + Math.sqrt(n.deg) * 2.4);
    // 标签包围盒半宽/半高（世界坐标）。防重叠必须按标签算而不是按节点半径：
    // 「CH3COOH」这类长标签宽约 38，比小节点直径（约 22）大得多，
    // 只按半径推开会让相邻节点的标签互相压住。
    for (const n of this.nodes) {
      n.fs = Math.max(9, n.r * 0.62);
      n.hw = (n.label.length * n.fs * 0.6) / 2 + 2;
      n.hh = n.fs * 0.7 + 1;
    }

    // 初始位置：按度数分层——枢纽节点在内圈，长尾节点在外圈。
    // 早期版本按「主元素」分扇区环形排布，但边是反应物×产物全连接（425 条），
    // 枢纽被引力拉回中心，扇区结构被扯散。边数降下来后分层更稳定，
    // 而且「重要物质在中间、小众物质在外围」本身就好读。
    const byDeg = [...this.nodes].sort((a, b) => b.deg - a.deg);
    const N = byDeg.length;
    // 三层：内圈放度数最高的 12%，中圈 30%，其余外圈
    const tiers = [
      { n: Math.max(6, Math.round(N * 0.12)), r: 120 },
      { n: Math.max(14, Math.round(N * 0.30)), r: 250 },
      { n: N, r: 400 },
    ];
    let idx = 0;
    for (const tier of tiers) {
      const count = Math.min(tier.n, N - idx);
      for (let i = 0; i < count; i++) {
        const n = byDeg[idx++];
        const a = (i / count) * Math.PI * 2 + idx * 0.618;
        n.x = Math.cos(a) * tier.r;
        n.y = Math.sin(a) * tier.r;
      }
      if (idx >= N) break;
    }


    this.byId = byId;
    // 预热布局
    for (let i = 0; i < 320; i++) this._step(0.02, false);
    // 预热后再做一轮硬性防重叠：力导向收敛后仍可能留下贴在一起的节点对
    // （斥力与引力平衡的结果），这种残留靠调参数消不掉，直接推开更可靠。
    // 约束合并成一个矩形分离条件，两个目标同时保证：
    //   |dx| >= needX  或  |dy| >= needY
    //   needX = max(圆间距 a.r+b.r+6, 标签半宽和 a.hw+b.hw)
    //   needY = max(圆间距 a.r+b.r+6, 标签半高和 a.hh+b.hh)
    // 这样圆不会重叠（d >= 圆间距），标签包围盒也不会重叠。
    // 早期版本把「圆」和「标签」分开判断，两条约束会互相打架——
    // 按标签推开后圆又贴上，按圆推开后标签又压住。
    for (let pass = 0; pass < 80; pass++) {
      let moved = false;
      for (let i = 0; i < this.nodes.length; i++) {
        for (let j = i + 1; j < this.nodes.length; j++) {
          const a = this.nodes[i], b = this.nodes[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          const gap = a.r + b.r + 6;   // 留 6px 间隙，标签才不会被邻居压住
          const needX = Math.max(gap, a.hw + b.hw);
          const needY = Math.max(gap, a.hh + b.hh);
          const adx = Math.abs(dx), ady = Math.abs(dy);
          if (adx >= needX || ady >= needY) continue;
          if (adx < 1e-6 && ady < 1e-6) { dx = Math.cos(i * 2.4); dy = Math.sin(i * 2.4); }
          // 沿穿透较浅的轴推开，布局不会被整体撑大
          const penX = needX - Math.abs(dx);
          const penY = needY - Math.abs(dy);
          if (penY <= penX) {
            const s = (dy >= 0 ? 1 : -1) * penY / 2;
            a.y -= s; b.y += s;
          } else {
            const s = (dx >= 0 ? 1 : -1) * penX / 2;
            a.x -= s; b.x += s;
          }
          moved = true;
        }
      }
      if (!moved) break;
    }

    // 预热后按包围盒定初始缩放。留白不在这里算——
    // 顶部 HUD 是居中浮层、实际占位要运行时量，交给 resetView 处理。
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const n of this.nodes) {
      minX = Math.min(minX, n.x - n.r); maxX = Math.max(maxX, n.x + n.r);
      minY = Math.min(minY, n.y - n.r); maxY = Math.max(maxY, n.y + n.r);
    }
    this._fit = {
      w: maxX - minX + 64,
      h: maxY - minY + 16,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
    };
  }

  /* ------------------------------------------------------------ 力学 */
  _step(dt, animate = true) {
    const N = this.nodes;
    const E = this.edges;
    // 斥力：节点多时加大斥力，避免重叠
    const REP = 9000;
    for (let i = 0; i < N.length; i++) {
      for (let j = i + 1; j < N.length; j++) {
        const a = N[i], b = N[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { d2 = 1; dx = Math.random() - 0.5; dy = Math.random() - 0.5; }
        const d = Math.sqrt(d2);
        const f = REP / d2;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx -= fx * dt; a.vy -= fy * dt;
        b.vx += fx * dt; b.vy += fy * dt;
      }
    }
    // 引力（弹簧）：弱一些，让相关物质靠近但不至于全吸到中心
    for (const e of E) {
      const a = e.a, b = e.b;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (d - 120) * 0.016;
      const fx = (dx / d) * f, fy = (dy / d) * f;
      a.vx += fx * dt; a.vy += fy * dt;
      b.vx -= fx * dt; b.vy -= fy * dt;
    }
    // 向心（很弱，只防飘散）+ 阻尼
    for (const n of N) {
      n.vx -= n.x * 0.0016 * dt * 60;
      n.vy -= n.y * 0.0016 * dt * 60;
      n.vx *= 0.82; n.vy *= 0.82;
      n.x += n.vx * dt * 60;
      n.y += n.vy * dt * 60;
    }
  }

  /* ------------------------------------------------------------ 交互 */
  _bind() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.style.cursor = 'grab';

    const pos = (e) => {
      const r = c.getBoundingClientRect();
      return {
        x: (e.clientX - r.left - this.offX) / this.scale,
        y: (e.clientY - r.top - this.offY) / this.scale,
      };
    };

    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      const p = pos(e);
      const hit = this._hitNode(p.x, p.y);
      if (hit) {
        this._dragNode = hit;
        this.selected = hit;
        this.onNode && this.onNode(hit);
      } else {
        this._drag = { x: e.clientX, y: e.clientY, ox: this.offX, oy: this.offY };
      }
      c.style.cursor = 'grabbing';
    });

    c.addEventListener('pointermove', (e) => {
      if (this._dragNode) {
        const p = pos(e);
        this._dragNode.x = p.x; this._dragNode.y = p.y;
        this._dragNode.vx = this._dragNode.vy = 0;
        return;
      }
      if (this._drag) {
        this.offX = this._drag.ox + (e.clientX - this._drag.x);
        this.offY = this._drag.oy + (e.clientY - this._drag.y);
        return;
      }
      const p = pos(e);
      const h = this._hitNode(p.x, p.y);
      if (h !== this.hover) { this.hover = h; c.style.cursor = h ? 'pointer' : 'grab'; }
    });

    const end = () => { this._drag = null; this._dragNode = null; c.style.cursor = 'grab'; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);

    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = e.deltaY > 0 ? 0.88 : 1.14;
      const ns = Math.max(0.35, Math.min(3, this.scale * k));
      // 以鼠标为中心缩放
      this.offX = mx - (mx - this.offX) * (ns / this.scale);
      this.offY = my - (my - this.offY) * (ns / this.scale);
      this.scale = ns;
    }, { passive: false });
  }

  _hitNode(x, y) {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      if (Math.hypot(n.x - x, n.y - y) <= n.r + 3) return n;
    }
    return null;
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.dpr = dpr;
    this.w = w; this.h = h;
    if (!this._centered) { this._centered = true; this.resetView(); }
  }

  resetView() {
    if (this._fit) {
      // 顶部 HUD 是居中浮层，宽度有限：不能只按整体高度留白，
      // 要量出它实际占到哪里，否则正上方那几排节点会被压住。
      const hud = this.canvas.parentElement?.querySelector('.hud');
      let top = 0;
      if (hud) {
        const hb = hud.getBoundingClientRect();
        const cb = this.canvas.getBoundingClientRect();
        top = Math.max(0, hb.bottom - cb.top);
      }
      const padTop = Math.max(24, top + 26);
      const padBottom = 52;
      const availH = Math.max(120, this.h - padTop - padBottom);
      const k = Math.min(this.w / this._fit.w, availH / this._fit.h, 1.5);
      this.scale = Math.max(0.3, k);
      this.offX = this.w / 2 - this._fit.cx * this.scale;
      // 包围盒中心对齐到「可用区域」的垂直中点
      this.offY = padTop + availH / 2 - this._fit.cy * this.scale;
    } else {
      this.offX = this.w / 2; this.offY = this.h / 2; this.scale = 1;
    }
  }

  /* ------------------------------------------------------------ 绘制 */
  render(dt) {
    // 布局在 _build 里已经预热 + 防重叠收敛完毕，运行时不再跑全局物理。
    // 继续模拟的话，力会把防重叠推开的节点重新拉回贴在一起，
    // 而且节点会一直轻微抖动、标签跟着晃，用户没法安心点。
    // 拖拽节点时只移动被拖的那个，不牵动其他节点。
    const g = this.ctx;
    const { dpr, w, h, scale } = this;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    fillStudio2D(g, w, h);

    g.save();
    g.translate(this.offX, this.offY);
    g.scale(scale, scale);

    const sel = this.selected;
    const near = sel ? new Set([sel.id]) : null;
    // 选中节点时，它参与的反应里的**全部**物质都要算作「相关」，
    // 否则只画主边的图会漏掉非主反应物/产物。
    const selRx = sel ? this.reactionsOfNode(sel.id) : [];
    if (sel) for (const r of selRx) { r.react.forEach((x) => near.add(x)); r.prod.forEach((x) => near.add(x)); }

    // 边
    // 线型 = 反应类型（8 种各不相同）；解锁状态用透明度 + 线宽表达，不再占用虚线
    for (const e of this.edges) {
      const unlocked = this.unlocked.has(e.rx.id);
      if (!unlocked && !this.showAll && !(sel && (e.a === sel || e.b === sel))) continue;
      const T = REACTION_TYPES[e.rx.type];
      const isRel = sel && (e.a === sel || e.b === sel);
      // 未解锁：淡而细；已解锁：实而粗。选中相关边始终保持可读。
      const alpha = unlocked ? (isRel || !sel ? 0.78 : 0.16) : (isRel ? 0.5 : 0.16);
      const baseW = unlocked ? 1.6 : 1.0;
      const lw = baseW * (T.width || 1);
      g.strokeStyle = T.color;
      g.globalAlpha = alpha;
      g.lineWidth = lw;
      g.setLineDash(T.dash ? T.dash.split(' ').map(Number) : []);
      this._strokeEdge(e, lw);
      g.setLineDash([]);
      if (isRel) near.add(e.a.id).add(e.b.id);
    }
    g.setLineDash([]);
    g.globalAlpha = 1;

    // 节点
    // 标签避让：按重要性排序（选中 > 悬停 > 度数高），贪心放置，
    // 与已放置标签包围盒重叠的就跳过。缩放到一定程度后全部显示。
    const placed = [];
    const showAllLabels = scale >= 1.5;
    const order = [...this.nodes].sort((a, b) => {
      const pa = (a === sel ? 1000 : a === this.hover ? 500 : 0) + a.deg;
      const pb = (b === sel ? 1000 : b === this.hover ? 500 : 0) + b.deg;
      return pb - pa;
    });
    const labelOf = new Map();
    for (const n of order) {
      const fs = n.fs;
      const w = n.label.length * fs * 0.6;
      const box = { x0: n.x - w / 2, x1: n.x + w / 2, y0: n.y - fs * 0.7, y1: n.y + fs * 0.7 };
      const important = n === sel || n === this.hover;
      if (!showAllLabels && !important) {
        const hit = placed.some((p) => !(box.x1 < p.x0 || box.x0 > p.x1 || box.y1 < p.y0 || box.y0 > p.y1));
        if (hit) continue;
      }
      placed.push(box);
      labelOf.set(n, fs);
    }

    for (const n of this.nodes) {
      const dim = sel && !near.has(n.id);
      g.globalAlpha = dim ? 0.22 : 1;
      g.beginPath();
      g.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      g.fillStyle = '#232a32';
      g.fill();
      g.lineWidth = n === sel ? 2.6 : n === this.hover ? 2 : 1.2;
      g.strokeStyle = n === sel ? '#ffffff' : n.color;
      g.stroke();

      const fs = labelOf.get(n);
      if (fs) {
        g.fillStyle = '#e8ecef';
        g.font = `500 ${fs}px "SF Mono", Menlo, Consolas, monospace`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(n.label, n.x, n.y);
      } else {
        // 标签被避让掉了：画一个小点，至少能看出这里有东西、可以点
        g.beginPath();
        g.arc(n.x, n.y, 1.6, 0, Math.PI * 2);
        g.fillStyle = '#e8ecef';
        g.fill();
      }
    }
    g.globalAlpha = 1;
    g.restore();
  }

  /**
   * 画一条边。
   * double 类型（燃烧反应）画成两条平行细线：线型通道已经用完了，
   * 双线是唯一还能一眼区分的画法。
   */
  _strokeEdge(e, lw) {
    const g = this.ctx;
    const ax = e.a.x, ay = e.a.y, bx = e.b.x, by = e.b.y;
    const T = REACTION_TYPES[e.rx.type];
    if (!T.double) {
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.stroke();
      return;
    }
    // 双线：沿法向各偏半个间距。间距随线宽走，保证缩放后仍看得出是两条
    const dx = bx - ax, dy = by - ay;
    const d = Math.hypot(dx, dy) || 1;
    const nx = (-dy / d) * lw * 0.95, ny = (dx / d) * lw * 0.95;
    const thin = Math.max(0.7, lw * 0.5);
    g.lineWidth = thin;
    g.beginPath();
    g.moveTo(ax + nx, ay + ny);
    g.lineTo(bx + nx, by + ny);
    g.moveTo(ax - nx, ay - ny);
    g.lineTo(bx - nx, by - ny);
    g.stroke();
    g.lineWidth = lw;
  }

  /* ------------------------------------------------------------ 状态 */
  setUnlocked(set) { this.unlocked = set; }
  setShowAll(v) { this.showAll = v; }
  select(id) {
    this.selected = id ? this.byId[id] : null;
    this.onNode && this.onNode(this.selected);
  }
  /** 高亮某个元素的全部节点 */
  highlightElement(sym) {
    const hits = this.nodes.filter((n) => n.elements.includes(sym));
    this.selected = hits.length === 1 ? hits[0] : null;
    return hits;
  }
  /**
   * 某节点参与的全部反应。
   * 不能从边反查——边只画了每个反应的主反应物→主产物，
   * 非主反应物（如 2H₂ + O₂ 里的 O₂）不在边上，但确实参与了反应。
   */
  reactionsOfNode(id) {
    return REACTIONS.filter((r) => r.react.includes(id) || r.prod.includes(id));
  }
}
