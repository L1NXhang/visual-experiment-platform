// 入口：把场景、时间轴、比例、档案卡接起来
// ---------------------------------------------------------------------------

import './style.css';
import { SolarScene } from './render/solarScene.js';
import { renderCard } from './ui/panels.js';
import { createModelShell } from './ui/models.js';
import { julianDate } from './physics/kepler.js';
import * as binaryOrbit from './physics/binaryOrbit.js';

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const labels = $('#labels');
const card = $('#card');
const btnPlay = $('#btn-play');
const dateInput = $('#date');
const speedSel = $('#speed');
const btnToday = $('#btn-today');
const scaleInput = $('#scale');
const scaleRead = $('#scale-read');
const dateline = $('#dateline');

const jdToDateStr = (jd) => new Date((jd - 2440587.5) * 86400000).toISOString().slice(0, 10);
const dateStrToJd = (s) => julianDate(new Date(`${s}T00:00:00Z`));

const scene = new SolarScene({
  stage,
  labels,
  onSelect: () => {
    renderCard(card, scene.getLive(scene.selectedId));
    updateScaleRead();
  },
});

function updateScaleRead() {
  const info = scene.getLive(scene.selectedId);
  const s = scene.scale;
  const mode = s === 0 ? '压缩比例（示意）' : s === 1 ? '真实比例' : `混合 ${Math.round(s * 100)}%`;
  const f = (v, d) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  scaleRead.textContent = `${mode} · 距离 ×${f(info.distFactor, 3)} · 半径 ×${f(info.radiusFactor, 1)}`;
}

function setPlaying(v) {
  scene.setPlaying(v);
  btnPlay.textContent = v ? '❚❚' : '▶';
  btnPlay.setAttribute('aria-label', v ? '暂停时间' : '继续时间');
}

btnPlay.addEventListener('click', () => setPlaying(!scene.playing));
speedSel.addEventListener('change', () => scene.setSpeed(parseFloat(speedSel.value)));
dateInput.addEventListener('change', () => {
  if (dateInput.value) scene.setDate(dateStrToJd(dateInput.value), true);
});
btnToday.addEventListener('click', () => scene.setDate(julianDate(new Date()), true));
scaleInput.addEventListener('input', () => {
  scene.setScale(Number(scaleInput.value) / 100);
  updateScaleRead();
});

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON') return;
  if (shell.isOpen()) return;
  if (e.code === 'Space') {
    e.preventDefault();
    setPlaying(!scene.playing);
  }
});

// ---------------------------------------------------------------- 模型模式
const modelsRoot = $('#models');
const btnSolar = $('#mode-solar');
const btnModels = $('#mode-models');
const shell = createModelShell({ root: modelsRoot, onNavigate: navigate });

function showModels(id = 'M1') {
  const ok = shell.open(id);
  if (!ok) return false;
  scene.setSuspended(true);
  btnModels.classList.add('on');
  btnSolar.classList.remove('on');
  btnModels.setAttribute('aria-selected', 'true');
  btnSolar.setAttribute('aria-selected', 'false');
  return true;
}

function showSolar() {
  shell.close();
  scene.setSuspended(false);
  btnSolar.classList.add('on');
  btnModels.classList.remove('on');
  btnSolar.setAttribute('aria-selected', 'true');
  btnModels.setAttribute('aria-selected', 'false');
}

function route() {
  const hash = location.hash;
  // 模型编号不写死范围：#M数字 一律交给 shell，由 MODELS 查找（未知编号回落到 M1）
  const m = /^#M(\d+)$/.exec(hash);
  if (hash === '#models' || m) {
    const wanted = hash === '#models' ? 'M1' : `M${m[1]}`;
    // 未知编号（如 #M99）回落到 M1，并修正地址栏，避免停在无效路由
    if (!showModels(wanted)) location.hash = '#M1';
  } else showSolar();
}

function navigate(id) {
  const next = '#' + id;
  if (location.hash !== next) location.hash = next;
}

btnSolar.addEventListener('click', () => navigate('solar'));
btnModels.addEventListener('click', () => { if (!shell.isOpen()) navigate('models'); });
window.addEventListener('hashchange', route);
route();

// 每 200ms 刷新一次界面读数（日期、儒略日、档案卡实时量）
setInterval(() => {
  if (shell.isOpen()) return;
  if (document.activeElement !== dateInput) dateInput.value = jdToDateStr(scene.jd);
  dateline.textContent = `JD ${scene.jd.toFixed(2)}`;
  renderCard(card, scene.getLive(scene.selectedId));
}, 200);

scene.select('earth', false);
scene.start();

// 供探针、同源实验桥与调试使用
window.__astro = {
  scene, jdToDateStr, dateStrToJd, shell, showModels, showSolar,
  binaryOrbit,
};

// M1–M9 each get an exact-variant runtime; manual exploration remains usable
// even if the optional bridge cannot initialize.
import('./lab/adapter.js').then(({ installSolarLabAdapters }) => {
  installSolarLabAdapters();
}).catch((error) => {
  console.warn('VEP solar-system lab adapters unavailable', error);
});
