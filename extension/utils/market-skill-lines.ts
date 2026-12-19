import { normalizeSpace } from './market-result-labels';
import { tradeTextTemplatePairs, tradeTextToModTemplate } from './market-mod-lines';

/**
 * 結果列的「賦予技能」行（PoE 2 `stat.skill.*` 與無 `data-field` 的內建武器技能列）。
 *
 * trade-stats 的寫法一律是 `Grants Skill: Level # <技能>`，但結果列有幾種變形：
 * - 盾牌／輕盾等無等級技能省略 `Level #`（`Grants Skill: Raise Shield`）。
 * - 官方 poe-next 拿掉了冒號，兩段之間只隔一個空白節點（`Grants Skill` `Level 9 …`）。
 * - 武器內建技能（如長矛的 `Spear Throw`）在官方結果裡沒有 `stat.skill.*` hash，直接渲染成無 `data-field` 的 `span.item-popup__property--skill`。
 * - 尚未收進 trade-stats 的新技能或無 hash 技能只能逐段查 labels。
 */

/** 官方 poe-next 無 `stat.skill.*` 代碼的賦予技能列 */
export const SKILL_LINE_SELECTOR = 'span.item-popup__property--skill:not([data-field])';

const SKILL_LEVEL_TOKEN = /\bLevel #\s+|等級 #\s+|等级 #\s+/;
/** 開頭的冒號（`Grants Skill: `、`賦予技能: `） */
const SKILL_GRANT_COLON = /^([^:：]+?)\s*[:：]\s*/;
const SKILL_LINE = /^(Grants Skill)(:\s*|\s+)(?:(Level)\s+(\d+)\s+)?(.+)$/;

/**
 * trade-stats 的一組英文／在地寫法 → 結果列可能出現的所有句型：原句、去掉結尾括號（與其他詞綴相同）、
 * 無等級，以及上述每一種的無冒號寫法。
 */
export function skillTemplatePairs(
  en: string,
  localized: string,
): Array<readonly [string, string]> {
  const forms = tradeTextTemplatePairs(en, localized);
  if (SKILL_LEVEL_TOKEN.test(en) && SKILL_LEVEL_TOKEN.test(localized)) {
    forms.push([
      tradeTextToModTemplate(en.replace(SKILL_LEVEL_TOKEN, ''), { stripTrailingParen: false }),
      tradeTextToModTemplate(localized.replace(SKILL_LEVEL_TOKEN, ''), {
        stripTrailingParen: false,
      }),
    ]);
  }
  return forms.flatMap((pair) => {
    const plain = [
      pair[0].replace(SKILL_GRANT_COLON, '$1 '),
      pair[1].replace(SKILL_GRANT_COLON, '$1 '),
    ] as const;
    return plain[0] === pair[0] ? [pair] : [pair, plain];
  });
}

/** 不在 trade-stats 的技能：`Grants Skill`、`Level` 與技能名各自查 labels，沿用原本的分隔（冒號或空白） */
export function translateSkillByLabels(
  english: string,
  labels: Readonly<Record<string, string>>,
): string | null {
  const match = english.trim().match(SKILL_LINE);
  if (!match) return null;
  const [, grantEn, separator, levelEn, levelNum, skillEn] = match;
  const grant = labels[grantEn];
  const skill = labels[normalizeSpace(skillEn)];
  const level = levelEn ? labels[levelEn] : undefined;
  if (!grant || !skill || (levelEn && !level)) return null;
  return levelEn
    ? `${grant}${separator}${level} ${levelNum} ${skill}`
    : `${grant}${separator}${skill}`;
}

/**
 * 無冒號的技能列只有兩個文字節點（`Grants Skill`、`Level 9 …`）：譯文在第一個空白處切成兩段。
 * 其他形狀回傳 null，交給一般的分段方式。
 */
export function splitSkillTranslation(nodeCount: number, translated: string): string[] | null {
  if (nodeCount !== 2) return null;
  const match = translated.trim().match(/^(\S+)\s+(.+)$/);
  return match ? [match[1], match[2]] : null;
}
