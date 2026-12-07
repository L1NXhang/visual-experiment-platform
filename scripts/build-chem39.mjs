#!/usr/bin/env node
// 从 39 实验单文件的 payload 提取权威目录，生成门户使用的 assets/chem39.js
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "experiments/chemistry/macro/chem-virtual-lab/index.html");
const output = path.join(root, "assets/chem39.js");
const checkOnly = process.argv.includes("--check");

const html = await readFile(source, "utf8");
const match = html.match(/<script id="payload" type="application\/octet-stream">([\s\S]*?)<\/script>/);
if (!match) throw new Error("39 实验页面中找不到 payload");
const data = JSON.parse(zlib.inflateSync(Buffer.from(match[1].trim(), "base64")).toString("utf8"));
if (!Array.isArray(data.exps) || !Array.isArray(data.cats)) throw new Error("payload 结构不完整");

const categories = data.cats.map((cat) => ({ id: cat.id, name: cat.name, color: cat.color || null }));
const categoryNames = new Map(categories.map((cat) => [cat.id, cat.name]));
const experiments = data.exps.map((exp) => {
  if (!categoryNames.has(exp.cat)) throw new Error(`未知分类：${exp.cat}（${exp.title}）`);
  return {
    num: String(exp.num).padStart(2, "0"),
    title: exp.title,
    slug: exp.slug,
    category: exp.cat,
    categoryName: categoryNames.get(exp.cat),
  };
});

const banner = "// 此文件由 scripts/build-chem39.mjs 从 39 实验页面 payload 自动生成，请勿手动编辑。\n";
const content = `${banner}window.__CHEM39__ = ${JSON.stringify({ categories, experiments }, null, 2)};\n`;

if (checkOnly) {
  let current = "";
  try {
    current = await readFile(output, "utf8");
  } catch {
    // 文件尚不存在。
  }
  if (current !== content) {
    console.error("assets/chem39.js 不是最新版本，请运行 npm run build:chem39。");
    process.exit(1);
  }
  console.log(`39 实验目录检查通过：${experiments.length} 个实验，${categories.length} 个类别。`);
} else {
  await writeFile(output, content, "utf8");
  console.log(`已生成 ${path.relative(root, output)}：${experiments.length} 个实验，${categories.length} 个类别。`);
}
