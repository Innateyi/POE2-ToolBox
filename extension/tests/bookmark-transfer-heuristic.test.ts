import { describe, expect, it } from 'vitest';
import { decodeBookmarkTransfer } from '@/utils/bookmark-transfer';
import { matchClosestFolderColor, matchClosestFolderIcon } from '@/utils/folder-icons';

const SEARCH_ID =
  'H4sIAAAAAAAACqtWKi5JLCktVrKqVsovKMnMz1OyUipOTS4tSkzKSVWq1QHLFytZRVcrlVQWpCpZKSXmpSjpKKVl5pSkFoEkYmtjawH6Jta0RwAAAA';
const POE1_SEARCH = 'https://www.pathofexile.com/trade/search';

describe('Heuristic bookmark transfer detection', () => {
  it('parses browser Netscape bookmarks.html with nested folders and prunes non-PoE folders', async () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3>Work &amp; News</H3>
  <DL><p>
    <DT><A HREF="https://example.com/news">Daily News</A>
  </DL><p>
  <DT><H3>PoE 開荒</H3>
  <DL><p>
    <DT><A HREF="https://www.pathofexile.com/trade/exchange/Settlers/H4sIex1">神聖石 &amp; 混沌石</A>
    <DT><H3>戒指</H3>
    <DL><p>
      <DT><A HREF="https://pathofexile.tw/trade/search/Settlers/H4sIring1/live">生命抗性戒</A>
    </DL><p>
  </DL><p>
</DL><p>`;

    const decoded = await decodeBookmarkTransfer(html, { gameVersion: 'poe1' });
    expect(decoded).toEqual({
      kind: 'poexd-bookmarks',
      schemaVersion: 2,
      gameVersion: 'poe1',
      scope: 'folder',
      folders: [
        {
          name: 'PoE 開荒',
          bookmarks: [
            {
              name: '神聖石 & 混沌石',
              url: 'https://www.pathofexile.com/trade/exchange/Settlers/H4sIex1',
            },
          ],
          folders: [
            {
              name: '戒指',
              bookmarks: [
                {
                  name: '生命抗性戒',
                  url: 'https://pathofexile.tw/trade/search/Settlers/H4sIring1',
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it('parses Chrome Bookmarks JSON and arbitrary nested JSON structures', async () => {
    const chromeBookmarks = JSON.stringify({
      version: 1,
      roots: {
        bookmark_bar: {
          name: 'Bookmarks Bar',
          type: 'folder',
          children: [
            {
              name: 'Ignore Me',
              type: 'url',
              url: 'https://google.com',
            },
            {
              name: 'PoE2 Gear',
              type: 'folder',
              children: [
                {
                  name: 'Starter Bow',
                  type: 'url',
                  url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIbow2',
                },
              ],
            },
          ],
        },
      },
    });

    const decoded = await decodeBookmarkTransfer(chromeBookmarks, { gameVersion: 'poe2' });
    expect(decoded.gameVersion).toBe('poe2');
    expect(decoded.folders).toEqual([
      {
        name: 'Bookmarks Bar',
        bookmarks: [],
        folders: [
          {
            name: 'PoE2 Gear',
            bookmarks: [
              {
                name: 'Starter Bow',
                url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIbow2',
              },
            ],
          },
        ],
      },
    ]);
  });

  it('parses flat JSON arrays into a default folder', async () => {
    const flatJson = JSON.stringify([
      { title: 'Ring A', link: 'https://www.pathofexile.com/trade/search/Standard/H4sIringA' },
      { title: 'Other', link: 'https://example.com' },
    ]);

    const decoded = await decodeBookmarkTransfer(flatJson, {
      gameVersion: 'poe1',
      defaultFolderName: 'Imported Bookmarks',
    });
    expect(decoded.folders).toEqual([
      {
        name: 'Imported Bookmarks',
        bookmarks: [
          {
            name: 'Ring A',
            url: 'https://www.pathofexile.com/trade/search/Standard/H4sIringA',
          },
        ],
      },
    ]);
  });

  it('parses flat parentId folder lists with searchId components while ignoring history/settings', async () => {
    const backup = JSON.stringify({
      kind: 'backup',
      settings: { lastLeague: 'Standard' },
      folders: [
        {
          id: 'f-root',
          name: 'Root Folder',
          parentId: null,
          poeVersion: 'Poe1',
          bookmarks: [
            {
              id: 'b-1',
              name: 'Mercenary Search',
              searchId: 'H4sIroot1',
              league: null,
              type: 'search',
              poeVersion: 'Poe1',
            },
          ],
        },
        {
          id: 'f-child',
          name: 'Child Folder',
          parentId: 'f-root',
          poeVersion: 'Poe1',
          bookmarks: [
            {
              id: 'b-2',
              name: 'Nested Item',
              searchId: 'H4sIchild1',
              league: null,
              type: 'search',
              poeVersion: 'Poe1',
            },
          ],
        },
        {
          id: 'f-poe2',
          name: 'PoE2 Only',
          parentId: null,
          poeVersion: 'Poe2',
          bookmarks: [
            {
              id: 'b-3',
              name: 'PoE2 Item',
              searchId: 'H4sIpoe2',
              league: null,
              type: 'search',
              poeVersion: 'Poe2',
            },
          ],
        },
      ],
      history: [
        {
          name: 'Should Not Import From History',
          searchId: 'H4sIhistory1',
          type: 'search',
          poeVersion: 'Poe1',
        },
      ],
    });

    const poe1 = await decodeBookmarkTransfer(backup, {
      gameVersion: 'poe1',
      fallbackLeague: 'Standard',
    });
    expect(poe1.folders).toEqual([
      {
        name: 'Root Folder',
        bookmarks: [
          {
            name: 'Mercenary Search',
            url: 'https://www.pathofexile.com/trade/search/Standard/H4sIroot1',
          },
        ],
        folders: [
          {
            name: 'Child Folder',
            bookmarks: [
              {
                name: 'Nested Item',
                url: 'https://www.pathofexile.com/trade/search/Standard/H4sIchild1',
              },
            ],
          },
        ],
      },
    ]);

    const poe2 = await decodeBookmarkTransfer(backup, {
      gameVersion: 'poe2',
      fallbackLeague: 'Standard',
    });
    expect(poe2.folders).toEqual([
      {
        name: 'PoE2 Only',
        bookmarks: [
          {
            name: 'PoE2 Item',
            url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIpoe2',
          },
        ],
      },
    ]);
  });

  it('parses relational folder and bookmark tables with nested location objects', async () => {
    const relational = JSON.stringify({
      schema: 1,
      data: {
        storage: {
          'app-settings': { value: { language: 'zh-tw' } },
          'bookmark-folders': {
            value: [
              { id: 'f1', title: 'Folder One', version: '1', categories: [] },
              { id: 'f2', title: 'Parent PoE2', version: '2', categories: [] },
              { id: 'f3', title: 'Child PoE2', parentId: 'f2', version: '2', categories: [] },
            ],
          },
          'bookmark-trades-all': {
            value: [
              {
                id: 't1',
                folderId: 'f1',
                title: 'Vaal Regalia',
                location: { league: 'Covens', slug: 'H4sIregalia1', type: 'search', version: '1' },
              },
              {
                id: 't2',
                folderId: 'f2',
                title: 'PoE2 Trade',
                location: {
                  league: 'poe2/Standard',
                  slug: 'H4sIpoe2parent',
                  type: 'search',
                  version: '2',
                },
              },
              {
                id: 't3',
                folderId: 'f3',
                title: 'PoE2 Child Trade',
                location: {
                  league: 'poe2/Standard',
                  slug: 'H4sIpoe2child',
                  type: 'search',
                  version: '2',
                },
              },
            ],
          },
        },
        localStorage: {
          'ui-strings':
            '{"https://www.pathofexile.com/trade/search/Standard/H4sIignore":"ignored"}',
        },
      },
    });

    const poe1 = await decodeBookmarkTransfer(relational, {
      gameVersion: 'poe1',
      fallbackLeague: 'Standard',
    });
    expect(poe1.folders).toEqual([
      {
        name: 'Folder One',
        bookmarks: [
          {
            name: 'Vaal Regalia',
            url: 'https://www.pathofexile.com/trade/search/Standard/H4sIregalia1',
          },
        ],
      },
    ]);

    const poe2 = await decodeBookmarkTransfer(relational, {
      gameVersion: 'poe2',
      fallbackLeague: 'Standard',
    });
    expect(poe2.folders).toEqual([
      {
        name: 'Parent PoE2',
        bookmarks: [
          {
            name: 'PoE2 Trade',
            url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIpoe2parent',
          },
        ],
        folders: [
          {
            name: 'Child PoE2',
            bookmarks: [
              {
                name: 'PoE2 Child Trade',
                url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIpoe2child',
              },
            ],
          },
        ],
      },
    ]);
  });

  it('parses Markdown headings, Markdown links, CSV, and plain text URL lists', async () => {
    const markdown = [
      '# League Start',
      '- [Life Ring](https://www.pathofexile.com/trade/search/Standard/H4sIring1)',
      '## Flasks',
      'Quicksilver Flask: https://www.pathofexile.com/trade/search/Standard/H4sIflask1/live',
      '"Chaos Orb","https://www.pathofexile.com/trade/exchange/Standard/H4sIchaos1"',
      'https://www.pathofexile.com/trade/search/Standard/H4sIbare1.',
    ].join('\n');

    const decoded = await decodeBookmarkTransfer(markdown, { gameVersion: 'poe1' });
    expect(decoded.folders).toEqual([
      {
        name: 'League Start',
        bookmarks: [
          {
            name: 'Life Ring',
            url: 'https://www.pathofexile.com/trade/search/Standard/H4sIring1',
          },
        ],
        folders: [
          {
            name: 'Flasks',
            bookmarks: [
              {
                name: 'Quicksilver Flask',
                url: 'https://www.pathofexile.com/trade/search/Standard/H4sIflask1',
              },
              {
                name: 'Chaos Orb',
                url: 'https://www.pathofexile.com/trade/exchange/Standard/H4sIchaos1',
              },
              {
                name: 'H4sIbare1',
                url: 'https://www.pathofexile.com/trade/search/Standard/H4sIbare1',
              },
            ],
          },
        ],
      },
    ]);
  });

  it('reports version mismatch when heuristic links belong only to the other game version', async () => {
    const poe2Only = 'Bow - https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIbow2';

    await expect(decodeBookmarkTransfer(poe2Only, { gameVersion: 'poe1' })).rejects.toThrow(
      'bookmarkTransfer.error.noBookmarksForVersion',
    );
  });

  it('matches fuzzy snake_case/prefixed keys, arbitrary sub-objects, and prunes unrelated records', async () => {
    const arbitrary = JSON.stringify({
      profile: { id: 'user-1', name: 'Not A Folder' },
      payload: {
        groups: [
          { id: 'g-1', folder_label: 'Gear' },
          { id: 'g-2', folder_label: 'Amulets', parent_folder_id: 'g-1' },
        ],
        entries: [
          {
            item_title: 'Crit Amulet',
            group_id: 'g-2',
            meta: {
              search_id: 'H4sIcrit1',
              game_version: 'poe1',
              trade_type: 'search',
            },
          },
          {
            bookmark_name: 'Divine Link',
            folder_id: 'g-1',
            destination: 'https://www.pathofexile.com/trade/exchange/Standard/H4sIdiv1',
          },
        ],
      },
    });

    const decoded = await decodeBookmarkTransfer(arbitrary, {
      gameVersion: 'poe1',
      fallbackLeague: 'Standard',
    });
    expect(decoded.folders).toEqual([
      {
        name: 'Gear',
        bookmarks: [
          {
            name: 'Divine Link',
            url: 'https://www.pathofexile.com/trade/exchange/Standard/H4sIdiv1',
          },
        ],
        folders: [
          {
            name: 'Amulets',
            bookmarks: [
              {
                name: 'Crit Amulet',
                url: 'https://www.pathofexile.com/trade/search/Standard/H4sIcrit1',
              },
            ],
          },
        ],
      },
    ]);
  });

  it('matches closest built-in folder icons and colors from codes, URLs, and emoji', async () => {
    expect(matchClosestFolderIcon('poe1-divine', 'poe1')).toBe('item:divine');
    expect(matchClosestFolderIcon('poe2-tactician', 'poe2')).toBe('poe2:asc:Tactician');
    expect(matchClosestFolderIcon('exalt', 'poe1')).toBe('item:exalted');
    expect(
      matchClosestFolderIcon('https://www.poewiki.net/images/1/14/Ascendant_avatar.png', 'poe1'),
    ).toBe('poe1:asc:Ascendant');
    expect(matchClosestFolderIcon('🔥', 'poe1')).toBe('lucide:flame');
    expect(matchClosestFolderIcon('📁', 'poe1')).toBeUndefined();
    expect(matchClosestFolderColor('gold')).toBe('amber');
    expect(matchClosestFolderColor('green')).toBe('emerald');

    const json = JSON.stringify({
      folders: [
        {
          id: 'f1',
          name: 'Ascendant Gear',
          icon: 'https://www.poewiki.net/images/1/14/Ascendant_avatar.png',
          color: 'gold',
          bookmarks: [
            {
              name: 'Ring',
              url: 'https://www.pathofexile.com/trade/search/Standard/H4sIring1',
            },
          ],
        },
      ],
    });
    const decoded = await decodeBookmarkTransfer(json, { gameVersion: 'poe1' });
    expect(decoded.folders[0]).toMatchObject({
      name: 'Ascendant Gear',
      icon: 'poe1:asc:Ascendant',
      color: 'amber',
    });
  });

  it('walks into folder objects instead of mistaking generic hash/code fields for a search', async () => {
    const decoded = await decodeBookmarkTransfer(
      JSON.stringify({
        folders: [
          {
            id: 'f1',
            name: 'Rings',
            hash: 'abc123',
            code: 'deadbeef',
            poeVersion: 'Poe1',
            items: [{ name: 'Life Ring', url: `${POE1_SEARCH}/Standard/${SEARCH_ID}` }],
          },
        ],
      }),
      { gameVersion: 'poe1', fallbackLeague: 'Keepers' },
    );
    expect(decoded.folders).toEqual([
      {
        name: 'Rings',
        bookmarks: [{ name: 'Life Ring', url: `${POE1_SEARCH}/Standard/${SEARCH_ID}` }],
      },
    ]);
  });

  it('does not read format version fields on containers as the game version', async () => {
    for (const meta of [{ schemaVersion: 2 }, { version: 2 }, { appVersion: '2' }]) {
      const decoded = await decodeBookmarkTransfer(
        JSON.stringify({ ...meta, items: [{ name: 'a', searchId: SEARCH_ID }] }),
        { gameVersion: 'poe1', fallbackLeague: 'Keepers' },
      );
      expect(decoded.folders[0].bookmarks).toEqual([
        { name: 'a', url: `${POE1_SEARCH}/Keepers/${SEARCH_ID}` },
      ]);
    }
  });

  it('still inherits an ambiguous version field from a named folder', async () => {
    const decoded = await decodeBookmarkTransfer(
      JSON.stringify([
        { title: 'PoE2 Gear', version: '2', list: [{ title: 'Bow', slug: SEARCH_ID }] },
      ]),
      { gameVersion: 'poe2', fallbackLeague: 'Dawn' },
    );
    expect(decoded.folders[0]).toEqual({
      name: 'PoE2 Gear',
      bookmarks: [
        { name: 'Bow', url: `https://www.pathofexile.com/trade2/search/poe2/Dawn/${SEARCH_ID}` },
      ],
    });
  });

  it('always imports heuristic bookmarks as Auto league, ignoring stored league names', async () => {
    const decoded = await decodeBookmarkTransfer(
      JSON.stringify({
        bookmarks: [{ title: 'p', location: { league: 'Covens', slug: SEARCH_ID, version: '1' } }],
      }),
      { gameVersion: 'poe1', fallbackLeague: 'Keepers' },
    );
    const [bookmark] = decoded.folders[0].bookmarks;
    expect(bookmark).toEqual({ name: 'p', url: `${POE1_SEARCH}/Keepers/${SEARCH_ID}` });
    expect(bookmark).not.toHaveProperty('leaguePinned');
  });

  it('maps official currency art file names to built-in icons', () => {
    const art = (name: string) => `https://web.poecdn.com/gen/image/abc/${name}.png`;
    expect(matchClosestFolderIcon(art('CurrencyRerollRare'), 'poe2')).toBe('item:chaos');
    expect(matchClosestFolderIcon(art('CurrencyModValues'), 'poe1')).toBe('item:divine');
    expect(matchClosestFolderIcon(art('CurrencyRerollSocketLinks'), 'poe2')).toBeUndefined();
  });

  it('rejects plain text or JSON with no valid PoE trade URLs', async () => {
    await expect(decodeBookmarkTransfer('just some random notes')).rejects.toThrow(
      'bookmarkTransfer.error.unrecognizedFormat',
    );
    await expect(
      decodeBookmarkTransfer(JSON.stringify([{ name: 'Docs', url: 'https://example.com' }])),
    ).rejects.toThrow('bookmarkTransfer.error.unrecognizedFormat');
  });
});
