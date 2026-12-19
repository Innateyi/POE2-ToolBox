/**
 * poexd-data 發布批次的一致性規則（ADR-0013、ADR-0022）。
 *
 * 同一份規則給兩邊用：建置時 `scripts/sync-data.mjs` 同步 Bundled Data，執行期 Data Update 在背景啟用批次前檢查。
 * 只做純資料檢查，不依賴任何擴充或 Node 模組，讓 Node 可以直接執行這個 .ts 檔。
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- 檢查的對象是尚未驗證的 JSON */

export const GAME_VERSIONS = Object.freeze(['poe1', 'poe2'] as const);

type Shards = Record<string, any>;

export interface GameDataBatch {
  modsTiers: any;
  stats: Shards;
  items: Shards;
  modLines?: Shards;
  statText?: Shards;
  passiveStatText?: Shards;
  skillStatText?: Shards;
  passiveNames?: Shards;
  resultLabels?: Shards;
  statAliases?: any;
  socketables?: any;
}

export interface MercenaryBatch {
  data: any;
  names: Shards;
}

/** mods-tiers／stats 與英文共用句型分片的格式版本（poexd-data 的 src/publish/batch-validation.ts） */
const ALIGNED_SCHEMA_VERSION = 2;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;
const isIndexInRange = (value: unknown, length: number): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length;

/** 驗證 mods-tiers.json 可選的 families / tagTable 字典與各階級索引是否對齊 */
function validateModsTiersMetadata(modsTiers: any, errors: string[]): void {
  if (typeof modsTiers !== 'object' || modsTiers === null || Array.isArray(modsTiers)) return;

  const hasFamilies = modsTiers.families !== undefined;
  const familiesValid =
    hasFamilies && Array.isArray(modsTiers.families) && modsTiers.families.every(isNonEmptyString);
  if (hasFamilies && !familiesValid) {
    errors.push('mods-tiers.json families 格式不符');
  }

  const hasTagTable = modsTiers.tagTable !== undefined;
  const tagTableValid =
    hasTagTable &&
    Array.isArray(modsTiers.tagTable) &&
    modsTiers.tagTable.every(
      (entry: unknown) => Array.isArray(entry) && entry.length > 0 && entry.every(isNonEmptyString),
    );
  if (hasTagTable && !tagTableValid) {
    errors.push('mods-tiers.json tagTable 格式不符');
  }

  if (!Array.isArray(modsTiers.tiers)) return;
  const familyCount = familiesValid ? modsTiers.families.length : 0;
  const tagTableCount = tagTableValid ? modsTiers.tagTable.length : 0;
  let badFamilyIdx = 0;
  let badTagIdx = 0;

  for (const tier of modsTiers.tiers) {
    if (typeof tier !== 'object' || tier === null || Array.isArray(tier)) continue;
    if (tier.familyIdx !== undefined) {
      const ok = Array.isArray(tier.familyIdx)
        ? tier.familyIdx.length > 0 &&
          tier.familyIdx.every((idx: unknown) => isIndexInRange(idx, familyCount))
        : isIndexInRange(tier.familyIdx, familyCount);
      if (!ok) badFamilyIdx++;
    }
    if (tier.tagIdx !== undefined && !isIndexInRange(tier.tagIdx, tagTableCount)) {
      badTagIdx++;
    }
  }

  if (badFamilyIdx > 0) {
    errors.push(`mods-tiers.json 有 ${badFamilyIdx} 筆 tier 的 familyIdx 越界或格式不符`);
  }
  if (badTagIdx > 0) {
    errors.push(`mods-tiers.json 有 ${badTagIdx} 筆 tier 的 tagIdx 越界或格式不符`);
  }
}

/**
 * 檢查一個版本的整批分片是否一致；回傳錯誤訊息陣列（空陣列表示一致）。
 * @param {{ modsTiers: any, stats: Record<string, any>, items: Record<string, any>, modLines?: Record<string, any>, statText?: Record<string, any>, passiveStatText?: Record<string, any>, passiveNames?: Record<string, any>, resultLabels?: Record<string, any>, statAliases?: any }} batch
 */
export function validateGameDataBatch(batch: GameDataBatch): string[] {
  const errors: string[] = [];
  const isObject = (value: unknown): value is Record<string, any> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const modsTiers = batch.modsTiers;
  const patch = modsTiers?.patch;
  const tierCount = modsTiers?.tiers?.length;
  const templateCount = modsTiers?.templateCount;
  if (!patch) errors.push('mods-tiers.json 缺少 patch');
  if (!Number.isInteger(tierCount)) errors.push('mods-tiers.json 缺少 tiers');
  // schemaVersion 2：模板索引共用，放在 mods-tiers.json；語系 stats.json 只有模板陣列
  if (
    modsTiers?.schemaVersion !== ALIGNED_SCHEMA_VERSION ||
    !Number.isInteger(templateCount) ||
    !isObject(modsTiers?.statTemplates)
  ) {
    errors.push('mods-tiers.json 缺少共用模板索引');
  } else if (modsTiers.tierTemplates?.length !== tierCount) {
    errors.push(
      `mods-tiers.json tierTemplates ${modsTiers.tierTemplates?.length} 筆 ≠ tiers ${tierCount} 筆`,
    );
  }

  validateModsTiersMetadata(modsTiers, errors);

  for (const [locale, shard] of Object.entries(batch.stats)) {
    if (shard?.patch !== patch) {
      errors.push(`stats.json (${locale}) patch ${shard?.patch ?? '缺少'} ≠ ${patch}`);
    }
    if (
      shard?.schemaVersion !== ALIGNED_SCHEMA_VERSION ||
      shard?.locale !== locale ||
      !Array.isArray(shard?.templates)
    ) {
      errors.push(`stats.json (${locale}) 語系或格式不符`);
    } else if (shard.templates.length !== templateCount) {
      errors.push(
        `stats.json (${locale}) templates ${shard.templates.length} 筆 ≠ templateCount ${templateCount} 筆`,
      );
    }
  }

  const enItems = batch.items.en?.items?.length;
  if (Object.keys(batch.items).length > 0 && !Number.isInteger(enItems)) {
    errors.push('缺少 en/items.json，無法檢查物品分片對齊');
  }
  for (const [locale, shard] of Object.entries(batch.items)) {
    if (shard?.patch !== patch) {
      errors.push(`items.json (${locale}) patch ${shard?.patch ?? '缺少'} ≠ ${patch}`);
    }
    if (shard?.items?.length !== enItems) {
      errors.push(`items.json (${locale}) ${shard?.items?.length} 筆 ≠ en ${enItems} 筆`);
    }
  }
  const localeShards: [string, Shards | undefined, number, (shard: any) => boolean][] = [
    [
      'mod-lines.json',
      batch.modLines,
      ALIGNED_SCHEMA_VERSION,
      (shard: any) => isObject(shard.lines),
    ],
    [
      'stat-text-items.json',
      batch.statText,
      ALIGNED_SCHEMA_VERSION,
      (shard: any) => isObject(shard.lines),
    ],
    [
      'stat-text-passives.json',
      batch.passiveStatText,
      ALIGNED_SCHEMA_VERSION,
      (shard: any) => isObject(shard.lines),
    ],
    [
      'stat-text-skills.json',
      batch.skillStatText,
      ALIGNED_SCHEMA_VERSION,
      (shard: any) => isObject(shard.lines),
    ],
    ['passive-names.json', batch.passiveNames, 1, (shard: any) => isObject(shard.names)],
    [
      'result-labels.json',
      batch.resultLabels,
      1,
      (shard: any) => isObject(shard.labels) && Array.isArray(shard.templates),
    ],
  ];
  for (const [file, shards, schemaVersion, hasValidBody] of localeShards) {
    for (const [locale, shard] of Object.entries(shards ?? {})) {
      if (shard?.patch !== patch) {
        errors.push(`${file} (${locale}) patch ${shard?.patch ?? '缺少'} ≠ ${patch}`);
      }
      if (
        shard?.schemaVersion !== schemaVersion ||
        shard?.locale !== locale ||
        !hasValidBody(shard)
      ) {
        errors.push(`${file} (${locale}) 語系或格式不符`);
      }
    }
  }
  // 英文共用的句型分片：譯文分片的每個 hash 都要在 en 分片裡、且陣列長度相同
  const alignedShards: [string, Shards | undefined][] = [
    ['mod-lines.json', batch.modLines],
    ['stat-text-items.json', batch.statText],
    ['stat-text-passives.json', batch.passiveStatText],
    ['stat-text-skills.json', batch.skillStatText],
  ];
  for (const [file, shards] of alignedShards) {
    const localized = Object.entries(shards ?? {}).filter(([locale]) => locale !== 'en');
    if (localized.length === 0) continue;
    if (!shards?.en) {
      errors.push(`缺少 en/${file}，無法還原英文`);
      continue;
    }
    const englishLines = isObject(shards.en.lines) ? shards.en.lines : {};
    for (const [locale, shard] of localized) {
      const misaligned = Object.entries(isObject(shard?.lines) ? shard.lines : {})
        .filter(
          ([hash, texts]) => !Array.isArray(texts) || englishLines[hash]?.length !== texts.length,
        )
        .map(([hash]) => hash);
      if (misaligned.length > 0) {
        errors.push(
          `${file} (${locale}) ${misaligned.length} 個 hash 與 en 對不齊（例如 ${misaligned[0]}）`,
        );
      }
    }
  }
  if (batch.statAliases !== undefined && batch.statAliases !== null) {
    if (batch.statAliases?.patch !== patch) {
      errors.push(`stat-aliases.json patch ${batch.statAliases?.patch ?? '缺少'} ≠ ${patch}`);
    }
    if (batch.statAliases?.schemaVersion !== 1 || !isObject(batch.statAliases?.aliases)) {
      errors.push('stat-aliases.json 格式不符');
    }
  }
  if (batch.socketables !== undefined && batch.socketables !== null) {
    if (batch.socketables?.patch !== patch) {
      errors.push(`socketables.json patch ${batch.socketables?.patch ?? '缺少'} ≠ ${patch}`);
    }
    if (
      batch.socketables?.schemaVersion !== 1 ||
      !Array.isArray(batch.socketables?.entries) ||
      batch.socketables.entries.length === 0 ||
      !Array.isArray(batch.socketables?.socketBoundNames)
    ) {
      errors.push('socketables.json 格式不符');
    }
  }
  return errors;
}

/**
 * 檢查傭兵資料批次；回傳錯誤訊息陣列（空陣列表示一致）。
 * @param {{ data: any, names: Record<string, any> }} batch
 */
export function validateMercenaryBatch(batch: MercenaryBatch): string[] {
  const errors: string[] = [];
  const patch = batch.data?.patch;
  if (!patch) errors.push('mercenary.json 缺少 patch');
  const lengths = {
    builds: batch.data?.builds?.length,
    skills: batch.data?.skills?.length,
    supports: batch.data?.supports?.length,
  };
  for (const [key, length] of Object.entries(lengths)) {
    if (!Number.isInteger(length) || length === 0) errors.push(`mercenary.json 缺少 ${key}`);
  }
  if (!batch.names.en) errors.push('缺少 en/mercenary.json');
  for (const [locale, shard] of Object.entries(batch.names)) {
    if (shard?.patch !== patch) {
      errors.push(`mercenary.json (${locale}) patch ${shard?.patch ?? '缺少'} ≠ ${patch}`);
    }
    for (const [key, length] of Object.entries(lengths)) {
      if (shard?.[key]?.length !== length) {
        errors.push(`mercenary.json (${locale}) ${key} ${shard?.[key]?.length} 筆 ≠ ${length} 筆`);
      }
    }
  }
  return errors;
}

const localeOf = (path: string): string | undefined => /\/locales\/([^/]+)\//.exec(`/${path}`)?.[1];

/** 依批次 ID 檢查已解析的檔案內容；回傳錯誤訊息陣列 */
export function validateBatchContent(
  batchId: string,
  filesByPath: Readonly<Record<string, any>>,
): string[] {
  const entries = Object.entries(filesByPath);
  if (batchId.endsWith('/game')) {
    const version = batchId.split('/')[0];
    const batch = {
      modsTiers: filesByPath[`${version}/mods-tiers.json`],
      stats: {},
      items: {},
      modLines: {},
      statText: {},
      passiveStatText: {},
      skillStatText: {},
      passiveNames: {},
      resultLabels: {},
      statAliases: filesByPath[`${version}/stat-aliases.json`],
      socketables: filesByPath[`${version}/socketables.json`],
    };
    const keyByFile: Record<string, keyof GameDataBatch> = {
      'stats.json': 'stats',
      'items.json': 'items',
      'mod-lines.json': 'modLines',
      'stat-text-items.json': 'statText',
      'stat-text-passives.json': 'passiveStatText',
      'stat-text-skills.json': 'skillStatText',
      'passive-names.json': 'passiveNames',
      'result-labels.json': 'resultLabels',
    };
    for (const [path, data] of entries) {
      const key = keyByFile[path.split('/').pop() ?? ''];
      const locale = localeOf(path);
      if (key && locale) batch[key][locale] = data;
    }
    return validateGameDataBatch(batch);
  }
  if (batchId === 'poe1/mercenary') {
    const names: Shards = {};
    for (const [path, data] of entries) {
      const locale = localeOf(path);
      if (locale) names[locale] = data;
    }
    return validateMercenaryBatch({ data: filesByPath['poe1/mercenary.json'], names });
  }
  if (batchId === 'game-icons') {
    const indexPath = `${batchId}/index.json`;
    const index = filesByPath[indexPath];
    if (
      !index ||
      index.schemaVersion !== 1 ||
      !Array.isArray(index.icons) ||
      index.icons.length === 0
    ) {
      return [`${indexPath} 缺少或格式不符`];
    }
    const missing: string[] = [];
    for (const icon of index.icons) {
      const files = icon?.files;
      const values =
        typeof files === 'object' && files !== null && !Array.isArray(files)
          ? Object.values(files)
          : [];
      if (values.length === 0) {
        missing.push(`${indexPath} 條目 ${icon?.id ?? '(未知)'} 缺少 files`);
        continue;
      }
      for (const file of values) {
        const filePath = `${batchId}/${typeof file === 'string' ? file : ''}`;
        if (!(filePath in filesByPath)) missing.push(`缺少 ${filePath}`);
      }
    }
    return missing;
  }
  // 篩選翻譯與市集漢化：en 是執行期後備語系，必須存在
  const required =
    batchId === 'market'
      ? GAME_VERSIONS.map((version) => `${version}/locales/en/trade-stats.json`)
      : [`${batchId.split('/')[0]}/locales/en/trade-filters.json`];
  return required.filter((path) => !(path in filesByPath)).map((path) => `缺少 ${path}`);
}
