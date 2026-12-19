<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/utils/i18n';
import type { SaleRecord } from '@/utils/market-analytics/sale-record';
import type { SaleTextLocalizer } from '@/utils/market-analytics/sale-text-localizer';
import { modDomainOfCategory, type SaleMod } from './sales-workspace/mod-comparison';
import { buildSaleItemView, SALE_RARITY_COLOR, type SaleItemModGroup } from './sale-item-view';

/**
 * 照官方市集 item-popup 排版的物品卡：稀有度色的單／雙行標題帶（兩端菱形飾條）、
 * 屬性、需求、各類詞綴分段並以稀有度色的漸層分隔線隔開，物品圖放在卡片最下方。
 * 這頁拿不到官方市集 CSS 與標題圖，所以全部用 PoeXD 的稀有度與詞綴 token 重現。
 */
const props = defineProps<{
  record: SaleRecord;
  localizer: SaleTextLocalizer;
  /** 釘選狀態下右上角有操作按鈕，隱藏右側飾條避免重疊 */
  hideRightOrnament?: boolean;
  /** 可以點選的詞綴（詳細檢視釘選時：點了改看這條詞綴）；省略時詞綴只是文字 */
  pickableMods?: readonly SaleMod[];
  /** 目前選定的詞綴，標出來 */
  activeMod?: string | null;
}>();
const emit = defineEmits<{ pick: [key: string] }>();

/**
 * 卡片上的詞綴行與詞綴代碼都是同一行原文經過同一個在地化，所以用「比較範圍＋文字」對應；
 * 只用文字的話固定詞綴與隨機詞綴同字時會對到別條。
 */
const pickKeys = computed(() => {
  const map = new Map<string, string>();
  for (const mod of props.pickableMods ?? []) {
    const id = `${mod.domain}|${mod.text}`;
    if (!map.has(id)) map.set(id, mod.key);
  }
  return map;
});
const pickKeyOf = (category: string, line: string) => {
  const domain = modDomainOfCategory(category);
  return domain ? pickKeys.value.get(`${domain}|${line}`) : undefined;
};

const view = computed(() => buildSaleItemView(props.record.item, props.localizer));

const MOD_COLOR: Readonly<Record<string, string>> = {
  implicit: 'var(--pxd-stat-implicit)',
  enchant: 'var(--pxd-stat-enchant)',
  rune: 'var(--pxd-stat-rune)',
  scourge: 'var(--pxd-stat-scourge)',
  fractured: 'var(--pxd-stat-fractured)',
  crafted: 'var(--pxd-stat-crafted)',
  desecrated: 'var(--pxd-stat-desecrated)',
  crucible: 'var(--pxd-stat-crucible)',
  veiled: 'var(--pxd-stat-veiled)',
  sanctum: 'var(--pxd-stat-sanctum)',
};
const modColor = (category: string) => MOD_COLOR[category] ?? 'var(--pxd-rarity-magic)';
const accent = computed(() => SALE_RARITY_COLOR[view.value.rarity]);
const ornaments = computed(() =>
  props.hideRightOrnament ? (['left'] as const) : (['left', 'right'] as const),
);

/** 官方把附魔、天災、符文、固定詞綴各自成段，其餘詞綴（破裂、隨機、工藝…）合成一段 */
const OWN_SECTION = new Set(['enchant', 'scourge', 'rune', 'implicit']);
type Section =
  | { kind: 'properties' }
  | { kind: 'requirements' }
  | { kind: 'mods'; groups: readonly SaleItemModGroup[] }
  | { kind: 'corrupted' };
const sections = computed(() => {
  const { properties, requirements, itemLevel, mods, corrupted } = view.value;
  const list: Section[] = [];
  if (properties.length > 0) list.push({ kind: 'properties' });
  if (requirements.length > 0 || itemLevel !== undefined) list.push({ kind: 'requirements' });
  const rest: SaleItemModGroup[] = [];
  for (const group of mods) {
    if (OWN_SECTION.has(group.category)) list.push({ kind: 'mods', groups: [group] });
    else rest.push(group);
  }
  if (rest.length > 0) list.push({ kind: 'mods', groups: rest });
  if (corrupted) list.push({ kind: 'corrupted' });
  return list;
});

const tint = (percent: number) => `color-mix(in oklch, ${accent.value} ${percent}%, transparent)`;
const headerStyle = computed(() => ({
  color: accent.value,
  borderColor: tint(55),
  background: `linear-gradient(90deg, ${tint(6)}, ${tint(20)} 50%, ${tint(6)})`,
}));
const separatorStyle = computed(() => ({
  background: `linear-gradient(90deg, transparent, ${tint(70)} 50%, transparent)`,
}));
</script>

<template>
  <div
    data-ma-item-card
    :data-rarity="view.rarity"
    class="w-[360px] max-w-full bg-popover pb-[var(--pxd-space-sm)] text-center text-[length:var(--pxd-font-secondary)] leading-snug text-muted-foreground"
  >
    <header
      data-ma-item-header
      class="relative flex flex-col justify-center border-y px-[calc(var(--pxd-space-2xl)+var(--pxd-space-lg))] py-[var(--pxd-space-sm)] text-[length:var(--pxd-font-section-title)] font-medium leading-tight"
      :style="headerStyle"
    >
      <span
        v-for="side in ornaments"
        :key="side"
        aria-hidden="true"
        :data-ma-item-ornament="side"
        class="absolute top-1/2 size-[var(--pxd-space-md)] -translate-y-1/2 rotate-45 border"
        :class="side === 'left' ? 'left-[var(--pxd-space-md)]' : 'right-[var(--pxd-space-md)]'"
        :style="{ borderColor: accent, background: tint(35) }"
      />
      <span v-if="view.name" class="block truncate">{{ view.name }}</span>
      <span class="block truncate">{{ view.typeLine }}</span>
    </header>

    <template v-for="(section, index) in sections" :key="index">
      <div
        v-if="index > 0"
        class="mx-auto my-[var(--pxd-space-xs)] h-px w-[92%]"
        :style="separatorStyle"
      />
      <div class="px-[var(--pxd-space-lg)] py-[var(--pxd-space-xs)]">
        <template v-if="section.kind === 'properties'">
          <div v-for="(property, row) in view.properties" :key="row">
            <span>{{ property.label }}</span
            ><template v-if="property.values.length > 0"
              >:
              <span
                v-for="(value, column) in property.values"
                :key="column"
                :class="value.augmented ? 'text-[var(--pxd-rarity-magic)]' : 'text-foreground'"
                >{{ column > 0 ? ', ' : '' }}{{ value.text }}</span
              ></template
            >
          </div>
        </template>
        <template v-else-if="section.kind === 'requirements'">
          <div v-if="view.requirements.length > 0" data-ma-item-requirements>
            {{ t('marketAnalytics.item.requires') }}
            <template v-for="(requirement, column) in view.requirements" :key="column"
              >{{ column > 0 ? ', ' : ''
              }}<template v-if="requirement.valueFirst"
                ><span
                  v-for="(value, valueIndex) in requirement.values"
                  :key="valueIndex"
                  :class="value.augmented ? 'text-[var(--pxd-rarity-magic)]' : 'text-foreground'"
                  >{{ valueIndex > 0 ? ' ' : '' }}{{ value.text }}</span
                >{{ ' ' }}{{ requirement.label }}</template
              ><template v-else
                >{{ requirement.label }}{{ ' '
                }}<span
                  v-for="(value, valueIndex) in requirement.values"
                  :key="valueIndex"
                  :class="value.augmented ? 'text-[var(--pxd-rarity-magic)]' : 'text-foreground'"
                  >{{ valueIndex > 0 ? ' ' : '' }}{{ value.text }}</span
                ></template
              ></template
            >
          </div>
          <div v-if="view.itemLevel !== undefined">
            {{ t('marketAnalytics.item.itemLevel', { level: view.itemLevel }) }}
          </div>
        </template>
        <template v-else-if="section.kind === 'mods'">
          <div
            v-for="group in section.groups"
            :key="group.category"
            :data-ma-mod-category="group.category"
            :style="{ color: modColor(group.category) }"
          >
            <template v-for="(line, row) in group.lines" :key="row">
              <button
                v-if="pickKeyOf(group.category, line)"
                type="button"
                :data-ma-card-mod="pickKeyOf(group.category, line)"
                :aria-pressed="pickKeyOf(group.category, line) === activeMod"
                class="-mx-1 block w-[calc(100%+8px)] cursor-pointer border border-transparent bg-transparent px-1 py-0.5 text-inherit transition-colors hover:border-[var(--pxd-o-divider)] hover:bg-[var(--pxd-o-cell)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring aria-pressed:border-[var(--pxd-o-mark,var(--primary))] aria-pressed:bg-[var(--pxd-o-selected)]"
                @click="emit('pick', pickKeyOf(group.category, line) ?? '')"
              >
                {{ line }}
              </button>
              <div v-else>{{ line }}</div>
            </template>
          </div>
        </template>
        <div v-else class="text-[var(--pxd-corrupted)]">
          {{ t('marketAnalytics.item.corrupted') }}
        </div>
      </div>
    </template>

    <template v-if="view.icon">
      <div
        v-if="sections.length > 0"
        data-ma-item-icon-separator
        class="mx-auto my-[var(--pxd-space-xs)] h-px w-[92%]"
        :style="separatorStyle"
      />
      <img
        :src="view.icon"
        alt=""
        data-ma-item-icon
        class="mx-auto mt-[var(--pxd-space-xs)] block max-h-[96px] max-w-[96px] object-contain"
        referrerpolicy="no-referrer"
        draggable="false"
      />
    </template>
  </div>
</template>
