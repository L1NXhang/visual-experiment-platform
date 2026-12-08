#!/usr/bin/env node
// 给所有独立实验页挂上同一份外壳主题；可重复执行，不改动实验逻辑与画布。
import { readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const experimentsRoot = path.join(root, "experiments");
const checkOnly = process.argv.includes("--check");
const START = "<!-- vep-lab-theme:start -->";
const END = "<!-- vep-lab-theme:end -->";

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (entry.isFile() && entry.name === "index.html") files.push(full);
  }
  return files;
}

const files = (await walk(experimentsRoot))
  .filter((file) => !file.includes(`${path.sep}_template${path.sep}`))
  .sort();

let changed = 0;
for (const file of files) {
  const relativeCss = `${path.relative(path.dirname(file), root).split(path.sep).join("/")}/assets/lab-theme.css`;
  const block = `${START}
<script>
(function () {
  try {
    var off = new URLSearchParams(location.search).get("theme") === "off";
    document.documentElement.setAttribute("data-vep-theme", off ? "off" : "on");
    document.documentElement.setAttribute("data-vep-embedded", window.self !== window.top ? "on" : "off");
  } catch (error) {
    document.documentElement.setAttribute("data-vep-theme", "on");
  }
})();
</script>
<link id="vep-lab-theme" rel="stylesheet" href="${relativeCss}?v=20261208f">
<link id="vep-light-theme" rel="stylesheet" href="${relativeCss.replace(/lab-theme\.css$/, "light-theme.css")}?v=20261208f">
<script id="vep-lab-theme-js" src="${relativeCss.replace(/\.css$/, ".js")}?v=20261208f" defer></script>
${END}`;

  let html = await readFile(file, "utf8");
  const original = html;
  html = html.replace(new RegExp(`${START}[\\s\\S]*?${END}\\s*`, "g"), "");
  if (!/<\/head>/i.test(html)) throw new Error(`找不到 </head>：${file}`);
  html = html.replace(/<\/head>/i, `${block}\n</head>`);

  if (checkOnly) {
    if (html !== original) {
      console.error(`主题未同步：${path.relative(root, file)}`);
      changed++;
    }
  } else if (html !== original) {
    await writeFile(file, html, "utf8");
    changed++;
    console.log(`已注入 ${path.relative(root, file)}`);
  }
}

if (checkOnly && changed) {
  console.error(`${changed} 个实验页需要运行 npm run build:lab-theme。`);
  process.exit(1);
}
console.log(`${checkOnly ? "检查" : "处理"}完成：${files.length} 个实验页${checkOnly ? "" : `，更新 ${changed} 个`}。`);
