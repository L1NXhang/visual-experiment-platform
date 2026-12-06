// 太阳系真实数据
// ---------------------------------------------------------------------------
// 原则（沿用化学平台）：数据必须来自权威来源，来源写在字段注释里；
// 任何改动必须过 scripts/verify-orbits.mjs 审计。
//
// 来源：
//   [NASA]  NASA NSSDCA Planetary Fact Sheet - Metric
//           https://nssdc.gsfc.nasa.gov/planetary/factsheet/   (更新 2026-11-13)
//   [SUN]   NASA NSSDCA Sun Fact Sheet
//           https://nssdc.gsfc.nasa.gov/planetary/factsheet/sunfact.html (更新 2024-05-09)
//   [JPL]   JPL Solar System Dynamics, "Approximate Positions of the Planets"
//           Table 1（1800 AD – 2050 AD，J2000 平黄道与春分点）
//           https://ssd.jpl.nasa.gov/planets/approx_pos.html
//
// 单位约定：质量 kg；长度 m；时间 s；角度 deg；速度 m/s（除非字段名带 Km）。
// ---------------------------------------------------------------------------

export const CONST = {
  G: 6.67430e-11,          // 引力常量，CODATA 2018 推荐值 [m³ kg⁻¹ s⁻²]
  AU: 1.495978707e11,      // 天文单位，IAU 2012 精确定义 [m]
  C: 299792458,            // 真空光速 [m/s]
  DAY: 86400,              // [s]
  JYEAR: 365.25 * 86400,   // 儒略年 [s]
  J2000_JD: 2451545.0,     // J2000.0 儒略日
  OBLIQUITY_J2000: 23.43928, // J2000 黄赤交角 [deg]
};

export const SUN = {
  id: 'sun',
  cn: '太阳',
  en: 'Sun',
  mass: 1.9884e30,             // [SUN] 1,988,400 ×10²⁴ kg
  gm: 1.32712e20,              // [SUN] 132,712 ×10⁶ km³/s²
  radius: 6.957e8,             // [SUN] 体积平均半径 695,700 km
  density: 1408,               // [SUN] kg/m³
  gravity: 274.0,              // [SUN] 赤道表面重力 m/s²
  escapeVelocity: 617.6e3,     // [SUN] km/s → m/s
  rotationPeriodH: 609.12,     // [SUN] 恒星自转周期（16° 纬度采用值）
  obliquity: 7.25,             // [SUN] 自转轴对黄道倾角
  teff: 5772,                  // [SUN] 有效温度 K
  luminosity: 3.828e26,        // [SUN] 382.8 ×10²⁴ J/s
  spectralType: 'G2 V',
};

// 行星：NASA 物理参数 + JPL 开普勒根数与变率
// el 字段含义（[JPL] Table 1）：
//   a          半长轴 [au]              aDot          [au/世纪]
//   e          偏心率                   eDot          [1/世纪]
//   I          轨道倾角 [deg]           IDot          [deg/世纪]
//   L          平黄经 [deg]             LDot          [deg/世纪]
//   longPeri   近日点黄经 [deg]         longPeriDot   [deg/世纪]
//   longNode   升交点黄经 [deg]         longNodeDot   [deg/世纪]
// nasa 字段是 [NASA] 表格原值，用于审计交叉验证（不参与仿真计算）。
const P = (o) => o;

export const PLANETS = [
  P({
    id: 'mercury', cn: '水星', en: 'Mercury',
    mass: 0.330e24, diameterEq: 4879e3, density: 5429, gravity: 3.7, escapeVelocity: 4.3e3,
    rotationPeriodH: 1407.6, lengthOfDayH: 4222.6, obliquity: 0.034, meanTempC: 167,
    moons: 0, ring: false, magneticField: true,
    el: {
      a: 0.38709927, aDot: 0.00000037,
      e: 0.20563593, eDot: 0.00001906,
      I: 7.00497902, IDot: -0.00594749,
      L: 252.25032350, LDot: 149472.67411175,
      longPeri: 77.45779628, longPeriDot: 0.16047689,
      longNode: 48.33076593, longNodeDot: -0.12534081,
    },
    nasa: { distFromSun: 57.9e9, perihelion: 46.0e9, aphelion: 69.8e9, periodD: 88.0, velocity: 47.4e3, inclination: 7.0, eccentricity: 0.206 },
  }),
  P({
    id: 'venus', cn: '金星', en: 'Venus',
    mass: 4.87e24, diameterEq: 12104e3, density: 5243, gravity: 8.9, escapeVelocity: 10.4e3,
    rotationPeriodH: -5832.5, lengthOfDayH: 2802.0, obliquity: 177.4, meanTempC: 464,
    moons: 0, ring: false, magneticField: false,
    el: {
      a: 0.72333566, aDot: 0.00000390,
      e: 0.00677672, eDot: -0.00004107,
      I: 3.39467605, IDot: -0.00078890,
      L: 181.97909950, LDot: 58517.81538729,
      longPeri: 131.60246718, longPeriDot: 0.00268329,
      longNode: 76.67984255, longNodeDot: -0.27769418,
    },
    nasa: { distFromSun: 108.2e9, perihelion: 107.5e9, aphelion: 108.9e9, periodD: 224.7, velocity: 35.0e3, inclination: 3.4, eccentricity: 0.007 },
  }),
  P({
    id: 'earth', cn: '地球', en: 'Earth',
    mass: 5.9722e24,              // [SUN] 地球质量 5.9722 ×10²⁴ kg（比 fact sheet 的 5.97 多两位）
    gm: 3.9860e14,                // [SUN] 0.39860 ×10⁶ km³/s²
    diameterEq: 12756e3,          // [NASA] 赤道直径
    radiusMean: 6371e3,           // [SUN] 体积平均半径 6371 km
    density: 5514, gravity: 9.8, escapeVelocity: 11.2e3,
    rotationPeriodH: 23.9, lengthOfDayH: 24.0, obliquity: 23.4, meanTempC: 15,
    moons: 1, ring: false, magneticField: true,
    // 注意：JPL 给的是地月质心（EM Bary），不是地球本身
    el: {
      a: 1.00000261, aDot: 0.00000562,
      e: 0.01671123, eDot: -0.00004392,
      I: -0.00001531, IDot: -0.01294668,
      L: 100.46457166, LDot: 35999.37244981,
      longPeri: 102.93768193, longPeriDot: 0.32327364,
      longNode: 0.0, longNodeDot: 0.0,
    },
    nasa: { distFromSun: 149.6e9, perihelion: 147.1e9, aphelion: 152.1e9, periodD: 365.2, velocity: 29.8e3, inclination: 0.0, eccentricity: 0.017 },
  }),
  P({
    id: 'mars', cn: '火星', en: 'Mars',
    mass: 0.642e24, diameterEq: 6792e3, density: 3934, gravity: 3.7, escapeVelocity: 5.0e3,
    rotationPeriodH: 24.6, lengthOfDayH: 24.7, obliquity: 25.2, meanTempC: -65,
    moons: 2, ring: false, magneticField: false,
    el: {
      a: 1.52371034, aDot: 0.00001847,
      e: 0.09339410, eDot: 0.00007882,
      I: 1.84969142, IDot: -0.00813131,
      L: -4.55343205, LDot: 19140.30268499,
      longPeri: -23.94362959, longPeriDot: 0.44441088,
      longNode: 49.55953891, longNodeDot: -0.29257343,
    },
    nasa: { distFromSun: 228.0e9, perihelion: 206.7e9, aphelion: 249.3e9, periodD: 687.0, velocity: 24.1e3, inclination: 1.8, eccentricity: 0.094 },
  }),
  P({
    id: 'jupiter', cn: '木星', en: 'Jupiter',
    mass: 1898e24, diameterEq: 142984e3, density: 1326, gravity: 23.1, escapeVelocity: 59.5e3,
    rotationPeriodH: 9.9, lengthOfDayH: 9.9, obliquity: 3.1, meanTempC: -110,
    moons: 95, ring: true, magneticField: true,
    el: {
      a: 5.20288700, aDot: -0.00011607,
      e: 0.04838624, eDot: -0.00013253,
      I: 1.30439695, IDot: -0.00183714,
      L: 34.39644051, LDot: 3034.74612775,
      longPeri: 14.72847983, longPeriDot: 0.21252668,
      longNode: 100.47390909, longNodeDot: 0.20469106,
    },
    nasa: { distFromSun: 778.5e9, perihelion: 740.6e9, aphelion: 816.4e9, periodD: 4331, velocity: 13.1e3, inclination: 1.3, eccentricity: 0.049 },
  }),
  P({
    id: 'saturn', cn: '土星', en: 'Saturn',
    mass: 568e24, diameterEq: 120536e3, density: 687, gravity: 9.0, escapeVelocity: 35.5e3,
    rotationPeriodH: 10.7, lengthOfDayH: 10.7, obliquity: 26.7, meanTempC: -140,
    moons: 274, ring: true, magneticField: true,
    el: {
      a: 9.53667594, aDot: -0.00125060,
      e: 0.05386179, eDot: -0.00050991,
      I: 2.48599187, IDot: 0.00193609,
      L: 49.95424423, LDot: 1222.49362201,
      longPeri: 92.59887831, longPeriDot: -0.41897216,
      longNode: 113.66242448, longNodeDot: -0.28867794,
    },
    nasa: { distFromSun: 1432.0e9, perihelion: 1357.6e9, aphelion: 1506.5e9, periodD: 10747, velocity: 9.7e3, inclination: 2.5, eccentricity: 0.052 },
  }),
  P({
    id: 'uranus', cn: '天王星', en: 'Uranus',
    mass: 86.8e24, diameterEq: 51118e3, density: 1270, gravity: 8.7, escapeVelocity: 21.3e3,
    rotationPeriodH: -17.2, lengthOfDayH: 17.2, obliquity: 97.8, meanTempC: -195,
    moons: 28, ring: true, magneticField: true,
    el: {
      a: 19.18916464, aDot: -0.00196176,
      e: 0.04725744, eDot: -0.00004397,
      I: 0.77263783, IDot: -0.00242939,
      L: 313.23810451, LDot: 428.48202785,
      longPeri: 170.95427630, longPeriDot: 0.40805281,
      longNode: 74.01692503, longNodeDot: 0.04240589,
    },
    nasa: { distFromSun: 2867.0e9, perihelion: 2732.7e9, aphelion: 3001.4e9, periodD: 30589, velocity: 6.8e3, inclination: 0.8, eccentricity: 0.047 },
  }),
  P({
    id: 'neptune', cn: '海王星', en: 'Neptune',
    mass: 102e24, diameterEq: 49528e3, density: 1638, gravity: 11.0, escapeVelocity: 23.5e3,
    rotationPeriodH: 16.1, lengthOfDayH: 16.1, obliquity: 28.3, meanTempC: -200,
    moons: 16, ring: true, magneticField: true,
    el: {
      a: 30.06992276, aDot: 0.00026291,
      e: 0.00859048, eDot: 0.00005105,
      I: 1.77004347, IDot: 0.00035372,
      L: -55.12002969, LDot: 218.45945325,
      longPeri: 44.96476227, longPeriDot: -0.32241464,
      longNode: 131.78422574, longNodeDot: -0.00508664,
    },
    nasa: { distFromSun: 4515.0e9, perihelion: 4471.1e9, aphelion: 4558.9e9, periodD: 59800, velocity: 5.4e3, inclination: 1.8, eccentricity: 0.010 },
  }),
];

// 矮行星：只有 [NASA] 物理与轨道平均值，JPL Table 1 已移除冥王星，故 el = null
export const DWARF_PLANETS = [
  P({
    id: 'pluto', cn: '冥王星', en: 'Pluto',
    mass: 0.0130e24, diameterEq: 2376e3, density: 1850, gravity: 0.6, escapeVelocity: 1.2e3,
    rotationPeriodH: -153.3, lengthOfDayH: 153.3, obliquity: 119.5, meanTempC: -225,
    moons: 5, ring: false, magneticField: null,
    el: null,
    nasa: { distFromSun: 5906.4e9, perihelion: 4436.8e9, aphelion: 7375.9e9, periodD: 90560, velocity: 4.7e3, inclination: 17.2, eccentricity: 0.244 },
  }),
];

// 月球：绕地球，轨道根数用常用值（[NASA] 表格给的是四舍五入值）
export const MOON = {
  id: 'moon', cn: '月球', en: 'Moon',
  mass: 0.073e24,                 // [NASA] 0.073 ×10²⁴ kg
  diameterEq: 3475e3, density: 3340, gravity: 1.6, escapeVelocity: 2.4e3,
  rotationPeriodH: 655.7, lengthOfDayH: 708.7, obliquity: 6.7, meanTempC: -20,
  a: 3.844e8,                     // 轨道半长轴，常用值 384,400 km（[NASA] 表记 0.384 ×10⁶ km）
  e: 0.0549,                      // 常用值（[NASA] 表记 0.055）
  inclination: 5.145,             // 对黄道倾角，常用值（[NASA] 表记 5.1°）
  periodD: 27.3217,               // 恒星月，常用值（[NASA] 表记 27.3 d）
  nasa: { distFromEarth: 0.384e9, perihelion: 0.363e9, aphelion: 0.406e9, periodD: 27.3, velocity: 1.0e3, inclination: 5.1, eccentricity: 0.055 },
};

export const PLANET_BY_ID = Object.fromEntries(PLANETS.map((p) => [p.id, p]));
