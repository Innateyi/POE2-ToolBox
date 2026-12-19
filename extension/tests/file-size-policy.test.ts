import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FILE_LINE_LIMIT,
  countLines,
  createBaseline,
  evaluateFileSizes,
  isCheckedFile,
  parseBaseline,
  tightenBaseline,
} from '../scripts/file-size/policy.ts';

describe('file size policy', () => {
  it('counts lines whether or not the file ends with a newline', () => {
    expect(countLines('')).toBe(0);
    expect(countLines('a')).toBe(1);
    expect(countLines('a\n')).toBe(1);
    expect(countLines('a\r\nb')).toBe(2);
    expect(countLines('a\nb\n')).toBe(2);
  });

  it('checks source and test files but skips locale data, declarations and generated output', () => {
    expect(isCheckedFile('components/sidebar/BookmarkPane.vue')).toBe(true);
    expect(isCheckedFile('tests/drag-trash.test.ts')).toBe(true);
    expect(isCheckedFile('scripts/sync-data.mjs')).toBe(true);
    expect(isCheckedFile('components\\sidebar\\FilterPane.vue')).toBe(true);
    expect(isCheckedFile('utils/i18n/messages/en.ts')).toBe(false);
    expect(isCheckedFile('scripts/release-notes.d.mts')).toBe(false);
    expect(isCheckedFile('.output/chrome-mv3/content.js')).toBe(false);
    expect(isCheckedFile('data/poe2/stats.json')).toBe(false);
  });

  it('blocks new files over the limit and baselined files that grow', () => {
    const report = evaluateFileSizes(
      [
        { path: 'new.ts', lines: FILE_LINE_LIMIT + 1 },
        { path: 'old-grew.ts', lines: 1200 },
        { path: 'old-same.ts', lines: 1000 },
        { path: 'at-limit.ts', lines: FILE_LINE_LIMIT },
      ],
      { 'old-grew.ts': 1100, 'old-same.ts': 1000 },
    );
    expect(report.errors).toEqual([
      {
        path: 'new.ts',
        lines: FILE_LINE_LIMIT + 1,
        reason: 'over-limit',
        allowed: FILE_LINE_LIMIT,
      },
      { path: 'old-grew.ts', lines: 1200, reason: 'grew', allowed: 1100 },
    ]);
    expect(report.warnings).toEqual([{ path: 'at-limit.ts', lines: FILE_LINE_LIMIT }]);
    expect(report.shrunk).toEqual([]);
  });

  it('warns past the soft limit and reports baselined files that shrank', () => {
    const report = evaluateFileSizes(
      [
        { path: 'small.ts', lines: 500 },
        { path: 'medium.ts', lines: 501 },
        { path: 'old-shrank.ts', lines: 900 },
        { path: 'old-split.ts', lines: 300 },
      ],
      { 'old-shrank.ts': 1000, 'old-split.ts': 1500 },
    );
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([{ path: 'medium.ts', lines: 501 }]);
    expect(report.shrunk).toEqual([
      { path: 'old-shrank.ts', lines: 900, allowed: 1000 },
      { path: 'old-split.ts', lines: 300, allowed: 1500 },
    ]);
  });

  it('builds a baseline from oversized files only and only ever tightens it', () => {
    const files = [
      { path: 'b.ts', lines: 900 },
      { path: 'a.ts', lines: 1000 },
      { path: 'ok.ts', lines: 400 },
    ];
    expect(createBaseline(files)).toEqual({ 'a.ts': 1000, 'b.ts': 900 });

    const tightened = tightenBaseline(
      { 'a.ts': 1100, 'b.ts': 850, 'gone.ts': 2000, 'split.ts': 1200 },
      [...files, { path: 'split.ts', lines: 700 }, { path: 'new-big.ts', lines: 5000 }],
    );
    // a 收緊到目前行數、b 不放寬、已刪除與已拆小的移除、新的大檔案不會被加入
    expect(tightened).toEqual({ 'a.ts': 1000, 'b.ts': 850 });
  });

  it('rejects malformed baseline content', () => {
    expect(() => parseBaseline([])).toThrow();
    expect(() => parseBaseline({ 'a.ts': '900' })).toThrow();
    expect(() => parseBaseline({ 'a.ts': FILE_LINE_LIMIT })).toThrow();
    expect(parseBaseline({ 'b\\x.ts': 900, 'a.ts': 1000 })).toEqual({
      'a.ts': 1000,
      'b/x.ts': 900,
    });
  });

  it('keeps the committed baseline valid and sorted', () => {
    const raw = JSON.parse(readFileSync('scripts/file-size/baseline.json', 'utf8'));
    const parsed = parseBaseline(raw);
    expect(Object.keys(raw)).toEqual(Object.keys(parsed));
  });
});
