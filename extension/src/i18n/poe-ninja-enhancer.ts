import type { SearchCandidate, TranslationMode, UnifiedTranslatorEngine } from './translator-core';
import { NINJA_SIDEBAR_POS_KEY } from '@/utils/toolbox-settings';

const PANEL_ID = 'poe2-ninja-helper-panel';
const POS_STORAGE_KEY = 'poe2_ninja_sidebar_pos_v2';

/**
 * Clean-room poe.ninja/poe2 interactive enhancer:
 * - Draggable floating sidebar panel (persisted position)
 * - Chinese / Traditional / Pinyin fuzzy search with ArrowUp/ArrowDown/Enter/Escape navigation
 * - Alt-key tooltip lock (freezes active floating tooltips so links/copy buttons can be clicked)
 * - 1-click PoE2DB & PoE2Wiki jump links + 1-click Gem name copy
 */
export function attachPoeNinjaEnhancer(
  doc: Document,
  engine: UnifiedTranslatorEngine,
  getMode: () => TranslationMode,
  onModeSwitch: (mode: TranslationMode) => void,
): () => void {
  const existing = doc.getElementById(PANEL_ID);
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const panel = doc.createElement('div');
  panel.id = PANEL_ID;
  panel.setAttribute('data-poe2-no-i18n', '1');
  panel.style.cssText = [
    'position:fixed',
    'right:18px',
    'top:84px',
    'width:300px',
    'z-index:2147483630',
    'background:rgba(16,21,30,0.95)',
    'color:#edf1f8',
    'border:1px solid rgba(229,184,92,0.55)',
    'border-radius:10px',
    'box-shadow:0 10px 28px rgba(0,0,0,0.55)',
    'font-family:"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif',
    'font-size:13px',
  ].join(';');

  // Restore saved drag coordinates：优先 chrome.storage.local；一次性迁移旧 localStorage 位置并保留回退兼容
  const applySavedPos = (pos: unknown) => {
    if (!pos || typeof pos !== 'object') return;
    const p = pos as { left?: unknown; top?: unknown };
    if (typeof p.left === 'number' && typeof p.top === 'number' && Number.isFinite(p.left) && Number.isFinite(p.top)) {
      panel.style.right = 'auto';
      panel.style.left = `${Math.max(8, Math.min(window.innerWidth - 310, p.left))}px`;
      panel.style.top = `${Math.max(8, Math.min(window.innerHeight - 100, p.top))}px`;
    }
  };
  let legacyPos: { left?: number; top?: number } | null = null;
  try {
    const saved = localStorage.getItem(POS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as { left?: number; top?: number };
      if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
        legacyPos = parsed;
        applySavedPos(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      void chrome.storage.local
        .get([NINJA_SIDEBAR_POS_KEY])
        .then((stored: Record<string, unknown>) => {
          const saved = stored[NINJA_SIDEBAR_POS_KEY];
          if (saved && typeof saved === 'object') {
            applySavedPos(saved);
          } else if (legacyPos) {
            const migrated = {
              left: Math.round(legacyPos.left ?? 0),
              top: Math.round(legacyPos.top ?? 0),
            };
            return chrome.storage.local.set({ [NINJA_SIDEBAR_POS_KEY]: migrated });
          }
          return undefined;
        })
        .catch(() => {});
    }
  } catch {
    // ignore storage errors
  }

  panel.innerHTML = `
    <div id="poe2-ninja-drag-hdr" style="padding:8px 10px;cursor:move;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(255,255,255,0.12);user-select:none;">
      <strong style="color:#e5b85c;">POE2 助手 · Ninja 词典</strong>
      <div style="display:flex;gap:4px;align-items:center;">
        <select id="poe2-ninja-mode" style="background:#0f131b;color:#edf1f8;border:1px solid #3d4b66;border-radius:5px;padding:2px 4px;font-size:11px;">
          <option value="zh_cn">官方简体</option>
          <option value="zh_tw">官方繁体</option>
          <option value="bilingual">中英对照</option>
          <option value="en">英文原版</option>
        </select>
        <button id="poe2-ninja-collapse" style="background:transparent;border:1px solid #3d4b66;color:#edf1f8;border-radius:4px;cursor:pointer;padding:1px 6px;font-size:11px;">—</button>
      </div>
    </div>
    <div id="poe2-ninja-body" style="padding:10px;">
      <input id="poe2-ninja-search" type="text" placeholder="中文/繁体/拼音首字母搜索物品、技能、暗金..." style="width:100%;padding:6px 8px;border-radius:6px;border:1px solid #3d4b66;background:#0f131b;color:#edf1f8;box-sizing:border-box;" />
      <div id="poe2-ninja-results" style="margin-top:8px;max-height:260px;overflow-y:auto;"></div>
      <div style="margin-top:8px;font-size:11px;opacity:0.75;display:flex;justify-content:space-between;">
        <span>↑/↓ 选择 · Enter 筛选</span>
        <span id="poe2-ninja-alt-badge">按 Alt 锁定悬浮窗</span>
      </div>
    </div>
  `;

  (doc.body || doc.documentElement).appendChild(panel);

  const modeSel = panel.querySelector('#poe2-ninja-mode') as HTMLSelectElement;
  modeSel.value = getMode();
  modeSel.addEventListener('change', () => onModeSwitch(modeSel.value as TranslationMode));

  const bodyEl = panel.querySelector('#poe2-ninja-body') as HTMLDivElement;
  const collapseBtn = panel.querySelector('#poe2-ninja-collapse') as HTMLButtonElement;
  collapseBtn.addEventListener('click', () => {
    const hidden = bodyEl.style.display === 'none';
    bodyEl.style.display = hidden ? 'block' : 'none';
    collapseBtn.textContent = hidden ? '—' : '+';
  });

  // Draggable header
  const dragHdr = panel.querySelector('#poe2-ninja-drag-hdr') as HTMLDivElement;
  let dragging = false;
  let dx = 0;
  let dy = 0;
  const onMouseDown = (e: MouseEvent) => {
    if ((e.target as HTMLElement)?.tagName === 'SELECT' || (e.target as HTMLElement)?.tagName === 'BUTTON') return;
    dragging = true;
    const rect = panel.getBoundingClientRect();
    dx = e.clientX - rect.left;
    dy = e.clientY - rect.top;
    panel.style.right = 'auto';
  };
  const onMouseMove = (e: MouseEvent) => {
    if (!dragging) return;
    const nx = Math.max(4, Math.min(window.innerWidth - 304, e.clientX - dx));
    const ny = Math.max(4, Math.min(window.innerHeight - 60, e.clientY - dy));
    panel.style.left = `${nx}px`;
    panel.style.top = `${ny}px`;
  };
  const onMouseUp = () => {
    if (!dragging) return;
    dragging = false;
    try {
      const rect = panel.getBoundingClientRect();
      const pos = { left: Math.round(rect.left), top: Math.round(rect.top) };
      // 统一收口到 chrome.storage.local；localStorage 仅作旧版回退镜像
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos));
      } catch {
        // ignore
      }
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        void chrome.storage.local.set({ [NINJA_SIDEBAR_POS_KEY]: pos }).catch(() => {});
      }
    } catch {
      // ignore
    }
  };
  dragHdr.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);

  // Fuzzy search with ArrowUp/ArrowDown/Enter/Escape + PoE2DB/Wiki jump + 1-click Gem copy
  const searchInput = panel.querySelector('#poe2-ninja-search') as HTMLInputElement;
  const resBox = panel.querySelector('#poe2-ninja-results') as HTMLDivElement;
  let cands: SearchCandidate[] = [];
  let activeIdx = 0;

  const applyToNinjaFilter = (cand: SearchCandidate) => {
    // Fill poe.ninja's own search box if present on Builds / Economy pages
    const pageInput = doc.querySelector('input[type="search"], input[placeholder*="Search"], input[placeholder*="Filter"]') as HTMLInputElement | null;
    if (pageInput && pageInput !== searchInput) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(pageInput, cand.en);
      else pageInput.value = cand.en;
      pageInput.dispatchEvent(new Event('input', { bubbles: true }));
      pageInput.focus();
    }
  };

  const renderResults = () => {
    resBox.innerHTML = '';
    if (cands.length === 0) {
      if (searchInput.value.trim()) {
        resBox.innerHTML = '<div style="opacity:0.65;font-size:12px;">无匹配项</div>';
      }
      return;
    }
    cands.forEach((c, idx) => {
      const row = doc.createElement('div');
      row.style.cssText =
        'padding:6px 7px;border-radius:6px;margin-bottom:4px;cursor:pointer;border:1px solid rgba(255,255,255,0.08);' +
        (idx === activeIdx ? 'background:rgba(229,184,92,0.2);border-color:#e5b85c;' : 'background:rgba(255,255,255,0.03);');

      const top = doc.createElement('div');
      top.style.cssText = 'display:flex;justify-content:space-between;gap:6px;';
      top.innerHTML = `<strong>${c.zh_cn}</strong><span style="opacity:0.75;font-size:11px;">${c.en}</span>`;

      const actions = doc.createElement('div');
      actions.style.cssText = 'display:flex;gap:6px;margin-top:4px;font-size:11px;';

      const dbLink = doc.createElement('a');
      dbLink.href = `https://poe2db.tw/cn/search?q=${encodeURIComponent(c.en)}`;
      dbLink.target = '_blank';
      dbLink.rel = 'noopener noreferrer';
      dbLink.textContent = 'PoE2DB';
      dbLink.style.color = '#58a6ff';

      const wikiLink = doc.createElement('a');
      wikiLink.href = `https://www.poe2wiki.net/wiki/${encodeURIComponent(c.en.replace(/\s+/g, '_'))}`;
      wikiLink.target = '_blank';
      wikiLink.rel = 'noopener noreferrer';
      wikiLink.textContent = 'Wiki';
      wikiLink.style.color = '#bc8cff';

      const copyBtn = doc.createElement('button');
      copyBtn.textContent = c.category === 'skill' || c.category === 'support' ? '复制宝石' : '复制英文';
      copyBtn.style.cssText = 'background:#20293b;color:#edf1f8;border:1px solid #3d4b66;border-radius:4px;cursor:pointer;padding:1px 6px;font-size:11px;margin-left:auto;';
      copyBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        navigator.clipboard?.writeText(c.en).catch(() => {});
        copyBtn.textContent = '已复制';
        setTimeout(() => {
          copyBtn.textContent = c.category === 'skill' || c.category === 'support' ? '复制宝石' : '复制英文';
        }, 1200);
      });

      actions.appendChild(dbLink);
      actions.appendChild(wikiLink);
      actions.appendChild(copyBtn);
      row.appendChild(top);
      row.appendChild(actions);
      row.addEventListener('click', () => applyToNinjaFilter(c));
      resBox.appendChild(row);
    });
  };

  searchInput.addEventListener('input', () => {
    cands = engine.search(searchInput.value, 10);
    activeIdx = 0;
    renderResults();
  });

  searchInput.addEventListener('keydown', (e) => {
    if (cands.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % cands.length;
      renderResults();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + cands.length) % cands.length;
      renderResults();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      applyToNinjaFilter(cands[activeIdx]);
    } else if (e.key === 'Escape') {
      cands = [];
      renderResults();
    }
  });

  // Alt tooltip lock: tapping Alt toggles freezing visible floating tooltips on poe.ninja
  let tooltipLocked = false;
  const altBadge = panel.querySelector('#poe2-ninja-alt-badge') as HTMLSpanElement;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Alt' && !e.repeat) {
      tooltipLocked = !tooltipLocked;
      altBadge.textContent = tooltipLocked ? '悬浮窗已锁定 (再按Alt解锁)' : '按 Alt 锁定悬浮窗';
      altBadge.style.color = tooltipLocked ? '#3fb950' : '';
      const tips = doc.querySelectorAll('[role="tooltip"], [data-tippy-root], .tippy-box');
      tips.forEach((t) => {
        const el = t as HTMLElement;
        el.style.pointerEvents = tooltipLocked ? 'auto' : '';
      });
    }
  };
  const onMouseOutCapture = (e: MouseEvent) => {
    if (tooltipLocked) {
      e.stopPropagation();
    }
  };
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('mouseout', onMouseOutCapture, true);

  return () => {
    dragHdr.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('mouseout', onMouseOutCapture, true);
    if (panel.parentNode) panel.parentNode.removeChild(panel);
  };
}
