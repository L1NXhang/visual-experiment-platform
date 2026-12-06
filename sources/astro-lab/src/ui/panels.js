// 档案卡：把真实数据与"当前时刻的实时量"如实列出
// ---------------------------------------------------------------------------

const AU_KM = 149597870.7;
const EARTH_MASS = 5.9722e24;
const KIND = { star: '恒星', planet: '行星', moon: '卫星', dwarf: '矮行星' };

const num = (v, d = 2) =>
  Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/** 科学计数法 → { m, e }，e 用上标渲染 */
function sci(v, digits = 3) {
  const [m, e] = v.toExponential(digits).split('e');
  return { m: Number(m).toString(), e: Number(e) };
}
const sciHtml = (v, digits = 3) => {
  const { m, e } = sci(v, digits);
  return `${m}×10<sup>${e}</sup>`;
};

const row = (k, v, unit = '', strong = false) =>
  `<div class="row${strong ? ' is-strong' : ''}"><span class="row-k">${k}</span>` +
  `<span class="row-v">${v}${unit ? `<small>${unit}</small>` : ''}</span></div>`;

const sec = (title, body) => `<div class="card-sec"><h3>${title}</h3>${body}</div>`;

function periodText(days) {
  if (days >= 700) return `${num(days, 0)} d ≈ ${num(days / 365.25, 2)} 年`;
  return `${num(days, 1)} d`;
}

function physicsRows(def) {
  const R = def.radius ?? def.radiusMean ?? def.diameterEq / 2;
  const gm = def.gm ?? 6.6743e-11 * def.mass;
  const gPure = gm / (R * R);
  const omega = def.rotationPeriodH ? (2 * Math.PI) / (Math.abs(def.rotationPeriodH) * 3600) : 0;
  const gEff = gPure - omega * omega * R;
  const rows = [
    row('质量', `${sciHtml(def.mass)}<small>kg</small>`, `≈ ${num(def.mass / EARTH_MASS, def.mass / EARTH_MASS < 0.1 ? 4 : 2)} 地球`),
    row('半径', num(R / 1000, 0), 'km'),
    row('平均密度', num(def.density, 0), 'kg/m³'),
    row('表面重力', num(def.gravity, 1), 'm/s²'),
    row('逃逸速度', num(def.escapeVelocity / 1000, 2), 'km/s'),
    row('自转周期', `${num(Math.abs(def.rotationPeriodH), 1)}`, def.rotationPeriodH < 0 ? 'h（逆行）' : 'h'),
    row('自转轴倾角', num(def.obliquity, 1), '°'),
  ];
  if (def.kind !== 'star' && def.kind !== 'moon') rows.push(row('已知卫星', String(def.moons), '颗'));
  if (def.kind === 'star') {
    rows.push(row('有效温度', num(def.teff, 0), 'K'));
    rows.push(row('光度', `${sciHtml(def.luminosity, 3)}<small>W</small>`));
    rows.push(row('光谱型', def.spectralType));
  }
  // 快速自转的行星，NASA 表里的重力是"有效重力"，这里把两项都给出，避免误读
  if (Math.abs(gEff - gPure) / gPure > 0.005) {
    rows.push(row('引力项 GM/R²', num(gPure, 2), 'm/s²'));
  }
  return rows.join('');
}

export function renderCard(root, info) {
  if (!info) return;
  const { def, live } = info;
  const head =
    `<div class="card-head"><span class="card-name">${def.cn}</span><span class="card-en">${def.en}</span></div>` +
    `<span class="card-tag">${KIND[def.kind] || ''}</span>` +
    (live?.approx ? `<span class="card-tag is-approx">轨道近似</span>` : '');

  let liveBlock = '';
  let orbitBlock = '';

  if (def.kind === 'star') {
    liveBlock = sec('中心天体', row('位置', '太阳系质心近似为原点') + row('自转周期', `${num(def.rotationPeriodH / 24, 2)}`, 'd'));
  } else if (def.kind === 'moon') {
    liveBlock = sec(
      '此刻（相对地球）',
      row('地心距', num((live.rKm || 0) / 10000, 2), '万 km', true) + row('轨道速度', num(live.vKms || 0, 2), 'km/s', true),
    );
    orbitBlock = sec(
      '轨道（低精度近似）',
      row('半长轴', num(def.a / 10000, 2), '万 km') +
        row('偏心率', num(def.e, 4)) +
        row('对黄道倾角', num(def.inclination, 2), '°') +
        row('周期（恒星月）', num(def.periodD, 3), 'd'),
    );
  } else {
    liveBlock = sec(
      '此刻（相对太阳）',
      row('日心距', `${num(live.rAu || 0, 4)}<small>au</small>`, `≈ ${num((live.rKm || 0) / 1e8, 2)} 亿 km`, true) +
        row('轨道速度', num(live.vKms || 0, 2), 'km/s', true),
    );
    if (def.el) {
      const a = def.el.a, e = def.el.e;
      orbitBlock = sec(
        '轨道（JPL 近似根数）',
        row('半长轴 a', num(a, 4), 'au') +
          row('偏心率 e', num(e, 4)) +
          row('轨道倾角 i', num(Math.abs(def.el.I) < 5e-4 ? 0 : def.el.I, 3), '°') +
          row('周期', periodText(def.nasa.periodD)) +
          row('近日点', num((a * (1 - e) * AU_KM) / 1e8, 2), '亿 km') +
          row('远日点', num((a * (1 + e) * AU_KM) / 1e8, 2), '亿 km'),
      );
    } else {
      orbitBlock = sec(
        '轨道（NASA 平均值）',
        row('平均日心距', num(def.nasa.distFromSun / 1e8, 1), '亿 km') +
          row('偏心率', num(def.nasa.eccentricity, 3)) +
          row('轨道倾角', num(def.nasa.inclination, 1), '°') +
          row('周期', periodText(def.nasa.periodD)) +
          row('近日点', num(def.nasa.perihelion / 1e8, 1), '亿 km') +
          row('远日点', num(def.nasa.aphelion / 1e8, 1), '亿 km'),
      );
    }
  }

  const scaleNote =
    `<p class="card-note">当前显示比例：距离为真实比例的 <b>${num(info.distFactor, 3)}</b> 倍，` +
    `半径为真实比例的 <b>${num(info.radiusFactor, 1)}</b> 倍。` +
    `压缩比例下只有轨道形状、周期与相对位置是真实的，大小与距离均为示意。</p>`;

  const src =
    def.kind === 'star'
      ? '来源：NASA NSSDCA Sun Fact Sheet'
      : def.kind === 'moon'
        ? '来源：NASA 行星数据表（月球位置用低精度近似模型）'
        : '来源：NASA NSSDCA 行星数据表 + JPL 近似星历（1800–2050）';

  root.innerHTML = head + liveBlock + orbitBlock + sec('物理参数', physicsRows(def)) + scaleNote + `<p class="card-src">${src}</p>`;
}
