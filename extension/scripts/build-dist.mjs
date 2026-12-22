#!/usr/bin/env node
/**
 * Build unified MV3 Chrome/Edge extension into extension/dist/ and verify:
 * 1. Valid MV3 manifest.json
 * 2. Zero `content-visibility: auto` and zero `contain-intrinsic-*` across all dist CSS/JS/HTML
 * 3. Local trilingual dictionary synced into extension/dist/data/poe2_trilingual_dict.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXT_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(EXT_ROOT, '..');
const WXT_OUT = path.join(EXT_ROOT, '.output', 'chrome-mv3');
const DIST_DIR = path.join(EXT_ROOT, 'dist');

console.log('[M3 Build] Running WXT prepare & build (chrome mv3)...');
execSync('npx wxt prepare', { cwd: EXT_ROOT, stdio: 'inherit' });
execSync('npx wxt build -b chrome', { cwd: EXT_ROOT, stdio: 'inherit' });

if (!fs.existsSync(path.join(WXT_OUT, 'manifest.json'))) {
  throw new Error(`Missing built MV3 manifest at ${WXT_OUT}`);
}

// Mirror WXT output cleanly into extension/dist/
function mirrorDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) mirrorDir(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}
fs.rmSync(DIST_DIR, { recursive: true, force: true });
mirrorDir(WXT_OUT, DIST_DIR);

// Copy LICENSE and NOTICE.md into extension/dist/ for open-source compliance
for (const metaFile of ['LICENSE', 'NOTICE.md']) {
  const src = path.join(EXT_ROOT, metaFile);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(DIST_DIR, metaFile));
  }
}

// Sync local trilingual dictionary into extension/dist/data/
const srcDict = path.join(REPO_ROOT, 'assets', 'i18n', 'poe2_trilingual_dict.json');
const dstDictDir = path.join(DIST_DIR, 'data');
fs.mkdirSync(dstDictDir, { recursive: true });
if (fs.existsSync(srcDict)) {
  fs.copyFileSync(srcDict, path.join(dstDictDir, 'poe2_trilingual_dict.json'));
  console.log('[M3 Build] Synced poe2_trilingual_dict.json into extension/dist/data/');
}

// Build compact runtime i18n dictionary (<= 3 MB) for content scripts — eliminates 9.2 MB IPC serialization.
const RUNTIME_MAX_BYTES = 3 * 1024 * 1024;
const runtimeOut = path.join(dstDictDir, 'poe2_runtime_i18n.json');
let runtimeBytes = 0;
if (fs.existsSync(srcDict)) {
  const raw = JSON.parse(fs.readFileSync(srcDict, 'utf8'));
  const trimTail = (row) => {
    while (row.length > 0 && (row[row.length - 1] === '' || row[row.length - 1] == null)) row.pop();
    return row;
  };
  const compact3 = (rows) =>
    (Array.isArray(rows) ? rows : [])
      .filter((r) => r && typeof r === 'object' && r.en)
      .map((r) => trimTail([String(r.en || ''), String(r.zh_cn || ''), String(r.zh_tw || '')]));
  const baseItems = (Array.isArray(raw.base_items) ? raw.base_items : [])
    .filter((r) => r && typeof r === 'object' && r.en)
    .map((r) => trimTail([String(r.metadata_path || ''), String(r.en || ''), String(r.zh_cn || ''), String(r.zh_tw || '')]));
  const tsiSrc = raw.trade_stats_index && typeof raw.trade_stats_index === 'object' ? raw.trade_stats_index : {};
  const tsiArr = [];
  const tsiEnSeen = new Set();
  for (const [sid, st] of Object.entries(tsiSrc)) {
    if (!st || typeof st !== 'object' || !st.en) continue;
    const enStr = String(st.en || '').trim();
    if (!enStr) continue;
    tsiEnSeen.add(enStr.toLowerCase());
    tsiArr.push(trimTail([String(sid), String(st.type || '') === 'explicit' ? 1 : 0, enStr, String(st.zh_cn || '').trim(), String(st.zh_tw || '').trim()]));
  }
  const extraStats = [];
  for (const st of Array.isArray(raw.stats) ? raw.stats : []) {
    if (!st || !Array.isArray(st.trade_stat_ids) || st.trade_stat_ids.length === 0) continue;
    const variants = Array.isArray(st.variants) && st.variants.length > 0 ? st.variants : [st];
    for (const v of variants) {
      if (!v || !v.en || (!v.zh_cn && !v.zh_tw)) continue;
      const en = String(v.en).trim();
      const cn = String(v.zh_cn || '').trim();
      const tw = String(v.zh_tw || '').trim();
      if (!en || (!cn && !tw) || en.includes('\n')) continue;
      const k = en.toLowerCase();
      if (tsiEnSeen.has(k)) continue;
      tsiEnSeen.add(k);
      extraStats.push(trimTail([en, cn, tw]));
    }
  }
  const uniques = compact3(raw.uniques);
  const skills = compact3(raw.skills);
  const supports = compact3(raw.supports);
  const passives = compact3(raw.passives);
  const keywords = compact3(raw.keywords);
  const worldAreas = compact3(raw.world_areas);
  const runtimeDoc = {
    schema_version: 2,
    runtime_compact: true,
    game_version: raw.game_version || '1.0.0c',
    localization_version: raw.localization_version || '',
    buildid: raw.buildid || '',
    generated_at: raw.generated_at || '',
    counts: {
      base_items: baseItems.length,
      uniques: uniques.length,
      skills: skills.length,
      supports: supports.length,
      passives: passives.length,
      keywords: keywords.length,
      world_areas: worldAreas.length,
      trade_stats_compact: tsiArr.length,
      stats_extra_compact: extraStats.length,
    },
    base_items: baseItems,
    uniques,
    skills,
    supports,
    passives,
    keywords,
    world_areas: worldAreas,
    trade_stats_compact: tsiArr,
    stats_extra_compact: extraStats,
  };
  const payload = Buffer.from(JSON.stringify(runtimeDoc), 'utf8');
  runtimeBytes = payload.length;
  if (runtimeBytes > RUNTIME_MAX_BYTES) {
    throw new Error(`poe2_runtime_i18n.json exceeds 3 MB gate: ${runtimeBytes} bytes`);
  }
  fs.writeFileSync(runtimeOut, payload);
  console.log(`[M3 Build] Generated compact poe2_runtime_i18n.json (${runtimeBytes} bytes <= ${RUNTIME_MAX_BYTES}).`);
} else {
  console.warn('[M3 Build] WARN: assets/i18n/poe2_trilingual_dict.json missing, runtime i18n not generated.');
}

// Post-build gate (Blink AXBlockFlowData STATUS_BREAKPOINT crash prevention):
// Scan BOTH source (entrypoints/components/assets/utils/lib/src) AND extension/dist/**/*.{css,js,html}
// for kebab-case AND camelCase offscreen content-visibility/contain-intrinsic declarations (0 hits allowed).
const forbiddenPatterns = [
  /content-visibility\s*:\s*auto/gi,
  /contain-intrinsic-(?:size|block-size|inline-size|width|height)\s*:/gi,
  /\bcontentVisibility\b/g,
  /\bcontainIntrinsic(?:Size|BlockSize|InlineSize|Width|Height)?\b/g,
];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const distFiles = walk(DIST_DIR).filter((f) => /\.(css|js|html)$/i.test(f));
// Strip Tailwind v4's Safari @supports `or (contain-intrinsic-size:1px)` probe (Chromium MV3 never needs it)
for (const file of distFiles) {
  if (/\.css$/i.test(file)) {
    const raw = fs.readFileSync(file, 'utf8');
    const cleaned = raw.replace(/\s*or\s*\(\s*contain-intrinsic-size\s*:\s*1px\s*\)/gi, '');
    if (cleaned !== raw) fs.writeFileSync(file, cleaned, 'utf8');
  }
}

const violations = [];
for (const file of distFiles) {
  const txt = fs.readFileSync(file, 'utf8');
  for (const pat of forbiddenPatterns) {
    pat.lastIndex = 0;
    const m = pat.exec(txt);
    if (m) {
      violations.push(`dist/${path.relative(DIST_DIR, file)}: matched "${m[0]}"`);
    }
  }
}
for (const srcSub of ['entrypoints', 'components', 'assets', 'utils', 'lib', 'src']) {
  const dirPath = path.join(EXT_ROOT, srcSub);
  if (!fs.existsSync(dirPath)) continue;
  for (const file of walk(dirPath).filter((f) => /\.(ts|tsx|vue|css|js|html)$/i.test(f))) {
    const txt = fs.readFileSync(file, 'utf8');
    for (const pat of forbiddenPatterns) {
      pat.lastIndex = 0;
      const m = pat.exec(txt);
      if (m) {
        violations.push(`src/${path.relative(EXT_ROOT, file)}: matched "${m[0]}"`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error('[M3 Build FAIL] Found forbidden Blink-crash CSS/JS in extension source/dist:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}

// Post-process extension/dist/manifest.json:
// 1. Strip unrelated regional domains (qq.com / kakaogames.com) from content_scripts & web_accessible_resources
// 2. Deduplicate repeated matches (e.g. WXT's repeated *://*.pathofexile2.com/* in content-scripts/content.css)
// 3. Enforce closed-loop MV3 manifest audit: web_accessible_resources <-> content_scripts <-> host_permissions
const manifestPath = path.join(DIST_DIR, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const BANNED_DOMAIN_RE = /(?:poe\.game\.qq\.com|kakaogames\.com)/i;

const cleanMatchList = (arr) => {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(arr) ? arr : []) {
    if (typeof item !== 'string' || BANNED_DOMAIN_RE.test(item)) continue;
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
};

if (Array.isArray(manifest.host_permissions)) {
  manifest.host_permissions = cleanMatchList(manifest.host_permissions);
}
if (Array.isArray(manifest.content_scripts)) {
  manifest.content_scripts = manifest.content_scripts
    .map((cs) => {
      const next = { ...cs, matches: cleanMatchList(cs.matches) };
      if (Array.isArray(cs.exclude_matches)) {
        next.exclude_matches = cleanMatchList(cs.exclude_matches);
      }
      return next;
    })
    .filter((cs) => cs.matches.length > 0);
}
if (Array.isArray(manifest.web_accessible_resources)) {
  manifest.web_accessible_resources = manifest.web_accessible_resources
    .map((war) => ({
      ...war,
      resources: Array.from(new Set(Array.isArray(war.resources) ? war.resources : [])),
      matches: cleanMatchList(war.matches),
    }))
    .filter((war) => war.resources.length > 0 && war.matches.length > 0);
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

// v3.2.4：写入扩展版本清单 extension/dist/version.json，供扩展内「检查更新 & 原位升级」本地渠道读取
try {
  const extPkg = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'));
  const extVersion = String(manifest.version || extPkg.version || '').trim();
  let toolboxVersion = extVersion;
  try {
    const rootVersion = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8'));
    if (rootVersion && typeof rootVersion.toolbox_version === 'string') {
      toolboxVersion = rootVersion.toolbox_version.trim();
    }
  } catch {
    // 根版本清单缺失时退回扩展自身版本
  }
  fs.writeFileSync(
    path.join(DIST_DIR, 'version.json'),
    JSON.stringify(
      { version: extVersion, extensionVersion: extVersion, toolboxVersion },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  console.log(`[M3 Build] Wrote extension/dist/version.json (version=${extVersion}, toolboxVersion=${toolboxVersion})`);
} catch (err) {
  console.warn('[M3 Build] WARN: failed to write version.json:', err);
}

// Closed-loop manifest gate
const rawManifestText = fs.readFileSync(manifestPath, 'utf8');
if (BANNED_DOMAIN_RE.test(rawManifestText)) {
  throw new Error('[M3 Build FAIL] Unrelated domain (qq.com/kakaogames.com) still present in dist/manifest.json');
}
const warList = Array.isArray(manifest.web_accessible_resources) ? manifest.web_accessible_resources : [];
const runtimeWar = warList.find(
  (w) => Array.isArray(w.resources) && w.resources.includes('data/poe2_runtime_i18n.json'),
);
if (!runtimeWar) {
  throw new Error('[M3 Build FAIL] dist/manifest.json web_accessible_resources missing data/poe2_runtime_i18n.json');
}
const unifiedCs = (manifest.content_scripts || []).find(
  (cs) => Array.isArray(cs.js) && cs.js.some((j) => j.includes('unified-i18n')),
);
if (!unifiedCs) {
  throw new Error('[M3 Build FAIL] dist/manifest.json missing unified-i18n content script');
}
const extractHost = (pattern) => {
  const m = String(pattern || '').match(/^(?:\*|https?):\/\/(?:\*\.)?([^/*]+)/i);
  return m ? m[1].toLowerCase() : '';
};
const hostPermSet = new Set((manifest.host_permissions || []).map(extractHost));
const warHostSet = new Set((runtimeWar.matches || []).map(extractHost));
for (const pat of unifiedCs.matches || []) {
  const h = extractHost(pat);
  if (!h) continue;
  if (!hostPermSet.has(h)) {
    throw new Error(`[M3 Build FAIL] unified-i18n match host "${h}" (${pat}) missing from host_permissions`);
  }
  if (!warHostSet.has(h)) {
    throw new Error(`[M3 Build FAIL] unified-i18n match host "${h}" (${pat}) missing from data/poe2_runtime_i18n.json web_accessible_resources.matches`);
  }
}
for (const w of warList) {
  if (new Set(w.matches || []).size !== (w.matches || []).length) {
    throw new Error(`[M3 Build FAIL] Duplicate matches in web_accessible_resources for ${JSON.stringify(w.resources)}`);
  }
}
if (manifest.key) {
  throw new Error('[M3 Build FAIL] dist/manifest.json must NOT carry upstream hardcoded key (would collide with Web Store PoeXD ID)');
}
for (const reqJson of [
  'json/poe2/locales/zh-CN/trade-filters.json',
  'json/poe2/locales/zh-CN/trade-stats.json',
  'json/poe2/locales/zh-CN/result-labels.json',
  'json/locales/zh-CN/trade-ui.json',
]) {
  if (!fs.existsSync(path.join(DIST_DIR, reqJson))) {
    throw new Error(`[M3 Build FAIL] Missing PoE2 native market translation JSON in dist/: ${reqJson}`);
  }
}

console.log(
  `[M3 Build OK] MV${manifest.manifest_version} built to extension/dist/ (${distFiles.length} dist files + source scanned, 0 Blink-crash CSS/JS hits, 0 upstream key collision, native PoE2 trade-ui/trade-filters/result-labels verified, WAR/host_permissions/content_scripts 100% closed-loop).`,
);
