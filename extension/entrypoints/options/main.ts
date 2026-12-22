import {
  DEFAULT_UNIFIED_I18N_SETTINGS,
  UNIFIED_SETTINGS_STORAGE_KEY,
  type SiteId,
  type TranslationMode,
  type UnifiedI18nSettings,
} from '@/src/i18n/translator-core';
import { extensionMessaging } from '@/utils/extension-protocol';
import {
  applyToolboxSettingsImport,
  checkExtensionUpdate,
  collectToolboxSettings,
  mergeUnifiedI18n,
  normalizeUnifiedI18n,
  parseToolboxSettings,
} from '@/utils/toolbox-settings';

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

function $(id: string): HTMLElement | null {
  return document.getElementById(id);
}

function setText(id: string, text: string): void {
  const el = $(id);
  if (el) el.textContent = text;
}

function showSettingsMsg(text: string, isError = false): void {
  const el = $('settingsMsg');
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? '#ff8a8a' : '#9fe3a8';
}

function readFormSettings(): UnifiedI18nSettings {
  const next: UnifiedI18nSettings = {
    trade2ChineseInput:
      ($('chkTrade2CnInput') as HTMLInputElement | null)?.checked !== false,
    debugCollectMissing:
      ($('chkDebugMissingTerms') as HTMLInputElement | null)?.checked === true,
    sites: { ...DEFAULT_UNIFIED_I18N_SETTINGS.sites },
  };
  for (const sid of SITE_IDS) {
    const enEl = $(`en_${sid}`) as HTMLInputElement | null;
    const modeEl = $(`mode_${sid}`) as HTMLSelectElement | null;
    next.sites[sid] = {
      enabled: enEl ? enEl.checked : true,
      mode: (modeEl?.value as TranslationMode) || 'zh_cn',
    };
  }
  return next;
}

function applyFormSettings(raw: unknown): void {
  const settings = normalizeUnifiedI18n(raw);
  for (const sid of SITE_IDS) {
    const cfg = settings.sites[sid];
    const enEl = $(`en_${sid}`) as HTMLInputElement | null;
    const modeEl = $(`mode_${sid}`) as HTMLSelectElement | null;
    if (enEl) enEl.checked = cfg.enabled;
    if (modeEl) modeEl.value = cfg.mode;
  }
  const cnInp = $('chkTrade2CnInput') as HTMLInputElement | null;
  if (cnInp) cnInp.checked = settings.trade2ChineseInput;
  const dbgInp = $('chkDebugMissingTerms') as HTMLInputElement | null;
  if (dbgInp) dbgInp.checked = settings.debugCollectMissing === true;
}

async function saveFormSettings(silent = false): Promise<void> {
  const form = readFormSettings();
  const stored = await chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]);
  // 合并策略：仅更新表单对应字段，保留已有未知字段与其它设置，避免整包覆盖
  const merged = mergeUnifiedI18n(stored[UNIFIED_SETTINGS_STORAGE_KEY], form);
  await chrome.storage.local.set({ [UNIFIED_SETTINGS_STORAGE_KEY]: merged });
  if (!silent) {
    const msgEl = $('saveMsg');
    if (msgEl) {
      msgEl.textContent = '配置已保存并立即生效！';
      setTimeout(() => {
        msgEl.textContent = '';
      }, 2000);
    }
  }
}

async function refreshDictMeta(): Promise<void> {
  const metaEl = $('dictMeta');
  if (!metaEl) return;
  try {
    const resp = await extensionMessaging.sendMessage(
      'poe2AllInOne:getTrilingualDictMeta',
      undefined,
    );
    if (resp && resp.ok && resp.meta) {
      metaEl.textContent = `已加载本地三语词典：game=${resp.meta.game_version || '1.0.0c'} | buildid=${resp.meta.buildid || ''} | 更新时间=${resp.meta.generated_at || ''}`;
    } else {
      metaEl.textContent =
        '尚未加载词库，请在桌面客户端「浏览器扩展中心」点击「导出并同步词库到扩展」后刷新扩展。';
    }
  } catch {
    metaEl.textContent =
      '尚未加载词库，请在桌面客户端「浏览器扩展中心」点击「导出并同步词库到扩展」后刷新扩展。';
  }
}

function renderUpdateUi(state: Awaited<ReturnType<typeof checkExtensionUpdate>>): void {
  setText('extVersionText', `v${state.currentVersion}`);
  setText(
    'extLocalVersionText',
    state.localVersion ? `v${state.localVersion}` : '未找到 version.json',
  );
  const banner = $('updateBanner');
  const reloadBtn = $('btnReloadUpgrade');
  const status = $('updateStatus');
  if (state.hasLocalUpdate && state.localVersion) {
    if (banner) {
      banner.style.display = 'block';
      banner.textContent = `发现新版本 v${state.localVersion}，已保留个人设置。点击「立即重载升级」即可原地生效。`;
    }
    if (reloadBtn) reloadBtn.style.display = 'inline-block';
  } else {
    if (banner) {
      banner.style.display = 'none';
      banner.textContent = '';
    }
    if (reloadBtn) reloadBtn.style.display = 'none';
  }
  if (status) {
    const parts: string[] = [];
    if (state.hasLocalUpdate && state.localVersion) {
      parts.push(
        `磁盘版本 v${state.localVersion} 高于当前运行版本 v${state.currentVersion}`,
      );
    } else if (state.localVersion) {
      parts.push(`当前已是最新本地版本（v${state.currentVersion}）`);
    }
    if (state.hasRemoteUpdate && state.remoteVersion) {
      parts.push(
        `远端发现新版本 v${state.remoteVersion}，请打开工具箱升级（或访问 ${state.releaseUrl}）`,
      );
    } else if (state.remoteVersion) {
      parts.push(`远端最新版本 v${state.remoteVersion}`);
    }
    status.textContent = parts.join(' · ');
  }
  const remoteEl = $('updateRemoteHint');
  if (remoteEl) {
    if (state.hasRemoteUpdate && state.remoteVersion) {
      remoteEl.style.display = 'block';
      remoteEl.innerHTML = `远端有更高版本 v${state.remoteVersion}，请打开桌面工具箱执行升级，或前往 <a href="${state.releaseUrl}" target="_blank" rel="noreferrer" style="color:#e5b85c;">发布页</a> 下载安装包。`;
    } else {
      remoteEl.style.display = 'none';
      remoteEl.textContent = '';
    }
  }
}

async function runUpdateCheck(manual = false): Promise<void> {
  const btn = $('btnCheckUpdate') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = '检查中…';
  }
  try {
    const state = await checkExtensionUpdate();
    renderUpdateUi(state);
    if (manual) {
      const status = $('updateStatus');
      if (status && !state.hasLocalUpdate && !state.hasRemoteUpdate) {
        status.textContent = `检查完成：当前已是最新版本 v${state.currentVersion}`;
      }
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '检查更新';
    }
  }
}

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function exportSettings(): Promise<void> {
  try {
    const version = chrome.runtime.getManifest().version;
    const doc = await collectToolboxSettings(chrome.storage.local, version);
    const filename = `poe2_toolbox_settings_v${version}_${doc.exportedAt.slice(0, 10)}.json`;
    downloadJsonFile(filename, JSON.stringify(doc, null, 2));
    showSettingsMsg(`已导出全部个人设置：${filename}`);
  } catch (error) {
    showSettingsMsg(
      `导出失败：${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }
}

async function importSettingsFromFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    const parsed = parseToolboxSettings(text);
    if (!parsed.ok) {
      showSettingsMsg(parsed.error.message, true);
      return;
    }
    const result = await applyToolboxSettingsImport(chrome.storage.local, parsed.data);
    // 即时刷新 UI
    const stored = await chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]);
    applyFormSettings(stored[UNIFIED_SETTINGS_STORAGE_KEY]);
    showSettingsMsg(
      `导入成功：已合并写入 ${result.applied.length} 项设置（备份未包含的其他设置保持不变），界面已即时刷新。`,
    );
  } catch (error) {
    showSettingsMsg(
      `导入失败：${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }
}

async function init() {
  const stored = await chrome.storage.local.get([UNIFIED_SETTINGS_STORAGE_KEY]);
  applyFormSettings(stored[UNIFIED_SETTINGS_STORAGE_KEY]);
  await refreshDictMeta();

  $('btnSave')?.addEventListener('click', () => {
    void saveFormSettings(false).catch((error: unknown) => {
      const msgEl = $('saveMsg');
      if (msgEl) {
        msgEl.textContent = `保存失败：${error instanceof Error ? error.message : String(error)}`;
      }
    });
  });

  $('btnCheckUpdate')?.addEventListener('click', () => {
    void runUpdateCheck(true);
  });

  $('btnReloadUpgrade')?.addEventListener('click', async () => {
    // 重载前先把当前未保存的表单改动落盘，确保升级后设置不丢失
    try {
      await saveFormSettings(true);
    } catch {
      // 即使保存失败也继续重载，避免卡死在升级入口
    }
    chrome.runtime.reload();
  });

  $('btnExportSettings')?.addEventListener('click', () => {
    void exportSettings();
  });

  const fileInput = $('fileImportSettings') as HTMLInputElement | null;
  $('btnImportSettings')?.addEventListener('click', () => {
    fileInput?.click();
  });
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void importSettingsFromFile(file);
  });

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener(
      (changes: Record<string, { newValue?: unknown }>, areaName: string) => {
        if (areaName !== 'local' || !(UNIFIED_SETTINGS_STORAGE_KEY in changes)) return;
        applyFormSettings(changes[UNIFIED_SETTINGS_STORAGE_KEY].newValue);
      },
    );
  }

  void runUpdateCheck(false);
}

void init();
