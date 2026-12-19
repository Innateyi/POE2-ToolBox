import type { ModGroup } from '@/components/sidebar/types';
import { formatAffixDisplayText } from '@/utils/affix-lexicon';
import { t } from '@/utils/i18n';

const isAffixGeneration = (generationType: string): boolean =>
  generationType === '1' || generationType === '2';

/** 決定單一欄內（同大類、同前／後綴）每條詞綴的主互斥群組（僅 ≥2 條共用時才成群） */
export function resolveColumnClusterKeys(mods: readonly ModGroup[]): Map<string, string> {
  const familyCounts = new Map<string, number>();
  for (const mod of mods) {
    if (!isAffixGeneration(String(mod.generation_type)) || !mod.families?.length) continue;
    for (const fam of mod.families) {
      familyCounts.set(fam, (familyCounts.get(fam) ?? 0) + 1);
    }
  }
  const clusterByModId = new Map<string, string>();
  for (const mod of mods) {
    if (!isAffixGeneration(String(mod.generation_type)) || !mod.families?.length) continue;
    const shared = mod.families.find((fam) => (familyCounts.get(fam) ?? 0) >= 2);
    if (shared) clusterByModId.set(mod.id, shared);
  }
  return clusterByModId;
}

/**
 * 將同大類、同前／後綴欄內共用 `ModFamily`（≥2 條）的詞綴排在相鄰位置；
 * 每個群組維持其第一條詞綴原本出現的位置，單獨 1 條的詞綴順序不變。
 */
export function orderModsByMutexCluster(mods: readonly ModGroup[]): ModGroup[] {
  if (mods.length < 2) return [...mods];
  const clusterByModId = resolveColumnClusterKeys(mods);
  if (clusterByModId.size === 0) return [...mods];

  const buckets = new Map<string, ModGroup[]>();
  for (const mod of mods) {
    const cluster = clusterByModId.get(mod.id);
    if (!cluster) continue;
    const list = buckets.get(cluster);
    if (list) list.push(mod);
    else buckets.set(cluster, [mod]);
  }

  const emittedClusters = new Set<string>();
  const result: ModGroup[] = [];
  for (const mod of mods) {
    const cluster = clusterByModId.get(mod.id);
    if (!cluster) {
      result.push(mod);
      continue;
    }
    if (emittedClusters.has(cluster)) continue;
    emittedClusters.add(cluster);
    result.push(...buckets.get(cluster)!);
  }
  return result;
}

export type ColumnRenderSegment =
  | { kind: 'single'; key: string; mod: ModGroup }
  | { kind: 'cluster'; key: string; family: string; mods: ModGroup[] };

/** 將已依互斥群組相鄰排序的欄位詞綴切成「單筆」與「同組互斥群組」渲染段 */
export function partitionModsByMutexCluster(mods: readonly ModGroup[]): ColumnRenderSegment[] {
  if (mods.length === 0) return [];
  const clusterByModId = resolveColumnClusterKeys(mods);
  const segments: ColumnRenderSegment[] = [];

  let i = 0;
  while (i < mods.length) {
    const mod = mods[i];
    const cluster = clusterByModId.get(mod.id);
    if (!cluster) {
      segments.push({ kind: 'single', key: mod.id, mod });
      i++;
      continue;
    }
    const group: ModGroup[] = [mod];
    let j = i + 1;
    while (j < mods.length && clusterByModId.get(mods[j].id) === cluster) {
      group.push(mods[j]);
      j++;
    }
    if (group.length >= 2) {
      segments.push({
        kind: 'cluster',
        key: `cluster:${cluster}:${group[0].id}`,
        family: cluster,
        mods: group,
      });
    } else {
      segments.push({ kind: 'single', key: mod.id, mod });
    }
    i = j;
  }
  return segments;
}

/**
 * 漸進渲染切片時，避免將同一個相鄰互斥群組切斷在不同幀（造成首幀以 single 掛載、下幀重掛成 cluster）。
 * 若 `count` 落在某個 ≥2 筆的互斥群組中間，自動延展至該群組尾端。
 */
export function snapSliceCountToClusterBoundary(mods: readonly ModGroup[], count: number): number {
  if (count <= 0 || count >= mods.length) return count;
  const clusterByModId = resolveColumnClusterKeys(mods);
  if (clusterByModId.size === 0) return count;
  const lastCluster = clusterByModId.get(mods[count - 1].id);
  if (!lastCluster) return count;
  let end = count;
  while (end < mods.length && clusterByModId.get(mods[end].id) === lastCluster) {
    end++;
  }
  return end;
}

export interface SelectedMutexInput {
  selectionKey: string;
  modId: string;
  label: string;
  generationType: string;
  families?: readonly string[];
}

export interface MutexConflictSummary {
  /** 待套用清單中，各已選項目（selectionKey）與哪些其他已選詞綴互斥 */
  selectedConflictsByKey: ReadonlyMap<string, readonly string[]>;
  /** 詞綴清單中，各詞綴（mod.id）與哪些已選詞綴互斥 */
  conflictsByModId: ReadonlyMap<string, readonly string[]>;
  /** 目前待套用清單中存在衝突的互斥群組數量 */
  conflictGroupCount: number;
}

/** 格式化單條詞綴名稱供互斥提示使用（展開複合詞 `|||||` 並壓平換行） */
export function formatMutexModLabel(rawLabel: string): string {
  return formatAffixDisplayText(rawLabel).replace(/\s*\n+\s*/g, ' / ');
}

/** 依目前介面語系串接多筆互斥詞綴名稱 */
export function formatMutexConflictList(labels: readonly string[]): string {
  return labels.join(t('common.listSeparator'));
}

/**
 * 計算已選詞綴之間的互斥衝突，以及詞綴清單上每一筆與目前選取的互斥提示。
 * 僅前後綴（generation_type === '1' | '2'）參與 ModFamily 互斥；固定詞與其他世代不計。
 */
export function computeSelectedMutexConflicts(
  selected: readonly SelectedMutexInput[],
  allMods: readonly Pick<ModGroup, 'id' | 'generation_type' | 'families'>[],
): MutexConflictSummary {
  const activeSelected = selected.filter(
    (s) => isAffixGeneration(String(s.generationType)) && s.families && s.families.length > 0,
  );
  if (activeSelected.length === 0) {
    return {
      selectedConflictsByKey: new Map(),
      conflictsByModId: new Map(),
      conflictGroupCount: 0,
    };
  }

  const byFamily = new Map<string, SelectedMutexInput[]>();
  for (const item of activeSelected) {
    for (const fam of item.families!) {
      const list = byFamily.get(fam);
      if (list) list.push(item);
      else byFamily.set(fam, [item]);
    }
  }

  const selectedConflictsByKey = new Map<string, string[]>();
  let conflictGroupCount = 0;
  for (const members of byFamily.values()) {
    if (members.length < 2) continue;
    conflictGroupCount++;
    for (const member of members) {
      const others = members
        .filter((other) => other.selectionKey !== member.selectionKey)
        .map((other) => other.label);
      const existing = selectedConflictsByKey.get(member.selectionKey);
      if (existing) {
        for (const label of others) {
          if (!existing.includes(label)) existing.push(label);
        }
      } else {
        selectedConflictsByKey.set(member.selectionKey, Array.from(new Set(others)));
      }
    }
  }

  const conflictsByModId = new Map<string, string[]>();
  for (const mod of allMods) {
    if (!isAffixGeneration(String(mod.generation_type)) || !mod.families?.length) continue;
    let labels: string[] | undefined;
    for (const fam of mod.families) {
      const selectedInFamily = byFamily.get(fam);
      if (!selectedInFamily) continue;
      for (const item of selectedInFamily) {
        if (item.modId === mod.id) continue;
        if (!labels) labels = [];
        if (!labels.includes(item.label)) labels.push(item.label);
      }
    }
    if (labels && labels.length > 0) {
      conflictsByModId.set(mod.id, labels);
    }
  }

  return {
    selectedConflictsByKey,
    conflictsByModId,
    conflictGroupCount,
  };
}
