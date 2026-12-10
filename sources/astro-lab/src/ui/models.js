// 模型模式外壳：左侧导航 + 场景画布 + 公式卡 / 实时读数 / 自测题
// ---------------------------------------------------------------------------
// 验收口径（PLAN.md §4）：每个模型页必须同时具备「场景 / 公式卡 / 实时读数 / 自测题」
// 四块，缺一不算完成。这里统一把这四块的骨架搭好，模型只提供数据与 draw()。

import { MODELS } from '../models/index.js';
import { setupCanvas, paintSpace } from '../models/kit.js';
import {
  initialModelState, applyModelParams, resetModelState, readModelParams,
} from '../lab/state.js';

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function createModelShell({ root, onNavigate }) {
  let cur = null;
  let s = null;
  let raf = 0;
  let t0 = 0;
  let lastFrame = 0;
  let animTime = 0;
  let lastRead = 0;
  let bg = null, bgW = 0, bgH = 0, bgDpr = 0;
  let answer = null; // 自测题已选的选项下标
  let canvas = null;
  let readSig = '';  // 读数签名：内容没变就不重建 DOM

  root.innerHTML = `
    <nav id="mnav" aria-label="模型导航">
      <div class="mnav-cap">模型导航</div>
      <button class="mnav-item" data-go="solar"><span class="mnav-no">00</span><span class="mnav-t">太阳系全景</span></button>
      ${MODELS.map((m) => `
        <button class="mnav-item" data-go="${m.id}">
          <span class="mnav-no">${m.id}</span><span class="mnav-t">${m.name}</span>
        </button>`).join('')}
    </nav>

    <div id="mstage">
      <header id="mhead">
        <div class="mhead-en"></div>
        <h2 class="mhead-name"></h2>
        <p class="mhead-lede"></p>
      </header>
      <div id="mcanvas-wrap"><canvas id="mcanvas" aria-label="模型场景"></canvas></div>
      <div id="mcontrols"></div>
    </div>

    <aside id="mpanel">
      <section id="mformula" class="mcard"></section>
      <section id="mread" class="mcard"></section>
      <section id="mquiz" class="mcard"></section>
    </aside>

    <!-- 窄屏（≤900px）用底部抽屉查看公式/读数/题目；桌面端隐藏 -->
    <div id="mmobile" hidden>
      <div id="mmobile-bar">
        <button type="button" data-mtab="mformula">公式</button>
        <button type="button" data-mtab="mread">读数</button>
        <button type="button" data-mtab="mquiz">自测</button>
      </div>
      <div id="mmobile-body"></div>
    </div>`;

  canvas = root.querySelector('#mcanvas');
  const elHead = root.querySelector('#mhead');
  const elCtl = root.querySelector('#mcontrols');
  const elFormula = root.querySelector('#mformula');
  const elRead = root.querySelector('#mread');
  const elQuiz = root.querySelector('#mquiz');
  const elPanel = root.querySelector('#mpanel');
  const elMobile = root.querySelector('#mmobile');
  const elMobileBody = root.querySelector('#mmobile-body');
  let mobileTab = 'mformula';

  // 桌面端三张卡留在右侧栏；窄屏把当前卡移入底部抽屉（同一 DOM 节点，事件不丢）
  function syncMobileCards() {
    if (!elMobile) return;
    const narrow = window.matchMedia('(max-width: 900px)').matches;
    const card = document.getElementById(mobileTab);
    if (narrow) {
      elMobile.hidden = false;
      if (card && card.parentElement !== elMobileBody) elMobileBody.appendChild(card);
    } else {
      elMobile.hidden = true;
      for (const id of ['mformula', 'mread', 'mquiz']) {
        const c = document.getElementById(id);
        if (c && c.parentElement !== elPanel) elPanel.appendChild(c);
      }
    }
    elMobile.querySelectorAll('[data-mtab]').forEach((b) => {
      b.classList.toggle('on', b.dataset.mtab === mobileTab);
      b.setAttribute('aria-selected', b.dataset.mtab === mobileTab ? 'true' : 'false');
    });
  }

  elMobile.querySelector('#mmobile-bar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mtab]');
    if (!b) return;
    mobileTab = b.dataset.mtab;
    syncMobileCards();
  });
  window.addEventListener('resize', syncMobileCards);

  // 模型给外壳的回调：改参数、刷按钮、重画
  const api = {
    get state() { return s; },
    get current() { return cur; },
    set(id, v) { s[id] = v; syncControl(id); lastRead = 0; },
    refreshReadouts() { lastRead = 0; readSig = ''; renderReadouts(true); },
    refresh() { renderButtons(); },
    // 构型切换等场景：公式卡 / 题目可能随状态变化，强制重渲染
    update() { renderFormula(); renderQuiz(); readSig = ''; lastRead = 0; },
    redraw() { readSig = ''; lastRead = 0; },
    reset() {
      s = resetModelState(cur, s, api);
      animTime = 0;
      lastFrame = performance.now();
      syncAllControls();
      renderButtons();
      api.update();
    },
  };

  function initState(model) {
    return initialModelState(model);
  }

  function syncAllControls() {
    for (const c of cur.controls || []) syncControl(c.id);
  }

  function fmtVal(c, v) {
    return c.fmt ? c.fmt(v) : `${v}${c.unit ? ' ' + c.unit : ''}`;
  }

  // ---------- 导航 ----------
  root.querySelector('#mnav').addEventListener('click', (e) => {
    const b = e.target.closest('.mnav-item');
    if (!b) return;
    const go = b.dataset.go;
    onNavigate(go);
  });

  function markNav(id) {
    root.querySelectorAll('.mnav-item').forEach((b) => {
      b.classList.toggle('on', b.dataset.go === id);
    });
  }

  // ---------- 打开 / 关闭 ----------
  function open(id) {
    const model = MODELS.find((m) => m.id === id);
    if (!model) return false;
    if (cur === model) return true;
    cur = model;
    s = initState(model);
    // Keep the controller's API getter pointed at the newly selected state.
    answer = null;
    readSig = '';
    if (model.init) model.init(s, api);

    root.hidden = false;
    document.body.classList.add('models-on');
    markNav(id);
    elHead.querySelector('.mhead-en').textContent = `${model.id} · ${model.en}`;
    elHead.querySelector('.mhead-name').textContent = model.name;
    elHead.querySelector('.mhead-lede').textContent = model.lede;

    renderControls();
    renderFormula();
    renderQuiz();
    renderReadouts(true);
    syncMobileCards();

    cancelAnimationFrame(raf);
    t0 = performance.now();
    lastFrame = t0;
    animTime = 0;
    lastRead = 0;
    raf = requestAnimationFrame(tick);
    return true;
  }

  function close() {
    if (!cur) return;
    cancelAnimationFrame(raf);
    cur = null;
    root.hidden = true;
    document.body.classList.remove('models-on');
  }

  // ---------- 控件 ----------
  function renderControls() {
    const rows = (cur.controls || []).map((c) => `
      <label class="mctl">
        <span class="mctl-k">${esc(c.label)}</span>
        <input type="range" data-id="${c.id}" min="${c.min}" max="${c.max}" step="${c.step}" value="${s[c.id]}">
        <output data-out="${c.id}">${fmtVal(c, s[c.id])}</output>
      </label>`).join('');
    elCtl.innerHTML = `
      <button type="button" id="mctl-toggle" aria-expanded="true">参数与操作 <span>▾</span></button>
      <div id="mctl-body"><div class="mctl-grid">${rows}</div><div class="mbtn-row"></div></div>`;
    renderButtons();

    // 窄屏默认折叠参数区，把空间留给画布；桌面端不显示这个开关
    const ctlToggle = elCtl.querySelector('#mctl-toggle');
    ctlToggle.addEventListener('click', () => {
      const collapsed = elCtl.classList.toggle('collapsed');
      ctlToggle.setAttribute('aria-expanded', String(!collapsed));
    });
    const applyNarrow = () => {
      if (window.matchMedia('(max-width: 900px)').matches) {
        elCtl.classList.add('collapsed');
        ctlToggle.setAttribute('aria-expanded', 'false');
      } else {
        elCtl.classList.remove('collapsed');
        ctlToggle.setAttribute('aria-expanded', 'true');
      }
    };
    applyNarrow();

    elCtl.querySelectorAll('input[type=range]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const id = inp.dataset.id;
        s[id] = Number(inp.value);
        const c = (cur.controls || []).find((x) => x.id === id);
        const out = elCtl.querySelector(`[data-out="${id}"]`);
        if (out && c) out.textContent = fmtVal(c, s[id]);
        if (cur.onParam) cur.onParam(id, s, api);
        lastRead = 0;
      });
    });
  }

  function renderButtons() {
    const row = elCtl.querySelector('.mbtn-row');
    if (!row) return;
    const list = typeof cur.buttons === 'function' ? cur.buttons(s) : (cur.buttons || []);
    row.innerHTML = list.map((b) => `
      <button class="mbtn${b.primary ? ' primary' : ''}" data-btn="${b.id}"${b.disabled ? ' disabled' : ''}>${esc(b.label)}</button>
    `).join('');
    row.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (cur.onButton) cur.onButton(btn.dataset.btn, s, api);
        renderButtons();
        lastRead = 0;
      });
    });
  }

  function syncControl(id) {
    const c = (cur.controls || []).find((x) => x.id === id);
    const inp = elCtl.querySelector(`input[data-id="${id}"]`);
    const out = elCtl.querySelector(`[data-out="${id}"]`);
    if (inp) inp.value = s[id];
    if (out && c) out.textContent = fmtVal(c, s[id]);
  }

  // ---------- 公式卡 ----------
  function renderFormula() {
    const rows = (typeof cur.formula === 'function' ? cur.formula(s) : (cur.formula || [])).map((f) => `
      <div class="mf-row">
        <div class="mf-k">${esc(f.k)}</div>
        <div class="mf-v">${f.v}</div>
        ${f.note ? `<div class="mf-note">${esc(f.note)}</div>` : ''}
      </div>`).join('');
    elFormula.innerHTML = `<h3 class="mcard-t">公式卡</h3>${rows}`;
  }

  // ---------- 实时读数 ----------
  function renderReadouts(force) {
    if (!cur) return;
    const rows = cur.readouts ? cur.readouts(s) : [];
    // 数值没有任何变化时跳过 DOM 重建：模型静止后每帧仍会走到这里
    const sig = rows.map((r) => `${r.k}=${r.v}`).join('|');
    if (!force && sig === readSig) return;
    readSig = sig;
    elRead.innerHTML = `<h3 class="mcard-t">实时读数</h3>${rows.map((r) => `
      <div class="mr-row${r.hi ? ' hi' : ''}">
        <span class="mr-k">${r.k}</span>
        <span class="mr-v">${r.v}</span>
      </div>`).join('')}`;
    if (force) lastRead = performance.now();
  }

  // ---------- 自测题 ----------
  function renderQuiz() {
    const q = typeof cur.quiz === 'function' ? cur.quiz(s) : cur.quiz;
    if (!q) { elQuiz.innerHTML = ''; return; }
    elQuiz.innerHTML = `
      <h3 class="mcard-t">自测题</h3>
      <p class="mq-q">${esc(q.q)}</p>
      <div class="mq-opts">
        ${q.options.map((o, i) => `<button class="mq-opt" data-i="${i}">${esc(o.t)}</button>`).join('')}
      </div>
      <p class="mq-explain" hidden></p>`;
    elQuiz.querySelectorAll('.mq-opt').forEach((b) => {
      b.addEventListener('click', () => {
        const i = Number(b.dataset.i);
        answer = i;
        const ok = !!q.options[i].ok;
        elQuiz.querySelectorAll('.mq-opt').forEach((x) => {
          const j = Number(x.dataset.i);
          x.classList.toggle('right', !!q.options[j].ok && (j === i || answer !== null));
          x.classList.toggle('wrong', j === i && !ok);
        });
        const ex = elQuiz.querySelector('.mq-explain');
        ex.hidden = false;
        ex.className = `mq-explain ${ok ? 'ok' : 'no'}`;
        ex.innerHTML = `<b>${ok ? '答对了' : '再想想'}</b>${esc(q.explain)}`;
      });
    });
  }

  // ---------- 帧循环 ----------
  function tick(now) {
    if (!cur) return;
    try {
      const { ctx, w, h, dpr } = setupCanvas(canvas);
      if (!bg || bgW !== w || bgH !== h || bgDpr !== dpr) {
        bg = document.createElement('canvas');
        bg.width = Math.round(w * dpr);
        bg.height = Math.round(h * dpr);
        const b = bg.getContext('2d');
        b.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintSpace(b, w, h);
        bgW = w; bgH = h; bgDpr = dpr;
      }
      ctx.drawImage(bg, 0, 0, w, h);
      // Model clocks exclude paused intervals. The timestamp is clamped both
      // ways because rAF can be slightly earlier than performance.now().
      const frameDt = Math.max(0, Math.min(0.1, (now - lastFrame) / 1000));
      lastFrame = now;
      if (!s._paused && !s.paused) animTime += frameDt;
      cur.draw(ctx, w, h, s, animTime, api);
      if (now - lastRead > 110) { renderReadouts(true); }
    } catch (err) {
      // 单帧出错不能让整个界面停摆：只报一次，然后继续出帧
      if (!tick.reported) { tick.reported = true; console.error('[models] 帧循环异常：', err); }
    }
    raf = requestAnimationFrame(tick);
  }

  // Formal same-origin state API used by the versioned lab adapter. It never
  // accepts selectors, code or arbitrary property paths.
  function getState() {
    if (!cur || !s) return null;
    return {
      variantId: cur.id,
      params: readModelParams(cur, s),
      paused: Boolean(s._paused || s.paused),
      phase: s._phase ?? s.config ?? null,
      atApoapsis: Boolean(s._atApo),
      canBurn1: cur.id === 'M4' && s._phase === 'c1',
      canBurn2: cur.id === 'M4' && s._phase === 'tr' && Boolean(s._atApo),
      chaosTimeYears: cur.id === 'M9' && s.config === 'chaos' && s._ch ? s._ch.t : null,
    };
  }

  function setParams(params) {
    if (!cur || !s) throw new Error('MODEL_NOT_READY');
    applyModelParams(cur, s, params, api);
    syncAllControls();
    renderButtons();
    api.update();
    return getState();
  }

  function reset() {
    if (!cur || !s) throw new Error('MODEL_NOT_READY');
    api.reset();
    return getState();
  }

  function setPaused(paused) {
    if (!cur || !s) throw new Error('MODEL_NOT_READY');
    s._paused = paused;
    if (cur.id === 'M9') s.paused = paused;
    renderButtons();
    return getState();
  }

  function press(id) {
    if (!cur || !s || typeof cur.onButton !== 'function') throw new Error('ACTION_NOT_ALLOWED');
    const button = (typeof cur.buttons === 'function' ? cur.buttons(s) : cur.buttons || [])
      .find((item) => item.id === id);
    if (!button) throw new Error('ACTION_NOT_ALLOWED');
    if (button.disabled) throw new Error('ACTION_NOT_AVAILABLE');
    cur.onButton(id, s, api);
    syncAllControls();
    renderButtons();
    api.update();
    return getState();
  }

  return {
    open, close, isOpen: () => !!cur, current: () => cur,
    getState, setParams, reset, pause: () => setPaused(true), resume: () => setPaused(false), press,
    // Read-only input for deterministic snapshots; callers must not mutate it.
    getPhysicsState: () => s,
  };
}
