#!/usr/bin/env node
import { readdir, readFile, writeFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const experimentsRoot = path.join(root, "experiments");
const outputFile = path.join(root, "assets", "experiments.js");
const checkOnly = process.argv.includes("--check");
const errors = [];

const isDirectory = async (entry) => entry.isDirectory();
const exists = async (file) => {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
};

async function findManifests(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const manifests = [];
  for (const entry of entries) {
    if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const manifestPath = path.join(fullPath, "experiment.json");
      if (await exists(manifestPath)) {
        manifests.push({ directory: fullPath, manifestPath });
      } else {
        manifests.push(...await findManifests(fullPath));
      }
    }
  }
  return manifests;
}

function fail(manifestPath, message) {
  errors.push(`${path.relative(root, manifestPath)}: ${message}`);
}

const manifests = await findManifests(experimentsRoot);
const experiments = [];
const ids = new Set();

for (const { directory, manifestPath } of manifests) {
  let data;
  try {
    data = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    fail(manifestPath, `JSON 解析失败：${error.message}`);
    continue;
  }

  const relativeDirectory = path.relative(root, directory).split(path.sep).join("/");
  const expectedSubject = relativeDirectory.startsWith("experiments/physics/")
    ? "physics"
    : relativeDirectory.startsWith("experiments/chemistry/")
      ? "chemistry"
      : null;
  const expectedGroup = relativeDirectory.startsWith("experiments/chemistry/macro/")
    ? "macro"
    : relativeDirectory.startsWith("experiments/chemistry/micro/")
      ? "micro"
      : null;

  if (data.schemaVersion !== 1) fail(manifestPath, "schemaVersion 必须为 1");
  if (typeof data.id !== "string" || !/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/.test(data.id)) {
    fail(manifestPath, "id 应为点分小写格式，例如 physics.reflection 或 chemistry.macro.chlorine-preparation");
  }
  if (data.subject === "physics" && !data.id.startsWith("physics.")) {
    fail(manifestPath, "物理实验 id 必须以 physics. 开头");
  }
  if (data.subject === "chemistry" && !data.id.startsWith(`chemistry.${expectedGroup}.`)) {
    fail(manifestPath, `化学实验 id 必须以 chemistry.${expectedGroup}. 开头`);
  }
  if (ids.has(data.id)) fail(manifestPath, `id 重复：${data.id}`);
  ids.add(data.id);
  if (typeof data.title !== "string" || !data.title.trim()) fail(manifestPath, "title 不能为空");
  if (!["physics", "chemistry"].includes(data.subject)) {
    fail(manifestPath, "subject 只能是 physics 或 chemistry");
  }
  if (data.subject !== expectedSubject) {
    fail(manifestPath, `subject 与目录不一致，应为 ${expectedSubject}`);
  }
  if (data.subject === "chemistry" && !["macro", "micro"].includes(data.group)) {
    fail(manifestPath, "化学实验的 group 只能是 macro 或 micro");
  }
  if (data.subject === "chemistry" && data.group !== expectedGroup) {
    fail(manifestPath, `group 与目录不一致，应为 ${expectedGroup}`);
  }
  if (data.subject === "physics") {
    if (!["holo", "astro", "general"].includes(data.group)) {
      fail(manifestPath, "物理实验的 group 只能是 holo、astro 或 general");
    }
  }
  if (!Array.isArray(data.tags) || data.tags.some((tag) => typeof tag !== "string")) {
    fail(manifestPath, "tags 必须是字符串数组");
  }
  if (typeof data.description !== "string" || !data.description.trim()) {
    fail(manifestPath, "description 不能为空");
  }
  if (!["ready", "pending"].includes(data.status)) {
    fail(manifestPath, "status 只能是 ready 或 pending");
  }
  if (data.order !== undefined && (typeof data.order !== "number" || !Number.isFinite(data.order))) {
    fail(manifestPath, "order 必须是数字");
  }

  const entry = data.entry ?? "index.html";
  if (typeof entry !== "string" || entry.startsWith("/") || entry.includes("..")) {
    fail(manifestPath, "entry 必须是实验目录内的相对路径");
  }
  const entryPath = path.resolve(directory, entry);
  if (!entryPath.startsWith(`${directory}${path.sep}`)) {
    fail(manifestPath, "entry 不能超出实验目录");
  }
  const entryExists = await exists(entryPath);
  if (data.status === "ready" && !entryExists) {
    fail(manifestPath, `status 为 ready，但入口文件不存在：${entry}`);
  }

  let art = null;
  if (data.art !== undefined) {
    if (typeof data.art !== "string" || data.art.startsWith("/") || data.art.includes("..")) {
      fail(manifestPath, "art 必须是仓库内的相对路径，例如 assets/art/solar-system.png");
    } else if (!(await exists(path.resolve(root, data.art)))) {
      fail(manifestPath, `art 指向的文件不存在：${data.art}`);
    } else {
      art = data.art;
    }
  }

  experiments.push({
    id: data.id,
    title: data.title,
    subtitle: typeof data.subtitle === "string" ? data.subtitle : "",
    subject: data.subject,
    group: data.group ?? null,
    tags: [...new Set(data.tags ?? [])],
    description: data.description,
    status: data.status,
    art,
    order: data.order ?? 999,
    directory: relativeDirectory,
    entry: data.status === "ready" ? `${relativeDirectory}/${entry}` : null,
  });
}

experiments.sort((a, b) =>
  a.subject.localeCompare(b.subject) ||
  String(a.group).localeCompare(String(b.group)) ||
  a.order - b.order ||
  a.title.localeCompare(b.title, "zh-CN")
);

if (errors.length) {
  console.error(`\n实验清单校验失败（${errors.length} 项）：`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const json = JSON.stringify(experiments, null, 2)
  .replaceAll("<", "\\u003c")
  .replaceAll(">", "\\u003e")
  .replaceAll("&", "\\u0026")
  .replaceAll("\u2028", "\\u2028")
  .replaceAll("\u2029", "\\u2029");
const output = `// 此文件由 scripts/build-registry.mjs 自动生成，请勿手动编辑。\nwindow.__EXPERIMENTS__ = ${json};\n`;

if (checkOnly) {
  let current = "";
  try {
    current = await readFile(outputFile, "utf8");
  } catch {
    // The generated file does not exist yet.
  }
  if (current !== output) {
    console.error("assets/experiments.js 不是最新版本，请运行 npm run build:registry 后提交。");
    process.exit(1);
  }
  console.log(`清单检查通过：${experiments.length} 个实验，注册表已是最新。`);
} else {
  await writeFile(outputFile, output, "utf8");
  console.log(`已生成 ${path.relative(root, outputFile)}：${experiments.length} 个实验。`);
}
