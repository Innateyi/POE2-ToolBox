<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue';
import { ExternalLink, RotateCcw, Save, Search, Sparkles } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t, type I18nKey } from '@/utils/i18n';
import type { PobDefence } from '@/utils/pob-build';
import {
  clearSelectionBounds,
  hasEnabledNumericBounds as checkEnabledNumericBounds,
  hasRelaxableNumericBounds as checkRelaxableNumericBounds,
  LINK_OPTIONS,
  MAX_GEM_LEVEL,
  MAX_GEM_QUALITY,
  MAX_GEM_SOCKETS,
  RARE_SEARCH_MODES,
  relaxSelectionBounds,
  resolveEntrySearch,
  similarSourceOfPobEntry,
  type BuildSearchDefaults,
  type EntrySearchSelection,
  type RareSearchMode,
  type ShoppingMod,
} from '@/utils/pob-entry-search';
import { canFindSimilar, findSimilar } from '@/utils/similar-search-entry';
import { statDomainOf } from '@/utils/stat-domain-order';
import ItemPreviewHeader from '../item-preview/ItemPreviewHeader.vue';
import ItemPreviewPopover from '../item-preview/ItemPreviewPopover.vue';
import PreviewStatRow, { type PreviewStatBounds } from '../item-preview/PreviewStatRow.vue';
import StatGroupTypeSelect from '../item-preview/StatGroupTypeSelect.vue';
import {
  PREVIEW_BOUND_INPUT_CLASS,
  PREVIEW_CARD_CLASS,
  PREVIEW_GROUP_HEADER_CLASS,
  PREVIEW_META_BLOCK_CLASS,
  PREVIEW_TAG_CLASS,
  PREVIEW_TOOLBAR_CLASS,
  type PreviewAnchor,
} from '../item-preview/preview-classes';
import type { ShoppingRow, StatBound } from './pob-build-view';
import { canSearchPobRow } from '../pob-workspace/session';

/** PoB 項目的詞綴群組只有兩種：全部符合（且）或至少符合 N 項（計數） */
const POB_GROUP_TYPES = ['and', 'count'] as const;

/** 一行詞綴轉成共用詞綴列需要的資料 */
interface ModLine {
  index: number;
  mod: ShoppingMod;
  /** 這一行目前的網域（切換後的）；沒有市集代碼的行用 PoB 的詞綴種類 */
  domain: string;
  /** 可切換的網域（含目前的）；只有一種時為空 */
  domains: readonly string[];
  /** 條件的原代碼（使用者調整的鍵）；沒有市集代碼時省略 */
  key?: string;
  /** 下限／上限輸入框；只放在同一個條件的第一行，選項型條件沒有 */
  bounds?: PreviewStatBounds;
}

const {
  open = false,
  pinned = false,
  side = 'right',
  reference = null,
  buildId = '',
  effectiveRow = null,
  isDraftModified = false,
  rowDetailText = '',
  nameClass = '',
  searchDefaults = {},
} = defineProps<{
  open?: boolean;
  /** 是否為已點擊固定顯示（false 表示僅為滑鼠 hover 暫時預覽） */
  pinned?: boolean;
  side?: 'left' | 'right' | 'top' | 'bottom';
  reference?: PreviewAnchor | null;
  buildId?: string;
  /** 由 PoB Workspace 推導出的有效項目（已套用進行中的草稿） */
  effectiveRow?: ShoppingRow | null;
  /** 目前草稿與已儲存狀態是否有差異 */
  isDraftModified?: boolean;
  rowDetailText?: string;
  nameClass?: string;
  /** 所屬 build 的整體搜尋設定；草稿沒改到的條件依它計算 */
  searchDefaults?: BuildSearchDefaults;
}>();

/** 連結數選項的「不限」值（ToggleGroup 只收字串） */
const LINKS_ANY = 'any';

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'update-draft', update: (draft: EntrySearchSelection) => EntrySearchSelection): void;
  (e: 'save-draft'): void;
  (e: 'discard-draft'): void;
  (e: 'reset-search'): void;
  (e: 'open-search', mode: 'current' | 'new-tab', row: ShoppingRow): void;
}>();

/** 稀有裝備可以當找相似的 Source Item（市集頁有登記入口時才顯示按鈕） */
const similarSource = computed(() =>
  effectiveRow ? similarSourceOfPobEntry(effectiveRow) : undefined,
);
const showFindSimilar = computed(
  () => similarSource.value !== undefined && canFindSimilar(similarSource.value),
);

function openSimilar(event: MouseEvent): void {
  const anchor = event.currentTarget;
  if (!similarSource.value || !(anchor instanceof Element)) return;
  // 找相似面板也開在側邊欄外側：先記下位置再關掉預覽，避免兩者疊在一起
  if (findSimilar(similarSource.value, anchor)) emit('update:open', false);
}

/** PoB 裝備五連以上（或單件已指定連結）時顯示連結條件 */
const showLinks = computed(() =>
  Boolean(
    effectiveRow &&
    !effectiveRow.searchOverride &&
    (effectiveRow.links !== undefined || effectiveRow.linksMin !== undefined),
  ),
);

const linksValue = computed(() =>
  effectiveRow?.linksMin === undefined ? LINKS_ANY : String(effectiveRow.linksMin),
);

function setLinks(value: unknown): void {
  // ToggleGroup 再點一次已選的項目會送出空值，維持原選擇
  if (typeof value !== 'string' || value === '') return;
  const links = value === LINKS_ANY ? null : Number(value);
  if (links !== null && !LINK_OPTIONS.includes(links)) return;
  mutateDraft((draft) => ({ ...draft, links }));
}

/** 有市集類別的非傳奇裝備可以改以類別＋防禦類型搜尋 */
const showSearchBy = computed(() =>
  Boolean(effectiveRow?.category && !effectiveRow.searchOverride),
);

const showItemFilters = computed(() => showLinks.value || showSearchBy.value);

const searchByValue = computed<RareSearchMode>(() => effectiveRow?.searchBy ?? 'base');

const SEARCH_BY_LABELS: Readonly<Record<RareSearchMode, I18nKey>> = {
  base: 'pobBuild.itemFilters.searchByBase',
  category: 'pobBuild.itemFilters.searchByCategory',
};

function setSearchBy(value: unknown): void {
  if (typeof value !== 'string' || !RARE_SEARCH_MODES.includes(value as RareSearchMode)) return;
  mutateDraft((draft) => ({ ...draft, searchBy: value as RareSearchMode }));
}

/** 類別搜尋時的說明：「頭盔・護甲／能量護盾」；沒有防禦條件時只有類別 */
const categoryHint = computed(() => {
  const category = effectiveRow?.category;
  if (!category || searchByValue.value !== 'category') return '';
  const name = t(`pobBuild.category.${category.id}` as I18nKey);
  if (!category.defences?.length) return name;
  const defences = category.defences
    .map((defence: PobDefence) => t(`pobBuild.defence.${defence}` as I18nKey))
    .join(t('pobBuild.itemFilters.defenceSeparator'));
  return t('pobBuild.itemFilters.categoryHint', { category: name, defences });
});

const isGem = computed(() => effectiveRow?.kind === 'gem');

const GEM_BOUND_MAX = {
  gemLevel: MAX_GEM_LEVEL,
  gemQuality: MAX_GEM_QUALITY,
  gemSockets: MAX_GEM_SOCKETS,
} as const;

type GemBoundField = keyof typeof GEM_BOUND_MAX;

const gemBoundDrafts = reactive<Record<GemBoundField, string>>({
  gemLevel: '',
  gemQuality: '',
  gemSockets: '',
});

const countMinDraft = shallowRef('');

function currentGemBound(field: GemBoundField, row: ShoppingRow | null): number | undefined {
  if (!row) return undefined;
  return field === 'gemLevel'
    ? row.gemLevelMin
    : field === 'gemQuality'
      ? row.gemQualityMin
      : row.gemSocketsMin;
}

function formatOptionalNumber(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

watch(
  () =>
    [
      open,
      buildId,
      effectiveRow?.key,
      effectiveRow?.gemLevelMin,
      effectiveRow?.gemQualityMin,
      effectiveRow?.gemSocketsMin,
    ] as const,
  ([, , , gemLevelMin, gemQualityMin, gemSocketsMin]) => {
    gemBoundDrafts.gemLevel = formatOptionalNumber(gemLevelMin);
    gemBoundDrafts.gemQuality = formatOptionalNumber(gemQualityMin);
    gemBoundDrafts.gemSockets = formatOptionalNumber(gemSocketsMin);
  },
  { immediate: true },
);

watch(
  () => [open, buildId, effectiveRow?.key, effectiveRow?.countMin] as const,
  ([, , , countMin]) => {
    countMinDraft.value = formatOptionalNumber(countMin);
  },
  { immediate: true },
);

function parseExactPositiveInt(raw: string, max = Number.POSITIVE_INFINITY): number | null {
  if (raw === '') return null;
  const value = Math.floor(Number(raw));
  return Number.isFinite(value) && value >= 1 && value <= max && String(value) === raw
    ? value
    : null;
}

function syncDraftText(
  prevDraft: string,
  nextDraft: string,
  assign: (value: string) => void,
  input: HTMLInputElement | null,
): void {
  assign(nextDraft);
  if (prevDraft === nextDraft && input && input.value !== nextDraft) {
    input.value = nextDraft;
  }
}

/** 輸入寶石下限時保留中間字串，只在有效整數或清空時即時同步草稿 */
function onGemBoundInput(field: GemBoundField, payload: string | number): void {
  const text = String(payload);
  gemBoundDrafts[field] = text;
  const row = effectiveRow;
  if (!row || row.searchOverride) return;
  const currentValue = currentGemBound(field, row);
  const raw = text.trim();
  if (raw === '') {
    if (currentValue !== undefined) {
      mutateDraft((draft) => ({ ...draft, [field]: null }));
    }
    return;
  }
  const value = parseExactPositiveInt(raw, GEM_BOUND_MAX[field]);
  if (value !== null && value !== currentValue) {
    mutateDraft((draft) => ({ ...draft, [field]: value }));
  }
}

/** 寶石等級／品質／插槽數下限：失焦或確認時驗證並正規化，空白為不限 */
function commitGemBound(field: GemBoundField, event: Event): void {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  const row = effectiveRow;
  if (!row || row.searchOverride) return;
  const currentValue = currentGemBound(field, row);
  const raw = (input ? input.value : gemBoundDrafts[field]).trim();
  const max = GEM_BOUND_MAX[field];
  const value = raw === '' ? null : Math.floor(Number(raw));
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > max)) {
    syncDraftText(
      gemBoundDrafts[field],
      formatOptionalNumber(currentValue),
      (nextText) => {
        gemBoundDrafts[field] = nextText;
      },
      input,
    );
    return;
  }
  const next = value === 0 ? null : value;
  const normalized = next === null ? '' : String(next);
  syncDraftText(
    gemBoundDrafts[field],
    normalized,
    (nextText) => {
      gemBoundDrafts[field] = nextText;
    },
    input,
  );
  if ((next ?? undefined) !== currentValue) {
    mutateDraft((draft) => ({ ...draft, [field]: next }));
  }
}

const canSearch = computed(() => Boolean(effectiveRow && canSearchPobRow(effectiveRow)));

const queryType = computed(() => {
  const type = effectiveRow?.query?.type;
  return typeof type === 'string' && type.trim() ? type.trim() : '';
});

const itemCardBase = computed(() => {
  const row = effectiveRow;
  if (!row) return '';
  return queryType.value && queryType.value !== row.label ? queryType.value : '';
});

const showEnglishSubtitle = computed(() => {
  const row = effectiveRow;
  return Boolean(
    row?.englishName && row.englishName !== row.label && row.englishName !== itemCardBase.value,
  );
});

/** 展開後的每一行詞綴。同一個代碼的多行是同一個條件，數值輸入只放在第一行。 */
const modLines = computed<ModLine[]>(() => {
  const row = effectiveRow;
  if (!row?.mods) return [];
  const seen = new Set<string>();
  return row.mods.map((mod, index) => {
    const stat = mod.stat;
    const filter = stat ? row.filters.find((entry) => entry.key === stat.id) : undefined;
    const line: ModLine = {
      index,
      mod,
      domain: filter ? statDomainOf(filter.id) : mod.kind,
      domains: filter?.domains ?? [],
      ...(stat ? { key: stat.id } : {}),
    };
    if (!stat || seen.has(stat.id)) return line;
    seen.add(stat.id);
    // 選項型條件（沒有數值）不能改範圍；其餘都可以改下限與上限
    if (!filter || filter.value === undefined) return line;
    return { ...line, bounds: { min: filter.min, max: filter.max } };
  });
});

const searchedModCount = computed(
  () => effectiveRow?.mods?.filter((mod) => mod.searched).length ?? 0,
);

/** 參與「至少符合 N 項」的條件數（已由 resolveEntrySearch 涵蓋合成臟器例外） */
const enabledCount = computed(() => {
  const row = effectiveRow;
  if (!row) return 0;
  return (
    row.countableFilterCount ??
    resolveEntrySearch(row, row.searchSelection, searchDefaults).countableFilterCount
  );
});

const hasPseudo = computed(() => effectiveRow?.mods?.some((mod) => mod.stat?.pseudo) ?? false);

const hasEnabledNumericBounds = computed(() =>
  Boolean(
    effectiveRow && !effectiveRow.searchOverride && checkEnabledNumericBounds(effectiveRow.filters),
  ),
);

const hasRelaxableNumericBounds = computed(() =>
  Boolean(
    effectiveRow &&
    !effectiveRow.searchOverride &&
    checkRelaxableNumericBounds(effectiveRow.filters),
  ),
);

function controlId(name: string): string {
  const raw = `${buildId}\u0000${effectiveRow?.key ?? ''}`;
  return `pob-popover-${name}-${Array.from(raw, (char) => char.charCodeAt(0).toString(36)).join('')}`;
}

function blurTarget(event: Event): void {
  (event.target as HTMLInputElement).blur();
}

function mutateDraft(update: (draft: EntrySearchSelection) => EntrySearchSelection): void {
  if (!effectiveRow) return;
  emit('update-draft', update);
}

function setStatEnabled(statId: string, enabled: boolean): void {
  mutateDraft((draft) => ({
    ...draft,
    stats: { ...draft.stats, [statId]: { ...draft.stats?.[statId], enabled } },
  }));
}

function setDomain(key: string, domain: string): void {
  mutateDraft((draft) => ({
    ...draft,
    stats: { ...draft.stats, [key]: { ...draft.stats?.[key], domain } },
  }));
}

function commitBound(statId: string, bound: StatBound, value: number | null): void {
  mutateDraft((draft) => ({
    ...draft,
    stats: { ...draft.stats, [statId]: { ...draft.stats?.[statId], [bound]: value } },
  }));
}

function toggleCountMode(on: boolean): void {
  // 預設允許少一項；條件只有一項時就是一項
  const countMin = on ? Math.max(1, enabledCount.value - 1) : undefined;
  mutateDraft(({ countMin: _previous, ...draft }) =>
    countMin === undefined ? draft : { ...draft, countMin },
  );
}

/** 允許使用者先以 Backspace 清空再鍵入新數字，只在有效正整數時即時同步草稿 */
function onCountMinInput(payload: string | number): void {
  const text = String(payload);
  countMinDraft.value = text;
  const row = effectiveRow;
  if (!row || row.searchOverride) return;
  const value = parseExactPositiveInt(text.trim());
  if (value !== null && value !== row.countMin) {
    mutateDraft((draft) => ({ ...draft, countMin: value }));
  }
}

function commitCountMin(event: Event): void {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  const row = effectiveRow;
  if (!row || row.searchOverride) return;
  const raw = (input ? input.value : countMinDraft.value).trim();
  const value = raw === '' ? Number.NaN : Math.floor(Number(raw));
  if (!Number.isFinite(value) || value < 1) {
    syncDraftText(
      countMinDraft.value,
      formatOptionalNumber(row.countMin),
      (nextText) => {
        countMinDraft.value = nextText;
      },
      input,
    );
    return;
  }
  syncDraftText(
    countMinDraft.value,
    String(value),
    (nextText) => {
      countMinDraft.value = nextText;
    },
    input,
  );
  if (value !== row.countMin) {
    mutateDraft((draft) => ({ ...draft, countMin: value }));
  }
}

function setPseudo(on: boolean): void {
  mutateDraft((draft) => ({ ...draft, pseudo: on }));
}

function relaxBounds(): void {
  const row = effectiveRow;
  if (!row || row.searchOverride) return;
  mutateDraft((draft) => relaxSelectionBounds(draft, row.filters));
}

function clearBounds(): void {
  const row = effectiveRow;
  if (!row || row.searchOverride) return;
  mutateDraft((draft) => clearSelectionBounds(draft, row.filters));
}
</script>

<template>
  <ItemPreviewPopover
    :open="open"
    :pinned="pinned"
    :side="side"
    :reference="reference"
    :ready="Boolean(effectiveRow)"
    data-pob-build-mods-popover
    @update:open="(value) => emit('update:open', value)"
  >
    <template v-if="effectiveRow">
      <ItemPreviewHeader
        :title="effectiveRow.label"
        :title-class="nameClass"
        :pinned="pinned"
        :modified="isDraftModified"
        :closable="pinned"
        @close="emit('update:open', false)"
      >
        <template v-if="effectiveRow.suffix || rowDetailText" #tags>
          <span v-if="effectiveRow.suffix" :class="[PREVIEW_TAG_CLASS.secondary, 'tabular-nums']">
            {{ effectiveRow.suffix }}
          </span>
          <span v-if="rowDetailText" :class="PREVIEW_TAG_CLASS.muted">{{ rowDetailText }}</span>
        </template>
      </ItemPreviewHeader>

      <!-- 工具列：搜尋、存回條件與還原 -->
      <div
        v-if="canSearch || showFindSimilar || effectiveRow.searchCustomized || isDraftModified"
        :class="PREVIEW_TOOLBAR_CLASS"
      >
        <Button
          v-if="canSearch"
          variant="secondary"
          size="sm"
          class="border-transparent px-[var(--pxd-space-sm)] shadow-none"
          data-pob-build-popover-search
          :title="t('pobBuild.searchTitle')"
          @click="emit('open-search', 'current', effectiveRow)"
        >
          <Search aria-hidden="true" />
          {{ t('pobBuild.searchCurrentBtn') }}
        </Button>
        <Button
          v-if="canSearch"
          variant="ghost"
          size="icon-sm"
          class="shrink-0 text-foreground/80"
          data-pob-build-popover-new-tab
          :title="t('pobBuild.openNewTabTitle')"
          :aria-label="t('pobBuild.openNewTabTitle')"
          @click="emit('open-search', 'new-tab', effectiveRow)"
        >
          <ExternalLink aria-hidden="true" />
          <span class="sr-only">{{ t('pobBuild.openNewTabTitle') }}</span>
        </Button>
        <Button
          v-if="showFindSimilar"
          variant="ghost"
          size="icon-sm"
          class="shrink-0 text-foreground/80"
          data-pob-build-popover-similar
          :title="t('similarSearch.buttonTitle')"
          :aria-label="t('similarSearch.buttonTitle')"
          @click="openSimilar"
        >
          <Sparkles aria-hidden="true" />
          <span class="sr-only">{{ t('similarSearch.buttonTitle') }}</span>
        </Button>
        <Button
          v-if="isDraftModified"
          variant="outline"
          size="sm"
          class="ml-auto border-primary/50 bg-primary/10 px-[var(--pxd-space-sm)] text-primary shadow-none"
          data-pob-build-save-selection
          :title="t('pobBuild.mods.saveSelectionTitle')"
          @click="emit('save-draft')"
        >
          <Save aria-hidden="true" />
          {{ t('pobBuild.mods.saveSelection') }}
        </Button>
        <Button
          v-if="isDraftModified"
          variant="ghost"
          size="icon-sm"
          class="shrink-0"
          data-pob-build-discard-draft
          :title="t('searchPreview.action.resetTuneTitle')"
          :aria-label="t('searchPreview.action.resetTune')"
          @click="emit('discard-draft')"
        >
          <RotateCcw aria-hidden="true" />
          <span class="sr-only">{{ t('searchPreview.action.resetTune') }}</span>
        </Button>
        <Button
          v-else-if="effectiveRow.searchCustomized"
          variant="ghost"
          size="sm"
          class="ml-auto px-[var(--pxd-space-sm)]"
          data-pob-build-reset-search
          @click="emit('reset-search')"
        >
          <RotateCcw aria-hidden="true" />
          {{ t('pobBuild.mods.reset') }}
        </Button>
      </div>

      <!-- 內容捲動區 -->
      <div
        class="min-h-0 flex-1 overflow-y-auto pxd-scrollbar p-[var(--pxd-pane-padding)] flex flex-col gap-[var(--pxd-space-md)]"
      >
        <!-- 基底、英文副標與上架狀態摘要區：省略與標題重複的名稱 -->
        <div
          v-if="
            itemCardBase ||
            showEnglishSubtitle ||
            (effectiveRow.query && !effectiveRow.searchOverride)
          "
          :class="[PREVIEW_META_BLOCK_CLASS, 'flex flex-col gap-[var(--pxd-space-xs)]']"
        >
          <div
            class="flex flex-wrap items-baseline justify-between gap-x-[var(--pxd-space-md)] gap-y-[var(--pxd-space-xs)]"
          >
            <div
              class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-[var(--pxd-space-md)] gap-y-[var(--pxd-space-xs)]"
            >
              <div v-if="itemCardBase" class="text-muted-foreground">
                {{ t('searchPreview.label.base')
                }}<span class="text-foreground">{{ itemCardBase }}</span>
              </div>
              <div
                v-if="showEnglishSubtitle"
                class="text-[length:var(--pxd-font-caption)] text-muted-foreground"
              >
                {{ effectiveRow.englishName }}
              </div>
            </div>
            <span
              v-if="effectiveRow.query && !effectiveRow.searchOverride"
              class="shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
            >
              {{ t('searchPreview.label.status')
              }}<span class="text-foreground">{{ t('pobBuild.statusInstantBuyout') }}</span>
            </span>
          </div>
        </div>

        <!-- 存回搜尋覆寫提示 -->
        <p
          v-if="effectiveRow.searchOverride"
          data-pob-build-override-notice
          class="m-0 rounded-md border border-primary/40 bg-primary/10 px-[var(--pxd-space-sm)] py-[var(--pxd-space-xs)] text-[length:var(--pxd-font-secondary)] text-primary"
        >
          {{ t('pobBuild.mods.overrideNotice') }}
        </p>

        <!-- 寶石條件：等級與品質下限（預設為 PoB 的數值） -->
        <div
          v-if="isGem"
          data-pob-build-gem-filters
          class="flex flex-col gap-[var(--pxd-space-xs)]"
        >
          <span class="text-[length:var(--pxd-font-section-title)] font-semibold text-foreground">
            {{ t('pobBuild.gemFilters.title') }}
          </span>
          <div
            :class="[
              PREVIEW_CARD_CLASS,
              'grid grid-cols-[auto_1fr_auto] items-center gap-x-[var(--pxd-space-md)] gap-y-[var(--pxd-space-sm)] p-[var(--pxd-space-sm)]',
            ]"
          >
            <label
              :for="controlId('gem-level')"
              class="text-[length:var(--pxd-font-secondary)] text-muted-foreground"
              >{{ t('pobBuild.gemFilters.level') }}</label
            >
            <Input
              :id="controlId('gem-level')"
              size="sm"
              type="number"
              min="0"
              :max="MAX_GEM_LEVEL"
              step="1"
              data-pob-build-gem-level
              :disabled="effectiveRow.searchOverride"
              :class="PREVIEW_BOUND_INPUT_CLASS"
              :placeholder="t('pobBuild.gemFilters.any')"
              :model-value="gemBoundDrafts.gemLevel"
              @update:model-value="onGemBoundInput('gemLevel', $event)"
              @change="commitGemBound('gemLevel', $event)"
              @blur="commitGemBound('gemLevel', $event)"
              @keydown.enter.prevent="blurTarget"
            />
            <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums">
              {{ t('pobBuild.gemFilters.pob', { value: effectiveRow.level ?? 1 }) }}
            </span>
            <label
              :for="controlId('gem-quality')"
              class="text-[length:var(--pxd-font-secondary)] text-muted-foreground"
              >{{ t('pobBuild.gemFilters.quality') }}</label
            >
            <Input
              :id="controlId('gem-quality')"
              size="sm"
              type="number"
              min="0"
              :max="MAX_GEM_QUALITY"
              step="1"
              data-pob-build-gem-quality
              :disabled="effectiveRow.searchOverride"
              :class="PREVIEW_BOUND_INPUT_CLASS"
              :placeholder="t('pobBuild.gemFilters.any')"
              :model-value="gemBoundDrafts.gemQuality"
              @update:model-value="onGemBoundInput('gemQuality', $event)"
              @change="commitGemBound('gemQuality', $event)"
              @blur="commitGemBound('gemQuality', $event)"
              @keydown.enter.prevent="blurTarget"
            />
            <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums">
              {{ t('pobBuild.gemFilters.pob', { value: `${effectiveRow.quality ?? 0}%` }) }}
            </span>
            <!-- PoE 2 技能寶石的輔助寶石插槽數（PoB 連了幾顆輔助寶石） -->
            <template v-if="effectiveRow.gemSockets !== undefined">
              <label
                :for="controlId('gem-sockets')"
                class="text-[length:var(--pxd-font-secondary)] text-muted-foreground"
                >{{ t('pobBuild.gemFilters.sockets') }}</label
              >
              <Input
                :id="controlId('gem-sockets')"
                size="sm"
                type="number"
                min="0"
                :max="MAX_GEM_SOCKETS"
                step="1"
                data-pob-build-gem-sockets
                :disabled="effectiveRow.searchOverride"
                :class="PREVIEW_BOUND_INPUT_CLASS"
                :placeholder="t('pobBuild.gemFilters.any')"
                :model-value="gemBoundDrafts.gemSockets"
                @update:model-value="onGemBoundInput('gemSockets', $event)"
                @change="commitGemBound('gemSockets', $event)"
                @blur="commitGemBound('gemSockets', $event)"
                @keydown.enter.prevent="blurTarget"
              />
              <span
                class="text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums"
              >
                {{ t('pobBuild.gemFilters.pob', { value: effectiveRow.gemSockets }) }}
              </span>
            </template>
          </div>
        </div>

        <!-- 物品條件區：搜尋方式（基底或類別）與連結數（PoB 五連以上） -->
        <div
          v-if="showItemFilters"
          data-pob-build-item-filters
          class="flex flex-col gap-[var(--pxd-space-xs)]"
        >
          <span class="text-[length:var(--pxd-font-section-title)] font-semibold text-foreground">
            {{ t('pobBuild.itemFilters.title') }}
          </span>
          <div
            v-if="showSearchBy"
            :class="[
              PREVIEW_CARD_CLASS,
              'flex flex-wrap items-center gap-[var(--pxd-space-md)] p-[var(--pxd-space-sm)]',
            ]"
          >
            <span class="shrink-0 text-[length:var(--pxd-font-secondary)] text-muted-foreground">
              {{ t('pobBuild.itemFilters.searchBy') }}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              data-pob-build-search-by
              :model-value="searchByValue"
              @update:model-value="setSearchBy"
            >
              <ToggleGroupItem
                v-for="mode in RARE_SEARCH_MODES"
                :key="mode"
                :value="mode"
                :data-pob-build-search-by-option="mode"
              >
                {{ t(SEARCH_BY_LABELS[mode]) }}
              </ToggleGroupItem>
            </ToggleGroup>
            <span
              v-if="categoryHint"
              data-pob-build-category-hint
              class="ml-auto min-w-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
            >
              {{ categoryHint }}
            </span>
          </div>
          <div
            v-if="showLinks"
            :class="[
              PREVIEW_CARD_CLASS,
              'flex items-center gap-[var(--pxd-space-md)] p-[var(--pxd-space-sm)]',
            ]"
          >
            <span class="shrink-0 text-[length:var(--pxd-font-secondary)] text-muted-foreground">
              {{ t('pobBuild.itemFilters.links') }}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              data-pob-build-links
              :model-value="linksValue"
              @update:model-value="setLinks"
            >
              <ToggleGroupItem :value="LINKS_ANY" data-pob-build-links-option="any">
                {{ t('pobBuild.itemFilters.linksAny') }}
              </ToggleGroupItem>
              <ToggleGroupItem
                v-for="count in LINK_OPTIONS"
                :key="count"
                :value="String(count)"
                :data-pob-build-links-option="count"
              >
                {{ t('pobBuild.itemFilters.linksCount', { count }) }}
              </ToggleGroupItem>
            </ToggleGroup>
            <span
              v-if="effectiveRow.links !== undefined"
              class="ml-auto shrink-0 text-[length:var(--pxd-font-caption)] text-muted-foreground"
            >
              {{
                t('pobBuild.itemFilters.linksPob', {
                  count: effectiveRow.links,
                })
              }}
            </span>
          </div>
        </div>

        <!-- 詞綴清單區 -->
        <div
          v-if="effectiveRow.mods?.length"
          data-pob-build-mods
          class="flex flex-col gap-[var(--pxd-space-xs)]"
        >
          <div class="flex items-center gap-[var(--pxd-space-xs)]">
            <span class="text-[length:var(--pxd-font-section-title)] font-semibold text-foreground">
              {{ t('searchPreview.section.stats') }}
            </span>
            <span class="text-[length:var(--pxd-font-caption)] text-muted-foreground tabular-nums">
              ({{ searchedModCount }}/{{ effectiveRow.mods.length }})
            </span>
            <div
              v-if="hasEnabledNumericBounds"
              class="ml-auto flex items-center gap-[var(--pxd-space-xs)]"
            >
              <Button
                v-if="hasRelaxableNumericBounds"
                variant="ghost"
                size="sm"
                class="h-auto px-[var(--pxd-space-xs)] py-[2px] text-[length:var(--pxd-font-caption)] text-muted-foreground hover:text-foreground"
                data-pob-build-relax-bounds
                :title="t('pobBuild.mods.relaxBoundsTitle')"
                @click="relaxBounds"
              >
                {{ t('pobBuild.mods.relaxBounds') }}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                class="h-auto px-[var(--pxd-space-xs)] py-[2px] text-[length:var(--pxd-font-caption)] text-muted-foreground hover:text-foreground"
                data-pob-build-clear-bounds
                :title="t('pobBuild.mods.clearBoundsTitle')"
                @click="clearBounds"
              >
                {{ t('common.clearValues') }}
              </Button>
            </div>
          </div>

          <div :class="[PREVIEW_CARD_CLASS, { 'opacity-60': effectiveRow.searchOverride }]">
            <!-- 群組類別（且／計數，比照搜尋預覽整合在卡片標頭）與總和條件 -->
            <div
              v-if="effectiveRow.filters.length > 0"
              :class="[
                PREVIEW_GROUP_HEADER_CLASS,
                'gap-x-[var(--pxd-space-md)] text-muted-foreground',
              ]"
            >
              <StatGroupTypeSelect
                data-pob-build-count-mode
                :type="effectiveRow.countMin !== undefined ? 'count' : 'and'"
                :options="POB_GROUP_TYPES"
                :disabled="effectiveRow.searchOverride || effectiveRow.visceraBundle"
                :aria-label="t('pobBuild.mods.groupTypeAria')"
                @select="(type) => toggleCountMode(type === 'count')"
              />
              <span
                v-if="effectiveRow.countMin !== undefined"
                class="inline-flex items-center gap-[var(--pxd-space-xs)]"
              >
                <Input
                  size="sm"
                  type="number"
                  min="1"
                  :max="enabledCount"
                  step="1"
                  data-pob-build-count-min
                  :class="PREVIEW_BOUND_INPUT_CLASS"
                  :model-value="countMinDraft"
                  :disabled="effectiveRow.searchOverride"
                  :aria-label="t('pobBuild.mods.countAria')"
                  @update:model-value="onCountMinInput"
                  @change="commitCountMin($event)"
                  @blur="commitCountMin($event)"
                  @keydown.enter.prevent="blurTarget"
                />
                <span v-if="t('pobBuild.mods.countUnit')">{{ t('pobBuild.mods.countUnit') }}</span>
              </span>
              <span
                v-if="hasPseudo"
                class="ml-auto inline-flex items-center gap-[var(--pxd-space-xs)]"
                :title="t('pobBuild.mods.pseudoTitle')"
              >
                <Checkbox
                  :id="controlId('pseudo')"
                  data-pob-build-pseudo
                  :model-value="effectiveRow.pseudo"
                  :disabled="effectiveRow.searchOverride"
                  @update:model-value="(value) => setPseudo(value === true)"
                />
                <!-- label 不包住 Checkbox：包住時點一下會被 label 再觸發一次而切回原狀 -->
                <label
                  :for="controlId('pseudo')"
                  class="cursor-pointer whitespace-nowrap text-foreground/85"
                  >{{ t('pobBuild.mods.pseudo') }}</label
                >
              </span>
            </div>

            <PreviewStatRow
              v-for="line in modLines"
              :key="line.index"
              :data-mod-kind="line.mod.kind"
              :data-mod-searched="line.mod.searched ? 'true' : 'false'"
              :domain="line.domain"
              :domains="line.domains"
              :domain-disabled="effectiveRow.searchOverride"
              :lines="[line.mod.text]"
              wrap
              :checked="line.key ? line.mod.searched : undefined"
              reserve-toggle
              :toggle-disabled="effectiveRow.searchOverride"
              :toggle-aria-label="t('pobBuild.mods.statAria', { text: line.mod.text })"
              :bounds="line.bounds ?? null"
              :bounds-disabled="!line.mod.searched || effectiveRow.searchOverride"
              :dimmed="Boolean(line.key) && !line.mod.searched"
              @toggle="(checked) => setStatEnabled(line.key!, checked)"
              @select-domain="(domain) => setDomain(line.key!, domain)"
              @commit-bound="(bound, value) => commitBound(line.key!, bound, value)"
            />
          </div>
        </div>
      </div>
    </template>
  </ItemPreviewPopover>
</template>
