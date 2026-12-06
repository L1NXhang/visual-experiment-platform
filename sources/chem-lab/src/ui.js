import { ELEMENTS, BY_Z, CATEGORY } from './elements.js';
import { COVALENT_R, VDW_R, BALL_SCALE } from './chemdata.js';

/** 渲染元素周期表到容器 */
export function renderPeriodicTable(container, { onPick, picked = [], highlight = null } = {}) {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'ptable';

  for (const el of ELEMENTS) {
    const cell = document.createElement('button');
    const cat = CATEGORY[el.cat];
    cell.className = 'pcell';
    cell.dataset.z = el.Z;
    cell.style.gridRow = el.row;
    cell.style.gridColumn = el.col;
    cell.style.setProperty('--c', cat.color);
    cell.style.setProperty('--bg', cat.bg);
    if (picked.includes(el.Z)) cell.classList.add('picked');
    if (highlight && highlight.includes(el.Z)) cell.classList.add('hl');
    cell.title = `${el.zh} ${el.sym} · ${cat.name} · Z=${el.Z}`;
    cell.innerHTML = `<span class="pz">${el.Z}</span><span class="ps">${el.sym}</span><span class="pn">${el.zh}</span>`;
    cell.addEventListener('click', () => onPick && onPick(el));
    wrap.appendChild(cell);
  }

  // 第 6 / 7 周期第 3 列在标准周期表里由镧系 / 锕系占据。
  // 若留空，视觉上会像 57–71、89–103 号「丢了」；补上范围占位说明。
  for (const [row, from, to, name, cls] of [
    [6, 57, 71, '镧系', 'lanthanide'],
    [7, 89, 103, '锕系', 'actinide'],
  ]) {
    const mark = document.createElement('div');
    const cat = CATEGORY[cls];
    mark.className = `pcell pcell-series ${cls}`;
    mark.style.gridRow = row;
    mark.style.gridColumn = 3;
    mark.style.setProperty('--c', cat.color);
    mark.style.setProperty('--bg', cat.bg);
    mark.title = `${from}–${to} 号 ${name}元素，见下方独立两行`;
    mark.innerHTML = `<span class="ps">${from}–${to}</span><span class="pn">${name}</span>`;
    wrap.appendChild(mark);
  }
  container.appendChild(wrap);
}

/** 图例 */
export function renderLegend(container) {
  container.innerHTML = '';
  for (const [key, c] of Object.entries(CATEGORY)) {
    const d = document.createElement('span');
    d.className = 'lg';
    d.innerHTML = `<i style="background:${c.bg};border-color:${c.color}"></i>${c.name}`;
    container.appendChild(d);
  }
}

/**
 * 反应类型的线型样例（SVG）。
 *
 * 必须和网络图的画法保持一致：线宽倍数、双线都要体现出来，
 * 否则图例说的和图上画的不是一回事。netView._strokeEdge 是对应的 Canvas 实现。
 */
export function legendSvg(t) {
  const w = 30, h = 10, y = h / 2;
  const lw = 2 * (t.width || 1);
  const dash = t.dash ? ` stroke-dasharray="${t.dash}"` : '';
  if (t.double) {
    const off = lw * 0.95;
    const tw = Math.max(1, lw * 0.5);
    return `<svg class="lsvg" width="${w}" height="${h}" aria-hidden="true">`
      + `<line x1="0" y1="${y - off}" x2="${w}" y2="${y - off}" stroke="${t.color}" stroke-width="${tw}"/>`
      + `<line x1="0" y1="${y + off}" x2="${w}" y2="${y + off}" stroke="${t.color}" stroke-width="${tw}"/>`
      + `</svg>`;
  }
  return `<svg class="lsvg" width="${w}" height="${h}" aria-hidden="true">`
    + `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${t.color}" stroke-width="${lw}"${dash}/>`
    + `</svg>`;
}

/** 元素详情面板 */
export function renderElementInfo(container, el) {
  if (!el) { container.innerHTML = '<p class="dim">在周期表中选择一个元素</p>'; return; }
  const cat = CATEGORY[el.cat];
  const stateName = { gas: '气态', liquid: '液态', solid: '固态' }[el.state];
  container.innerHTML = `
    <div class="ehead">
      <div class="esym" style="background:${cat.bg};border-color:${cat.color};color:${cat.color}">${el.sym}</div>
      <div>
        <div class="ename">${el.zh} <span class="dim">${el.en}</span></div>
        <div class="ecat" style="color:${cat.color}">${cat.name} · 第 ${el.period} 周期</div>
      </div>
    </div>
    <dl class="egrid">
      <div><dt>原子序数</dt><dd>${el.Z}</dd></div>
      <div><dt>相对原子质量</dt><dd>${el.mass}</dd></div>
      <div><dt>电子排布</dt><dd class="mono">${el.configShort}</dd></div>
      <div><dt>电子层</dt><dd class="mono">${el.shells.map(([, c]) => c).join(' · ')}</dd></div>
      <div><dt>价电子数</dt><dd>${el.valenceElectrons}</dd></div>
      <div><dt>常见化合价</dt><dd>${el.valences.map((v) => (v > 0 ? '+' + v : v)).join('  ')}</dd></div>
      <div><dt>电负性</dt><dd>${el.eneg ?? '—'}</dd></div>
      <div><dt>原子半径</dt><dd>${el.radius} pm</dd></div>
      <div><dt>单质物态</dt><dd>${stateName}</dd></div>
    </dl>`;
}

/** 轨道选择器：列出该元素各亚层 */
export function renderOrbitalPicker(container, el, current, onPick) {
  container.innerHTML = '';
  if (!el) return;
  const maxN = Math.max(...el.config.map(([n]) => n));

  const all = document.createElement('button');
  all.className = 'obtn' + (current === null ? ' on' : '');
  all.textContent = '价层全部';
  all.addEventListener('click', () => onPick(null));
  container.appendChild(all);

  const L = 'spdf';
  // 由外到内列出
  const sorted = [...el.config].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  for (const [n, l, c] of sorted) {
    const b = document.createElement('button');
    const key = `${n},${l}`;
    b.className = 'obtn' + (current && current.join(',') === key ? ' on' : '');
    b.innerHTML = `${n}${L[l]}<sup>${c}</sup>`;
    if (n === maxN) b.classList.add('valence');
    b.title = n === maxN ? '价层' : '内层';
    b.addEventListener('click', () => onPick([n, l]));
    container.appendChild(b);
  }
}

/**
 * 原子半径面板：当前元素的半径数值 + 同周期共价半径对比柱状图。
 *
 * 半径口径与球棍模型一致：
 *   共价半径   COVALENT_R（Slater 1964 / Clementi-Raimondi），缺文献值时退回 elements.radius
 *   范德华半径 VDW_R，缺文献值就显示「无文献值」而不是编一个数
 */
export function renderRadiusCompare(container, el, onPick) {
  if (!el) { container.innerHTML = '<p class="dim small">在周期表中选择一个元素</p>'; return; }

  const covOf = (e) => COVALENT_R[e.sym] ?? e.radius;
  const cov = covOf(el);
  const vdw = VDW_R[el.sym] ?? null;
  const hasLit = COVALENT_R[el.sym] != null;

  const rows = [
    ['共价半径', `${cov} pm`, hasLit ? '文献值' : '原子半径估算'],
    ['范德华半径', vdw ? `${vdw} pm` : '无文献值', vdw ? '文献值' : ''],
    ['球棍模型的球', `${(cov * BALL_SCALE).toFixed(1)} pm`, `共价 × ${BALL_SCALE}`],
  ];

  let html = '<dl class="egrid">';
  for (const [k, v, note] of rows) {
    html += `<div><dt>${k}</dt><dd>${v}${note ? ` <span class="dim">${note}</span>` : ''}</dd></div>`;
  }
  html += '</dl>';

  // 同周期对比：柱高 = 共价半径，同一比例尺，一眼看出「同周期半径递减」
  const peers = ELEMENTS.filter((e) => e.period === el.period);
  const max = Math.max(...peers.map(covOf), 1);

  html += `<p class="dim small" style="margin:12px 0 6px">第 ${el.period} 周期共价半径对比 · 点击柱子切换元素</p>`;
  html += '<div class="rbars">';
  const BAR_MAX = 78;   // px，柱高上限。用 px 而不是百分比，避免 flex 容器里百分比高度算不准
  for (const p of peers) {
    const c = covOf(p);
    const cat = CATEGORY[p.cat];
    const on = p.Z === el.Z;
    html += `<button type="button" class="rbar${on ? ' on' : ''}" data-z="${p.Z}" title="${p.zh} ${p.sym} · 共价半径 ${c} pm">`
      + `<i style="height:${Math.max(3, Math.round((c / max) * BAR_MAX))}px;background:${cat.color}"></i>`
      + `<span>${p.sym}</span></button>`;
  }
  html += '</div>';
  html += `<p class="dim small" style="margin:8px 0 0">球棍模型把原子球缩到共价半径的 ${BALL_SCALE} 倍，`
    + '否则相邻原子的球会互相盖住，键就露不出来了。'
    + (vdw ? '外层半透明壳是范德华半径——分子之间真正相互接触的距离。' : '')
    + '</p>';

  container.innerHTML = html;
  container.querySelectorAll('.rbar').forEach((b) => {
    b.addEventListener('click', () => {
      const target = BY_Z[+b.dataset.z];
      if (target && onPick) onPick(target);
    });
  });
}
