import type { PreferencesModule } from '@/utils/preferences';
import type { HotkeyPreferenceKey } from '@/utils/preferences-contract';
import { dispatchPoeEvent } from '@/utils/event-contracts';
import { isInsideSmartSearchDropdown } from '@/utils/smart-search-dom';

function getActiveElementDeep(): Element | null {
  let activeElement = document.activeElement;
  while (activeElement?.shadowRoot?.activeElement) {
    activeElement = activeElement.shadowRoot.activeElement;
  }
  return activeElement;
}

interface HotkeyBinding {
  key: HotkeyPreferenceKey;
  run: () => void;
  /** 這個頁面有沒有接收的人；沒有時不攔截按鍵，留給瀏覽器 */
  available?: () => boolean;
}

export interface PageHotkeyOptions {
  /** Quick Open 只掛在一般搜尋頁；主控台頁或頁面角色確定前回傳 false */
  isQuickOpenAvailable?: () => boolean;
}

export function initHotkeysAndTildeListeners(
  preferences: PreferencesModule,
  { isQuickOpenAvailable = () => true }: PageHotkeyOptions = {},
) {
  let isComposing = false;

  // 設定頁會清掉重複的按鍵，但更新前就存在的設定可能和新預設撞在一起：
  // 使用者自己設過的搜尋欄快捷鍵排前面，新加入的 Quick Open 預設（Ctrl+K）讓位
  const bindings: readonly HotkeyBinding[] = [
    { key: 'hotkeyFocus', run: focusSearchInput },
    { key: 'hotkeyClear', run: clearAndFocusSearchInput },
    {
      key: 'hotkeyQuickOpen',
      run: () => dispatchPoeEvent('poexd-open-quick-open'),
      available: isQuickOpenAvailable,
    },
    { key: 'hotkeyToggleSidebar', run: () => dispatchPoeEvent('poexd-toggle-sidebar') },
  ];

  const handleKeyDown = (event: KeyboardEvent) => {
    const current = preferences.read();
    const enableHotkeys = current.enableHotkeys;
    if (!enableHotkeys) return;

    const activeElement = getActiveElementDeep();
    const isTyping =
      activeElement &&
      (activeElement.tagName === 'INPUT' ||
        activeElement.tagName === 'TEXTAREA' ||
        activeElement.getAttribute('contenteditable') === 'true');
    const currentCombo = getEventCombo(event);
    const isCombo = event.ctrlKey || event.altKey || event.metaKey;
    if (isTyping && !isCombo) return;

    if (!currentCombo) return;
    const binding = bindings.find(
      ({ key, available }) => current[key] === currentCombo && (available?.() ?? true),
    );
    if (!binding) return;
    event.preventDefault();
    binding.run();
  };

  const handleCompositionStart = () => {
    isComposing = true;
  };
  const handleCompositionEnd = (event: Event) => {
    isComposing = false;
    const target = event.target as HTMLInputElement;
    if (!target?.classList.contains('multiselect__input')) return;
    setTimeout(() => {
      // 使用者可能已接著輸入下一個字：組字中改寫 value 會打斷輸入法，留下殘字（如注音）。
      // 交給下一次 compositionend 再補前綴。
      if (isComposing) return;
      applyTildePrefix(target, preferences);
    }, 50);
  };
  const handleInput = (event: Event) => {
    if (isComposing || (event as InputEvent).isComposing) return;
    const target = event.target as HTMLInputElement;
    if (!target?.classList.contains('multiselect__input')) return;
    applyTildePrefix(target, preferences);
  };

  window.addEventListener('keydown', handleKeyDown);
  document.addEventListener('compositionstart', handleCompositionStart);
  document.addEventListener('compositionend', handleCompositionEnd);
  document.addEventListener('input', handleInput);

  return () => {
    window.removeEventListener('keydown', handleKeyDown);
    document.removeEventListener('compositionstart', handleCompositionStart);
    document.removeEventListener('compositionend', handleCompositionEnd);
    document.removeEventListener('input', handleInput);
  };
}

function applyTildePrefix(target: HTMLInputElement, preferences: PreferencesModule) {
  // 已由 Smart Search 接管的下拉自行處理比對；補 `~` 會讓查詢退回官方語意（ADR-0024）
  if (isInsideSmartSearchDropdown(target)) return;
  const { enableSearchTilde, enableFilterTilde } = preferences.read();
  const placeholder = target.placeholder || '';
  const isSearchInput =
    placeholder.includes('搜尋') ||
    placeholder.toLowerCase().includes('search') ||
    target.closest('.search-left') !== null ||
    target.closest('.search-bar') !== null;
  const isFilterInput =
    placeholder.includes('過濾') ||
    placeholder.toLowerCase().includes('filter') ||
    target.closest('.filter-group-select') !== null ||
    target.closest('.filter-group-header') !== null;

  if ((isSearchInput && enableSearchTilde) || (isFilterInput && enableFilterTilde)) {
    if (target.value && !target.value.startsWith('~')) {
      target.value = `~${target.value}`;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
}

function getEventCombo(event: KeyboardEvent) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return '';
  let combo = '';
  if (event.ctrlKey) combo += 'Ctrl+';
  if (event.altKey) combo += 'Alt+';
  if (event.shiftKey) combo += 'Shift+';
  const keyName = event.key === ' ' ? 'Space' : event.key === 'Escape' ? 'Esc' : event.key;
  return combo + keyName;
}

function focusSearchInput() {
  const input = document.querySelector('.search-left input') as HTMLInputElement | null;
  input?.focus();
  input?.select();
}

function clearAndFocusSearchInput() {
  (document.querySelector('.clear-btn') as HTMLButtonElement | null)?.click();
  const input = document.querySelector('.search-left input') as HTMLInputElement | null;
  if (input) {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  setTimeout(focusSearchInput, 50);
}
