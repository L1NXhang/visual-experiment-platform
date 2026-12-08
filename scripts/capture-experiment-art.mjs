#!/usr/bin/env node
/**
 * Capture one real apparatus thumbnail for each student physics experiment.
 *
 * Usage:
 *   node scripts/capture-experiment-art.mjs
 *   node scripts/capture-experiment-art.mjs --only=physics.student-05-spring-force
 *   node scripts/capture-experiment-art.mjs --check
 *   node scripts/capture-experiment-art.mjs --base=http://127.0.0.1:4175
 *
 * Requirements: Node 20+, Playwright (same machine path as the Trae MCP browser),
 * Chromium at CHROME_EXECUTABLE or the bundled local path, Python 3 + Pillow.
 * Nothing in the portal UI is modified. Raw captures and the post-process job
 * file live under the OS temp directory; only WebP files + manifest.json are
 * written to assets/experiment-art/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = path.join(ROOT, 'assets', 'experiments.js');
const ART_DIR = path.join(ROOT, 'assets', 'experiment-art');
const MANIFEST = path.join(ART_DIR, 'manifest.json');
const TEMP_DIR = path.join(os.tmpdir(), 'vep-experiment-art');
const PLAYWRIGHT = process.env.PLAYWRIGHT_MODULE ||
  'file:///C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const CHROME = process.env.CHROME_EXECUTABLE ||
  'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const hit = args.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const CHECK = args.includes('--check');
const REUSE_RAW = args.includes('--reuse-raw');
const BASE = argValue('base', 'http://127.0.0.1:4174').replace(/\/$/, '');
const WAIT_MS = Number(argValue('wait', '6500'));
const OUT_SIZE = Math.max(480, Math.min(1024, Number(argValue('size', '640')) || 640));
const ONLY_VALUES = args.filter(a => a.startsWith('--only=')).map(a => a.slice(7));

// Cameras are presets exposed by each experiment itself. A few scenes need a
// direct pose. "full" keeps the complete central canvas for manual review.
const SHOTS = {
  '01': { cam: 'oblique' },
  '02': { cam: 'tape' },
  '03': { cam: 'follow', crop: [0.08, 0.12, 0.88, 0.48] },
  '04': { cam: 'tape' },
  '05': { cam: 'read' },
  '06': { cam: 'tape', crop: [0.04, 0.10, 0.92, 0.50] },
  '07': { cam: 'top' },
  '08': { cam: 'close' },
  '09': { position: [0.32, 0.82, 1.35], target: [0, 0.55, 0.02] },
  '10': { cam: 'oblique' },
  '11': { cam: 'oblique' },
  '12': { cam: 'dial' },
  '13': { cam: 'bulb' },
  '14': { cam: 'gate' },
  '15': { cam: 'close' },
  '16': { cam: 'oblique' },
  '17': { cam: 'oblique' },
  '18': { cam: 'oblique' },
  '19': { cam: 'top' },
  '20': { cam: 'oblique' },
  '21': { cam: 'oblique' },
  '22': { position: [0.86, 1.18, 2.15], target: [0.22, 0.72, 0.04] },
  '23': { cam: 'oblique' },
  '24': { cam: 'close', prepare: 'refractionBrick', needsReview: true },
  '25': { cam: 'oblique' },
  '26': { cam: 'close' },
  '27': { cam: 'beaker' },
  '28': { cam: 'stage' },
  '29': { cam: 'oblique' },
  '30': { cam: 'tube' },
  '31': { cam: 'oblique' },
  '32': { cam: 'oblique' },
  '33': { cam: 'balance' },
  '34': { cam: 'oblique' },
};

function loadRegistry() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(REGISTRY, 'utf8'), sandbox, { filename: REGISTRY });
  return sandbox.window.__EXPERIMENTS__
    .filter(x => x.id.startsWith('physics.student-'))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readManifest() {
  if (!fs.existsSync(MANIFEST)) return { version: 1, generatedAt: null, items: {} };
  return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
}

function check() {
  const registry = loadRegistry();
  const manifest = readManifest();
  const items = manifest.items || {};
  const errors = [];
  const ids = Object.keys(items);
  if (ids.length < 34) errors.push(`manifest has ${ids.length} items, expected at least 34`);
  for (const exp of registry) {
    if (!items[exp.id]) errors.push(`missing registry experiment: ${exp.id}`);
  }
  const hashes = new Map();
  let bytes = 0;
  let review = 0;
  for (const [id, item] of Object.entries(items)) {
    if (!item.file || !item.sha256 || !item.source || !item.title) {
      errors.push(`${id}: missing required manifest field`);
      continue;
    }
    const file = path.isAbsolute(item.file) ? item.file : path.join(ROOT, item.file);
    if (!fs.existsSync(file)) {
      errors.push(`${id}: file not found: ${item.file}`);
      continue;
    }
    const actual = sha256(file);
    if (actual !== item.sha256) errors.push(`${id}: sha256 mismatch`);
    if (hashes.has(actual)) errors.push(`${id}: exact duplicate of ${hashes.get(actual)}`);
    hashes.set(actual, id);
    bytes += fs.statSync(file).size;
    if (item.needsReview) review++;
  }
  if (manifest.transparent !== undefined && manifest.transparent !== false) {
    errors.push('top-level transparent must be false when present');
  }
  const manifestJS = path.join(ART_DIR, 'manifest.js');
  if (!fs.existsSync(manifestJS) || !fs.readFileSync(manifestJS, 'utf8').includes('window.__EXPERIMENT_ART__=')) {
    errors.push('manifest.js missing; rerun the capture script to generate it');
  }
  if (errors.length) {
    console.error(`CHECK FAILED (${errors.length})`);
    for (const e of errors) console.error(' - ' + e);
    process.exit(1);
  }
  console.log(`CHECK OK: ${ids.length} items, ${(bytes / 1024 / 1024).toFixed(2)} MiB, ${review} needsReview, all hashes unique and valid.`);
}

const PY_POST = String.raw`
import json, sys
from pathlib import Path
from PIL import Image, ImageFilter, ImageStat, ImageChops

job_path, size = sys.argv[1], int(sys.argv[2])
jobs = json.loads(Path(job_path).read_text(encoding='utf-8'))

def trim_uniform(im):
    """Trim only outer wall-like blank bands; never cut inside the apparatus."""
    w, h = im.size
    patches = []
    for box in [(0, 0, min(48, w), min(48, h)), (max(0, w-48), 0, w, min(48, h))]:
        p = im.crop(box).resize((1, 1), Image.Resampling.BOX)
        patches.append(p.getpixel((0, 0)))
    bg = tuple(round(sum(p[i] for p in patches) / len(patches)) for i in range(3))
    bg_img = Image.new('RGB', im.size, bg)
    diff = ImageChops.difference(im, bg_img).convert('L')
    # Low threshold keeps shadows and pale glass; row/column ratio rejects noise.
    mask = diff.point(lambda v: 255 if v > 13 else 0)
    bbox = mask.getbbox()
    if not bbox:
        return im
    l, t, r, b = bbox
    pad = max(10, round(min(w, h) * 0.025))
    l, t = max(0, l-pad), max(0, t-pad)
    r, b = min(w, r+pad), min(h, b+pad)
    # Do not make a dramatic tight crop from a nearly empty detection.
    if (r-l) < w * 0.35 or (b-t) < h * 0.25:
        return im
    return im.crop((l, t, r, b))

for job in jobs:
    im = Image.open(job['input']).convert('RGB')
    if job.get('crop'):
        x, y, w, h = job['crop']
        W, H = im.size
        im = im.crop((round(x*W), round(y*H), round((x+w)*W), round((y+h)*H)))
    if not job.get('full'):
        im = trim_uniform(im)
    # Square card art. Keep the entire real frame; if conservative trimming
    # changed the aspect ratio, pad with the sampled outer wall colour.
    from PIL import ImageOps
    canvas = (size, size)
    edge = im.crop((0, 0, min(24, im.width), min(24, im.height))).resize((1, 1), Image.Resampling.BOX)
    bg = Image.new('RGB', canvas, edge.getpixel((0, 0)))
    fg = ImageOps.contain(im, canvas, Image.Resampling.LANCZOS)
    bg.paste(fg, ((size-fg.width)//2, (size-fg.height)//2))
    out = Path(job['output'])
    out.parent.mkdir(parents=True, exist_ok=True)
    bg.save(out, 'WEBP', quality=89, method=6)
    stat = ImageStat.Stat(bg)
    if sum(stat.stddev) < 5:
        print('WARN blank-looking image: ' + str(out), file=sys.stderr)
print(f'POST OK: {len(jobs)} images at {canvas[0]}x{canvas[1]}')
`;

function postProcess(jobs) {
  if (!jobs.length) return;
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  const jobFile = path.join(TEMP_DIR, 'post-jobs.json');
  fs.writeFileSync(jobFile, JSON.stringify(jobs, null, 2));
  const codeFile = path.join(TEMP_DIR, 'post-process.py');
  fs.writeFileSync(codeFile, PY_POST);
  const candidates = process.platform === 'win32' ? ['python', 'py -3'] : ['python3', 'python'];
  let result;
  let lastError;
  for (const cmd of candidates) {
    const [exe, ...prefix] = cmd.split(' ');
    result = spawnSync(exe, [...prefix, codeFile, jobFile, String(OUT_SIZE)], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error?.code === 'ENOENT') { lastError = result.error; continue; }
    break;
  }
  if (!result || result.status !== 0) {
    console.error(result?.stdout || '');
    console.error(result?.stderr || lastError?.message || 'Pillow post-processing failed');
    throw new Error('Python 3 + Pillow is required for cropping/WebP output');
  }
  if (result.stdout.trim()) console.log(result.stdout.trim());
  if (result.stderr.trim()) console.error(result.stderr.trim());
}

async function capture() {
  const registry = loadRegistry();
  const selected = ONLY_VALUES.length
    ? registry.filter(exp => ONLY_VALUES.some(q => exp.id.includes(q) || exp.entry.includes(q)))
    : registry;
  if (!selected.length) throw new Error(`no experiment matched --only=${ONLY_VALUES.join(',')}`);
  if (!fs.existsSync(CHROME)) throw new Error(`Chromium not found: ${CHROME}`);
  fs.mkdirSync(ART_DIR, { recursive: true });
  fs.mkdirSync(path.join(TEMP_DIR, 'raw'), { recursive: true });

  const playwrightUrl = PLAYWRIGHT.startsWith('file:') ? PLAYWRIGHT : pathToFileURL(PLAYWRIGHT).href;
  const { chromium } = await import(playwrightUrl);
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const previous = readManifest();
  const items = { ...(previous.items || {}) };
  const postJobs = [];
  const failures = [];
  const started = Date.now();

  try {
    for (let i = 0; i < selected.length; i++) {
      const exp = selected[i];
      const num = exp.id.match(/student-(\d+)/)?.[1];
      const shot = SHOTS[num] || { cam: 'oblique' };
      const stem = exp.id.replace('physics.', '');
      const rawFile = path.join(TEMP_DIR, 'raw', `${stem}.png`);
      const outRel = `assets/experiment-art/${stem}.webp`;
      const outFile = path.join(ROOT, outRel);
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
      page.setDefaultTimeout(30000);
      try {
        const url = `${BASE}/#/experiment/${encodeURIComponent(exp.id)}`;
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(WAIT_MS);
        const frame = page.frames().find(f => f.url().includes(exp.entry.split('/').slice(0, -1).join('/'))) ||
          page.frames().find(f => f.url().includes('/experiments/physics/student-'));
        if (!frame) throw new Error('experiment iframe not found');
        await frame.waitForFunction(() => {
          const c = document.querySelector('#gl') || document.querySelector('#stage canvas') || document.querySelector('canvas');
          return !!c && c.width > 100 && c.height > 100;
        }, null, { timeout: 30000 });

        const rect = await frame.evaluate(() => {
          const css = `
            header,footer,#left,#right,#modes,#cam-presets,#mode-tip,#hud,#hint,#gl-badge,#toast,.toast {
              display:none !important;
            }
            #app,#app.no-left,#app.no-right {
              grid-template-columns:0 1fr 0 !important;
              grid-template-rows:0 1fr 0 !important;
              height:100vh !important;
              transition:none !important;
            }
            #stage {
              grid-column:2 !important; grid-row:2 !important;
              width:1000px !important; height:1000px !important;
              max-width:100vw !important; max-height:100vh !important;
              justify-self:center !important; align-self:center !important;
            }`;
          const style = document.createElement('style');
          style.id = 'experiment-art-capture-style';
          style.textContent = css;
          document.head.appendChild(style);
          const stage = document.querySelector('#stage');
          const canvas = document.querySelector('#gl') || stage?.querySelector('canvas');
          if (stage) {
            for (const el of [...stage.children]) {
              if (el === canvas || el.contains(canvas)) continue;
              if (getComputedStyle(el).position === 'absolute') el.style.setProperty('display', 'none', 'important');
            }
          }
          const r = stage.getBoundingClientRect();
          return { x:r.x, y:r.y, width:r.width, height:r.height };
        });
        if (rect.width < 400 || rect.height < 300 || rect.x < -1 || rect.y < -1) {
          throw new Error(`bad stage rectangle ${JSON.stringify(rect)}`);
        }

        if (shot.prepare === 'refractionBrick') {
          await frame.evaluate(() => {
            const lab = window.__lab;
            if (!lab) return;
            // The guided experiment starts before the glass brick is placed.
            // Advance its own state machine to step 2 and show the real brick.
            if (lab.sim?.step < 2 && typeof lab.doStep === 'function') lab.doStep();
            if (lab.sim) lab.sim.brickOn = true;
            if (lab.brick) lab.brick.visible = true;
          });
          await page.waitForTimeout(500);
        }

        if (shot.cam) {
          const clicked = await frame.evaluate(cam => {
            const b = document.querySelector(`[data-cam="${cam}"]`);
            if (!b) return false;
            b.click();
            return true;
          }, shot.cam);
          if (!clicked) console.warn(`  ! ${num}: camera preset "${shot.cam}" absent; using initial view`);
        } else if (shot.position) {
          await frame.evaluate(({ position, target }) => {
            const lab = window.__lab;
            if (!lab?.camera || !lab?.controls) return;
            lab.camAnim = null;
            lab.camera.position.set(...position);
            lab.controls.target.set(...target);
            lab.camera.lookAt(...target);
            lab.controls.update();
          }, shot);
        }

        await frame.evaluate(() => {
          const lab = window.__lab;
          if (!lab?.renderer || !lab?.scene) return;
          const T = lab.THREE;
          const dark = new T.Color(0x11161d);
          lab.scene.background = dark;
          if (lab.scene.fog?.color) lab.scene.fog.color.copy(dark);
          lab.renderer.setClearColor(dark, 1);
          // Remove only the enormous room shell (floor/wall planes). Tables,
          // rails, boards and all apparatus are well below this size threshold.
          const box = new T.Box3();
          const size = new T.Vector3();
          lab.scene.traverse(o => {
            if (!o.isMesh || o.isSprite || !o.visible || !o.geometry) return;
            const kind = o.geometry.type || '';
            if (!/Plane|Box|Circle/.test(kind)) return;
            try {
              box.setFromObject(o);
              if (box.isEmpty()) return;
              box.getSize(size);
              if (Math.max(size.x, size.y, size.z) > 7) o.visible = false;
            } catch {}
          });
          if (!lab.renderer.__artHooked) {
            const original = lab.renderer.render.bind(lab.renderer);
            lab.renderer.render = (scene, camera) => {
              // Text sprites are annotations, not apparatus. Rulers, gauges and
              // optical beams are geometry/textures and remain untouched.
              scene.traverse(o => { if (o.isSprite) o.visible = false; });
              return original(scene, camera);
            };
            lab.renderer.__artHooked = true;
          }
        });
        await page.waitForTimeout(shot.cam || shot.position ? 1900 : 900);
        if (!REUSE_RAW) {
          await page.screenshot({ path: rawFile, clip: rect, animations: 'disabled' });
        } else if (!fs.existsSync(rawFile)) {
          throw new Error(`--reuse-raw but missing ${rawFile}`);
        }
        postJobs.push({
          input: rawFile,
          output: outFile,
          full: !!shot.full,
          crop: shot.crop || null,
        });
        console.log(`[${i + 1}/${selected.length}] ${num} OK ${exp.title} (${shot.cam || 'custom'})`);
      } catch (error) {
        failures.push({ id: exp.id, error: error.message });
        console.error(`[${i + 1}/${selected.length}] ${num} FAIL ${error.message.slice(0, 240)}`);
        try { await page.screenshot({ path: path.join(TEMP_DIR, 'raw', `${stem}-FAIL.png`) }); } catch {}
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  // Process only after the browser closes, keeping its peak memory lower.
  postProcess(postJobs);
  for (const job of postJobs) {
    const exp = selected.find(e => path.join(ROOT, `assets/experiment-art/${e.id.replace('physics.', '')}.webp`) === job.output);
    if (!exp || !fs.existsSync(job.output)) continue;
    const num = exp.id.match(/student-(\d+)/)?.[1];
    items[exp.id] = {
      file: `assets/experiment-art/${path.basename(job.output)}`,
      source: exp.entry,
      title: exp.title,
      needsReview: !!SHOTS[num]?.needsReview,
      transparent: false,
      sha256: sha256(job.output),
    };
  }
  const manifestData = {
    version: 1,
    generatedAt: new Date().toISOString(),
    items,
  };
  const manifestJSON = JSON.stringify(manifestData, null, 2) + '\n';
  fs.writeFileSync(MANIFEST, manifestJSON, 'utf8');
  fs.writeFileSync(path.join(ART_DIR, 'manifest.js'), `// 由 capture-experiment-art.mjs 自动生成，请勿手改。\nwindow.__EXPERIMENT_ART__=${JSON.stringify(manifestData)};\n`, 'utf8');
  const elapsed = ((Date.now() - started) / 1000).toFixed(0);
  console.log(`Manifest: ${MANIFEST}`);
  console.log(`Captured ${postJobs.length}/${selected.length} in ${elapsed}s; manifest now has ${Object.keys(items).length} items.`);
  if (failures.length) {
    fs.writeFileSync(path.join(TEMP_DIR, 'failures.json'), JSON.stringify(failures, null, 2));
    throw new Error(`${failures.length} capture(s) failed; previous images were retained where available`);
  }
}

try {
  if (CHECK) check();
  else await capture();
} catch (error) {
  console.error(error.stack || error.message);
  process.exit(1);
}
