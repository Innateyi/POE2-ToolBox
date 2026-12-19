import type { PoeVersion } from './trade-context';

export interface HeuristicRawBookmark {
  name: string;
  url: string;
  gameVersion: PoeVersion;
  coverImageUrl?: string;
  folderId?: string;
}

export interface HeuristicRawFolder {
  id?: string;
  parentId?: string;
  name?: string;
  rawIcon?: string;
  rawColor?: string;
  bookmarks: HeuristicRawBookmark[];
  folders: HeuristicRawFolder[];
}

export type BuildRawBookmarkFn = (
  rawUrl: string,
  rawName: string,
  coverImageUrl?: string,
  folderId?: string,
) => HeuristicRawBookmark | undefined;

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const MARKDOWN_LINK_PATTERN = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
const MARKDOWN_HEADING_PATTERN = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

// ── HTML (Netscape bookmarks.html / general HTML) ────────────────

export function looksLikeHtmlBookmarks(input: string): boolean {
  return (
    /<!doctype\s+netscape-bookmark-file/i.test(input) ||
    /<a\s+[^>]*href\s*=/i.test(input) ||
    /<dl\b/i.test(input)
  );
}

export function parseHtmlBookmarks(
  html: string,
  toRawBookmark: BuildRawBookmarkFn,
): HeuristicRawFolder {
  const root: HeuristicRawFolder = { bookmarks: [], folders: [] };
  const stack: HeuristicRawFolder[] = [root];
  let pendingFolderName: string | undefined;

  const tokenRegex =
    /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b([^>]*)>([\s\S]*?)<\/a>|(<dl\b[^>]*>)|(<\/dl>)/gi;

  for (const match of html.matchAll(tokenRegex)) {
    const [, h3Inner, aAttrs, aInner, dlOpen, dlClose] = match;
    if (h3Inner !== undefined) {
      const folderName = cleanHtmlText(h3Inner);
      if (folderName) pendingFolderName = folderName;
      continue;
    }
    if (dlOpen !== undefined) {
      if (pendingFolderName) {
        const folder: HeuristicRawFolder = { name: pendingFolderName, bookmarks: [], folders: [] };
        stack[stack.length - 1].folders.push(folder);
        stack.push(folder);
        pendingFolderName = undefined;
      } else {
        stack.push(stack[stack.length - 1]);
      }
      continue;
    }
    if (dlClose !== undefined) {
      if (stack.length > 1) stack.pop();
      pendingFolderName = undefined;
      continue;
    }
    if (aAttrs !== undefined) {
      const hrefMatch = aAttrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawUrl = decodeHtmlEntities(hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '');
      const bookmark = toRawBookmark(rawUrl, cleanHtmlText(aInner ?? ''));
      if (bookmark) {
        stack[stack.length - 1].bookmarks.push(bookmark);
      }
      pendingFolderName = undefined;
    }
  }

  return root;
}

function cleanHtmlText(fragment: string): string {
  return decodeHtmlEntities(fragment.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos' || lower === '#39') return "'";
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

// ── Markdown / CSV / TSV / Plain Text ────────────────────────────

export function parseTextBookmarks(
  input: string,
  toRawBookmark: BuildRawBookmarkFn,
): HeuristicRawFolder {
  const root: HeuristicRawFolder = { bookmarks: [], folders: [] };
  const headingStack: Array<{ level: number; folder: HeuristicRawFolder }> = [];

  const currentFolder = () =>
    headingStack.length > 0 ? headingStack[headingStack.length - 1].folder : root;

  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const headingMatch = line.match(MARKDOWN_HEADING_PATTERN);
    if (headingMatch && !/https?:\/\//i.test(headingMatch[2])) {
      const level = headingMatch[1].length;
      const name = headingMatch[2].trim();
      if (name) {
        while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
          headingStack.pop();
        }
        const folder: HeuristicRawFolder = { name, bookmarks: [], folders: [] };
        currentFolder().folders.push(folder);
        headingStack.push({ level, folder });
        continue;
      }
    }

    const extracted = extractBookmarksFromLine(line, toRawBookmark);
    if (extracted.length > 0) {
      currentFolder().bookmarks.push(...extracted);
    }
  }

  return root;
}

function extractBookmarksFromLine(
  line: string,
  toRawBookmark: BuildRawBookmarkFn,
): HeuristicRawBookmark[] {
  const results: HeuristicRawBookmark[] = [];

  for (const match of line.matchAll(MARKDOWN_LINK_PATTERN)) {
    const bookmark = toRawBookmark(stripTrailingUrlPunctuation(match[2]), match[1].trim());
    if (bookmark) results.push(bookmark);
  }
  if (results.length > 0) return results;

  const urlMatches = Array.from(line.matchAll(URL_PATTERN));
  if (urlMatches.length === 0) return results;

  if (urlMatches.length === 1) {
    const rawUrl = stripTrailingUrlPunctuation(urlMatches[0][0]);
    const inferredName = inferLineBookmarkName(line, urlMatches[0][0]);
    const bookmark = toRawBookmark(rawUrl, inferredName);
    if (bookmark) results.push(bookmark);
    return results;
  }

  for (const match of urlMatches) {
    const bookmark = toRawBookmark(stripTrailingUrlPunctuation(match[0]), '');
    if (bookmark) results.push(bookmark);
  }
  return results;
}

function inferLineBookmarkName(line: string, matchedUrl: string): string {
  if (line.includes('\t')) {
    const cells = line.split('\t').map((cell) => stripQuotes(cell.trim()));
    const label = cells.find((cell) => cell && !cell.includes(matchedUrl));
    if (label) return label;
  }

  if (line.includes(',')) {
    const cells = splitCsvLine(line).map((cell) => stripQuotes(cell.trim()));
    if (cells.length >= 2) {
      const label = cells.find((cell) => cell && !cell.includes(matchedUrl));
      if (label) return label;
    }
  }

  const withoutUrl = line
    .replace(matchedUrl, ' ')
    .replace(/^[-*•+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/^[\s:|–—-]+|[\s:|–—-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return stripQuotes(withoutUrl);
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function stripTrailingUrlPunctuation(url: string): string {
  return url.replace(/[),.;\]}>"']+$/, '');
}
