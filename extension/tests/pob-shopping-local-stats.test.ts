// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { parsePobBuildXml } from '@/utils/pob-build';
import { buildShoppingList, createTradeNameCatalog } from '@/utils/pob-shopping-list';
import { createStatMatcher } from '@/utils/pob-stat-matcher';

describe('Local 代碼：只有武器的攻擊類詞綴與防具的防禦類詞綴是裝備本身的數值', () => {
  // 取自國際服 trade-stats.json：同一句話有全域與 (Local) 兩個代碼
  const localMatcher = createStatMatcher({
    modLines: {},
    tradeStats: {
      'explicit.stat_681332047': '#% increased Attack Speed',
      'explicit.stat_210067635': '#% increased Attack Speed (Local)',
      'explicit.stat_803737631': '+# to Accuracy Rating',
      'explicit.stat_691932474': '+# to Accuracy Rating (Local)',
      'explicit.stat_809229260': '+# to Armour',
      'explicit.stat_3484657501': '+# to Armour (Local)',
      'explicit.stat_4052037485': '+# to maximum Energy Shield (Local)',
      'explicit.stat_3489782002': '+# to maximum Energy Shield',
    },
  });
  const xml = `<?xml version="1.0"?>
<PathOfBuilding>
	<Build className="Duelist" ascendClassName="Slayer" level="100" targetVersion="3_0"/>
	<Items activeItemSet="1">
		<Item id="1">
			Rarity: RARE
Bramble Fist
Legion Gloves
Implicits: 0
16% increased Attack Speed
+489 to Accuracy Rating
+120 to Armour
+40 to maximum Energy Shield
		</Item>
		<Item id="2">
			Rarity: RARE
Doom Edge
Reaver Axe
Implicits: 0
16% increased Attack Speed
+489 to Accuracy Rating
		</Item>
		<Item id="3">
			Rarity: RARE
Agony Loop
Amethyst Ring
Implicits: 0
+489 to Accuracy Rating
+120 to Armour
		</Item>
		<ItemSet id="1">
			<Slot itemId="1" name="Gloves"/>
			<Slot itemId="2" name="Weapon 1"/>
			<Slot itemId="3" name="Ring 1"/>
		</ItemSet>
	</Items>
</PathOfBuilding>`;
  const list = buildShoppingList(
    parsePobBuildXml(xml),
    createTradeNameCatalog({ englishItems: ['Legion Gloves', 'Reaver Axe', 'Amethyst Ring'] }),
    {},
    localMatcher,
  );
  const statsOf = (label: string) =>
    list.find((entry) => entry.label === label)!.mods!.map((mod) => mod.stat?.id);

  it('防具：攻擊速度與命中是全域代碼，護甲與能量護盾是 Local', () => {
    expect(statsOf('Legion Gloves')).toEqual([
      'explicit.stat_681332047',
      'explicit.stat_803737631',
      'explicit.stat_3484657501',
      'explicit.stat_4052037485',
    ]);
  });

  it('武器：攻擊類詞綴是 Local', () => {
    expect(statsOf('Reaver Axe')).toEqual(['explicit.stat_210067635', 'explicit.stat_691932474']);
  });

  it('飾品一律是全域代碼', () => {
    expect(statsOf('Amethyst Ring')).toEqual([
      'explicit.stat_803737631',
      'explicit.stat_809229260',
    ]);
  });

  it('第三武器組（Set 3）：武器的攻擊類詞綴、副手盾牌的防禦都是 Local，並排在切換武器之後', () => {
    const set3Xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
	<Build level="90"/>
	<Items activeItemSet="1">
		<Item id="1">
			Rarity: RARE
Doom Edge
Reaver Axe
Implicits: 0
16% increased Attack Speed
		</Item>
		<Item id="2">
			Rarity: RARE
Viper Ward
Titanium Spirit Shield
EnergyShieldBasePercentile: 1
Implicits: 0
10% increased Attack Speed
+100 to maximum Energy Shield
		</Item>
		<Item id="3">
			Rarity: RARE
Gale Fist
Legion Gloves
Implicits: 0
+120 to Armour
		</Item>
		<Item id="4">
			Rarity: RARE
Storm Edge
Reaver Axe
Implicits: 0
16% increased Attack Speed
		</Item>
		<ItemSet id="1">
			<Slot itemId="3" name="Gloves"/>
			<Slot itemId="1" name="Weapon 1 Set 3"/>
			<Slot itemId="2" name="Weapon 2 Set 3"/>
			<Slot itemId="4" name="Weapon 1 Swap"/>
		</ItemSet>
	</Items>
</PathOfBuilding>`;
    const set3List = buildShoppingList(
      parsePobBuildXml(set3Xml),
      createTradeNameCatalog({
        englishItems: ['Reaver Axe', 'Titanium Spirit Shield', 'Legion Gloves'],
      }),
      {},
      localMatcher,
    );
    const of = (slot: string) =>
      set3List.find((entry) => entry.slot === slot)!.mods!.map((mod) => mod.stat?.id);
    expect(of('Weapon 1 Set 3')).toEqual(['explicit.stat_210067635']);
    expect(of('Weapon 2 Set 3')).toEqual(['explicit.stat_681332047', 'explicit.stat_4052037485']);
    expect(set3List.filter((entry) => entry.kind !== 'gem').map((entry) => entry.slot)).toEqual([
      'Weapon 1 Swap',
      'Weapon 1 Set 3',
      'Weapon 2 Set 3',
      'Gloves',
    ]);
  });

  it('副手盾牌僅防禦為 Local、箭袋全為全域代碼', () => {
    const offhandXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
	<Build level="90"/>
	<Items activeItemSet="1">
		<Item id="1">
			Rarity: RARE
Viper Ward
Titanium Spirit Shield
EnergyShieldBasePercentile: 1
Implicits: 0
10% increased Attack Speed
+100 to maximum Energy Shield
		</Item>
		<Item id="2">
			Rarity: RARE
Bramble Quiver
Broadhead Arrow Quiver
Implicits: 0
10% increased Attack Speed
+489 to Accuracy Rating
		</Item>
		<ItemSet id="1">
			<Slot itemId="1" name="Weapon 2"/>
			<Slot itemId="2" name="Weapon 2 Swap"/>
		</ItemSet>
	</Items>
</PathOfBuilding>`;
    const offhandList = buildShoppingList(
      parsePobBuildXml(offhandXml),
      createTradeNameCatalog({
        englishItems: ['Titanium Spirit Shield', 'Broadhead Arrow Quiver'],
      }),
      {},
      localMatcher,
    );
    const of = (label: string) =>
      offhandList.find((entry) => entry.label === label)!.mods!.map((mod) => mod.stat?.id);
    expect(of('Titanium Spirit Shield')).toEqual([
      'explicit.stat_681332047',
      'explicit.stat_4052037485',
    ]);
    expect(of('Broadhead Arrow Quiver')).toEqual([
      'explicit.stat_681332047',
      'explicit.stat_803737631',
    ]);
  });
});
