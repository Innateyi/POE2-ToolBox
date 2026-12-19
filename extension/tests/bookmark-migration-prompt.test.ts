import { describe, expect, it } from 'vitest';
import {
  buildBookmarkMigrationExample,
  buildBookmarkMigrationPrompt,
} from '@/utils/bookmark-migration-prompt';
import { decodeBookmarkTransfer } from '@/utils/bookmark-transfer';
import type { SupportedUiLocale } from '@/utils/preferences-contract';
import type { PoeVersion } from '@/utils/trade-context';

const VERSIONS: readonly PoeVersion[] = ['poe1', 'poe2'];
const LOCALES: readonly SupportedUiLocale[] = ['zh-TW', 'zh-CN', 'en'];

function extractJsonCodeBlock(prompt: string): string {
  const match = prompt.match(/```json\n([\s\S]*?)\n```/);
  if (!match) throw new Error('Prompt does not contain a JSON code block');
  return match[1];
}

describe('bookmark migration prompt', () => {
  it.each(VERSIONS.flatMap((version) => LOCALES.map((locale) => ({ version, locale }))))(
    'embeds an example JSON that decodeBookmarkTransfer accepts ($version, $locale)',
    async ({ version, locale }) => {
      const prompt = buildBookmarkMigrationPrompt(version, locale);
      const rawJson = extractJsonCodeBlock(prompt);
      const parsed = JSON.parse(rawJson);

      expect(parsed).toEqual(buildBookmarkMigrationExample(version, locale));

      const decoded = await decodeBookmarkTransfer(rawJson, {
        gameVersion: version,
        fallbackLeague: 'Standard',
      });
      expect(decoded.gameVersion).toBe(version);
      expect(decoded.folders).toHaveLength(1);
      expect(decoded.folders[0].bookmarks).toHaveLength(1);
      expect(decoded.folders[0].folders).toHaveLength(1);
      expect(decoded.folders[0].folders?.[0].bookmarks).toHaveLength(1);
    },
  );

  it('instructs both web AI and local agents to convert via script', () => {
    const zhTw = buildBookmarkMigrationPrompt('poe1', 'zh-TW');
    const en = buildBookmarkMigrationPrompt('poe2', 'en');

    expect(zhTw).toContain('Python 3');
    expect(zhTw).toContain('poexd-bookmarks.json');
    expect(zhTw).toContain('"Poe1"');
    expect(en).toContain('Python 3');
    expect(en).toContain('poexd-bookmarks.json');
    expect(en).toContain('"Poe2"');
  });
});
