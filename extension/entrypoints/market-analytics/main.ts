import { createApp } from 'vue';
import '@/assets/main.css';
import './market-analytics.css';
import Root from './Root.vue';
import { getPreferences } from '@/utils/preferences';
import { bindDocumentLocaleMeta, setActiveDisplayLocalePreference, t } from '@/utils/i18n';
import { applyThemeFromPreferences } from '@/lib/theme/theme-runtime';
import { syncUiRuntimeTokens } from '@/lib/tokens/ui-contract';

/** 市集統計頁（ADR-0025）：沿用共用的顯示語言、主題、字級與密度設定 */
async function bootstrap() {
  try {
    const outcome = await getPreferences('poe1');
    if (outcome.ok) {
      const apply = (snapshot: ReturnType<typeof outcome.value.read>) => {
        setActiveDisplayLocalePreference(snapshot.displayLocale, { hostname: '' });
        applyThemeFromPreferences(document.documentElement, snapshot);
        syncUiRuntimeTokens(document.documentElement, {
          scale: snapshot.fontSizeScale,
          density: snapshot.densityScale,
        });
      };
      apply(outcome.value.read());
      outcome.value.subscribe(apply);
    }
  } catch (error) {
    console.error('[PoeXD] 市集統計頁載入設定失敗:', error);
  }
  bindDocumentLocaleMeta(() => t('marketAnalytics.documentTitle'));
  createApp(Root).mount('#app');
}

void bootstrap();
