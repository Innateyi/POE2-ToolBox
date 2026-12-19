import { deflateSync } from 'node:zlib';
import { createPobDataLoader } from '@/components/sidebar/pob-build/pob-data-loader';
import type { PobBookmarkBridge } from '@/components/sidebar/pob-build/pob-bookmark-bridge';
import type { BuildView, ShoppingRow } from '@/components/sidebar/pob-build/pob-build-view';
import {
  createFakePobWorkspaceHost,
  type FakePobWorkspaceHost,
} from '@/components/sidebar/pob-workspace/fake-host';
import type { PobWorkspaceTimer } from '@/components/sidebar/pob-workspace/session';
import {
  createPobBuildStore,
  pobBuildsStorageKey,
  type PobBuildStorage,
  type StoredPobBuild,
} from '@/utils/pob-build-store';
import { createTradeNameCatalog } from '@/utils/pob-shopping-list';
import { createStatMatcher } from '@/utils/pob-stat-matcher';

/** 一份 build：稀有胸甲（有詞綴可預覽）、傳奇盾與護身符、一顆技能寶石 */
export const pobBuildXml = (level = 97) => `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
	<Build ascendClassName="Chieftain" className="Marauder" level="${level}" targetVersion="3_0"/>
	<Items activeItemSet="1">
		<Item id="1">
			Rarity: UNIQUE
Rise of the Phoenix
Mosaic Kite Shield
		</Item>
		<Item id="2">
			Rarity: RARE
Starter Plate
Plate Vest
Implicits: 0
+100 to maximum Life
		</Item>
		<Item id="3">
			Rarity: UNIQUE
Xoph's Heart
Amber Amulet
		</Item>
		<ItemSet id="1" title="Endgame">
			<Slot itemId="1" name="Weapon 2"/>
			<Slot itemId="2" name="Body Armour"/>
			<Slot itemId="3" name="Amulet"/>
		</ItemSet>
	</Items>
	<Skills activeSkillSet="1">
		<SkillSet id="1" title="Endgame">
			<Skill enabled="true">
				<Gem enabled="true" gemId="Metadata/Items/Gems/SkillGemPunishment" level="20" nameSpec="Punishment" quality="0"/>
			</Skill>
		</SkillSet>
	</Skills>
</PathOfBuilding>`;

/** 只剩護身符的 build（更新代碼後胸甲不存在） */
export const pobAmuletOnlyXml = () => `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
	<Build ascendClassName="Chieftain" className="Marauder" level="97" targetVersion="3_0"/>
	<Items activeItemSet="1">
		<Item id="1">
			Rarity: UNIQUE
Xoph's Heart
Amber Amulet
		</Item>
		<ItemSet id="1" title="Endgame">
			<Slot itemId="1" name="Amulet"/>
		</ItemSet>
	</Items>
	<Skills activeSkillSet="1"><SkillSet id="1" title="Endgame"/></Skills>
</PathOfBuilding>`;

export const toPobCode = (xml: string) =>
  deflateSync(Buffer.from(xml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

/** 記憶體儲存；寫入後像 chrome.storage 一樣通知所有訂閱者（模擬多個分頁共用同一份資料） */
export function createMemoryPobStorage(): PobBuildStorage & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const listeners = new Set<(keys: readonly string[]) => void>();
  return {
    data,
    get: async (keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (values) => {
      Object.assign(data, values);
      const keys = Object.keys(values);
      queueMicrotask(() => listeners.forEach((listener) => listener(keys)));
    },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export interface FakeTimers extends PobWorkspaceTimer {
  advanceBy(ms: number): void;
}

export function createFakeTimers(): FakeTimers {
  let now = 0;
  let nextId = 1;
  const tasks = new Map<number, { runAt: number; callback: () => void }>();
  return {
    setTimeout(callback, ms) {
      const id = nextId++;
      tasks.set(id, { runAt: now + ms, callback });
      return id;
    },
    clearTimeout(handle) {
      if (typeof handle === 'number') tasks.delete(handle);
    },
    advanceBy(ms) {
      now += ms;
      for (const [id, task] of [...tasks].sort((a, b) => a[1].runAt - b[1].runAt)) {
        if (task.runAt > now) continue;
        tasks.delete(id);
        task.callback();
      }
    },
  };
}

export interface FakePobBookmarkBridge extends PobBookmarkBridge {
  folderRequests: number;
  /** 下一次 listFolders 的結果；Promise 讓測試控制回傳時機 */
  nextFolders: () => Promise<Array<{ id: string; name: string; depth: number }>>;
  disposed: boolean;
}

export function createFakePobBookmarkBridge(): FakePobBookmarkBridge {
  const bridge: FakePobBookmarkBridge = {
    folderRequests: 0,
    disposed: false,
    nextFolders: async () => [{ id: 'g1', name: 'PoB', depth: 0 }],
    listFolders: () => {
      bridge.folderRequests++;
      return bridge.nextFolders();
    },
    add: async (input) => ({ ok: true, name: input.name }),
    dispose: () => {
      bridge.disposed = true;
    },
  };
  return bridge;
}

export function createPobWorkspaceDeps() {
  const storage = createMemoryPobStorage();
  let nextId = 0;
  const store = createPobBuildStore('poe1', {
    storage,
    now: () => 1234,
    createId: () => `build-${++nextId}`,
  });
  const dataLoader = createPobDataLoader({
    listStoredBuilds: () => store.list(),
    loadItemArt: async () => undefined,
    loadCatalog: (async () =>
      createTradeNameCatalog({
        englishItems: ['Rise of the Phoenix', 'Mosaic Kite Shield', "Xoph's Heart", 'Amber Amulet'],
      })) as never,
    loadMatcher: (async () =>
      createStatMatcher({
        modLines: { '3299347043': [['{0:+d} to maximum Life', '{0:+d} 最大生命']] },
        tradeStats: { 'explicit.stat_3299347043': '+# to maximum Life' },
      })) as never,
    loadVisceraMods: async () => undefined,
    loadModTranslator: async () => undefined,
    getDisplayLocale: () => 'en',
    getPageLocale: () => 'en',
  });
  const host: FakePobWorkspaceHost = createFakePobWorkspaceHost();
  const bookmarks = createFakePobBookmarkBridge();
  const timers = createFakeTimers();
  const stored = () => (storage.data[pobBuildsStorageKey('poe1')] ?? []) as StoredPobBuild[];
  return { storage, store, dataLoader, host, bookmarks, timers, stored };
}

export const flushPromises = async (rounds = 5) => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

export const pobRowByLabel = (build: BuildView, label: string): ShoppingRow => {
  const row = build.groups.flatMap((group) => group.rows).find((entry) => entry.label === label);
  if (!row) throw new Error(`row not found: ${label}`);
  return row;
};
