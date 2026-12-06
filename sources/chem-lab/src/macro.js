/**
 * macro.js — 微观（atom-lab）↔ 宏观（同学的三维实验台）对应关系
 *
 * 这是两个项目之间**唯一**的耦合点，而且只是数据耦合：
 * 这里只存「哪个反应能在哪个宏观实验里看到」，不引用对方的任何代码。
 * 两边技术栈差 21 个 three 版本（0.170 ESM vs r149 UMD），不合并代码，只做跳转。
 *
 * 路径约定（与服务器 /var/www/chemlab/ 的布局一致）：
 *   /atom-lab/index.html   ← 本项目
 *   /lab/<实验>.html        ← 同学的宏观实验台
 * 所以从本项目跳出去是 ../lab/xxx.html，从那边跳回来是 ../atom-lab/index.html#rx=<反应 id>。
 *
 * 收录原则：**只写宏观页里真实存在的步骤**。
 * 映射是给教学用的，写错了比不写更糟——比如氯气性质页里并没有「氢气在氯气中燃烧」，
 * 那就不能把 h2-cl2-hcl 挂上去。
 */

/** 宏观实验页 */
export const MACRO_LABS = {
  'ammonia-fountain': {
    title: '氨气的喷泉实验',
    path: '../lab/ammonia-fountain.html',
    blurb: '倒置烧瓶里充满氨气，挤入少量水后氨气大量溶解、瓶内压强骤降，大气压把烧杯里的水压进烧瓶形成喷泉；酚酞遇碱变红。',
  },
  'chlorine-preparation': {
    title: '氯气的实验室制备',
    path: '../lab/chlorine-preparation.html',
    blurb: '二氧化锰与浓盐酸共热制氯气，经饱和食盐水除 HCl、浓硫酸干燥后向上排空气法收集，尾气用 NaOH 溶液吸收。',
  },
  'chlorine-properties': {
    title: '氯气的制备与性质验证',
    path: '../lab/chlorine-properties.html',
    blurb: '制得氯气后依次验证：干燥布条不褪色、湿润布条褪色、湿润淀粉-KI 试纸变蓝、湿润蓝色石蕊试纸先变红后褪色。',
  },
};

/**
 * 反应 id → 它在哪个宏观实验里出现、对应哪一步。
 * watch 写「在实验台上该看什么」，不重复反应库里已有的现象描述。
 */
export const MACRO_OF = {
  // ---- 氨气喷泉 ----
  'nh3-h2o': [
    { lab: 'ammonia-fountain', watch: '整个喷泉的成因：氨气溶于水使瓶内气体骤减，压强骤降，大气压把水压上来；酚酞变红来自这一步生成的 OH⁻。' },
  ],
  'nh4cl-caoh2': [
    { lab: 'ammonia-fountain', watch: '瓶里的氨气就是用这个反应制出来的（固体加热，碱石灰干燥）。' },
  ],
  'nh4cl-naoh': [
    { lab: 'ammonia-fountain', watch: '同样是实验室制氨气的方法；常用于检验 NH₄⁺。' },
  ],
  'n2-h2-nh3': [
    { lab: 'ammonia-fountain', watch: '工业上氨的来源（哈伯法）。实验台里的氨气不是这样制的，但氨分子就是这么来的。' },
  ],

  // ---- 氯气制备 ----
  'mno2-hcl': [
    { lab: 'chlorine-preparation', watch: '制气的主反应：加热到 60 ℃ 以上、浓盐酸逐滴滴下才明显产气；瓶内固体由黑色逐渐变为浅粉色 MnCl₂。' },
    { lab: 'chlorine-properties', watch: '性质验证实验用的氯气也是这个反应制的，先制气、后验证。' },
  ],
  'cl2-naoh': [
    { lab: 'chlorine-preparation', watch: '尾气吸收：倒置漏斗边缘刚好接触液面，氯气被 NaOH 溶液吸收掉。' },
    { lab: 'chlorine-properties', watch: '尾气吸收瓶里的 NaOH 溶液，实验结束时液面会上升。' },
  ],
  'cl2-h2o': [
    { lab: 'chlorine-properties', watch: '湿润布条褪色、湿润蓝色石蕊试纸先变红后褪色——都来自这一步生成的 HClO。干燥布条不褪色。' },
    { lab: 'chlorine-preparation', watch: '除杂用饱和食盐水而不是清水：Cl₂ 在饱和食盐水中溶解度很小（大量 Cl⁻ 抑制这个平衡），HCl 却极易溶。' },
  ],
  'cl2-ki': [
    { lab: 'chlorine-properties', watch: '湿润的淀粉-KI 试纸变蓝：生成的 I₂ 遇淀粉显蓝色。集气瓶验满也用这张试纸。' },
  ],
};

/** 某个反应能跳到哪些宏观实验（没有就返回空数组） */
export function macroLinksOf(rxId) {
  const list = MACRO_OF[rxId];
  if (!list) return [];
  return list
    .map((m) => {
      const lab = MACRO_LABS[m.lab];
      return lab ? { id: m.lab, title: lab.title, path: lab.path, blurb: lab.blurb, watch: m.watch } : null;
    })
    .filter(Boolean);
}

/** 某个宏观实验涉及哪些反应（注入宏观页的跳转按钮时用） */
export function reactionsOfLab(labId) {
  const out = [];
  for (const [rid, list] of Object.entries(MACRO_OF)) {
    for (const m of list) if (m.lab === labId) out.push({ id: rid, watch: m.watch });
  }
  return out;
}

/** 供自检用：映射里引用的实验页和反应 id 是否都真实存在 */
export function auditMacro(REACTIONS) {
  const rxIds = new Set(REACTIONS.map((r) => r.id));
  const problems = [];
  for (const [rid, list] of Object.entries(MACRO_OF)) {
    if (!rxIds.has(rid)) problems.push(`映射里的反应 ${rid} 在反应库中不存在`);
    for (const m of list) if (!MACRO_LABS[m.lab]) problems.push(`${rid} 指向未定义的实验页 ${m.lab}`);
  }
  return problems;
}
