/**
 * explore.js — 自由探索页：选两种元素，判定能否反应
 */
import { ELEMENTS, BY_SYM, BY_Z, CATEGORY } from './elements.js';
import { INORGANIC_REACTIONS as REACTIONS, REACTION_TYPES, SUBSTANCES, elementsOf } from './reactions.js';
import { predictPair, guessFormula, elementCoverage } from './predict.js';
import { renderPeriodicTable, renderLegend, legendSvg } from './ui.js';
import { ExploreView } from './exploreView.js';
import { geomOf } from './reactView.js';
import { COVALENT_R } from './chemdata.js';

const $ = (s) => document.querySelector(s);

const STATE_ZH = { gas: '气态', liquid: '液态', solid: '固态', aq: '溶液' };
const BOND_ZH = {
  ionic: '离子键',
  polar: '极性共价键',
  covalent: '非极性共价键',
};

let picked = [];          // 元素符号数组，最多 2 个
let ready = false;
let view = null;
let catalogStructure = null; // 正式 API 的目录结构查看；与元素组合预测互斥
const cov = elementCoverage();

/** 周期表上可高亮「库里有反应」的元素 */
function coveredZs() {
  return ELEMENTS.filter((e) => cov[e.sym] && cov[e.sym].asReact > 0).map((e) => e.Z);
}

function init() {
  if (ready) return;
  ready = true;
  renderLegend($('#ex-legend'));
  view = new ExploreView($('#ex-canvas'));
  window.__exView = view;
  for (const id of ['explore-left', 'explore-right']) {
    document.getElementById(id)?.closest('.lab-drawer')
      ?.addEventListener('drawerchange', () => view._rebuild());
  }
  drawTable();
  drawChosen();
  drawVerdict();
  syncLayout();

  // 快捷示例：给新用户几个能立刻看到判定的组合
  document.querySelectorAll('#ex-onboard .ex-quick button').forEach((b) => {
    b.addEventListener('click', () => {
      picked = b.dataset.pair.split(',');
      drawTable();
      drawChosen();
      drawVerdict();
      syncLayout();
    });
  });
}

/** 空态只保留舞台引导和快捷示例；周期表统一在左侧检查器里 */
function syncLayout() {
  const on = $('#ex-onboard'), main = $('#ex-main'), cv = $('#ex-canvas');
  const has = Boolean(catalogStructure) || picked.length >= 2;
  if (on) on.hidden = has;
  if (main) main.hidden = !has;
  if (cv) cv.hidden = !has;
  if (has) {
    window.dispatchEvent(new Event('resize'));
    // 结果出现后展开左侧判定面板；桌面端抽屉默认由 initDrawers 管理，
    // 这里不强制改动，避免遮挡舞台。
  }
}

function drawTable() {
  const opts = {
    onPick: toggle,
    picked: picked.map((s) => BY_SYM[s].Z),
    highlight: coveredZs(),
  };
  // 只渲染左侧检查器里的一份周期表
  renderPeriodicTable($('#ex-pick'), opts);
}

function toggle(el) {
  clearCatalogStructure();
  const i = picked.indexOf(el.sym);
  if (i >= 0) picked.splice(i, 1);
  else if (picked.length >= 2) picked = [picked[1], el.sym];
  else picked.push(el.sym);
  drawTable();
  drawChosen();
  drawVerdict();
  syncLayout();
}

/* ------------------------------------------------------------ 已选 */
function drawChosen() {
  const box = $('#ex-chosen');
  if (!picked.length) {
    box.innerHTML = '<p class="dim small">还没有选择元素。</p>';
    return;
  }
  box.innerHTML = picked.map((s, i) => {
    const e = BY_SYM[s];
    const cat = CATEGORY[e.cat];
    const n = cov[s] ? cov[s].asReact : 0;
    return `
      <div class="ex-chip" data-sym="${s}">
        <div class="esym" style="background:${cat.bg};border-color:${cat.color};color:${cat.color}">${e.sym}</div>
        <div class="ex-chip-body">
          <div class="ename">${e.zh} <span class="dim">${e.en}</span></div>
          <div class="ecat" style="color:${cat.color}">${cat.name} · 参与 ${n} 个反应</div>
        </div>
        <button class="ex-x" data-sym="${s}" title="移除">×</button>
      </div>`;
  }).join('') + (picked.length === 1
    ? '<p class="dim small">再选一个元素即可判定。</p>'
    : '');

  box.querySelectorAll('.ex-x').forEach((b) => {
    b.addEventListener('click', () => toggle(BY_SYM[b.dataset.sym]));
  });
}

/* ------------------------------------------------------------ 判定 */
function drawVerdict() {
  if (catalogStructure) return drawCatalogStructure();
  const v = $('#ex-verdict');
  const list = $('#ex-list');
  const cmp = $('#ex-compare');
  const why = $('#ex-why');

  if (picked.length < 2) {
    v.innerHTML = '';
    list.innerHTML = '';
    cmp.innerHTML = '<p class="dim small">选择两种元素后显示对比</p>';
    why.innerHTML = '<p class="dim small">选择两种元素后显示判定依据</p>';
    if (view) view.setMolecules([]);
    return;
  }

  const [a, b] = picked;
  const A = BY_SYM[a], B = BY_SYM[b];
  const r = predictPair(a, b);

  /* --- 判定横幅 --- */
  const cls = { yes: 'ok', no: 'no', unknown: 'unk' }[r.verdict];
  const tag = { yes: '可以反应', no: '不能反应', unknown: '未知' }[r.verdict];
  v.innerHTML = `
    <div class="ex-verdict ${cls}">
      <div class="ex-tag">${tag}</div>
      <div class="ex-title">${r.title}</div>
      <div class="ex-reason">${r.reason}</div>
      ${r.hint ? `<div class="ex-hint">${r.hint}</div>` : ''}
    </div>`;

  /* --- 反应列表 --- */
  const rxCard = (x) => {
    const T = REACTION_TYPES[x.type];
    const st = x.react.map((id) => `${id}<i>${STATE_ZH[x.state[id]] || ''}</i>`).join(' + ');
    return `
      <div class="ex-rx" data-rid="${x.id}">
        <div class="ex-rx-eq">${x.eq}</div>
        <div class="ex-rx-meta">
          ${legendSvg(T)}
          <span style="color:${T.color}">${T.name}</span>
          <span class="dim">${st}</span>
          <span class="dim">${x.cond.need}</span>
        </div>
        <div class="ex-rx-phen">${x.phen}</div>
      </div>`;
  };

  let html = '';
  if (r.reactions.length) {
    html += `<h3>单质直接反应（${r.reactions.length}）</h3>` + r.reactions.map(rxCard).join('');
  }
  if (r.cross && r.cross.length) {
    html += `<h3 style="margin-top:18px">含这两种元素的反应体系（${r.cross.length}）</h3>`
      + r.cross.map(rxCard).join('');
  }

  if (html) {
    list.innerHTML = html;
    list.querySelectorAll('.ex-rx').forEach((el) => {
      el.addEventListener('click', () => {
        const rx = REACTIONS.find((x) => x.id === el.dataset.rid);
        if (rx && window.__openReaction) window.__openReaction(rx);
      });
    });
  } else {
    const g = r.guess;
    list.innerHTML = g
      ? `<h3>推测产物</h3>
         <div class="ex-guess">
           <div class="ex-guess-f">${g.formula}</div>
           <div class="ex-guess-d">${g.posSym} <b>+${g.vP}</b>，${g.negSym} <b>${g.vN}</b> → 下标 ${g.nP} : ${g.nN}${r.bond ? ' · 预期成键：' + BOND_ZH[r.bond] : ''}</div>
           <p class="dim small">这是按常见化合价用交叉法推出的最简化学式，仅供参考。真实产物可能因条件不同而不同。</p>
         </div>`
      : '';
  }

  /* --- 三维视图：显示这两种元素能形成的分子 --- */
  if (view) {
    const mols = [];
    const seen = new Set();
    // 只收「化学式恰好由这两种元素组成」的产物。
    // cross 是「含这两种元素的反应体系」，产物里可能带第三种元素
    // （如 Fe + CuSO4 → FeSO4 + Cu 的 FeSO4 含 S 和 O），直接全收会显示一堆无关分子。
    const pairSet = new Set([a, b]);
    const onlyPair = (id) => {
      const els = elementsOf(id);
      return els.length > 0 && els.every((e) => pairSet.has(e));
    };
    const push = (id, guess = false) => {
      if (seen.has(id) || !onlyPair(id)) return;
      const g = geomOf(id);
      if (!g) return;
      seen.add(id);
      mols.push({ g, id, guess });
    };
    // 优先：库里的单质直接反应产物（真实结构）
    for (const x of r.reactions) for (const id of x.prod) push(id, false);
    // 其次：含这两种元素的反应体系里的产物（仍只取二元产物）
    if (!mols.length && r.cross) for (const x of r.cross) for (const id of x.prod) push(id, false);
    // 都没有：按化合价推测的产物（标注为推测）
    if (!mols.length && r.guess) {
      const g = guessGeometry(r.guess, a, b);
      if (g) mols.push({ g, id: 'guess', guess: true });
    }
    // 还不行（判定为不能反应）：显示两个单质。
    // 单质只含一种元素，onlyPair 会拒掉，这里单独放行。
    if (!mols.length) {
      for (const s of [a, b]) {
        const id = /^(H2|O2|N2|Cl2|Br2|I2|P4|S8)$/.test(s) ? s : s;
        if (seen.has(id)) continue;
        const g = geomOf(id);
        if (!g) continue;
        seen.add(id);
        mols.push({ g, id, guess: false });
      }
    }
    view.setMolecules(mols);
    window.__exMols = mols.map((m) => ({ id: m.id, guess: m.guess, atoms: m.g.atoms.length }));

    // 离子化合物没有独立分子，模型画的是晶胞片段——不说清楚会误导
    const ionicNote = $('#ex-ionic-note');
    if (ionicNote) {
      const hasIonic = mols.some((m) => !m.guess && r.bond === 'ionic' && m.id !== 'guess');
      ionicNote.hidden = !hasIonic;
      if (hasIonic) {
        ionicNote.textContent = '注：离子化合物（如 NaCl）没有独立分子，这里显示的是晶格中的一个片段，'
          + '连线只表示「哪个阳离子挨着哪个阴离子」，不是共价键。';
      }
    }
  }

  /* --- 元素对比 --- */
  const row = (label, fa, fb) => `
    <div class="ex-row">
      <div class="ex-a">${fa}</div>
      <div class="ex-l">${label}</div>
      <div class="ex-b">${fb}</div>
    </div>`;
  const fmtV = (v) => (v || []).map((x) => (x > 0 ? '+' + x : x)).join(' ') || '—';
  cmp.innerHTML = `
    <div class="ex-row head">
      <div class="ex-a"><b>${A.sym}</b> ${A.zh}</div>
      <div class="ex-l"></div>
      <div class="ex-b"><b>${B.sym}</b> ${B.zh}</div>
    </div>
    ${row('类别', CATEGORY[A.cat].name, CATEGORY[B.cat].name)}
    ${row('原子序数', A.Z, B.Z)}
    ${row('电子排布', `<span class="mono">${A.configShort}</span>`, `<span class="mono">${B.configShort}</span>`)}
    ${row('价电子数', A.valenceElectrons, B.valenceElectrons)}
    ${row('常见化合价', fmtV(A.valences), fmtV(B.valences))}
    ${row('电负性', A.eneg ?? '—', B.eneg ?? '—')}
    ${row('原子半径', (A.radius ?? '—') + ' pm', (B.radius ?? '—') + ' pm')}
    ${row('单质物态', STATE_ZH[A.state] || A.state, STATE_ZH[B.state] || B.state)}
    ${row('库中反应', cov[a] ? cov[a].asReact : 0, cov[b] ? cov[b].asReact : 0)}`;

  /* --- 判定依据 --- */
  const dE = Math.abs((A.eneg ?? 0) - (B.eneg ?? 0));
  const rules = [];
  const nDirect = r.reactions.length;
  const nCross = r.cross ? r.cross.length : 0;
  rules.push(`<div class="ex-rule"><b>第一步 · 查反应库</b><br>${
    nDirect ? `找到 ${nDirect} 个以 ${A.sym} 和 ${B.sym} 的单质为反应物的反应。`
    : nCross ? `没有单质直接反应，但找到 ${nCross} 个同时含 ${A.sym} 和 ${B.sym} 的反应体系。`
    : '反应库中没有涉及这两种元素组合的反应。'}</div>`);
  rules.push(`<div class="ex-rule"><b>第二步 · 看元素类别</b><br>${A.zh}是${CATEGORY[A.cat].name}，${B.zh}是${CATEGORY[B.cat].name}。${
    A.cat === 'noble' || B.cat === 'noble' ? '稀有气体价层已满，通常不反应。'
    : (['alkali','alkaline','transition','post','lanthanide','actinide'].includes(A.cat) &&
       ['alkali','alkaline','transition','post','lanthanide','actinide'].includes(B.cat))
      ? '两者都是金属，不发生化学反应。'
      : '属于「金属 + 非金属」或「非金属 + 非金属」，有可能化合。'}</div>`);
  const metalNon = (['alkali','alkaline','transition','post','lanthanide','actinide'].includes(A.cat) && ['nonmetal','halogen'].includes(B.cat))
    || (['nonmetal','halogen'].includes(A.cat) && ['alkali','alkaline','transition','post','lanthanide','actinide'].includes(B.cat));
  const metal = ['alkali','alkaline','transition','post','lanthanide','actinide'].includes(A.cat) ? A : B;
  rules.push(`<div class="ex-rule"><b>第三步 · 看电负性差</b><br>Δχ = |${A.eneg ?? '—'} − ${B.eneg ?? '—'}| = ${
    A.eneg != null && B.eneg != null ? dE.toFixed(2) : '—'}。${
    metalNon
      ? `金属（${metal.zh}）与非金属之间电子会转移，倾向形成离子键（鲍林 1.7 规则只对非金属之间可靠）。`
      : dE >= 1.7 ? '差值较大，倾向形成极性共价键。' : '差值较小，倾向形成非极性共价键。'}</div>`);
  if (r.verdict === 'unknown') {
    rules.push(`<div class="ex-rule"><b>结论</b><br>库中没有收录，但按元素性质判断可能反应，因此标为「未知」而不是「不能反应」。</div>`);
  }
  why.innerHTML = rules.join('');
}

/** 正式 API：只显示目录中已有几何，不参与元素组合预测。 */
function drawCatalogStructure() {
  const document = catalogStructure;
  const g = document.geometry;
  const meta = SUBSTANCES[document.moleculeId];
  const summary = document.atomIndices || document.bondIndices
    ? '已按文档选择原子/键；未选择的目录原子仍保留在原结构中。'
    : '完整目录结构';
  $('#ex-verdict').innerHTML = `<div class="ex-verdict ok"><div class="ex-tag">已支持结构</div>
    <div class="ex-title">${meta ? meta.name : document.moleculeId}</div>
    <div class="ex-reason">${meta ? meta.formula + ' · ' : ''}${document.moleculeId} · ${g.atoms.length} 原子 / ${g.bonds.length} 键</div>
    <div class="ex-hint">${summary} 结构坐标来自页面既有模型；不接受任意化学式或坐标构建。</div></div>`;
  $('#ex-list').innerHTML = '';
  $('#ex-compare').innerHTML = '<p class="dim small">结构测量请通过正式 API 的 run/getMeasurements 读取。</p>';
  $('#ex-why').innerHTML = '<p class="dim small">离子/盐按结构片段解释；混合物与聚合物重复单元不视为独立小分子。</p>';
  if (view) {
    view.singleMolecule = true;
    view.setMolecules([{ g, id: document.moleculeId, guess: false, catalog: true }]);
    view.setMode(document.display?.mode || 'ball');
    view.autoRotate = false;
  }
  window.__exMols = [{ id: document.moleculeId, guess: false, atoms: g.atoms.length, catalog: true }];
  const ionicNote = $('#ex-ionic-note');
  if (ionicNote) {
    ionicNote.hidden = true;
    ionicNote.textContent = '';
  }
}

function showCatalogStructure(document) {
  if (!ready) init();
  catalogStructure = document;
  picked = [];
  drawTable();
  drawChosen();
  $('#ex-onboard').hidden = true;
  $('#ex-main').hidden = false;
  $('#ex-canvas').hidden = false;
  drawVerdict();
  syncLayout();
  window.dispatchEvent(new Event('resize'));
}

function clearCatalogStructure() {
  catalogStructure = null;
  if (view) view.singleMolecule = false;
}

/**
 * 按推测化学式构造分子几何。
 *
 * 只做教学性近似：中心原子取电负性较低的那个，外围原子按 VSEPR 常见构型排布，
 * 键长取共价半径之和。**这是推测结构，不是实测结构**——界面上会标注「推测」。
 *
 * 构型选择只看外围原子数：
 *   2 → 直线形    3 → 平面三角形    4 → 四面体    5 → 三角双锥    6 → 八面体
 * 单键一律按 order 1 处理（推测产物无法确定键级）。
 */
function guessGeometry(guess, A, B) {
  const { posSym, negSym, nP, nN } = guess;
  if (!posSym || !negSym || !nP || !nN) return null;
  const center = posSym;
  const outer = negSym;
  const n = nN;
  const rC = (COVALENT_R[center] ?? BY_SYM[center]?.radius ?? 70) / 100;
  const rO = (COVALENT_R[outer] ?? BY_SYM[outer]?.radius ?? 70) / 100;
  const len = rC + rO;

  // 中心原子周围的方向（单位向量）
  const dirs = [];
  if (n === 1) dirs.push([0, 1, 0]);
  else if (n === 2) dirs.push([1, 0, 0], [-1, 0, 0]);
  else if (n === 3) {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      dirs.push([Math.cos(a), Math.sin(a), 0]);
    }
  } else if (n === 4) {
    const s = 1 / Math.sqrt(3);
    dirs.push([s, s, s], [s, -s, -s], [-s, s, -s], [-s, -s, s]);
  } else if (n === 5) {
    dirs.push([0, 1, 0], [0, -1, 0]);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      dirs.push([Math.cos(a), 0, Math.sin(a)]);
    }
  } else if (n === 6) {
    dirs.push([1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]);
  } else return null;   // 配位数太高的不猜，避免画出离谱结构

  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  for (let i = 0; i < n; i++) {
    atoms.push([outer, dirs[i][0] * len, dirs[i][1] * len, dirs[i][2] * len]);
    bonds.push([0, i + 1, 1]);
  }
  // 推测化学式里正离子数 > 1 时（如 Fe2O3），多出来的中心原子不画——
  // 那已经是晶体结构，不是单个分子，硬画成「分子」是错的。
  if (nP > 1) return null;
  return { atoms, bonds };
}

window.__exploreInit = init;
window.__exploreRender = (dt) => { if (view && (picked.length >= 2 || catalogStructure)) view.render(dt || 0.016); };
window.__catalogStructureView = {
  show: showCatalogStructure,
  clear: clearCatalogStructure,
  get current() { return catalogStructure; },
  get mode() { return view?.mode || null; },
  get autoRotate() { return !!view?.autoRotate; },
  setMode(mode) { if (view) view.setMode(mode); },
  setAutoRotate(on) { if (view) view.autoRotate = !!on; },
};
