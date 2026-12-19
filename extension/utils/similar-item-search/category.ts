/**
 * 從物品 icon 網址解出美術路徑，對應到市集類別。
 * icon 的 `/gen/image/<base64>/` 段落是 `[n, n, { f: '2DItems/…' }]`，兩代都有、與伺服器語言無關。
 * PoB 購物清單的圖示是美術檔的直接網址（`/image/Art/2DItems/…png`、poexd-art 的 `poe2/…webp`），一併辨識。
 */
import type { PoeVersion } from '../trade-context';

const ICON_SEGMENT = /\/gen\/image\/([A-Za-z0-9_\-+/=]+?)\//;
const MAX_ICON_LENGTH = 2048;
/** 直接指向美術檔的網址：第 1 組是 `2DItems/` 之後（或 poexd-art 版本目錄之後）的路徑 */
const PLAIN_ART_PATH =
  /(?:\/Art\/2DItems\/|\/poexd-art\/poe[12]\/)([A-Za-z0-9_' -]+(?:\/[A-Za-z0-9_' -]+)*)\.(?:png|webp)(?:[?#]|$)/;

/** 美術路徑前綴 → 市集類別；越長的前綴越先比對 */
const CATEGORY_BY_ART: Readonly<Record<string, string>> = {
  'Armours/BodyArmours': 'armour.chest',
  'Armours/Helmets': 'armour.helmet',
  'Armours/Gloves': 'armour.gloves',
  'Armours/Boots': 'armour.boots',
  'Armours/Shields': 'armour.shield',
  'Offhand/Shields': 'armour.shield',
  'Offhand/Foci': 'armour.focus',
  'Offhand/Talismans': 'weapon.talisman',
  Quivers: 'armour.quiver',
  Rings: 'accessory.ring',
  Amulets: 'accessory.amulet',
  Belts: 'accessory.belt',
  Trinkets: 'accessory.trinket',
  Jewels: 'jewel',
  'Weapons/OneHandWeapons/OneHandSwords': 'weapon.onesword',
  'Weapons/OneHandWeapons/Rapiers': 'weapon.onesword',
  'Weapons/OneHandWeapons/OneHandAxes': 'weapon.oneaxe',
  'Weapons/OneHandWeapons/OneHandMaces': 'weapon.onemace',
  'Weapons/OneHandWeapons/Scepters': 'weapon.sceptre',
  'Weapons/OneHandWeapons/Claws': 'weapon.claw',
  'Weapons/OneHandWeapons/Daggers': 'weapon.dagger',
  'Weapons/OneHandWeapons/Wands': 'weapon.wand',
  'Weapons/OneHandWeapons/OneHandSpears': 'weapon.spear',
  'Weapons/OneHandWeapons/Flails': 'weapon.flail',
  'Weapons/TwoHandWeapons/TwoHandSwords': 'weapon.twosword',
  'Weapons/TwoHandWeapons/TwoHandAxes': 'weapon.twoaxe',
  'Weapons/TwoHandWeapons/TwoHandMaces': 'weapon.twomace',
  'Weapons/TwoHandWeapons/Staves': 'weapon.staff',
  'Weapons/TwoHandWeapons/WarStaves': 'weapon.warstaff',
  'Weapons/TwoHandWeapons/Bows': 'weapon.bow',
  'Weapons/TwoHandWeapons/Crossbows': 'weapon.crossbow',
  'Weapons/TwoHandWeapons/Traps': 'weapon.trap',
};

/** 只在該版本存在的類別 */
const VERSION_ONLY: Readonly<Record<string, PoeVersion>> = {
  'accessory.trinket': 'poe1',
  'armour.towershield': 'poe2',
  'armour.targe': 'poe2',
  'armour.crestshield': 'poe2',
  'armour.buckler': 'poe2',
  'armour.focus': 'poe2',
  'weapon.spear': 'poe2',
  'weapon.flail': 'poe2',
  'weapon.crossbow': 'poe2',
  'weapon.talisman': 'poe2',
  'weapon.trap': 'poe2',
};

/** PoE 2 的盾牌與輕盾共用 `Offhand/Shields/` 目錄，依檔名前綴細分至官方子類（傳奇與其他保留 `armour.shield`） */
const OFFHAND_SHIELD_SUBTYPE: ReadonlyArray<readonly [RegExp, string]> = [
  [/^Offhand\/Shields\/Tower/, 'armour.towershield'],
  [/^Offhand\/Shields\/Shield/, 'armour.targe'],
  [/^Offhand\/Shields\/Crest/, 'armour.crestshield'],
  [/^Offhand\/Shields\/Buckler/, 'armour.buckler'],
];

const ART_PREFIXES = Object.keys(CATEGORY_BY_ART).sort((a, b) => b.length - a.length);

function artPathOf(icon: unknown): string | undefined {
  if (typeof icon !== 'string' || icon.length > MAX_ICON_LENGTH) return undefined;
  const segment = ICON_SEGMENT.exec(icon)?.[1];
  if (!segment) return PLAIN_ART_PATH.exec(icon)?.[1];
  try {
    const decoded: unknown = JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/')));
    const meta = Array.isArray(decoded)
      ? decoded.find((part) => part && typeof part === 'object')
      : undefined;
    const path = meta && typeof meta.f === 'string' ? meta.f : undefined;
    return path?.replace(/^2DItems\//, '');
  } catch {
    return undefined;
  }
}

/** 放在 `Jewels/` 底下但並非珠寶的物品美術路徑（PoE 2 刺客錢幣，市集尚無獨立類別） */
const NON_CATEGORY_ART = /^Jewels\/ShadowProsperosCoin/;

/** 物品的市集類別；無法辨識或不是裝備時為 undefined */
export function categoryOfTradeItem(
  item: Record<string, unknown>,
  version: PoeVersion,
): string | undefined {
  const path = artPathOf(item.icon);
  if (!path || NON_CATEGORY_ART.test(path)) return undefined;
  const shieldSubtype = OFFHAND_SHIELD_SUBTYPE.find(([pattern]) => pattern.test(path))?.[1];
  const category =
    shieldSubtype ??
    (() => {
      const prefix = ART_PREFIXES.find(
        (candidate) => path === candidate || path.startsWith(`${candidate}/`),
      );
      return prefix ? CATEGORY_BY_ART[prefix] : undefined;
    })();
  if (!category) return undefined;
  const only = VERSION_ONLY[category];
  return only && only !== version ? undefined : category;
}
