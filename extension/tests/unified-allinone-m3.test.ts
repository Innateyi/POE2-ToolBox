// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildBookmarkTransfer,
  prepareBookmarkTransferImport,
} from '../utils/bookmark-transfer';
import { parseTftBookmarkInput, toTftBookmarkExport } from '../utils/bookmark-transfer-tft';
import {
  detectSiteId,
  UnifiedTranslatorEngine,
  type TrilingualDictRaw,
} from '../src/i18n/translator-core';
import { attachTrade2ChineseSearchHelper } from '../src/i18n/trade2-search-helper';
import { attachPoeNinjaEnhancer } from '../src/i18n/poe-ninja-enhancer';

const EXT_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(EXT_ROOT, '..');
const DIST_DIR = path.join(EXT_ROOT, 'dist');
const DICT_PATH = path.join(REPO_ROOT, 'assets', 'i18n', 'poe2_trilingual_dict.json');

const BOOKMARK_FIXTURES = [
  'D:\\code\\POE2\\01_夏乌拉追随者_AcolyteOfChayula\\1.0.0c_冰弓过渡转CI双匕首终局全案\\poexd_夏乌拉1.0.0c_中文分类书签_v1.17.1.json',
  'D:\\code\\POE2\\01_夏乌拉追随者_AcolyteOfChayula\\POE2_1.0_夏乌拉150-200亢奋终局全案_浅色双模拟器版\\poexd_chayula_embitter_iceshot_v1.17.1.json',
  'D:\\code\\POE2\\01_夏乌拉追随者_AcolyteOfChayula\\POE2_1.0_夏乌拉_稳健终局优化版_Venomcloak\\poexd_chayula_venomcloak_v1.17.1.json',
  'D:\\code\\POE2\\01_夏乌拉追随者_AcolyteOfChayula\\POE2_1.0_夏乌拉终局150-200亢奋全案\\poexd_chayula_bookmarks_v1.17.1.json',
  'D:\\code\\POE2\\03_决斗者_万兵之主_MasterAtArms\\1.0.0c_武器大师剔骨_异界起步至终局全案\\poexd_武器大师剔骨_1.0.0c_中文分类书签_v1.17.1.json',
];

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

describe('M3 Unified MV3 Extension Acceptance Gates', () => {
  const dictRaw = JSON.parse(fs.readFileSync(DICT_PATH, 'utf8')) as TrilingualDictRaw;
  const engine = new UnifiedTranslatorEngine(dictRaw);

  it('1. extension/dist/manifest.json is valid MV3 with minimal permissions & default CSP', () => {
    const mPath = path.join(DIST_DIR, 'manifest.json');
    expect(fs.existsSync(mPath)).toBe(true);
    const m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
    expect(m.manifest_version).toBe(3);
    expect(m.background?.service_worker).toBeTruthy();
    expect(m.options_ui?.page || m.options_page).toBeTruthy();
    expect(m.content_security_policy).toBeUndefined(); // Strict default MV3 CSP preserved
    const perms: string[] = m.permissions || [];
    expect(perms).not.toContain('cookies');
    expect(perms).not.toContain('debugger');
    const hosts: string[] = m.host_permissions || [];
    expect(hosts).toContain('https://*.pathofexile.com/*');
    expect(hosts).toContain('https://*.pathofexile2.com/*');
    expect(hosts).toContain('https://*.pathofexile.tw/*');
    expect(hosts).toContain('https://poe.ninja/*');
    expect(hosts).toContain('https://pobb.in/*');
    expect(hosts).toContain('https://poe2scout.com/*');
    expect(hosts.some((h) => h.includes('kakaogames') || h.includes('qq.com'))).toBe(false);
    expect(fs.existsSync(path.join(DIST_DIR, 'data', 'poe2_trilingual_dict.json'))).toBe(true);
    expect(fs.existsSync(path.join(DIST_DIR, 'LICENSE'))).toBe(true);
    expect(fs.existsSync(path.join(DIST_DIR, 'NOTICE.md'))).toBe(true);
  });

  it('2. extension source & dist/**/*.{css,js,html} have ZERO Blink-crash CSS/JS (content-visibility:auto, contain-intrinsic-*, contentVisibility, containIntrinsic)', () => {
    const distFiles = walkFiles(DIST_DIR).filter((f) => /\.(css|js|html)$/i.test(f));
    expect(distFiles.length).toBeGreaterThan(5);
    const pats = [
      /content-visibility\s*:\s*auto/i,
      /contain-intrinsic-(?:size|block-size|inline-size|width|height)\s*:/i,
      /\bcontentVisibility\b/,
      /\bcontainIntrinsic(?:Size|BlockSize|InlineSize|Width|Height)?\b/,
    ];
    let distHits = 0;
    for (const file of distFiles) {
      const txt = fs.readFileSync(file, 'utf8');
      for (const pat of pats) {
        if (pat.test(txt)) distHits++;
      }
    }
    expect(distHits).toBe(0);

    let srcHits = 0;
    for (const sub of ['entrypoints', 'components', 'assets', 'utils', 'lib', 'src']) {
      const dir = path.join(EXT_ROOT, sub);
      if (!fs.existsSync(dir)) continue;
      for (const file of walkFiles(dir).filter((f) => /\.(ts|tsx|vue|css|js|html)$/i.test(f))) {
        const txt = fs.readFileSync(file, 'utf8');
        for (const pat of pats) {
          if (pat.test(txt)) srcHits++;
        }
      }
    }
    expect(srcHits).toBe(0);
  });

  it('3. All 5 real PoeXD bookmark JSON fixtures load & round-trip losslessly', () => {
    let checked = 0;
    for (const fpath of BOOKMARK_FIXTURES) {
      expect(fs.existsSync(fpath), `Missing bookmark fixture: ${fpath}`).toBe(true);
      const rawText = fs.readFileSync(fpath, 'utf8');
      const rawObj = JSON.parse(rawText);
      const normalized = parseTftBookmarkInput(rawText, { gameVersion: 'poe2' });
      expect(normalized.folders.length).toBeGreaterThan(0);

      let seq = 1;
      const imported = prepareBookmarkTransferImport(
        normalized,
        { groups: [], bookmarks: [] },
        normalized.gameVersion,
        'replace',
        () => `id_${seq++}`,
      );
      expect(imported.groups.length).toBeGreaterThan(0);
      expect(imported.bookmarks.length).toBeGreaterThan(0);

      const roundTripped = buildBookmarkTransfer(
        normalized.gameVersion,
        'collection',
        {
          groups: imported.groups,
          bookmarks: imported.bookmarks,
        },
      );
      const exportedTft = toTftBookmarkExport(roundTripped);

      // Verify identical folder tree & bookmark count/names/endpoints after full TFT <-> PoeXD round-trip
      const totalRawFolders = (rawObj.folders || []).length;
      const totalRawBookmarks = (rawObj.folders || []).reduce(
        (sum: number, fl: { bookmarks?: unknown[] }) => sum + (fl.bookmarks?.length || 0),
        0,
      );
      const totalExportBookmarks = exportedTft.folders.reduce((sum, fl) => sum + fl.bookmarks.length, 0);
      expect(exportedTft.folders.length).toBe(totalRawFolders);
      expect(totalExportBookmarks).toBe(totalRawBookmarks);

      // Re-parse our exported TFT JSON and assert structural equivalence
      const reparsed = parseTftBookmarkInput(JSON.stringify(exportedTft), { gameVersion: 'poe2' });
      const flatten = (folders: typeof normalized.folders): Array<{ folder: string; name: string; url: string }> => {
        const out: Array<{ folder: string; name: string; url: string }> = [];
        for (const fl of folders) {
          for (const bm of fl.bookmarks) {
            out.push({ folder: fl.name, name: bm.name, url: bm.url });
          }
          if (fl.folders) out.push(...flatten(fl.folders));
        }
        return out;
      };
      expect(flatten(reparsed.folders)).toEqual(flatten(normalized.folders));
      checked++;
    }
    expect(checked).toBe(5);
  });

  it('4. Unified i18n translates trade2, poe.ninja, pobb.in, poe2scout across zh_cn/zh_tw/en/bilingual with >=95% hit rate & protects inputs/code', () => {
    expect(detectSiteId('www.pathofexile.com', '/trade2/search/poe2')).toBe('trade2');
    expect(detectSiteId('pathofexile2.com', '/trade')).toBe('trade2');
    expect(detectSiteId('pathofexile.tw', '/trade2/search/poe2')).toBe('trade2');
    expect(detectSiteId('poe.ninja', '/poe2/builds')).toBe('poe_ninja');
    expect(detectSiteId('pobb.in', '/abc123')).toBe('pobbin');
    expect(detectSiteId('poe2scout.com', '/economy/currency')).toBe('poe2scout');

    // Verify 1.0.0.5.3 CN / official TW / EN / Bilingual modes
    expect(engine.translateText('Divine Orb', 'zh_cn')).toBe('神圣石');
    expect(engine.translateText('Divine Orb', 'zh_tw')).toBe('神聖石');
    expect(engine.translateText('Divine Orb', 'en')).toBe('Divine Orb');
    expect(engine.translateText('Divine Orb', 'bilingual')).toBe('神圣石 / Divine Orb');
    expect(engine.translateText('Vaal Pact', 'zh_cn')).toBe('瓦尔冥约');
    expect(engine.translateText('Vaal Pact', 'zh_tw')).toBe('瓦爾冥約');
    expect(engine.translateText('Bladekeeper', 'zh_cn')).toBe('守刃者');
    expect(engine.translateText('Sanguar Oil', 'zh_cn')).toBe('血兽油脂');
    expect(engine.translateText('+110 to maximum Life', 'zh_cn')).toContain('110');
    expect(engine.translateText('+110 to maximum Life', 'zh_cn')).toContain('生命上限');

    // Simulated multi-site DOM test (items, uniques, skills, passives, stats)
    const sampleTerms = [
      'Divine Orb', 'Mirror of Kalandra', 'Chaos Orb', 'Exalted Orb',
      'Headhunter', 'Temporalis', 'Widowhail', 'Ingenuity', 'Astramentis',
      'Gemini Bow', 'Heavy Belt', 'Breach Ring', 'Breach Tablet', 'Liquid Verisium',
      'Ice Shot', 'Vaal Pact', 'Bladekeeper', 'Sanguar Oil',
      '+95 to maximum Life', '+42% to Fire Resistance', '+38% to Cold Resistance',
    ];
    const root = document.createElement('div');
    for (const t of sampleTerms) {
      const span = document.createElement('span');
      span.className = 'term';
      span.textContent = t;
      root.appendChild(span);
    }
    // Excluded elements MUST NOT be translated
    const inputEl = document.createElement('input');
    inputEl.value = 'Divine Orb';
    const codeEl = document.createElement('code');
    codeEl.textContent = 'Divine Orb';
    const preEl = document.createElement('pre');
    preEl.textContent = 'Headhunter';
    const editEl = document.createElement('div');
    editEl.setAttribute('contenteditable', 'true');
    editEl.textContent = 'Vaal Pact';
    root.append(inputEl, codeEl, preEl, editEl);
    document.body.appendChild(root);

    const translated = engine.translateSubtree(root, 'zh_cn', false);
    const hitRate = translated / sampleTerms.length;
    expect(hitRate).toBeGreaterThanOrEqual(0.95);
    expect(inputEl.value).toBe('Divine Orb');
    expect(codeEl.textContent).toBe('Divine Orb');
    expect(preEl.textContent).toBe('Headhunter');
    expect(editEl.textContent).toBe('Vaal Pact');

    // Lossless mode switch back to EN restores original English verbatim
    engine.translateSubtree(root, 'en', true);
    const spans = Array.from(root.querySelectorAll('span.term')).map((s) => s.textContent);
    expect(spans).toEqual(sampleTerms);
    root.remove();
  });

  it('5. Chinese/TW/Pinyin fuzzy search & Trade2 Chinese input mapping + poe.ninja enhancer work end-to-end', () => {
    // Direct search engine checks
    expect(engine.search('神圣石', 5)[0]?.en).toBe('Divine Orb');
    expect(engine.search('神聖石', 5)[0]?.en).toBe('Divine Orb');
    expect(engine.search('猎首', 5)[0]?.en).toBe('Headhunter');
    expect(engine.search('ls', 10).some((c) => c.en === 'Headhunter')).toBe(true);
    expect(engine.search('生命上限', 10).some((c) => c.en.includes('maximum Life'))).toBe(true);

    // Trade2 Chinese input dropdown & Enter selection fills official EN name
    const inp = document.createElement('input');
    inp.type = 'text';
    document.body.appendChild(inp);
    const detachTrade = attachTrade2ChineseSearchHelper(document, engine, () => true);

    inp.value = '猎首';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const dd = document.getElementById('poe2-trade2-cn-dropdown');
    expect(dd).toBeTruthy();
    expect(dd?.style.display).toBe('block');

    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(inp.value).toBe('Headhunter');
    detachTrade();
    inp.remove();

    // poe.ninja enhancer mounts draggable panel, filters page search via ArrowDown/Enter, and locks Alt tooltip
    const ninjaPageSearch = document.createElement('input');
    ninjaPageSearch.type = 'search';
    ninjaPageSearch.placeholder = 'Search items...';
    document.body.appendChild(ninjaPageSearch);
    let currentMode: 'zh_cn' | 'zh_tw' | 'en' | 'bilingual' = 'zh_cn';
    const detachNinja = attachPoeNinjaEnhancer(document, engine, () => currentMode, (m) => {
      currentMode = m;
    });
    const panel = document.getElementById('poe2-ninja-helper-panel');
    expect(panel).toBeTruthy();
    const helperSearch = document.getElementById('poe2-ninja-search') as HTMLInputElement;
    helperSearch.value = '神圣石';
    helperSearch.dispatchEvent(new Event('input', { bubbles: true }));
    helperSearch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(ninjaPageSearch.value).toBe('Divine Orb');

    // Alt tooltip lock toggles cleanly
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
    expect(document.getElementById('poe2-ninja-alt-badge')?.textContent).toContain('已锁定');
    detachNinja();
    ninjaPageSearch.remove();
  });

  it('6. [V5 P2] maxroll/mobalytics/filterblade/craftofexile site detection, minimal host_permissions, form & code block protection', () => {
    // Site detection: only PoE2 sections of maxroll/mobalytics are claimed
    expect(detectSiteId('maxroll.gg', '/poe2')).toBe('maxroll');
    expect(detectSiteId('maxroll.gg', '/poe2/builds/witchhunter')).toBe('maxroll');
    expect(detectSiteId('maxroll.gg', '/d4/builds')).toBeNull();
    expect(detectSiteId('mobalytics.gg', '/poe-2')).toBe('mobalytics');
    expect(detectSiteId('mobalytics.gg', '/poe-2/builds')).toBe('mobalytics');
    expect(detectSiteId('mobalytics.gg', '/lol/poe-2-champ')).toBeNull();
    expect(detectSiteId('filterblade.xyz', '/')).toBe('filterblade');
    expect(detectSiteId('www.filterblade.xyz', '/poe2')).toBe('filterblade');
    expect(detectSiteId('craftofexile.com', '/poe2/crafting')).toBe('craftofexile');
    expect(detectSiteId('www.craftofexile.com', '/en/')).toBe('craftofexile');
    expect(detectSiteId('example.com', '/poe2')).toBeNull();

    // Options page exposes enable/mode controls for all 8 sites
    const optionsHtml = fs.readFileSync(path.join(EXT_ROOT, 'entrypoints', 'options', 'index.html'), 'utf8');
    for (const sid of ['trade2', 'poe_ninja', 'pobbin', 'poe2scout', 'maxroll', 'mobalytics', 'filterblade', 'craftofexile']) {
      expect(optionsHtml).toContain(`id="en_${sid}"`);
      expect(optionsHtml).toContain(`id="mode_${sid}"`);
    }

    // Manifest: minimal P2 host permissions present (path-scoped for maxroll/mobalytics)
    const m = JSON.parse(fs.readFileSync(path.join(DIST_DIR, 'manifest.json'), 'utf8'));
    const hosts: string[] = m.host_permissions || [];
    expect(hosts).toContain('https://maxroll.gg/poe2*');
    expect(hosts).toContain('https://mobalytics.gg/poe-2*');
    expect(hosts).toContain('https://*.filterblade.xyz/*');
    expect(hosts).toContain('https://*.craftofexile.com/*');
    expect(hosts.some((h) => h === 'https://*/*' || h === '<all_urls>')).toBe(false);
    expect(hosts.some((h) => h === 'https://maxroll.gg/*')).toBe(false);
    expect(hosts.some((h) => h === 'https://mobalytics.gg/*')).toBe(false);

    // P2 mode: form subtrees and code blocks are skipped; static guide prose/items still translate losslessly
    engine.skipFormsAndCode = true;
    const root = document.createElement('section');
    const p = document.createElement('p');
    p.textContent = 'Divine Orb';
    const form = document.createElement('form');
    const formSpan = document.createElement('span');
    formSpan.textContent = 'Headhunter';
    const select = document.createElement('select');
    const option = document.createElement('option');
    option.textContent = 'Exalted Orb';
    select.appendChild(option);
    form.append(formSpan, select);
    const code = document.createElement('code');
    code.textContent = 'Chaos Orb';
    const pre = document.createElement('pre');
    pre.textContent = 'Mirror of Kalandra';
    root.append(p, form, code, pre);
    document.body.appendChild(root);

    engine.translateSubtree(root, 'zh_cn', false);
    expect(p.textContent).toBe('神圣石');
    expect(formSpan.textContent).toBe('Headhunter'); // inside FORM -> untouched
    expect(option.textContent).toBe('Exalted Orb'); // inside SELECT/OPTION -> untouched
    expect(code.textContent).toBe('Chaos Orb');
    expect(pre.textContent).toBe('Mirror of Kalandra');

    engine.translateSubtree(root, 'en', true);
    expect(p.textContent).toBe('Divine Orb');
    root.remove();
    engine.skipFormsAndCode = false;
  });

  it('7. [Audit] MV3 manifest closed-loop WAR/host_permissions/content_scripts, compact runtime i18n completeness, and MAIN-world PoE2 yield', () => {
    const manifestPath = path.join(DIST_DIR, 'manifest.json');
    const rawManifest = fs.readFileSync(manifestPath, 'utf8');
    const m = JSON.parse(rawManifest) as {
      manifest_version: number;
      host_permissions?: string[];
      content_scripts?: Array<{ js?: string[]; matches?: string[] }>;
      web_accessible_resources?: Array<{ resources?: string[]; matches?: string[] }>;
      content_security_policy?: unknown;
    };

    expect(m.manifest_version).toBe(3);
    // No unrelated CN/KR regional domains anywhere in manifest.json
    expect(rawManifest).not.toMatch(/poe\.game\.qq\.com|kakaogames\.com/i);
    // CSP never relaxed with unsafe-eval
    expect(JSON.stringify(m.content_security_policy || {})).not.toContain('unsafe-eval');

    const warList = m.web_accessible_resources || [];
    // No duplicate matches inside any WAR entry (fixes 11x duplicate pathofexile2.com)
    for (const w of warList) {
      const matches = w.matches || [];
      expect(new Set(matches).size).toBe(matches.length);
    }

    // data/poe2_runtime_i18n.json & data/poe2_trilingual_dict.json MUST be declared in WAR and exist on disk
    const dataWar = warList.find((w) => (w.resources || []).includes('data/poe2_runtime_i18n.json'));
    expect(dataWar).toBeTruthy();
    expect(dataWar?.resources).toContain('data/poe2_trilingual_dict.json');
    const runtimePath = path.join(DIST_DIR, 'data', 'poe2_runtime_i18n.json');
    expect(fs.existsSync(runtimePath)).toBe(true);
    const runtimeBuf = fs.readFileSync(runtimePath);
    expect(runtimeBuf.byteLength).toBeGreaterThan(500_000);
    expect(runtimeBuf.byteLength).toBeLessThanOrEqual(3 * 1024 * 1024);

    // Closed-loop check: every host in unified-i18n content_scripts.matches is covered by BOTH host_permissions AND dataWar.matches
    const unifiedCs = (m.content_scripts || []).find((cs) => (cs.js || []).some((j) => j.includes('unified-i18n')));
    expect(unifiedCs).toBeTruthy();
    const extractHost = (pat: string): string => {
      const mm = pat.match(/^(?:\*|https?):\/\/(?:\*\.)?([^/*]+)/i);
      return mm ? mm[1].toLowerCase() : '';
    };
    const hostPerms = new Set((m.host_permissions || []).map(extractHost));
    const warHosts = new Set((dataWar?.matches || []).map(extractHost));
    for (const pat of unifiedCs?.matches || []) {
      const h = extractHost(pat);
      expect(hostPerms.has(h), `host_permissions missing ${h}`).toBe(true);
      expect(warHosts.has(h), `data WAR matches missing ${h}`).toBe(true);
    }
    // SPA support for poe.ninja: match https://poe.ninja/* so root -> /poe2 navigation mounts without reload
    expect(unifiedCs?.matches).toContain('https://poe.ninja/*');

    // Compact runtime i18n dictionary preserves all categories & translates CN/TW/EN/stats/pinyin losslessly
    const runtimeRaw = JSON.parse(runtimeBuf.toString('utf8')) as TrilingualDictRaw & {
      runtime_compact?: boolean;
      counts?: Record<string, number>;
    };
    expect(runtimeRaw.runtime_compact).toBe(true);
    expect((runtimeRaw.counts?.base_items || 0)).toBeGreaterThan(1000);
    expect((runtimeRaw.counts?.uniques || 0)).toBeGreaterThan(300);
    expect((runtimeRaw.counts?.skills || 0)).toBeGreaterThan(200);
    expect((runtimeRaw.counts?.trade_stats_compact || 0)).toBeGreaterThan(5000);
    const runtimeEngine = new UnifiedTranslatorEngine(runtimeRaw);
    expect(runtimeEngine.translateText('Divine Orb', 'zh_cn')).toBe('神圣石');
    expect(runtimeEngine.translateText('Divine Orb', 'zh_tw')).toBe('神聖石');
    expect(runtimeEngine.translateText('Headhunter', 'zh_cn')).toBe('猎首');
    expect(runtimeEngine.translateText('+110 to maximum Life', 'zh_cn')).toContain('生命上限');
    expect(runtimeEngine.search('ls', 10).some((c) => c.en === 'Headhunter')).toBe(true);

    // Item 11: Native PoeXD market-translation (MAIN + isolated) owns official /trade & /trade2 (no early return on /trade2)
    // while unified-i18n yields on trade2 so there is strictly ONE translator per page with zero DOM fighting.
    const mainScriptSrc = fs.readFileSync(
      path.join(EXT_ROOT, 'entrypoints', 'market-translation-main.content.ts'),
      'utf8',
    );
    const isoScriptSrc = fs.readFileSync(
      path.join(EXT_ROOT, 'entrypoints', 'market-translation.content.ts'),
      'utf8',
    );
    expect(mainScriptSrc).not.toMatch(/if\s*\([^)]*\/trade2[^)]*\)\s*\{?\s*return\s*;/);
    expect(isoScriptSrc).not.toMatch(/if\s*\([^)]*\/trade2[^)]*\)\s*\{?\s*return\s*;/);
    expect(unifiedCs?.matches?.some((p) => p.includes('pathofexile.com') || p.includes('pathofexile2.com'))).toBe(false);
    const unifiedSrcCheck = fs.readFileSync(
      path.join(EXT_ROOT, 'entrypoints', 'unified-i18n.content.ts'),
      'utf8',
    );
    expect(unifiedSrcCheck).toContain("nextSite === 'trade2'");

    // Official PoE2 zh-CN market-translation JSONs exist in dist/ and are exposed in web_accessible_resources
    const tradeWar = warList.find((w) => (w.resources || []).includes('json/locales/*/trade-ui.json'));
    expect(tradeWar).toBeTruthy();
    expect(tradeWar?.resources).toContain('json/poe2/locales/*/trade-filters.json');
    expect(tradeWar?.resources).toContain('json/poe2/locales/*/result-labels.json');
    for (const rel of [
      'json/poe2/locales/zh-CN/trade-filters.json',
      'json/poe2/locales/zh-CN/trade-stats.json',
      'json/poe2/locales/zh-CN/result-labels.json',
      'json/locales/zh-CN/trade-ui.json',
    ]) {
      expect(fs.existsSync(path.join(DIST_DIR, rel)), `Missing dist/${rel}`).toBe(true);
    }

    // Item 10: Distinct brand name, icons & NO upstream hardcoded key (avoids pmebgakijignfpnafmepcfaehbbncjk collision)
    const mFull = m as { key?: string; action?: { default_title?: string; default_popup?: string } };
    expect(mFull.key).toBeUndefined();
    expect(mFull.action?.default_title).toBe('POE2 全能助手扩展');
    expect(mFull.action?.default_popup).toBeTruthy();
    const zhCnLoc = JSON.parse(fs.readFileSync(path.join(DIST_DIR, '_locales', 'zh_CN', 'messages.json'), 'utf8'));
    const zhTwLoc = JSON.parse(fs.readFileSync(path.join(DIST_DIR, '_locales', 'zh_TW', 'messages.json'), 'utf8'));
    const enLoc = JSON.parse(fs.readFileSync(path.join(DIST_DIR, '_locales', 'en', 'messages.json'), 'utf8'));
    expect(zhCnLoc.extName.message).toBe('POE2 全能助手 · 市集与全站汉化扩展');
    expect(zhTwLoc.extName.message).toBe('POE2 全能助手 · 市集與全站漢化擴展');
    expect(enLoc.extName.message).toBe('POE2 All-In-One Toolbox · Trade & i18n');
    for (const sz of [16, 32, 48, 96, 128]) {
      expect(fs.existsSync(path.join(DIST_DIR, 'icon', `${sz}.png`)), `Missing dist/icon/${sz}.png`).toBe(true);
    }
  });

  it('8. [Review] Isolated-world SPA route watcher detects MAIN-world history.pushState via Navigation API + URL observer with cleanup', () => {
    const unifiedSrc = fs.readFileSync(
      path.join(EXT_ROOT, 'entrypoints', 'unified-i18n.content.ts'),
      'utf8',
    );
    expect(unifiedSrc).toContain('currententrychange');
    expect(unifiedSrc).toContain('navigatesuccess');
    expect(unifiedSrc).toContain('hashchange');
    expect(unifiedSrc).toContain('window.location.href !== state.lastHref');
    expect(unifiedSrc).toContain('window.clearInterval(state.pollTimer)');
  });
});
