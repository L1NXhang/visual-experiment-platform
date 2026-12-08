#!/usr/bin/env node
// 从全息实验室的注册表与各实验 meta 生成门户导览，避免手工维护 42 个实验名称。
import { readFile, writeFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.join(root, "sources", "holo-phys-lab", "src", "experiments");
const registryFile = path.join(sourceRoot, "registry.js");
const outputFile = path.join(root, "assets", "holo-catalog.js");
const checkOnly = process.argv.includes("--check");

const registry = await readFile(registryFile, "utf8");
const categories = [...registry.matchAll(/\{\s*id:\s*["']([^"']+)["']\s*,\s*name:\s*["']([^"']+)["']\s*,\s*en:\s*["']([^"']+)["']/g)]
  .map((match) => ({ id: match[1], name: match[2], en: match[3] }));
const registrations = [...registry.matchAll(/station\((\w+),\s*["']([^"']+)["']/g)];

function readMetaField(block, key) {
  const match = block.match(new RegExp(`\\b${key}:\\s*(['"\`])((?:\\\\.|(?!\\1)[\\s\\S])*?)\\1`));
  if (!match) return "";
  return match[2].replace(/\\(['"\`\\])/g, "$1").replace(/\\n/g, " ").trim();
}

const experiments = [];
for (const [index, registration] of registrations.entries()) {
  const [, folder, category] = registration;
  const entryFile = path.join(sourceRoot, folder, "index.js");
  let source;
  try {
    source = await readFile(entryFile, "utf8");
  } catch {
    throw new Error(`无法读取实验源码：${path.relative(root, entryFile)}`);
  }
  const metaMatch = source.match(/export\s+const\s+meta\s*=\s*\{([\s\S]*?)\n\s*\};/);
  if (!metaMatch) throw new Error(`${folder}: 未找到 export const meta`);
  const meta = metaMatch[1];
  const id = readMetaField(meta, "id") || folder;
  const name = readMetaField(meta, "name");
  if (!name) throw new Error(`${folder}: meta.name 为空`);
  experiments.push({
    no: index + 1,
    id,
    name,
    en: readMetaField(meta, "en"),
    tagline: readMetaField(meta, "tagline"),
    category,
  });
}

if (experiments.length !== 42) throw new Error(`预期 42 个实验站，实际解析到 ${experiments.length} 个`);
if (new Set(experiments.map((item) => item.id)).size !== experiments.length) {
  throw new Error("实验站 id 存在重复");
}
for (const category of categories) {
  if (!experiments.some((item) => item.category === category.id)) {
    throw new Error(`分类没有实验站：${category.id}`);
  }
}

const payload = { categories, experiments };
const output = `// 此文件由 scripts/build-holo-catalog.mjs 自动生成，请勿手动编辑。\nwindow.__HOLO_CATALOG__ = ${JSON.stringify(payload, null, 2)
  .replaceAll("<", "\\u003c")
  .replaceAll(">", "\\u003e")
  .replaceAll("&", "\\u0026")};\n`;

let current = "";
try {
  await access(outputFile, constants.F_OK);
  current = await readFile(outputFile, "utf8");
} catch {}

if (checkOnly) {
  if (current !== output) {
    console.error("assets/holo-catalog.js 不是最新版本，请运行 npm run build:holo-catalog。");
    process.exit(1);
  }
  console.log(`全息导览检查通过：${experiments.length} 个实验站，${categories.length} 个领域。`);
} else {
  await writeFile(outputFile, output, "utf8");
  console.log(`已生成 ${path.relative(root, outputFile)}：${experiments.length} 个实验站。`);
}
