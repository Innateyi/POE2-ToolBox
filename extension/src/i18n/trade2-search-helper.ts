import type { SearchCandidate, UnifiedTranslatorEngine } from './translator-core';

const DROPDOWN_ID = 'poe2-trade2-cn-dropdown';

function hasChineseOrPinyinTrigger(val: string): boolean {
  const s = (val || '').trim();
  if (s.length < 2) return false;
  // Trigger on any CJK character, or 2+ ASCII chars prefixed with `:` / `cn:` for pinyin initials
  if (/[\u4e00-\u9fff]/.test(s)) return true;
  if (/^cn:[a-z]{2,}$/i.test(s)) return true;
  return false;
}

function normalizeQueryForMapping(val: string): string {
  const s = (val || '').trim();
  if (/^cn:/i.test(s)) return s.slice(3).trim();
  return s;
}

/**
 * Attaches Trade2 Chinese / Traditional / Pinyin-initial input search mapping to
 * trade2 search inputs without interfering with native keyboard flows.
 */
export function attachTrade2ChineseSearchHelper(
  doc: Document,
  engine: UnifiedTranslatorEngine,
  isEnabled: () => boolean,
): () => void {
  let activeInput: HTMLInputElement | null = null;
  let candidates: SearchCandidate[] = [];
  let selectedIdx = 0;

  const ensureDropdown = (): HTMLDivElement => {
    let el = doc.getElementById(DROPDOWN_ID) as HTMLDivElement | null;
    if (!el) {
      el = doc.createElement('div');
      el.id = DROPDOWN_ID;
      el.setAttribute('data-poe2-no-i18n', '1');
      el.style.cssText = [
        'position:fixed',
        'z-index:2147483640',
        'display:none',
        'min-width:280px',
        'max-width:440px',
        'max-height:300px',
        'overflow-y:auto',
        'background:#151a24',
        'color:#edf1f8',
        'border:1px solid #e5b85c',
        'border-radius:8px',
        'box-shadow:0 8px 24px rgba(0,0,0,0.55)',
        'font-family:"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif',
        'font-size:13px',
      ].join(';');
      (doc.body || doc.documentElement).appendChild(el);
    }
    return el;
  };

  const hide = () => {
    const el = doc.getElementById(DROPDOWN_ID);
    if (el) el.style.display = 'none';
    candidates = [];
    selectedIdx = 0;
  };

  const applyCandidate = (cand: SearchCandidate) => {
    if (!activeInput) return;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(activeInput, cand.en);
    } else {
      activeInput.value = cand.en;
    }
    activeInput.dispatchEvent(new Event('input', { bubbles: true }));
    activeInput.dispatchEvent(new Event('change', { bubbles: true }));
    hide();
  };

  const render = () => {
    const dd = ensureDropdown();
    if (!activeInput || candidates.length === 0) {
      dd.style.display = 'none';
      return;
    }
    const rect = activeInput.getBoundingClientRect();
    dd.style.left = `${Math.max(8, rect.left)}px`;
    dd.style.top = `${Math.min(window.innerHeight - 60, rect.bottom + 4)}px`;
    dd.style.display = 'block';

    dd.innerHTML = '';
    candidates.forEach((c, idx) => {
      const row = doc.createElement('div');
      row.style.cssText =
        'padding:7px 10px;cursor:pointer;display:flex;justify-content:space-between;gap:10px;border-bottom:1px solid rgba(255,255,255,0.08);' +
        (idx === selectedIdx ? 'background:rgba(229,184,92,0.22);' : '');
      const left = doc.createElement('span');
      left.textContent = `${c.zh_cn}`;
      left.style.fontWeight = '600';
      const right = doc.createElement('span');
      right.textContent = c.en;
      right.style.opacity = '0.75';
      row.appendChild(left);
      row.appendChild(right);
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        applyCandidate(c);
      });
      dd.appendChild(row);
    });
  };

  const onInput = (e: Event) => {
    if (!isEnabled()) {
      hide();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (!target || target.tagName !== 'INPUT') return;
    const inp = target as HTMLInputElement;
    if (inp.type && inp.type !== 'text' && inp.type !== 'search') return;
    if (!hasChineseOrPinyinTrigger(inp.value)) {
      hide();
      return;
    }
    activeInput = inp;
    const q = normalizeQueryForMapping(inp.value);
    candidates = engine.search(q, 10, ['unique', 'base_item', 'skill', 'support', 'stat']);
    selectedIdx = 0;
    render();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!activeInput || candidates.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % candidates.length;
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + candidates.length) % candidates.length;
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      applyCandidate(candidates[selectedIdx]);
    } else if (e.key === 'Escape') {
      hide();
    }
  };

  const onDocClick = (e: MouseEvent) => {
    const dd = doc.getElementById(DROPDOWN_ID);
    if (dd && !dd.contains(e.target as Node) && e.target !== activeInput) {
      hide();
    }
  };

  doc.addEventListener('input', onInput, true);
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('mousedown', onDocClick, true);

  return () => {
    doc.removeEventListener('input', onInput, true);
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('mousedown', onDocClick, true);
    const dd = doc.getElementById(DROPDOWN_ID);
    if (dd && dd.parentNode) dd.parentNode.removeChild(dd);
  };
}
