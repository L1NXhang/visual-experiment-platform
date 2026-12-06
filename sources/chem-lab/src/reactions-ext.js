/**
 * reactions-ext.js — 反应库扩充（20 种新元素 / 37 个反应）
 *
 * 原来的 82 条反应只覆盖 23 种元素，118 种里有 95 种选什么都判 unknown。
 * 这里补上 F / Li / B / Cr / Ti / Sn / Ni / Co / Cd / Cs / Sr / W / Mo / V /
 * Se / As / Bi / Xe / Au / Pt 这 20 种元素的典型反应。
 *
 * 收录原则：
 *   - 只收教科书上写得明明白白的反应，不编造
 *   - 必须配平（verify-geom 会检查原子数守恒和元素级守恒）
 *   - 条件写实际需要的温度区间，不写「随便」
 *   - 微观过程写电子怎么转移、键怎么断怎么成，不写空话
 *
 * 分子几何在 molecules.js，键长取 chemdata.js 的文献值。
 */

/* ================================================================ 物质 */
export const EXTRA_SUBSTANCES = {
  // ---- 补齐：molecules.js 里早就有几何、但 SUBSTANCES 漏掉的 7 个物质 ----
  F2: { name: '氟气', formula: 'F₂', state: 'gas', color: '#d0f0a0' },
  HF: { name: '氟化氢', formula: 'HF', state: 'gas', color: '#e8f4f8' },
  HBr: { name: '溴化氢', formula: 'HBr', state: 'gas', color: '#f0d8c8' },
  HI: { name: '碘化氢', formula: 'HI', state: 'gas', color: '#f0e0d8' },
  SiH4: { name: '硅烷', formula: 'SiH₄', state: 'gas', color: '#e8e8e0' },
  PH3: { name: '磷化氢', formula: 'PH₃', state: 'gas', color: '#f0e8d8' },
  AgBr: { name: '溴化银', formula: 'AgBr', state: 'solid', color: '#f0e8c0' },

  // ---- 单质 ----
  Li: { name: '锂', formula: 'Li', state: 'solid', color: '#cc80ff' },
  B: { name: '硼', formula: 'B', state: 'solid', color: '#ffb5b5' },
  Cr: { name: '铬', formula: 'Cr', state: 'solid', color: '#8a99c7' },
  Ti: { name: '钛', formula: 'Ti', state: 'solid', color: '#bfc2c7' },
  Sn: { name: '锡', formula: 'Sn', state: 'solid', color: '#668080' },
  Ni: { name: '镍', formula: 'Ni', state: 'solid', color: '#50d050' },
  Co: { name: '钴', formula: 'Co', state: 'solid', color: '#f090a0' },
  Cd: { name: '镉', formula: 'Cd', state: 'solid', color: '#ffd98f' },
  Cs: { name: '铯', formula: 'Cs', state: 'solid', color: '#57178f' },
  Sr: { name: '锶', formula: 'Sr', state: 'solid', color: '#00ff00' },
  W: { name: '钨', formula: 'W', state: 'solid', color: '#2194d6' },
  Mo: { name: '钼', formula: 'Mo', state: 'solid', color: '#54b5b5' },
  V: { name: '钒', formula: 'V', state: 'solid', color: '#a6a6ab' },
  Se: { name: '硒', formula: 'Se', state: 'solid', color: '#ffa100' },
  As: { name: '砷', formula: 'As', state: 'solid', color: '#bd80e3' },
  Bi: { name: '铋', formula: 'Bi', state: 'solid', color: '#9e4fb5' },
  Xe: { name: '氙', formula: 'Xe', state: 'gas', color: '#429eb0' },
  Au: { name: '金', formula: 'Au', state: 'solid', color: '#ffd123' },
  Pt: { name: '铂', formula: 'Pt', state: 'solid', color: '#d0d0e0' },

  // ---- 氟化物 ----
  NaF: { name: '氟化钠', formula: 'NaF', state: 'solid', color: '#f4f4f4' },

  // ---- 锂化合物 ----
  Li2O: { name: '氧化锂', formula: 'Li₂O', state: 'solid', color: '#f0f0f0' },
  LiOH: { name: '氢氧化锂', formula: 'LiOH', state: 'solid', color: '#f8f8f8' },

  // ---- 硼化合物 ----
  B2O3: { name: '三氧化二硼', formula: 'B₂O₃', state: 'solid', color: '#f0e8e0' },
  H3BO3: { name: '硼酸', formula: 'H₃BO₃', state: 'solid', color: '#f8f8f4' },

  // ---- 铬化合物 ----
  Cr2O3: { name: '三氧化二铬', formula: 'Cr₂O₃', state: 'solid', color: '#5a8a5a' },
  CrCl3: { name: '氯化铬', formula: 'CrCl₃', state: 'solid', color: '#6a7a5a' },

  // ---- 钛化合物 ----
  TiO2: { name: '二氧化钛', formula: 'TiO₂', state: 'solid', color: '#fafafa' },

  // ---- 锡化合物 ----
  SnO2: { name: '二氧化锡', formula: 'SnO₂', state: 'solid', color: '#e8e8e8' },
  SnCl2: { name: '氯化亚锡', formula: 'SnCl₂', state: 'solid', color: '#f0f0e8' },

  // ---- 镍化合物 ----
  NiO: { name: '氧化镍', formula: 'NiO', state: 'solid', color: '#6a8a6a' },
  NiCl2: { name: '氯化镍', formula: 'NiCl₂', state: 'solid', color: '#c8d8a0' },

  // ---- 钴化合物 ----
  CoCl2: { name: '氯化钴', formula: 'CoCl₂', state: 'solid', color: '#f0a8b8' },
  Co3O4: { name: '四氧化三钴', formula: 'Co₃O₄', state: 'solid', color: '#5a5a6a' },

  // ---- 镉化合物 ----
  CdCl2: { name: '氯化镉', formula: 'CdCl₂', state: 'solid', color: '#f8f0e0' },
  CdS: { name: '硫化镉', formula: 'CdS', state: 'solid', color: '#f0c020' },

  // ---- 铯化合物 ----
  CsOH: { name: '氢氧化铯', formula: 'CsOH', state: 'solid', color: '#f0f0f4' },

  // ---- 锶化合物 ----
  SrOH2: { name: '氢氧化锶', formula: 'Sr(OH)₂', state: 'solid', color: '#f4f4f4' },
  SrCO3: { name: '碳酸锶', formula: 'SrCO₃', state: 'solid', color: '#f2f2f2' },
  SrO: { name: '氧化锶', formula: 'SrO', state: 'solid', color: '#f0f0f0' },

  // ---- 高价氧化物 ----
  WO3: { name: '三氧化钨', formula: 'WO₃', state: 'solid', color: '#e8d840' },
  MoO3: { name: '三氧化钼', formula: 'MoO₃', state: 'solid', color: '#e8e8e8' },
  V2O5: { name: '五氧化二钒', formula: 'V₂O₅', state: 'solid', color: '#e8a030' },

  // ---- 硒化合物 ----
  SeO2: { name: '二氧化硒', formula: 'SeO₂', state: 'solid', color: '#f8f0e8' },
  H2Se: { name: '硒化氢', formula: 'H₂Se', state: 'gas', color: '#f0e0c0' },

  // ---- 砷化合物 ----
  As2O3: { name: '三氧化二砷', formula: 'As₂O₃', state: 'solid', color: '#f0f0f0' },
  AsCl3: { name: '三氯化砷', formula: 'AsCl₃', state: 'liquid', color: '#e8e0d0' },

  // ---- 铋化合物 ----
  Bi2O3: { name: '三氧化二铋', formula: 'Bi₂O₃', state: 'solid', color: '#f0d840' },
  BiCl3: { name: '三氯化铋', formula: 'BiCl₃', state: 'solid', color: '#f4f0e8' },

  // ---- 氙氟化物 ----
  XeF2: { name: '二氟化氙', formula: 'XeF₂', state: 'solid', color: '#e8f4f8' },
  XeF4: { name: '四氟化氙', formula: 'XeF₄', state: 'solid', color: '#e8f4f8' },
  XeF6: { name: '六氟化氙', formula: 'XeF₆', state: 'solid', color: '#e8f4f8' },

  // ---- 金 / 铂化合物 ----
  AuCl3: { name: '三氯化金', formula: 'AuCl₃', state: 'solid', color: '#f0c040' },
  PtO2: { name: '二氧化铂', formula: 'PtO₂', state: 'solid', color: '#e8e8e0' },
};

/* ================================================================ 反应 */
export const EXTRA_REACTIONS = [
  /* ============================ 氟 ============================ */
  {
    id: 'f2-h2-hf',
    type: 'combination',
    eq: 'F<sub>2</sub> + H<sub>2</sub> <span class="c">暗处即可</span> 2HF',
    plain: 'F2 + H2 → 2HF',
    react: ['F2', 'H2'], prod: ['HF'],
    cond: { temp: [-200, 3000], cat: null, medium: '气相', need: '常温（暗处即可剧烈反应）' },
    phen: '在冷暗处就剧烈化合，放出大量热，常伴随爆炸。',
    micro: [
      'F—F 键很弱（142 pm，键能 158 kJ/mol），极易断裂',
      'F 的电负性 3.98，是所有元素中最高的',
      'H 的 1s 电子被 F 的 2p 轨道强烈吸引过去',
      '形成 H—F 键（92 pm），释放 568 kJ/mol',
    ],
    coef: { react: { F2: 1, H2: 1 }, prod: { HF: 2 } },
    state: { F2: 'gas', H2: 'gas' },
    note: '氟是电负性最高的元素，与氢气在暗处就能化合——这是「非金属越活泼越容易与氢化合」的极端例子。',
  },
  {
    id: 'f2-h2o',
    type: 'redox',
    eq: '2F<sub>2</sub> + 2H<sub>2</sub>O <span class="c">常温</span> 4HF + O<sub>2</sub>',
    plain: '2F2 + 2H2O → 4HF + O2',
    react: ['F2', 'H2O'], prod: ['HF', 'O2'],
    cond: { temp: [0, 100], cat: null, medium: '液相', need: '常温' },
    phen: '氟气遇水剧烈反应，水被分解并放出氧气，同时生成氢氟酸。',
    micro: [
      'F₂ 的氧化性强到能把水里的 O²⁻ 氧化成 O₂',
      '水分子中 O 为 −2 价，失去 4 个电子变成 O₂',
      '4 个 F 各得 1 个电子变成 F⁻',
      'F⁻ 与 H⁺ 结合成 HF',
    ],
    coef: { react: { F2: 2, H2O: 2 }, prod: { HF: 4, O2: 1 } },
    state: { F2: 'gas', H2O: 'liquid' },
    note: '所以氟气不能用排水法收集，也不能用湿的玻璃仪器存放——HF 会腐蚀玻璃（SiO₂ + 4HF → SiF₄ + 2H₂O）。',
  },
  {
    id: 'f2-nacl',
    type: 'displacement',
    eq: 'F<sub>2</sub> + 2NaCl <span class="c">加热</span> 2NaF + Cl<sub>2</sub>',
    plain: 'F2 + 2NaCl → 2NaF + Cl2',
    react: ['F2', 'NaCl'], prod: ['NaF', 'Cl2'],
    cond: { temp: [20, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '氟气把氯从氯化钠里置换出来，生成白色氟化钠和黄绿色氯气。',
    micro: [
      'Cl⁻ 的 3p 电子被 F 的 2p 轨道吸走',
      'Cl⁻ 失去电子变成 Cl 原子，两个 Cl 原子结合成 Cl₂',
      'F 得到电子变成 F⁻，与 Na⁺ 结合成 NaF',
    ],
    coef: { react: { F2: 1, NaCl: 2 }, prod: { NaF: 2, Cl2: 1 } },
    state: { F2: 'gas', NaCl: 'solid' },
    note: '卤素单质氧化性顺序 F₂ > Cl₂ > Br₂ > I₂，氟能把其他卤素从它们的盐里置换出来。',
  },

  /* ============================ 锂 ============================ */
  {
    id: 'li-o2-li2o',
    type: 'combination',
    eq: '4Li + O<sub>2</sub> <span class="c">加热</span> 2Li<sub>2</sub>O',
    plain: '4Li + O2 → 2Li2O',
    react: ['Li', 'O2'], prod: ['Li2O'],
    cond: { temp: [20, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '锂在氧气中燃烧，发出明亮的紫红色火焰，生成白色氧化锂。',
    micro: [
      'Li 的 2s¹ 电子很容易失去（第一电离能 520 kJ/mol）',
      '每个 Li 失去 1 个电子变成 Li⁺',
      'O₂ 得到 4 个电子变成 2 个 O²⁻',
      'Li⁺ 与 O²⁻ 按 2:1 结合成 Li₂O（离子键）',
    ],
    coef: { react: { Li: 4, O2: 1 }, prod: { Li2O: 2 } },
    state: { Li: 'solid', O2: 'gas' },
    note: '碱金属中只有锂燃烧生成普通氧化物 Li₂O；钠生成过氧化钠 Na₂O₂，钾、铷、铯生成超氧化物 KO₂。',
  },
  {
    id: 'li-h2o',
    type: 'displacement',
    eq: '2Li + 2H<sub>2</sub>O <span class="c">常温</span> 2LiOH + H<sub>2</sub>↑',
    plain: '2Li + 2H2O → 2LiOH + H2',
    react: ['Li', 'H2O'], prod: ['LiOH', 'H2'],
    cond: { temp: [0, 100], cat: null, medium: '液相', need: '常温' },
    phen: '锂浮在水面上（密度 0.53 g/cm³，比水小），熔成小球，四处游动，放出氢气，溶液变红（酚酞）。',
    micro: [
      'Li 失去 1 个电子变成 Li⁺',
      '水分子中的 H⁺ 得到电子变成 H 原子，两个 H 原子结合成 H₂',
      'Li⁺ 与 OH⁻ 结合成 LiOH',
    ],
    coef: { react: { Li: 2, H2O: 2 }, prod: { LiOH: 2, H2: 1 } },
    state: { Li: 'solid', H2O: 'liquid' },
    note: '锂是碱金属里最不活泼的，与水反应比较平缓，不熔也不燃烧。',
  },

  /* ============================ 硼 ============================ */
  {
    id: 'b-o2-b2o3',
    type: 'combination',
    eq: '4B + 3O<sub>2</sub> <span class="c">点燃</span> 2B<sub>2</sub>O<sub>3</sub>',
    plain: '4B + 3O2 → 2B2O3',
    react: ['B', 'O2'], prod: ['B2O3'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '点燃' },
    phen: '硼在氧气中燃烧，发出明亮的绿色火焰，生成白色三氧化二硼。',
    micro: [
      'B 的价电子排布 2s²2p¹，3 个价电子都可参与成键',
      '每个 B 失去 3 个电子',
      'O₂ 得到 12 个电子变成 6 个 O²⁻',
      'B 与 O 之间形成 B—O 键（136 pm），B 为 sp² 平面三角形',
    ],
    coef: { react: { B: 4, O2: 3 }, prod: { B2O3: 2 } },
    state: { B: 'solid', O2: 'gas' },
    note: '硼是类金属，燃烧时火焰呈绿色——这是硼的特征焰色。',
  },
  {
    id: 'b2o3-h2o-h3bo3',
    type: 'combination',
    eq: 'B<sub>2</sub>O<sub>3</sub> + 3H<sub>2</sub>O <span class="c">加热</span> 2H<sub>3</sub>BO<sub>3</sub>',
    plain: 'B2O3 + 3H2O → 2H3BO3',
    react: ['B2O3', 'H2O'], prod: ['H3BO3'],
    cond: { temp: [20, 200], cat: null, medium: '液相', need: '加热' },
    phen: '三氧化二硼溶于热水生成硼酸，溶液呈弱酸性。',
    micro: [
      'B₂O₃ 中的 B 是 sp² 平面三角形配位',
      '水分子进攻缺电子的 B，形成 B—OH 键',
      '每个 B 接上 3 个 —OH，成为平面三角形 H₃BO₃',
    ],
    coef: { react: { B2O3: 1, H2O: 3 }, prod: { H3BO3: 2 } },
    state: { B2O3: 'solid', H2O: 'liquid' },
    note: '硼酸是一元弱酸（pKa 9.24），它的酸性不是来自电离出 H⁺，而是 B 接受水中的 OH⁻ 形成 B(OH)₄⁻。',
  },

  /* ============================ 铬 ============================ */
  {
    id: 'cr-o2-cr2o3',
    type: 'combination',
    eq: '4Cr + 3O<sub>2</sub> <span class="c">加热</span> 2Cr<sub>2</sub>O<sub>3</sub>',
    plain: '4Cr + 3O2 → 2Cr2O3',
    react: ['Cr', 'O2'], prod: ['Cr2O3'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '铬在氧气中加热，表面生成绿色三氧化二铬。',
    micro: [
      'Cr 的价电子排布 3d⁵4s¹，可失去 3 个电子变成 Cr³⁺',
      'O₂ 得到 12 个电子变成 6 个 O²⁻',
      'Cr³⁺ 与 O²⁻ 按 2:3 结合成 Cr₂O₃',
    ],
    coef: { react: { Cr: 4, O2: 3 }, prod: { Cr2O3: 2 } },
    state: { Cr: 'solid', O2: 'gas' },
    note: 'Cr₂O₃ 是绿色固体，也是铬酸盐、重铬酸盐的还原产物——颜色变化常用来判断铬的价态。',
  },
  {
    id: 'cr2o3-al',
    type: 'displacement',
    eq: 'Cr<sub>2</sub>O<sub>3</sub> + 2Al <span class="c">高温</span> Al<sub>2</sub>O<sub>3</sub> + 2Cr',
    plain: 'Cr2O3 + 2Al → Al2O3 + 2Cr',
    react: ['Cr2O3', 'Al'], prod: ['Al2O3', 'Cr'],
    cond: { temp: [800, 3000], cat: null, medium: '固相', need: '高温（铝热反应）' },
    phen: '反应剧烈放热，发出耀眼白光，生成的铬熔成液态。',
    micro: [
      'Al 的电负性 1.61，比 Cr 的 1.66 略低，更容易给出电子',
      '2 个 Al 各失去 3 个电子，变成 2 个 Al³⁺',
      '2 个 Cr³⁺ 各得到 3 个电子，变成 Cr 原子',
      '释放大量热（ΔH ≈ −540 kJ/mol），温度可超过 2000 ℃',
    ],
    coef: { react: { Cr2O3: 1, Al: 2 }, prod: { Al2O3: 1, Cr: 2 } },
    state: { Cr2O3: 'solid', Al: 'solid' },
    note: '铝热反应是冶炼高熔点金属（Cr、Mn、V、Ti）的常用方法，因为反应放出的热足以熔化金属。',
  },
  {
    id: 'cr2o3-hcl',
    type: 'metathesis',
    eq: 'Cr<sub>2</sub>O<sub>3</sub> + 6HCl <span class="c">加热</span> 2CrCl<sub>3</sub> + 3H<sub>2</sub>O',
    plain: 'Cr2O3 + 6HCl → 2CrCl3 + 3H2O',
    react: ['Cr2O3', 'HCl'], prod: ['CrCl3', 'H2O'],
    cond: { temp: [20, 200], cat: null, medium: '液相', need: '加热' },
    phen: '绿色三氧化二铬逐渐溶解，溶液变成绿色（Cr³⁺ 的颜色）。',
    micro: [
      'Cr₂O₃ 是碱性氧化物，O²⁻ 与 H⁺ 结合成水',
      'Cr³⁺ 进入溶液，与 Cl⁻ 结合',
      '没有电子转移——Cr 始终是 +3 价',
    ],
    coef: { react: { Cr2O3: 1, HCl: 6 }, prod: { CrCl3: 2, H2O: 3 } },
    state: { Cr2O3: 'solid', HCl: 'aq' },
    note: 'Cr₂O₃ 是典型的两性氧化物，既溶于酸也溶于强碱（生成 CrO₂⁻）。',
  },

  /* ============================ 钛 ============================ */
  {
    id: 'ti-o2-tio2',
    type: 'combination',
    eq: 'Ti + O<sub>2</sub> <span class="c">高温</span> TiO<sub>2</sub>',
    plain: 'Ti + O2 → TiO2',
    react: ['Ti', 'O2'], prod: ['TiO2'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '高温' },
    phen: '钛在氧气中加热到高温，表面生成白色二氧化钛。',
    micro: [
      'Ti 的价电子排布 3d²4s²，可失去 4 个电子变成 Ti⁴⁺',
      'O₂ 得到 4 个电子变成 2 个 O²⁻',
      'Ti⁴⁺ 与 O²⁻ 按 1:2 结合成 TiO₂',
    ],
    coef: { react: { Ti: 1, O2: 1 }, prod: { TiO2: 1 } },
    state: { Ti: 'solid', O2: 'gas' },
    note: '钛的密度只有钢的一半，强度却接近钢，而且耐腐蚀——航空发动机和人工关节都用它。',
  },
  {
    id: 'tio2-mg',
    type: 'displacement',
    eq: 'TiO<sub>2</sub> + 2Mg <span class="c">高温</span> Ti + 2MgO',
    plain: 'TiO2 + 2Mg → Ti + 2MgO',
    react: ['TiO2', 'Mg'], prod: ['Ti', 'MgO'],
    cond: { temp: [800, 2000], cat: null, medium: '固相', need: '高温（氩气保护）' },
    phen: '反应剧烈放热，生成银白色海绵状钛。',
    micro: [
      'Mg 的电负性 1.31，比 Ti 的 1.54 低，更容易给电子',
      '2 个 Mg 各失去 2 个电子，变成 2 个 Mg²⁺',
      'Ti⁴⁺ 得到 4 个电子变成 Ti 原子',
    ],
    coef: { react: { TiO2: 1, Mg: 2 }, prod: { Ti: 1, MgO: 2 } },
    state: { TiO2: 'solid', Mg: 'solid' },
    note: '必须在氩气保护下进行——高温下钛会跟空气中的氮、氧、碳反应而变脆。',
  },

  /* ============================ 锡 ============================ */
  {
    id: 'sn-o2-sno2',
    type: 'combination',
    eq: 'Sn + O<sub>2</sub> <span class="c">加热</span> SnO<sub>2</sub>',
    plain: 'Sn + O2 → SnO2',
    react: ['Sn', 'O2'], prod: ['SnO2'],
    cond: { temp: [200, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '锡在空气中加热，表面生成白色二氧化锡。',
    micro: [
      'Sn 的价电子排布 5s²5p²，可失去 4 个电子变成 Sn⁴⁺',
      'O₂ 得到 4 个电子变成 2 个 O²⁻',
      'Sn⁴⁺ 与 O²⁻ 按 1:2 结合成 SnO₂',
    ],
    coef: { react: { Sn: 1, O2: 1 }, prod: { SnO2: 1 } },
    state: { Sn: 'solid', O2: 'gas' },
    note: 'SnO₂ 是两性氧化物，与碱共熔生成锡酸盐。',
  },
  {
    id: 'sn-hcl',
    type: 'displacement',
    eq: 'Sn + 2HCl <span class="c">加热</span> SnCl<sub>2</sub> + H<sub>2</sub>↑',
    plain: 'Sn + 2HCl → SnCl2 + H2',
    react: ['Sn', 'HCl'], prod: ['SnCl2', 'H2'],
    cond: { temp: [20, 200], cat: null, medium: '液相', need: '加热' },
    phen: '锡逐渐溶解，放出氢气，溶液变成无色。',
    micro: [
      'Sn 的 5p² 电子中的 2 个被 H⁺ 夺走',
      'Sn 变成 Sn²⁺（+2 价，不是最高的 +4 价）',
      '2 个 H⁺ 各得 1 个电子变成 H 原子，结合成 H₂',
    ],
    coef: { react: { Sn: 1, HCl: 2 }, prod: { SnCl2: 1, H2: 1 } },
    state: { Sn: 'solid', HCl: 'aq' },
    note: 'Sn²⁺ 是常用的还原剂（还原 Fe³⁺、Hg²⁺），它自己被氧化成 Sn⁴⁺。',
  },

  /* ============================ 镍 ============================ */
  {
    id: 'ni-o2-nio',
    type: 'combination',
    eq: '2Ni + O<sub>2</sub> <span class="c">加热</span> 2NiO',
    plain: '2Ni + O2 → 2NiO',
    react: ['Ni', 'O2'], prod: ['NiO'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '镍在氧气中加热，表面生成绿色氧化镍。',
    micro: [
      'Ni 的价电子排布 3d⁸4s²，失去 2 个电子变成 Ni²⁺',
      'O₂ 得到 4 个电子变成 2 个 O²⁻',
      'Ni²⁺ 与 O²⁻ 按 1:1 结合成 NiO',
    ],
    coef: { react: { Ni: 2, O2: 1 }, prod: { NiO: 2 } },
    state: { Ni: 'solid', O2: 'gas' },
    note: '镍在常温下不被空气腐蚀——所以不锈钢里要加镍。',
  },
  {
    id: 'ni-hcl',
    type: 'displacement',
    eq: 'Ni + 2HCl <span class="c">常温</span> NiCl<sub>2</sub> + H<sub>2</sub>↑',
    plain: 'Ni + 2HCl → NiCl2 + H2',
    react: ['Ni', 'HCl'], prod: ['NiCl2', 'H2'],
    cond: { temp: [0, 200], cat: null, medium: '液相', need: '常温' },
    phen: '镍缓慢溶解，放出氢气，溶液变成绿色（Ni²⁺ 的颜色）。',
    micro: [
      'Ni 失去 2 个电子变成 Ni²⁺',
      '2 个 H⁺ 各得 1 个电子变成 H 原子，结合成 H₂',
      'Ni²⁺ 与 Cl⁻ 结合成 NiCl₂',
    ],
    coef: { react: { Ni: 1, HCl: 2 }, prod: { NiCl2: 1, H2: 1 } },
    state: { Ni: 'solid', HCl: 'aq' },
    note: '金属活动性顺序：K Ca Na Mg Al Zn Fe Sn Pb (H) Cu Hg Ag Pt Au，镍在氢前面，所以能置换酸中的氢。',
  },

  /* ============================ 钴 ============================ */
  {
    id: 'co-hcl',
    type: 'displacement',
    eq: 'Co + 2HCl <span class="c">常温</span> CoCl<sub>2</sub> + H<sub>2</sub>↑',
    plain: 'Co + 2HCl → CoCl2 + H2',
    react: ['Co', 'HCl'], prod: ['CoCl2', 'H2'],
    cond: { temp: [0, 200], cat: null, medium: '液相', need: '常温' },
    phen: '钴缓慢溶解，放出氢气，溶液变成粉红色（Co²⁺ 的颜色）。',
    micro: [
      'Co 失去 2 个电子变成 Co²⁺',
      '2 个 H⁺ 各得 1 个电子变成 H 原子，结合成 H₂',
      'Co²⁺ 与 Cl⁻ 结合成 CoCl₂',
    ],
    coef: { react: { Co: 1, HCl: 2 }, prod: { CoCl2: 1, H2: 1 } },
    state: { Co: 'solid', HCl: 'aq' },
    note: '无水 CoCl₂ 是蓝色，溶于水变成粉红色——常用作干燥剂指示剂（硅胶变色就是靠它）。',
  },
  {
    id: 'co-o2-co3o4',
    type: 'combination',
    eq: '3Co + 2O<sub>2</sub> <span class="c">加热</span> Co<sub>3</sub>O<sub>4</sub>',
    plain: '3Co + 2O2 → Co3O4',
    react: ['Co', 'O2'], prod: ['Co3O4'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '钴在氧气中加热，生成黑色四氧化三钴。',
    micro: [
      'Co₃O₄ 是混合价态氧化物：1 个 Co²⁺ + 2 个 Co³⁺',
      '3 个 Co 共失去 2 + 2×3 = 8 个电子',
      '2 个 O₂ 共得到 8 个电子变成 4 个 O²⁻',
    ],
    coef: { react: { Co: 3, O2: 2 }, prod: { Co3O4: 1 } },
    state: { Co: 'solid', O2: 'gas' },
    note: 'Co₃O₄ 与 Fe₃O₄ 结构相同（尖晶石型），是锂电池正极材料的重要原料。',
  },

  /* ============================ 镉 ============================ */
  {
    id: 'cd-hcl',
    type: 'displacement',
    eq: 'Cd + 2HCl <span class="c">常温</span> CdCl<sub>2</sub> + H<sub>2</sub>↑',
    plain: 'Cd + 2HCl → CdCl2 + H2',
    react: ['Cd', 'HCl'], prod: ['CdCl2', 'H2'],
    cond: { temp: [0, 200], cat: null, medium: '液相', need: '常温' },
    phen: '镉缓慢溶解，放出氢气，溶液变成无色。',
    micro: [
      'Cd 失去 2 个电子变成 Cd²⁺',
      '2 个 H⁺ 各得 1 个电子变成 H 原子，结合成 H₂',
      'Cd²⁺ 与 Cl⁻ 结合成 CdCl₂',
    ],
    coef: { react: { Cd: 1, HCl: 2 }, prod: { CdCl2: 1, H2: 1 } },
    state: { Cd: 'solid', HCl: 'aq' },
    note: '镉的化合物有剧毒（痛痛病就是镉污染引起的），但 CdSe 量子点因发光可调而广泛用于显示屏。',
  },
  {
    id: 'cdcl2-h2s',
    type: 'precipitation',
    eq: 'CdCl<sub>2</sub> + H<sub>2</sub>S <span class="c">常温</span> CdS↓ + 2HCl',
    plain: 'CdCl2 + H2S → CdS + 2HCl',
    react: ['CdCl2', 'H2S'], prod: ['CdS', 'HCl'],
    cond: { temp: [0, 100], cat: null, medium: '液相', need: '常温' },
    phen: '立即生成鲜黄色硫化镉沉淀。',
    micro: [
      'Cd²⁺ 与 S²⁻ 结合成难溶的 CdS（Ksp ≈ 8×10⁻²⁷）',
      'H₂S 弱酸电离出的 S²⁻ 被沉淀消耗，平衡右移',
      '没有电子转移——Cd 始终是 +2 价',
    ],
    coef: { react: { CdCl2: 1, H2S: 1 }, prod: { CdS: 1, HCl: 2 } },
    state: { CdCl2: 'aq', H2S: 'gas' },
    note: 'CdS 的鲜黄色是「镉黄」颜料；它也是量子点材料，粒径不同发光的颜色不同。',
  },

  /* ============================ 铯 / 锶 ============================ */
  {
    id: 'cs-h2o',
    type: 'displacement',
    eq: '2Cs + 2H<sub>2</sub>O <span class="c">常温</span> 2CsOH + H<sub>2</sub>↑',
    plain: '2Cs + 2H2O → 2CsOH + H2',
    react: ['Cs', 'H2O'], prod: ['CsOH', 'H2'],
    cond: { temp: [-20, 100], cat: null, medium: '液相', need: '常温（接触即爆炸）' },
    phen: '铯一接触水就剧烈爆炸，放出氢气并燃烧，生成的氢氧化铯是强碱。',
    micro: [
      'Cs 的 6s¹ 电子束缚极松（第一电离能只有 376 kJ/mol）',
      'Cs 失去 1 个电子变成 Cs⁺',
      '水中的 H⁺ 得到电子变成 H 原子，结合成 H₂',
      '反应放热极多，生成的 H₂ 直接被点燃',
    ],
    coef: { react: { Cs: 2, H2O: 2 }, prod: { CsOH: 2, H2: 1 } },
    state: { Cs: 'solid', H2O: 'liquid' },
    note: '铯是电负性最低的稳定元素（0.79），化学性质极其活泼，必须保存在煤油或真空安瓿里。',
  },
  {
    id: 'sr-h2o',
    type: 'displacement',
    eq: 'Sr + 2H<sub>2</sub>O <span class="c">常温</span> Sr(OH)<sub>2</sub> + H<sub>2</sub>↑',
    plain: 'Sr + 2H2O → Sr(OH)2 + H2',
    react: ['Sr', 'H2O'], prod: ['SrOH2', 'H2'],
    cond: { temp: [0, 100], cat: null, medium: '液相', need: '常温' },
    phen: '锶与水剧烈反应，放出氢气，溶液变浑浊（Sr(OH)₂ 溶解度不大）并呈碱性。',
    micro: [
      'Sr 失去 2 个电子变成 Sr²⁺',
      '2 个 H⁺ 各得 1 个电子变成 H 原子，结合成 H₂',
      'Sr²⁺ 与 OH⁻ 结合成 Sr(OH)₂',
    ],
    coef: { react: { Sr: 1, H2O: 2 }, prod: { SrOH2: 1, H2: 1 } },
    state: { Sr: 'solid', H2O: 'liquid' },
    note: '碱土金属与水反应的趋势：Be 不反应，Mg 缓慢，Ca 较快，Sr、Ba 剧烈。',
  },
  {
    id: 'srco3-decomp',
    type: 'decomposition',
    eq: 'SrCO<sub>3</sub> <span class="c">高温</span> SrO + CO<sub>2</sub>↑',
    plain: 'SrCO3 → SrO + CO2',
    react: ['SrCO3'], prod: ['SrO', 'CO2'],
    cond: { temp: [900, 2000], cat: null, medium: '固相', need: '高温煅烧' },
    phen: '白色碳酸锶在高温下分解，逸出二氧化碳，生成白色氧化锶。',
    micro: [
      'CO₃²⁻ 的 C—O 键在高温下断裂',
      '分解成 CO₂ 和 O²⁻',
      'Sr²⁺ 与 O²⁻ 结合成 SrO',
      '没有电子转移——Sr 始终是 +2 价',
    ],
    coef: { react: { SrCO3: 1 }, prod: { SrO: 1, CO2: 1 } },
    state: { SrCO3: 'solid' },
    note: '碱土金属碳酸盐的热稳定性顺序：BeCO₃ < MgCO₃ < CaCO₃ < SrCO₃ < BaCO₃，越往下越稳定。',
  },

  /* ============================ 钨 / 钼 / 钒 ============================ */
  {
    id: 'w-o2-wo3',
    type: 'combination',
    eq: '2W + 3O<sub>2</sub> <span class="c">加热</span> 2WO<sub>3</sub>',
    plain: '2W + 3O2 → 2WO3',
    react: ['W', 'O2'], prod: ['WO3'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '钨在氧气中加热，生成黄色三氧化钨。',
    micro: [
      'W 的价电子排布 5d⁴6s²，可失去 6 个电子变成 W⁶⁺',
      '3 个 O₂ 得到 12 个电子变成 6 个 O²⁻',
      'W⁶⁺ 与 O²⁻ 按 1:3 结合成 WO₃',
    ],
    coef: { react: { W: 2, O2: 3 }, prod: { WO3: 2 } },
    state: { W: 'solid', O2: 'gas' },
    note: '钨的熔点 3422 ℃ 是所有金属里最高的——白炽灯丝就是钨。WO₃ 遇还原性气体变蓝，是气体传感器的原理。',
  },
  {
    id: 'mo-o2-moo3',
    type: 'combination',
    eq: '2Mo + 3O<sub>2</sub> <span class="c">加热</span> 2MoO<sub>3</sub>',
    plain: '2Mo + 3O2 → 2MoO3',
    react: ['Mo', 'O2'], prod: ['MoO3'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '钼在氧气中加热，生成白色三氧化钼（受热时呈淡黄色）。',
    micro: [
      'Mo 的价电子排布 4d⁵5s¹，可失去 6 个电子变成 Mo⁶⁺',
      '3 个 O₂ 得到 12 个电子变成 6 个 O²⁻',
      'Mo⁶⁺ 与 O²⁻ 按 1:3 结合成 MoO₃',
    ],
    coef: { react: { Mo: 2, O2: 3 }, prod: { MoO3: 2 } },
    state: { Mo: 'solid', O2: 'gas' },
    note: 'MoS₂ 是最常用的固体润滑剂；钼也是固氮酶活性中心的关键元素。',
  },
  {
    id: 'v-o2-v2o5',
    type: 'combination',
    eq: '4V + 5O<sub>2</sub> <span class="c">加热</span> 2V<sub>2</sub>O<sub>5</sub>',
    plain: '4V + 5O2 → 2V2O5',
    react: ['V', 'O2'], prod: ['V2O5'],
    cond: { temp: [400, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '钒在氧气中加热，生成橙黄色五氧化二钒。',
    micro: [
      'V 的价电子排布 3d³4s²，可失去 5 个电子变成 V⁵⁺',
      '4 个 V 共失去 20 个电子',
      '5 个 O₂ 共得到 20 个电子变成 10 个 O²⁻',
      'V⁵⁺ 与 O²⁻ 按 2:5 结合成 V₂O₅',
    ],
    coef: { react: { V: 4, O2: 5 }, prod: { V2O5: 2 } },
    state: { V: 'solid', O2: 'gas' },
    note: 'V₂O₅ 是接触法制硫酸的催化剂（催化 SO₂ 氧化成 SO₃）。钒的 4 种价态颜色各不相同：V²⁺ 紫、V³⁺ 绿、V⁴⁺ 蓝、V⁵⁺ 黄。',
  },

  /* ============================ 硒 ============================ */
  {
    id: 'se-o2-seo2',
    type: 'combination',
    eq: 'Se + O<sub>2</sub> <span class="c">加热</span> SeO<sub>2</sub>',
    plain: 'Se + O2 → SeO2',
    react: ['Se', 'O2'], prod: ['SeO2'],
    cond: { temp: [200, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '硒在空气中燃烧，火焰呈蓝色，生成白色二氧化硒。',
    micro: [
      'Se 的价电子排布 4s²4p⁴，可失去 4 个电子变成 Se⁴⁺',
      'O₂ 得到 4 个电子变成 2 个 O²⁻',
      'Se⁴⁺ 与 O²⁻ 按 1:2 结合成 SeO₂（V 形，键角 119°）',
    ],
    coef: { react: { Se: 1, O2: 1 }, prod: { SeO2: 1 } },
    state: { Se: 'solid', O2: 'gas' },
    note: '硒是人体必需微量元素（谷胱甘肽过氧化物酶的活性中心），但过量有毒。',
  },
  {
    id: 'se-h2-h2se',
    type: 'combination',
    eq: 'Se + H<sub>2</sub> <span class="c">加热</span> H<sub>2</sub>Se',
    plain: 'Se + H2 → H2Se',
    react: ['Se', 'H2'], prod: ['H2Se'],
    cond: { temp: [200, 600], cat: null, medium: '气固', need: '加热' },
    phen: '硒与氢气在加热下化合，生成有恶臭的硒化氢气体。',
    micro: [
      'H—H 键（74 pm，436 kJ/mol）在加热下断裂',
      'Se 的 4p 轨道与 H 的 1s 轨道重叠',
      '形成两个 H—Se 键（146 pm），键角 91°',
    ],
    coef: { react: { Se: 1, H2: 1 }, prod: { H2Se: 1 } },
    state: { Se: 'solid', H2: 'gas' },
    note: 'H₂Se 的键角 91° 比 H₂O 的 104.5° 小得多——中心原子越大，p 轨道成键越接近 90°。',
  },

  /* ============================ 砷 / 铋 ============================ */
  {
    id: 'as-o2-as2o3',
    type: 'combination',
    eq: '4As + 3O<sub>2</sub> <span class="c">加热</span> 2As<sub>2</sub>O<sub>3</sub>',
    plain: '4As + 3O2 → 2As2O3',
    react: ['As', 'O2'], prod: ['As2O3'],
    cond: { temp: [200, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '砷在空气中燃烧，火焰呈淡蓝色，生成白色三氧化二砷（砒霜）。',
    micro: [
      'As 的价电子排布 4s²4p³，可失去 3 个电子变成 As³⁺',
      '4 个 As 共失去 12 个电子',
      '3 个 O₂ 共得到 12 个电子变成 6 个 O²⁻',
    ],
    coef: { react: { As: 4, O2: 3 }, prod: { As2O3: 2 } },
    state: { As: 'solid', O2: 'gas' },
    note: 'As₂O₃ 就是砒霜，剧毒（LD₅₀ 约 15 mg/kg）。它是两性氧化物，溶于碱生成亚砷酸盐。',
  },
  {
    id: 'as2o3-hcl',
    type: 'metathesis',
    eq: 'As<sub>2</sub>O<sub>3</sub> + 6HCl <span class="c">加热</span> 2AsCl<sub>3</sub> + 3H<sub>2</sub>O',
    plain: 'As2O3 + 6HCl → 2AsCl3 + 3H2O',
    react: ['As2O3', 'HCl'], prod: ['AsCl3', 'H2O'],
    cond: { temp: [20, 200], cat: null, medium: '液相', need: '加热' },
    phen: '白色三氧化二砷溶解，生成无色三氯化砷。',
    micro: [
      'As₂O₃ 中的 O²⁻ 与 H⁺ 结合成水',
      'As³⁺ 与 Cl⁻ 结合成 AsCl₃（三角锥形，键角 98°）',
      '没有电子转移——As 始终是 +3 价',
    ],
    coef: { react: { As2O3: 1, HCl: 6 }, prod: { AsCl3: 2, H2O: 3 } },
    state: { As2O3: 'solid', HCl: 'aq' },
    note: 'AsCl₃ 是液体（沸点 130 ℃），可蒸馏提纯——这是提纯砷的常用方法。',
  },
  {
    id: 'bi-o2-bi2o3',
    type: 'combination',
    eq: '4Bi + 3O<sub>2</sub> <span class="c">加热</span> 2Bi<sub>2</sub>O<sub>3</sub>',
    plain: '4Bi + 3O2 → 2Bi2O3',
    react: ['Bi', 'O2'], prod: ['Bi2O3'],
    cond: { temp: [200, 3000], cat: null, medium: '气固', need: '加热' },
    phen: '铋在空气中加热，生成黄色三氧化二铋。',
    micro: [
      'Bi 的价电子排布 6s²6p³，可失去 3 个电子变成 Bi³⁺',
      '4 个 Bi 共失去 12 个电子',
      '3 个 O₂ 共得到 12 个电子变成 6 个 O²⁻',
    ],
    coef: { react: { Bi: 4, O2: 3 }, prod: { Bi2O3: 2 } },
    state: { Bi: 'solid', O2: 'gas' },
    note: '铋是少数无毒的重金属，它的化合物用于胃药（枸橼酸铋钾）和化妆品。',
  },
  {
    id: 'bi2o3-hcl',
    type: 'metathesis',
    eq: 'Bi<sub>2</sub>O<sub>3</sub> + 6HCl <span class="c">加热</span> 2BiCl<sub>3</sub> + 3H<sub>2</sub>O',
    plain: 'Bi2O3 + 6HCl → 2BiCl3 + 3H2O',
    react: ['Bi2O3', 'HCl'], prod: ['BiCl3', 'H2O'],
    cond: { temp: [20, 200], cat: null, medium: '液相', need: '加热' },
    phen: '黄色三氧化二铋溶解，生成无色三氯化铋。',
    micro: [
      'Bi₂O₃ 是碱性氧化物，O²⁻ 与 H⁺ 结合成水',
      'Bi³⁺ 与 Cl⁻ 结合成 BiCl₃（三角锥形，键角 93°）',
      '没有电子转移——Bi 始终是 +3 价',
    ],
    coef: { react: { Bi2O3: 1, HCl: 6 }, prod: { BiCl3: 2, H2O: 3 } },
    state: { Bi2O3: 'solid', HCl: 'aq' },
    note: 'BiCl₃ 遇水会水解生成白色 BiOCl 沉淀——这是检验 Bi³⁺ 的特征反应。',
  },

  /* ============================ 氙 ============================ */
  {
    id: 'xe-f2-xef2',
    type: 'combination',
    eq: 'Xe + F<sub>2</sub> <span class="c">加热</span> XeF<sub>2</sub>',
    plain: 'Xe + F2 → XeF2',
    react: ['Xe', 'F2'], prod: ['XeF2'],
    cond: { temp: [300, 700], cat: null, medium: '气相', need: '加热（约 400 ℃）' },
    phen: '氙与氟气在加热下化合，生成无色晶体二氟化氙。',
    micro: [
      'Xe 的 5p 轨道电子被 F 的强氧化性拉走 2 个',
      'Xe 变成 +2 价，2 个 F 各得 1 个电子变成 F⁻',
      'Xe 周围 5 个电子域（2 个键 + 3 对孤电子对），孤电子对占赤道位 → 直线形',
    ],
    coef: { react: { Xe: 1, F2: 1 }, prod: { XeF2: 1 } },
    state: { Xe: 'gas', F2: 'gas' },
    note: '1962 年巴特利特发现 XePtF₆ 之前，稀有气体一直被称为「惰性气体」。这个反应彻底打破了「八隅体不可打破」的说法。',
  },
  {
    id: 'xe-f2-xef4',
    type: 'combination',
    eq: 'Xe + 2F<sub>2</sub> <span class="c">加热加压</span> XeF<sub>4</sub>',
    plain: 'Xe + 2F2 → XeF4',
    react: ['Xe', 'F2'], prod: ['XeF4'],
    cond: { temp: [400, 900], cat: null, medium: '气相', need: '加热（约 600 ℃）+ 加压' },
    phen: '氙与过量氟气在加压下化合，生成无色晶体四氟化氙。',
    micro: [
      'Xe 失去 4 个电子变成 +4 价',
      '4 个 F 各得 1 个电子变成 F⁻',
      'Xe 周围 6 个电子域（4 个键 + 2 对孤电子对），孤电子对占轴向 → 平面正方形',
    ],
    coef: { react: { Xe: 1, F2: 2 }, prod: { XeF4: 1 } },
    state: { Xe: 'gas', F2: 'gas' },
    note: '控制氟气用量和压力可以分别得到 XeF₂、XeF₄、XeF₆——产物组成由条件决定，这是配位化学的经典例子。',
  },
  {
    id: 'xe-f2-xef6',
    type: 'combination',
    eq: 'Xe + 3F<sub>2</sub> <span class="c">加热加压</span> XeF<sub>6</sub>',
    plain: 'Xe + 3F2 → XeF6',
    react: ['Xe', 'F2'], prod: ['XeF6'],
    cond: { temp: [300, 900], cat: null, medium: '气相', need: '加热（约 300 ℃）+ 高压（6 MPa）' },
    phen: '氙与过量氟气在高压下化合，生成淡黄色晶体六氟化氙。',
    micro: [
      'Xe 失去 6 个电子变成 +6 价——这是 Xe 的最高价',
      '6 个 F 各得 1 个电子变成 F⁻',
      'Xe 周围 7 个电子域（6 个键 + 1 对孤电子对）→ 变形八面体',
    ],
    coef: { react: { Xe: 1, F2: 3 }, prod: { XeF6: 1 } },
    state: { Xe: 'gas', F2: 'gas' },
    note: 'XeF₆ 是强氟化剂，遇水剧烈水解；它也是唯一稳定的六氟化稀有气体。',
  },

  /* ============================ 金 ============================ */
  {
    id: 'au-cl2-aucl3',
    type: 'combination',
    eq: '2Au + 3Cl<sub>2</sub> <span class="c">加热</span> 2AuCl<sub>3</sub>',
    plain: '2Au + 3Cl2 → 2AuCl3',
    react: ['Au', 'Cl2'], prod: ['AuCl3'],
    cond: { temp: [200, 600], cat: null, medium: '气固', need: '加热' },
    phen: '金在氯气中加热，生成棕红色三氯化金。',
    micro: [
      'Au 的电负性 2.54，比 Cl 的 3.16 低，但仍能被 Cl₂ 氧化',
      '每个 Au 失去 3 个电子变成 Au³⁺',
      '3 个 Cl₂ 共得到 6 个电子变成 6 个 Cl⁻',
      'Au³⁺ 与 Cl⁻ 按 1:3 结合（实际以 Au₂Cl₆ 二聚体存在）',
    ],
    coef: { react: { Au: 2, Cl2: 3 }, prod: { AuCl3: 2 } },
    state: { Au: 'solid', Cl2: 'gas' },
    note: '金不溶于任何单一强酸，但溶于王水（浓硝酸 + 浓盐酸，体积比 1:3）——硝酸氧化金，盐酸提供 Cl⁻ 配位成 AuCl₄⁻。',
  },

  /* ============================ 铂 ============================ */
  {
    id: 'pt-o2-pto2',
    type: 'combination',
    eq: 'Pt + O<sub>2</sub> <span class="c">加热加压</span> PtO<sub>2</sub>',
    plain: 'Pt + O2 → PtO2',
    react: ['Pt', 'O2'], prod: ['PtO2'],
    cond: { temp: [400, 1000], cat: null, medium: '气固', need: '加热 + 加压（约 1 MPa）' },
    phen: '铂在加压氧气中加热到 400 ℃ 以上，表面生成黑色二氧化铂。',
    micro: [
      'Pt 的电负性 2.28，是过渡金属里最高的之一，常温下极难被氧化',
      '加压加温下 Pt 失去 4 个电子变成 Pt⁴⁺',
      'O₂ 得到 4 个电子变成 2 个 O²⁻',
    ],
    coef: { react: { Pt: 1, O2: 1 }, prod: { PtO2: 1 } },
    state: { Pt: 'solid', O2: 'gas' },
    note: 'PtO₂ 又叫「亚当斯催化剂」，是烯烃加氢最常用的催化剂之一。铂的化学惰性使它能做坩埚、电极和首饰。',
  },
];
