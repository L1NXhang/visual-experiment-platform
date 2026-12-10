/**
 * panels.js — 反应网络页与反应演示页的 UI 逻辑
 */
import { INORGANIC_REACTIONS as REACTIONS, SUBSTANCES, REACTION_TYPES, stats } from './reactions.js';
import { BY_SYM } from './elements.js';
import { NetView } from './netView.js';
import { ReactView, geomOf } from './reactView.js';
import { bondLength, BOND_ANGLE, BOND_ORDER_TEXT, COVALENT_R, VDW_R, cpkOf } from './chemdata.js';
import { legendSvg } from './ui.js';
import { productPhases } from './phase.js';
import { macroLinksOf } from './macro.js';
import { MACRO_RECIPES } from './macroFx.js';
import { openDrawer } from './drawer.js';

const $ = (s) => document.querySelector(s);
const LS_KEY = 'atomlab.unlocked.v1';

/* ------------------------------------------------------------ 解锁状态 */
function loadUnlocked() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch { return new Set(); }
}
function saveUnlocked(set) {
  try { localStorage.setItem(LS_KEY, JSON.stringify([...set])); } catch {}
}
const unlocked = loadUnlocked();

function refreshProgress() {
  $('#prog-num').textContent = unlocked.size;
  $('#prog-total').textContent = REACTIONS.length;
}
refreshProgress();   // 页面加载即显示总数

/* ============================================================ 反应网络 */
let net = null;
let netReady = false;

function initNet() {
  if (netReady) return;
  netReady = true;

  // 类型图例：线型 + 颜色 + 名称。线型是区分类型的主通道，颜色只是辅助
  const lg = $('#rtype-legend');
  lg.innerHTML = '';
  for (const [k, t] of Object.entries(REACTION_TYPES)) {
    const d = document.createElement('div');
    d.className = 'rt';
    d.innerHTML = `${legendSvg(t)}<b>${t.name}</b><span class="dim">${t.desc}</span>`;
    lg.appendChild(d);
  }

  net = new NetView($('#net-canvas'), { onNode: showNode });
  net.setUnlocked(unlocked);
  window.__netView = net;   // 调试 / 探针用

  $('#net-reset').addEventListener('click', () => net.resetView());
  $('#net-showall').addEventListener('change', (e) => net.setShowAll(e.target.checked));

  renderUnlockedList();
  refreshProgress();
}

function renderUnlockedList() {
  const box = $('#unlocked-list');
  box.innerHTML = '';
  if (!unlocked.size) {
    box.innerHTML = '<p class="dim small">还没有解锁任何反应。到「反应演示」做一次实验吧。</p>';
    return;
  }
  const list = REACTIONS.filter((r) => unlocked.has(r.id));
  for (const r of list) {
    const d = document.createElement('div');
    d.className = 'ul-item';
    d.textContent = r.plain;
    d.addEventListener('click', () => openReaction(r));
    box.appendChild(d);
  }
}

function showNode(node) {
  const box = $('#node-info');
  if (!node) { box.innerHTML = '<p class="dim small">点击网络中的节点查看它参与的反应</p>'; return; }
  const s = SUBSTANCES[node.id];
  const rxs = net.reactionsOfNode(node.id);
  const st = { gas: '气态', liquid: '液态', solid: '固态', aq: '溶液' }[node.state] || node.state;

  let html = `
    <div class="ehead">
      <div class="esym" style="border-color:${node.color};color:${node.color};background:#f7f8f9">${node.label}</div>
      <div>
        <div class="ename">${s ? s.name : node.id}</div>
        <div class="ecat">${st} · 参与 ${rxs.length} 个反应</div>
      </div>
    </div>
    <dl class="egrid">
      <div><dt>含元素</dt><dd>${node.elements.join(' ')}</dd></div>
    </dl>
    <h2 style="margin:12px 0 8px;font-size:10.5px;font-weight:500;letter-spacing:.14em;color:var(--ink-3)">作为反应物</h2>`;

  const asReact = rxs.filter((r) => r.react.includes(node.id));
  const asProd = rxs.filter((r) => r.prod.includes(node.id));

  if (asReact.length) {
    html += asReact.map((r) => `
      <div class="rp-item" data-rid="${r.id}">
        <div class="rp-eq">${r.plain}</div>
        <div class="rp-meta">${REACTION_TYPES[r.type].name}${unlocked.has(r.id) ? ' · 已解锁' : ''}</div>
        <div class="rp-need">条件：${r.cond.need}</div>
      </div>`).join('');
  } else html += '<p class="dim small">无</p>';

  html += `<h2 style="margin:12px 0 8px;font-size:10.5px;font-weight:500;letter-spacing:.14em;color:var(--ink-3)">作为产物</h2>`;
  if (asProd.length) {
    html += asProd.map((r) => `
      <div class="rp-item" data-rid="${r.id}">
        <div class="rp-eq">${r.plain}</div>
        <div class="rp-meta">${REACTION_TYPES[r.type].name}${unlocked.has(r.id) ? ' · 已解锁' : ''}</div>
      </div>`).join('');
  } else html += '<p class="dim small">无</p>';

  box.innerHTML = html;
  box.querySelectorAll('.rp-item').forEach((el) => {
    el.addEventListener('click', () => {
      const r = REACTIONS.find((x) => x.id === el.dataset.rid);
      if (r) openReaction(r);
    });
  });
  // 点了节点就自动展开右侧抽屉：内容已经填好了，不展开用户根本看不到
  // （点空白处会照常收起，Escape 也能收）
  if (node) openDrawer('net-right');
}

/* ============================================================ 反应演示 */
let rv = null;
let reactReady = false;
let current = null;
let cond = { temp: 25, cat: false, medium: '', states: {} };

const STATE_ZH = { gas: '气态', liquid: '液态', solid: '固态', aq: '溶液' };
const STATE_OPTS = ['solid', 'liquid', 'gas', 'aq'];

function initReact() {
  if (reactReady) return;
  reactReady = true;

  rv = new ReactView($('#react-canvas'));
  rv.setMode('ball');
  window.__rv = rv;          // 调试用
  // 左右检查器收起 / 展开后，按实际剩余空间重新取景（不重建反应）。
  for (const id of ['react-left', 'react-right']) {
    document.getElementById(id)?.closest('.lab-drawer')
      ?.addEventListener('drawerchange', () => {
        clearTimeout(window.__rvFitTimer);
        rv.relayoutForPanels?.();
        window.__rvFitTimer = setTimeout(() => rv.relayoutForPanels?.(), 260);
      });
  }
  refreshProgress();

  // 反应列表
  const box = $('#react-pick');
  box.innerHTML = '';
  for (const r of REACTIONS) {
    const d = document.createElement('div');
    d.className = 'rp-item';
    d.dataset.rid = r.id;
    const done = unlocked.has(r.id);
    d.innerHTML = `
      <div class="rp-eq">${r.plain}</div>
      <div class="rp-meta">${REACTION_TYPES[r.type].name}${done ? ' · 已解锁' : ''}</div>`;
    d.addEventListener('click', () => selectReaction(r));
    box.appendChild(d);
  }

  // 条件面板
  $('#cond-panel').innerHTML = `
    <div class="cond">
      <label>温度 <span class="val" id="c-tempv">25 ℃</span>
        <span class="temp-wrap">
          <span class="temp-band" id="c-band" aria-hidden="true"></span>
          <input type="range" id="c-temp" min="-20" max="1200" step="5" value="25"
                 aria-describedby="c-need">
        </span>
        <span class="temp-scale" id="c-scale" aria-hidden="true"></span></label>
      <label>催化剂
        <select id="c-cat"><option value="">无</option><option value="yes">加入催化剂</option></select></label>
      <div id="c-states"></div>
      <p class="dim small" id="c-need"></p>
      <button type="button" id="c-auto" class="ghost">按反应要求配好条件</button>
    </div>`;
  $('#c-temp').addEventListener('input', (e) => {
    cond.temp = +e.target.value;
    $('#c-tempv').textContent = cond.temp + ' ℃';
    rv.setTemp(cond.temp);   // 温度驱动三维画面的热运动幅度与高温辉光
    checkCond();
  });
  $('#c-cat').addEventListener('change', (e) => { cond.cat = e.target.value === 'yes'; checkCond(); });
  // 「配好条件」是显式的用户动作，不是选中反应时的自动行为——
  // 自动满足会让条件系统形同虚设，「条件不足」这条路径永远走不到。
  $('#c-auto').addEventListener('click', () => {
    if (!current) return;
    applyRequiredCond();
    $('#r-hint').textContent = '已按反应要求配好条件，可以开始反应';
  });

  $('#r-play').addEventListener('click', () => {
    if (!current) return;
    if (!condOk) { flashHint(); return; }
    if (rv.t >= 1) rv.reset();
    rv.play();
  });  $('#r-reset').addEventListener('click', () => { rv.reset(); $('#r-hint').textContent = '已重置'; });
  $('#r-speed').addEventListener('input', (e) => rv.setSpeed(+e.target.value));
  $('#r-fx-toggle')?.addEventListener('click', () => {
    rv._macroOn = rv._macroOn === false;
    if (rv._macroOn && current && MACRO_RECIPES[current.id] && !rv.macro) {
      const recipe = MACRO_RECIPES[current.id];
      // 重新进入当前反应以重建特效；不影响已解锁记录
      rv.setReaction(current);
    } else if (!rv._macroOn && rv.macro) {
      rv.macro.dispose();
      rv.macro = null;
    }
    syncFxBadge(current);
  });
  // 自动旋转：默认关（不碰它就静止），拖拽时自动关掉并同步取消勾选
  $('#r-rot').addEventListener('change', (e) => rv.setAutoRotate(e.target.checked));
  rv.onAutoRotate = (on) => { const c = $('#r-rot'); if (c) c.checked = on; };

  // 显示模式切换：电子云 / 球棍 / 空间填充
  const MODE_NOTE = {
    cloud: '电子云：波函数概率密度采样，按 ψ 符号着色（暖正冷负）',
    ball: '球棍：球半径 = 共价半径 × 0.28，键长取文献值',
    space: '空间填充：球半径 = 范德华半径，更接近真实分子外形',
  };
  $('#r-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $('#r-mode').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    rv.setMode(b.dataset.mode);
    $('#r-hint').textContent = MODE_NOTE[b.dataset.mode] || '';
  });

  // 默认选第一个
  selectReaction(REACTIONS[0]);

  // 用户手动开合过跳转卡片就记住状态，之后换反应沿用他的选择
  const macroBox = $('#r-macro');
  if (macroBox) {
    macroBox.addEventListener('toggle', () => {
      const programmatic = macroProg !== null && macroBox.open === macroProg;
      macroProg = null;
      if (!programmatic) macroUserOpen = macroBox.open;
    });
  }
}

/** 渲染分子结构信息（文献键长 / 键角 / 键级） */
function renderStruct(r) {
  const box = $('#r-struct');
  if (!box) return;

  const ids = [...new Set([...r.react, ...r.prod])];
  const blocks = [];
  for (const id of ids) {
    const g = geomOf(id);
    const s = SUBSTANCES[id];
    if (!g || !s) continue;
    if (g.atoms.length < 2) {
      blocks.push(`<div class="st-block">
        <div class="st-name"><i style="background:${cpkOf(g.atoms[0][0])}"></i>${s.formula} <span class="dim">${s.name}</span></div>
        <div class="dim small">单原子</div>
      </div>`);
      continue;
    }

    // 键：去重后列出文献值
    const seen = new Set();
    const rows = [];
    for (const [ia, ib, order] of g.bonds) {
      const A = g.atoms[ia], B = g.atoms[ib];
      const key = [A[0], B[0], order].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const d = Math.hypot(A[1] - B[1], A[2] - B[2], A[3] - B[3]) * 100;
      const ref = bondLength(A[0], B[0], order);
      const mark = order === 1 ? '—' : order === 2 ? '=' : '≡';
      rows.push(`<div class="st-row">
        <span class="st-k">${A[0]}${mark}${B[0]} <em>${BOND_ORDER_TEXT[order]}</em></span>
        <span class="st-v">${d.toFixed(0)} pm${ref ? ` <span class="dim">文献 ${ref}</span>` : ''}</span>
      </div>`);
    }

    // 键角：若有文献值则显示
    const ang = BOND_ANGLE[id];
    let angHtml = '';
    if (ang) {
      // 取模型实际键角
      const deg2 = {};
      for (const [a, b] of g.bonds) { deg2[a] = (deg2[a] || 0) + 1; deg2[b] = (deg2[b] || 0) + 1; }
      const c = +Object.keys(deg2).sort((x, y) => deg2[y] - deg2[x])[0];
      const nb = g.bonds.filter(([a, b]) => a === c || b === c).map(([a, b]) => (a === c ? b : a));
      let model = null;
      if (nb.length >= 2) {
        const A = g.atoms[nb[0]], B = g.atoms[c], C = g.atoms[nb[1]];
        const v1 = [A[1] - B[1], A[2] - B[2], A[3] - B[3]];
        const v2 = [C[1] - B[1], C[2] - B[2], C[3] - B[3]];
        const dd = Math.hypot(...v1) * Math.hypot(...v2);
        if (dd > 1e-9) {
          const cs = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / dd;
          model = (Math.acos(Math.max(-1, Math.min(1, cs))) * 180) / Math.PI;
        }
      }
      angHtml = `<div class="st-row">
        <span class="st-k">键角 <em>${ang.shape}</em></span>
        <span class="st-v">${model ? model.toFixed(1) + '°' : ''} <span class="dim">文献 ${ang.angle}°</span></span>
      </div>
      <div class="st-note">${ang.note}</div>`;
    }

    blocks.push(`<div class="st-block">
      <div class="st-name"><i style="background:${cpkOf(g.atoms[0][0])}"></i>${s.formula} <span class="dim">${s.name}</span></div>
      ${rows.join('')}
      ${angHtml}
    </div>`);
  }

  box.innerHTML = blocks.join('') || '<p class="dim small">无结构数据</p>';
}

/** 渲染每个反应物的物态选择器 */
function renderStatePickers() {
  const box = $('#c-states');
  if (!box || !current) return;
  box.innerHTML = `<div class="cond-sub">反应物物态</div>` + current.react.map((id) => {
    const s = SUBSTANCES[id];
    return `
      <label class="st-row"><span>${s ? s.formula : id} <span class="dim">${s ? s.name : ''}</span></span>
        <select data-sub="${id}">
          ${STATE_OPTS.map((o) => `<option value="${o}"${cond.states[id] === o ? ' selected' : ''}>${STATE_ZH[o]}</option>`).join('')}
        </select></label>`;
  }).join('');
  box.querySelectorAll('select').forEach((sel) => {
    sel.addEventListener('change', () => {
      cond.states[sel.dataset.sub] = sel.value;
      checkCond();
    });
  });
}

let condOk = false;

/**
 * 判定条件是否满足。
 * 逐项给出「✓ / ✗」，让用户知道还差什么，而不是只看到一个笼统的「条件不足」。
 */
function checkCond() {
  if (!current) return;
  const c = current.cond;
  const [lo, hi] = c.temp;
  const tOk = cond.temp >= lo && cond.temp <= hi;
  const catOk = !c.cat || cond.cat;

  // 物态检查：每个反应物的物态必须符合要求
  const badStates = [];
  const needStates = current.state || {};
  for (const id of current.react) {
    const need = needStates[id];
    if (need && cond.states[id] && cond.states[id] !== need) {
      badStates.push(`${SUBSTANCES[id] ? SUBSTANCES[id].formula : id} 需为${STATE_ZH[need]}（当前${STATE_ZH[cond.states[id]]}）`);
    }
  }
  const stOk = badStates.length === 0;

  condOk = tOk && catOk && stOk;

  const v = $('#r-verdict');
  if (!v) return;

  // 逐项清单：每项都标出是否达标
  const item = (ok, label, detail) =>
    `<li class="${ok ? 'ok' : 'no'}"><i>${ok ? '✓' : '✗'}</i><span>${label}</span><em>${detail}</em></li>`;
  const list = [
    item(tOk, '温度', `${cond.temp} ℃（需 ${lo}–${hi} ℃）`),
    ...(c.cat ? [item(catOk, '催化剂', cond.cat ? `已加入 ${c.cat}` : `需加入 ${c.cat}`)] : []),
    ...current.react
      .filter((id) => needStates[id])
      .map((id) => {
        const need = needStates[id];
        const cur = cond.states[id];
        const f = SUBSTANCES[id] ? SUBSTANCES[id].formula : id;
        return item(!cur || cur === need, `${f} 物态`, `${STATE_ZH[cur] || '—'}（需 ${STATE_ZH[need]}）`);
      }),
  ];

  v.className = 'verdict ' + (condOk ? 'ok' : 'no');
  v.innerHTML =
    `<b>${condOk ? '条件满足，可以反应。' : '条件不足，反应不能进行。'}</b>`
    + `<ul class="cond-list">${list.join('')}</ul>`
    + `<p class="cond-need">需要的条件：${c.need}</p>`;

  // 播放键：条件不足时不禁用，点了给明确反馈。
  // 直接禁用会让用户以为是界面坏了，不知道该去调什么。
  const play = $('#r-play');
  play.classList.toggle('blocked', !condOk);
  play.setAttribute('aria-disabled', String(!condOk));
  play.title = condOk ? '开始反应' : '条件不足，先调整温度、催化剂或物态';
}

function flashHint() {
  const h = $('#r-hint');
  // 明确说出还差什么，而不是只说「条件不足」
  const c = current.cond;
  const [lo, hi] = c.temp;
  const lack = [];
  if (cond.temp < lo || cond.temp > hi) lack.push(`温度调到 ${lo}–${hi} ℃`);
  if (c.cat && !cond.cat) lack.push(`加入催化剂（${c.cat}）`);
  for (const id of current.react) {
    const need = (current.state || {})[id];
    if (need && cond.states[id] !== need) {
      lack.push(`${SUBSTANCES[id] ? SUBSTANCES[id].formula : id} 改为${STATE_ZH[need]}`);
    }
  }
  h.textContent = lack.length ? `还不能反应：${lack.join('，')}` : '条件不足，先调整温度或催化剂';
  h.style.color = '#E24B4A';
  h.classList.add('shake');
  setTimeout(() => { h.style.color = ''; h.classList.remove('shake'); }, 1800);
  // 条件面板在抽屉里，可能没展开——把它拉出来
  const panel = document.querySelector('#react-left');
  if (panel && panel.hidden) document.querySelector('[aria-controls="react-left"]')?.click();
}

/** 宏观现象徽标：仅在有配方的重点反应上出现 */
function syncFxBadge(r) {
  const badge = $('#r-fx-badge');
  if (!badge) return;
  const recipe = MACRO_RECIPES[r.id];
  badge.hidden = !recipe;
  if (recipe) $('#r-fx-label').textContent = `宏观示意 · ${recipe.label}`;
  const btn = $('#r-fx-toggle');
  if (btn) {
    const on = rv?._macroOn !== false;
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? '隐藏' : '显示';
  }
}

function selectReaction(r) {
  current = r;
  // 高亮列表
  document.querySelectorAll('#react-pick .rp-item').forEach((el) => {
    el.classList.toggle('on', el.dataset.rid === r.id);
  });
  rv.setReaction(r);
  syncFxBadge(r);

  // 条件保持「中立」：室温、无催化剂、物质按标准物态。
  // 早期版本这里会自动把条件调成反应需要的值，结果 119/119 条反应
  // 一选中就满足，「条件不足，反应不能进行」这条路径永远走不到，
  // 「探究条件」这个核心教学环节等于被删掉了。
  // 现在由用户自己调（或点「按反应要求配好条件」）。
  // 顺序要紧：先定滑块范围（含 step），再设中立值——
  // resetCondToNeutral 要按当前 step 把温度对齐到网格，否则标签和滑块会不一致。
  setupTempSlider(r);
  resetCondToNeutral();
  renderStatePickers();
  renderStruct(r);

  $('#r-eq').innerHTML = r.eq;

  const [lo, hi] = r.cond.temp;
  const T = REACTION_TYPES[r.type];
  // 产物物态：库里只存反应物物态，产物由 phase.js 按反应温度推导
  const phases = productPhases(r, SUBSTANCES);
  const prodStateHtml = r.prod.map((id) => {
    const p = phases[id];
    const f = SUBSTANCES[id] ? SUBSTANCES[id].formula : id;
    return `<span class="ph ph-${p.state}" title="${p.why}">${f}·${STATE_ZH[p.state] || p.state}${p.assumed ? '<i title="按标准物态，未按条件修正">≈</i>' : ''}</span>`;
  }).join(' ');

  $('#r-info').innerHTML = `
    <dl class="kv">
      <div><dt>反应类型</dt><dd style="color:${T.color}">${T.name}</dd></div>
      <div><dt>所需条件</dt><dd>${r.cond.need}</dd></div>
      <div><dt>温度范围</dt><dd>${lo}–${hi} ℃</dd></div>
      <div><dt>催化剂</dt><dd>${r.cond.cat || '无'}</dd></div>
      <div><dt>介质</dt><dd>${r.cond.medium}</dd></div>
      <div><dt>反应物物态</dt><dd>${r.react.map((id) => `${SUBSTANCES[id] ? SUBSTANCES[id].formula : id}·${STATE_ZH[(r.state || {})[id]] || '—'}`).join('  ')}</dd></div>
      <div><dt>产物物态</dt><dd class="phs">${prodStateHtml}</dd></div>
    </dl>
    <div style="margin-top:10px;font-size:12px;line-height:1.6">
      <b>现象</b><br>${r.phen}
    </div>
    <div style="margin-top:9px;font-size:12px;line-height:1.6;color:var(--ink-2)">
      <b>备注</b><br>${r.note}
    </div>
    <div id="r-verdict"></div>`;

  $('#r-micro').innerHTML = r.micro.map((s, i) =>
    `<div class="step" data-i="${i}"><i>${i + 1}</i>${s}</div>`).join('');

  checkCond();
  $('#r-hint').textContent = '调整温度、催化剂和物态，条件满足后点击「开始反应」';
  renderMacro(r);
  syncHash(r);
}

/* ------------------------------------------------ 微观 ↔ 宏观 跳转卡片 */
let macroUserOpen = null;   // 用户手动开合后的状态；null = 还没动过
let macroProg = null;       // 程序刚设的值，用来把程序触发的 toggle 和用户点击区分开

/**
 * 列出这个反应在同学宏观实验台里对应的实验；没有对应就整块隐藏。
 * 默认折叠：展开的卡片会盖住分子模型，所以只在药丸上写出实验名，点了才展开。
 */
function renderMacro(r) {
  const box = $('#r-macro');
  const list = $('#r-macro-list');
  const name = $('#r-macro-name');
  if (!box || !list) return;
  const links = macroLinksOf(r.id);
  if (!links.length) { box.hidden = true; list.innerHTML = ''; if (name) name.textContent = ''; return; }
  box.hidden = false;
  if (name) name.textContent = '· ' + (links.length === 1 ? links[0].title : `${links.length} 个实验`);
  list.innerHTML = links.map((l) => `
    <a class="rm-item" href="${l.path}" data-lab="${l.id}">
      <span class="rm-title">${l.title}</span>
      <span class="rm-watch">${l.watch}</span>
    </a>`).join('');
  const next = macroUserOpen === null ? false : macroUserOpen;
  macroProg = next;
  box.open = next;
}

/* ------------------------------------------------ URL 深链 #rx=<反应 id> */
function syncHash(r) {
  try { history.replaceState(null, '', '#rx=' + r.id); } catch { /* file:// 下个别浏览器会抛错，忽略 */ }
}

/** 打开 hash 里指定的反应。bootHash 用来绕开「initReact 默认选中第一条会把 hash 覆盖掉」 */
function openFromHash(hashStr) {
  const m = /[#&]rx=([A-Za-z0-9_-]+)/.exec(hashStr || '');
  if (!m) return false;
  const r = REACTIONS.find((x) => x.id === m[1]);
  if (!r) return false;
  // 回放 hash 时不能再写地址栏，否则历史会被压乱
  openReaction(r, { push: false });
  return true;
}

/** 中立初始条件：室温、无催化剂、反应物按标准物态 */
function resetCondToNeutral() {
  cond.temp = 25;
  cond.cat = false;
  cond.states = {};
  for (const id of current.react) {
    // 标准物态来自物质库，不是反应要求。
    // 43 处反应要求与标准物态不同（如固体 NaOH 需配成溶液），这正是要用户自己调的。
    cond.states[id] = (SUBSTANCES[id] && SUBSTANCES[id].state) || 'solid';
  }
  const s = $('#c-temp'), v = $('#c-tempv'), c = $('#c-cat');
  if (s) {
    // 25 ℃ 不一定是合法步长值：step 随滑块范围放大（>2000 ℃ 时取 10），
    // 浏览器会把 value 吸附到最近的步长格上（25 → 30），
    // 于是标签写 25 ℃、滑块实际在 30 ℃。这里先对齐网格，保证两者一致。
    const step = +s.step || 5;
    const min = +s.min;
    cond.temp = min + Math.round((cond.temp - min) / step) * step;
    s.value = cond.temp;
  }
  if (v) v.textContent = cond.temp + ' ℃';
  if (c) c.value = '';
  if (rv) rv.setTemp(cond.temp);
}

/**
 * 温度滑块范围按反应区间动态给。
 * 固定 -20~1200 时，35 条反应的上限在 1500~5000 ℃、f2-h2-hf 的下限在 -200 ℃，
 * 滑块根本够不着；但完全按区间给范围又等于直接告诉答案。
 * 折中：下限取 min(-20, 反应下限)，上限取 max(1200, 反应上限)，
 * 并在滑轨上画出所需区间带。
 */
function setupTempSlider(r) {
  const s = $('#c-temp');
  if (!s) return;
  const [lo, hi] = r.cond.temp;
  const max = Math.max(1200, Math.ceil(hi / 100) * 100);
  const min = Math.min(-20, Math.floor(lo / 50) * 50);
  s.min = min;
  s.max = max;
  // 范围大时步长跟着放大，否则 3000 ℃ 的滑块要拖 600 格
  s.step = max - min > 2000 ? 10 : 5;
  // 注意：不在这里夹当前值——调用方 resetCondToNeutral 会在范围定好后
  // 按 step 对齐网格并写入。顺序是 setupTempSlider → resetCondToNeutral。

  // 所需区间带：告诉用户「大概在哪一段」，但不替他调
  const band = $('#c-band');
  if (band) {
    const span = max - min;
    const left = Math.max(0, ((lo - min) / span) * 100);
    const right = Math.min(100, ((hi - min) / span) * 100);
    band.style.left = left + '%';
    band.style.width = Math.max(1.5, right - left) + '%';
  }
  const scale = $('#c-scale');
  if (scale) {
    scale.innerHTML = `<span>${min} ℃</span><span>所需 ${lo}–${hi} ℃</span><span>${max} ℃</span>`;
  }
  const need = $('#c-need');
  if (need) {
    need.textContent = `该反应需要 ${lo}–${hi} ℃` + (r.cond.cat ? `、催化剂（${r.cond.cat}）` : '');
  }
}

/** 把条件设成反应要求的值（用户点「配好条件」时调用） */
function applyRequiredCond() {
  const r = current;
  const [lo, hi] = r.cond.temp;
  const s = $('#c-temp');
  const min = +s.min, max = +s.max, step = +s.step || 5;
  // 取区间中点并对齐当前滑块步长；大跨度路线的步长可能是 10。
  const midpoint = (lo + Math.min(hi, max)) / 2;
  cond.temp = Math.max(min, Math.min(max, min + Math.round((midpoint - min) / step) * step));
  s.value = cond.temp;
  $('#c-tempv').textContent = cond.temp + ' ℃';
  rv.setTemp(cond.temp);
  cond.cat = !!r.cond.cat;
  $('#c-cat').value = r.cond.cat ? 'yes' : '';
  cond.states = { ...(r.state || {}) };
  for (const id of r.react) if (!cond.states[id]) cond.states[id] = (SUBSTANCES[id] && SUBSTANCES[id].state) || 'solid';
  renderStatePickers();
  checkCond();
}

/** 从网络图跳到反应演示 */
function openReaction(r, { push = true } = {}) {
  // 不能用 button.click()：合成点击会走标签栏的点击处理去写地址栏，
  // 深链回放（hashchange）时就会凭空多压一条历史、把「前进」栈清掉。
  if (push) window.__gotoTab?.('react'); else window.__switchTab?.('react');
  selectReaction(r);
}

/* ------------------------------------------------ 正式 API 门面（手动 UI 共用） */
function ensureReact() {
  if (!reactReady) initReact();
  window.__switchTab?.('react');
  return { rv, current, cond, condOk };
}

function reactionState() {
  if (!current || !rv) return null;
  return {
    reactionId: current.id,
    progress: rv.t,
    playing: rv.playing,
    stage: rv.stage,
    temperatureC: cond.temp,
    catalyst: !!cond.cat,
    reactantStates: { ...cond.states },
    conditionSatisfied: !!condOk,
    mode: rv.mode,
    speed: rv.speed,
    autoRotate: !!rv.autoRotate,
  };
}

/** 程序化设置条件；调用方负责严格校验。这里只同步原有控件与判定。 */
function setReactionConditions(next = {}) {
  ensureReact();
  if (!current) throw new Error('尚未选择反应');
  if (next.temperatureC !== undefined) {
    cond.temp = next.temperatureC;
    const slider = $('#c-temp');
    if (slider) slider.value = String(next.temperatureC);
    const value = $('#c-tempv');
    if (value) value.textContent = `${cond.temp} ℃`;
    rv.setTemp(cond.temp);
  }
  if (next.catalyst !== undefined) {
    cond.cat = !!next.catalyst;
    const select = $('#c-cat');
    if (select) select.value = cond.cat ? 'yes' : '';
  }
  if (next.reactantStates !== undefined) {
    cond.states = {};
    for (const id of current.react) {
      cond.states[id] = next.reactantStates[id]
        || (SUBSTANCES[id] && SUBSTANCES[id].state) || 'solid';
    }
    renderStatePickers();
  }
  checkCond();
  return reactionState();
}

function selectReactionById(id) {
  const reaction = REACTIONS.find((item) => item.id === id);
  if (!reaction) {
    const error = new Error(`未收录反应：${id}`);
    error.code = 'UNSUPPORTED_REACTION_ROUTE';
    throw error;
  }
  ensureReact();
  if (current?.id !== id) selectReaction(reaction);
  return reactionState();
}

function reactionControl(command) {
  ensureReact();
  if (!current) throw new Error('尚未选择反应');
  if (command === 'reset') {
    rv.reset();
    $('#r-hint').textContent = '已重置';
  } else if (command === 'pause') {
    rv.pause();
  } else if (command === 'play') {
    if (!condOk) {
      const error = new Error('当前温度、催化剂或物态不满足该路线条件');
      error.code = 'REACTION_CONDITIONS_NOT_SATISFIED';
      error.details = reactionState();
      throw error;
    }
    if (!rv.atomObjs || rv.stage === 'unsupported') {
      const error = new Error('该路线缺少可渲染结构');
      error.code = 'UNSUPPORTED_REACTION_ROUTE';
      throw error;
    }
    if (rv.t >= 1) rv.reset();
    rv.play();
  } else if (command === 'step') {
    if (!condOk) {
      const error = new Error('条件不足，不能推进反应');
      error.code = 'REACTION_CONDITIONS_NOT_SATISFIED';
      throw error;
    }
    const thresholds = [0.02, 0.3, 0.55, 0.85, 1];
    const next = thresholds.find((value) => value > rv.t + 1e-4) ?? 0;
    rv.pause();
    rv.t = next;
    rv.stage = rv.stageOf(next);
    rv._apply(next);
    onReactFrame();
  } else if (command === 'required') {
    applyRequiredCond();
  } else if (command === 'mode') {
    // mode 的合法性由能力 schema 校验；保留与手动按钮一致的提示。
    const mode = arguments[1];
    rv.setMode(mode);
    document.querySelectorAll('#r-mode button').forEach((button) => {
      button.classList.toggle('on', button.dataset.mode === mode);
    });
  } else if (command === 'speed') {
    rv.setSpeed(arguments[1]);
    const input = $('#r-speed');
    if (input) input.value = String(arguments[1]);
  } else if (command === 'autoRotate') {
    rv.setAutoRotate(!!arguments[1]);
    const input = $('#r-rot');
    if (input) input.checked = !!arguments[1];
  }
  return reactionState();
}

window.__moleculeReaction = {
  getState: reactionState,
  select: selectReactionById,
  setConditions: setReactionConditions,
  control: reactionControl,
  catalog: () => REACTIONS.map((route) => ({
    id: route.id,
    plain: route.plain,
    reactants: [...route.react],
    products: [...route.prod],
    condition: route.cond,
    requiredStates: route.state || {},
    micro: [...(route.micro || [])],
  })),
};

/* ------------------------------------------------------------ 每帧 */
const STAGE_TXT = {
  idle: '准备就绪',
  approach: '反应物分子靠近',
  break: '旧键断裂',
  form: '新键形成',
  product: '产物稳定',
};
const STAGE_RANGE = { approach: [0.02, 0.30], break: [0.30, 0.55], form: [0.55, 0.85], product: [0.85, 1] };

let lastStage = '';
function onReactFrame() {
  if (!current) return;
  const st = rv.stage;
  if (st !== lastStage) {
    lastStage = st;
    $('#r-hint').textContent = STAGE_TXT[st] || '';
    // 高亮当前微观步骤
    const steps = document.querySelectorAll('#r-micro .step');
    const order = ['approach', 'break', 'form', 'product'];
    const idx = order.indexOf(st);
    steps.forEach((el, i) => {
      el.classList.toggle('on', i === idx);
      el.style.opacity = i <= idx ? 1 : 0.45;
    });
    // 完成时解锁
    if (st === 'product' && !unlocked.has(current.id)) {
      unlocked.add(current.id);
      saveUnlocked(unlocked);
      refreshProgress();
      renderUnlockedList();
      if (net) net.setUnlocked(unlocked);
      // 列表标记
      const item = document.querySelector(`#react-pick .rp-item[data-rid="${current.id}"]`);
      if (item) item.querySelector('.rp-meta').textContent = REACTION_TYPES[current.type].name + ' · 已解锁';
      $('#r-hint').textContent = '反应完成，已解锁！到「反应网络」查看';
    }
  }
}

/* ------------------------------------------------------------ 挂载 */
// 模块加载时就把 hash 存下来：initReact 默认选中第一条会把 location.hash 覆盖成它，
// 等 main.js 再去读 location.hash 就已经晚了。
const BOOT_HASH = location.hash;
window.__bootHash = BOOT_HASH;

window.__netInit = initNet;
window.__reactInit = initReact;
window.__openReaction = openReaction;
window.__openFromHash = openFromHash;
window.__netRender = (dt) => { if (net) net.render(dt); };
window.__reactRender = (dt) => { if (rv) { rv.render(dt); onReactFrame(); } };
window.__stats = () => stats(REACTIONS);
window.__reactions = REACTIONS;   // 调试 / 探针用：按 id 查反应
