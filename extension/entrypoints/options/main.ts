import {
  DEFAULT_UNIFIED_I18N_SETTINGS,
  UNIFIED_SETTINGS_STORAGE_KEY,
  type SiteId,
  type TranslationMode,
  type UnifiedI18nSettings,
} from '@/src/i18n/translator-core';
import { extensionMessaging } from '@/utils/extension-protocol';

const SITE_IDS: SiteId[] = [
  'trade2',
  'poe_ninja',
  'pobbin',
  'poe2scout',
  'maxroll',
  'mobalytics',
  'filterblade',
  'craftofexile',
];

async function init() {
  const stored = await chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]);
  const raw = (stored[UNIFIED_SETTINGS_STORAGE_KEY] || {}) as Partial<UnifiedI18nSettings>;
  const sites = raw.sites || DEFAULT_UNIFIED_I18N_SETTINGS.sites;

  for (const sid of SITE_IDS) {
    const cfg = { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites[sid], ...(sites[sid] || {}) };
    const enEl = document.getElementById(`en_${sid}`) as HTMLInputElement | null;
    const modeEl = document.getElementById(`mode_${sid}`) as HTMLSelectElement | null;
    if (enEl) enEl.checked = cfg.enabled;
    if (modeEl) modeEl.value = cfg.mode;
  }
  const cnInp = document.getElementById('chkTrade2CnInput') as HTMLInputElement | null;
  if (cnInp) cnInp.checked = raw.trade2ChineseInput !== false;

  const metaEl = document.getElementById('dictMeta');
  if (metaEl) {
    try {
      const resp = await extensionMessaging.sendMessage('poe2AllInOne:getTrilingualDictMeta', undefined);
      if (resp && resp.ok && resp.meta) {
        metaEl.textContent = `已加载本地三语词典：game=${resp.meta.game_version || '1.0.0c'} | buildid=${resp.meta.buildid || ''} | 更新时间=${resp.meta.generated_at || ''}`;
      } else {
        metaEl.textContent = '尚未加载词库，请在桌面客户端「浏览器扩展中心」点击「导出并同步词库到扩展」后刷新扩展。';
      }
    } catch {
      metaEl.textContent = '尚未加载词库，请在桌面客户端「浏览器扩展中心」点击「导出并同步词库到扩展」后刷新扩展。';
    }
  }

  const btn = document.getElementById('btnSave');
  btn?.addEventListener('click', async () => {
    const next: UnifiedI18nSettings = {
      trade2ChineseInput: (document.getElementById('chkTrade2CnInput') as HTMLInputElement)?.checked !== false,
      sites: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites },
    };
    for (const sid of SITE_IDS) {
      const enEl = document.getElementById(`en_${sid}`) as HTMLInputElement | null;
      const modeEl = document.getElementById(`mode_${sid}`) as HTMLSelectElement | null;
      next.sites[sid] = {
        enabled: enEl ? enEl.checked : true,
        mode: (modeEl?.value as TranslationMode) || 'zh_cn',
      };
    }
    await chrome.storage.local.set({ [UNIFIED_SETTINGS_STORAGE_KEY]: next });
    const msgEl = document.getElementById('saveMsg');
    if (msgEl) {
      msgEl.textContent = '配置已保存并立即生效！';
      setTimeout(() => {
        msgEl.textContent = '';
      }, 2000);
    }
  });
}

void init();
