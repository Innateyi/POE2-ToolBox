import type { SupportedUiLocale } from '@/utils/preferences-contract';
import { createActiveUiLocaleProxy } from '@/utils/i18n';
import { matchKeywordSubcategory } from '@/utils/item-category-hierarchy';

export interface TypeInfo {
  cat: string[];
  sub?: string[];
}

export interface CategoryGroup {
  groupLabel: string;
  keys: string[];
}

export type GroupConfig = CategoryGroup;

export interface TypeRowConfig {
  mainKey: string;
  subKeys: Record<string, string>;
}

export {
  typeMapPoe1,
  typeNamesPoe1,
  poe1Groups,
  typeRowConfigsPoe1,
  officialCategoryMapPoe1,
  resolveClusterSubcategoryPoe1,
} from './typeMapsPoe1';

const POE2_TABLET_CAT = [
  '碑牌',
  '先驅碑牌',
  '先驱碑牌',
  '石板',
  '先驱石板',
  'Tablet',
  'Precursor Tablet',
];

export const typeMapPoe2: Record<string, TypeInfo> = {
  // === 防具 (Armour) ===
  'body-armour': { cat: ['胸甲', 'Body Armour'] },
  body_armours_str: { cat: ['胸甲', 'Body Armour'], sub: ['力量', 'Strength'] },
  body_armours_dex: { cat: ['胸甲', 'Body Armour'], sub: ['敏捷', 'Dexterity'] },
  body_armours_int: { cat: ['胸甲', 'Body Armour'], sub: ['智慧', 'Intelligence'] },
  body_armours_str_dex: { cat: ['胸甲', 'Body Armour'], sub: ['力量／敏捷', 'Str/Dex'] },
  body_armours_str_int: { cat: ['胸甲', 'Body Armour'], sub: ['力量／智慧', 'Str/Int'] },
  body_armours_dex_int: { cat: ['胸甲', 'Body Armour'], sub: ['敏捷／智慧', 'Dex/Int'] },
  body_armours_str_dex_int: {
    cat: ['胸甲', 'Body Armour'],
    sub: ['力量／敏捷／智慧', 'Str/Dex/Int'],
  },

  helmet: { cat: ['頭部', '头盔', 'Helmet'] },
  helmets_str: { cat: ['頭部', '头盔', 'Helmet'], sub: ['力量', 'Strength'] },
  helmets_dex: { cat: ['頭部', '头盔', 'Helmet'], sub: ['敏捷', 'Dexterity'] },
  helmets_int: { cat: ['頭部', '头盔', 'Helmet'], sub: ['智慧', 'Intelligence'] },
  helmets_str_dex: { cat: ['頭部', '头盔', 'Helmet'], sub: ['力量／敏捷', 'Str/Dex'] },
  helmets_str_int: { cat: ['頭部', '头盔', 'Helmet'], sub: ['力量／智慧', 'Str/Int'] },
  helmets_dex_int: { cat: ['頭部', '头盔', 'Helmet'], sub: ['敏捷／智慧', 'Dex/Int'] },

  gloves: { cat: ['手套', 'Gloves'] },
  gloves_str: { cat: ['手套', 'Gloves'], sub: ['力量', 'Strength'] },
  gloves_dex: { cat: ['手套', 'Gloves'], sub: ['敏捷', 'Dexterity'] },
  gloves_int: { cat: ['手套', 'Gloves'], sub: ['智慧', 'Intelligence'] },
  gloves_str_dex: { cat: ['手套', 'Gloves'], sub: ['力量／敏捷', 'Str/Dex'] },
  gloves_str_int: { cat: ['手套', 'Gloves'], sub: ['力量／智慧', 'Str/Int'] },
  gloves_dex_int: { cat: ['手套', 'Gloves'], sub: ['敏捷／智慧', 'Dex/Int'] },

  boots: { cat: ['鞋子', '靴子', 'Boots'] },
  boots_str: { cat: ['鞋子', '靴子', 'Boots'], sub: ['力量', 'Strength'] },
  boots_dex: { cat: ['鞋子', '靴子', 'Boots'], sub: ['敏捷', 'Dexterity'] },
  boots_int: { cat: ['鞋子', '靴子', 'Boots'], sub: ['智慧', 'Intelligence'] },
  boots_str_dex: { cat: ['鞋子', '靴子', 'Boots'], sub: ['力量／敏捷', 'Str/Dex'] },
  boots_str_int: { cat: ['鞋子', '靴子', 'Boots'], sub: ['力量／智慧', 'Str/Int'] },
  boots_dex_int: { cat: ['鞋子', '靴子', 'Boots'], sub: ['敏捷／智慧', 'Dex/Int'] },

  shield: { cat: ['盾', '盾牌', 'Shield'] },
  shields_str: { cat: ['盾', '盾牌', 'Shield'], sub: ['力量', 'Strength'] },
  shields_str_dex: { cat: ['盾', '盾牌', 'Shield'], sub: ['力量／敏捷', 'Str/Dex'] },
  shields_str_int: { cat: ['盾', '盾牌', 'Shield'], sub: ['力量／智慧', 'Str/Int'] },
  shields_str_dex_int: { cat: ['盾', '盾牌', 'Shield'], sub: ['力量／敏捷／智慧', 'Str/Dex/Int'] },
  buckler: { cat: ['輕盾', '轻盾', 'Buckler'] },
  focus: { cat: ['法器', 'Focus'] },

  // === 武器 (Weapons) ===
  claw: { cat: ['爪', 'Claw'] },
  dagger: { cat: ['匕首', 'Dagger'] },
  wand: { cat: ['法杖', 'Wand'] },
  'one-hand-sword': { cat: ['單手劍', '单手剑', 'One-Handed Sword'] },
  'two-hand-sword': { cat: ['雙手劍', '双手剑', 'Two-Handed Sword'] },
  'one-hand-axe': { cat: ['單手斧', '单手斧', 'One-Handed Axe'] },
  'two-hand-axe': { cat: ['雙手斧', '双手斧', 'Two-Handed Axe'] },
  'one-hand-mace': { cat: ['單手錘', '单手锤', 'One-Handed Mace'] },
  'two-hand-mace': { cat: ['雙手錘', '双手锤', 'Two-Handed Mace'] },
  sceptre: { cat: ['權杖', '权杖', 'Sceptre'] },
  spear: { cat: ['長矛', '长矛', 'Spear'] },
  flail: { cat: ['鏈錘', '连枷', 'Flail'] },
  bow: { cat: ['弓', 'Bow'] },
  staff: { cat: ['長杖', '长杖', 'Staff'] },
  quarterstaff: { cat: ['細杖', '节杖', 'Quarterstaff'] },
  crossbow: { cat: ['十字弓', '弩', 'Crossbow'] },
  talisman: { cat: ['魔符', '护符武器', 'Talisman'] },
  trap: { cat: ['陷阱', 'Trap'] },
  'fishing-rod': { cat: ['魚竿', '鱼竿', 'Fishing Rod'] },

  // === 飾品與副手 (Accessories) ===
  amulet: { cat: ['項鍊', '项链', '護身符', '护身符', 'Amulet'] },
  ring: { cat: ['戒指', 'Ring'] },
  belt: { cat: ['腰帶', '腰带', 'Belt'] },
  coin: { cat: ['硬幣', '硬币', 'Coin'] },
  quiver: { cat: ['箭袋', 'Quiver'] },

  // === 珠寶與藥劑 (Jewels & Flasks & Charms) ===
  jewel: { cat: ['珠寶', '珠宝', 'Jewel'] },
  ruby: { cat: ['珠寶', '珠宝', 'Jewel'], sub: ['紅玉', '红玉', 'Ruby'] },
  emerald: { cat: ['珠寶', '珠宝', 'Jewel'], sub: ['翠綠碧雲', '翡翠', 'Emerald'] },
  sapphire: { cat: ['珠寶', '珠宝', 'Jewel'], sub: ['藍玉', '蓝玉', 'Sapphire'] },
  diamond: { cat: ['珠寶', '珠宝', 'Jewel'], sub: ['鑽石', '钻石', 'Diamond'] },
  time_lost_ruby: {
    cat: ['珠寶', '珠宝', 'Jewel'],
    sub: ['時迭紅玉', '时迭红玉', 'Time-Lost Ruby'],
  },
  time_lost_emerald: {
    cat: ['珠寶', '珠宝', 'Jewel'],
    sub: ['時迭翠綠碧雲', '时迭翡翠', 'Time-Lost Emerald'],
  },
  time_lost_sapphire: {
    cat: ['珠寶', '珠宝', 'Jewel'],
    sub: ['時迭藍玉', '时迭蓝玉', 'Time-Lost Sapphire'],
  },
  time_lost_diamond: {
    cat: ['珠寶', '珠宝', 'Jewel'],
    sub: ['時迭鑽石', '时迭钻石', 'Time-Lost Diamond'],
  },

  flask: { cat: ['藥劑', '药剂', 'Flask'] },
  'life-flask': { cat: ['生命藥劑', '生命药剂', 'Life Flask'] },
  'mana-flask': { cat: ['魔力藥劑', '魔力药剂', 'Mana Flask'] },
  charm: { cat: ['護符', '护符', 'Charm'] },
  // 官方「任何藥劑」泛用類別的虛擬容器父類（資料沒有此鍵，不列入類別選擇器分組）
  'any-flask': { cat: ['任何藥劑', '任何药剂', 'Any Flask'] },

  // === 聖物 (Relics) ===
  relic: { cat: ['聖物', '圣物', 'Relic'] },
  'urn-relic': { cat: ['聖物', '圣物', 'Relic'], sub: ['骨灰甕聖物', '瓮圣物', 'Urn Relic'] },
  'amphora-relic': {
    cat: ['聖物', '圣物', 'Relic'],
    sub: ['雙耳瓶聖物', '双耳瓶圣物', 'Amphora Relic'],
  },
  'vase-relic': { cat: ['聖物', '圣物', 'Relic'], sub: ['花瓶聖物', '花瓶圣物', 'Vase Relic'] },
  'seal-relic': { cat: ['聖物', '圣物', 'Relic'], sub: ['印章聖物', '印章圣物', 'Seal Relic'] },
  'coffer-relic': { cat: ['聖物', '圣物', 'Relic'], sub: ['寶箱聖物', '宝箱圣物', 'Coffer Relic'] },
  'tapestry-relic': {
    cat: ['聖物', '圣物', 'Relic'],
    sub: ['掛毯聖物', '挂毯圣物', 'Tapestry Relic'],
  },
  'incense-relic': {
    cat: ['聖物', '圣物', 'Relic'],
    sub: ['薰香聖物', '熏香圣物', 'Incense Relic'],
  },

  // === 石碑 (Tablets) ===
  tablet: { cat: POE2_TABLET_CAT },
  'breach-tablet': { cat: POE2_TABLET_CAT, sub: ['裂痕', '裂隙', 'Breach', 'Breach Tablet'] },
  'expedition-tablet': {
    cat: POE2_TABLET_CAT,
    sub: ['探險', '探险', '先祖秘藏', 'Expedition', 'Expedition Tablet'],
  },
  'delirium-tablet': { cat: POE2_TABLET_CAT, sub: ['譫妄', '谵妄', 'Delirium', 'Delirium Tablet'] },
  'ritual-tablet': { cat: POE2_TABLET_CAT, sub: ['祭祀', '仪式', 'Ritual', 'Ritual Tablet'] },
  'irradiated-tablet': {
    cat: POE2_TABLET_CAT,
    sub: ['輻照', '辐照', '辐射', 'Irradiated', 'Irradiated Tablet'],
  },
  'overseer-tablet': { cat: POE2_TABLET_CAT, sub: ['總督', '总督', 'Overseer', 'Overseer Tablet'] },
  'abyss-tablet': { cat: POE2_TABLET_CAT, sub: ['深淵', '深渊', 'Abyss', 'Abyss Tablet'] },
  'temple-tablet': {
    cat: POE2_TABLET_CAT,
    sub: ['神廟', '神庙', 'Temple', 'Temple Tablet', 'Incursion'],
  },

  // === 換界石 (Waystones) ===
  waystone: { cat: ['換界石', '引路石', 'Waystone'] },
  'waystone-t1': { cat: ['換界石', '引路石', 'Waystone'], sub: ['低階', '低阶', 'Low Tier'] },
  'waystone-t2': { cat: ['換界石', '引路石', 'Waystone'], sub: ['中階', '中阶', 'Mid Tier'] },
  'waystone-t3': { cat: ['換界石', '引路石', 'Waystone'], sub: ['高階', '高阶', 'Top Tier'] },
};

const TYPE_NAMES_POE2_BY_LOCALE: Readonly<Record<SupportedUiLocale, Record<string, string>>> = {
  'zh-TW': {
    'body-armour': '胸甲',
    body_armours_str: '力量胸甲',
    body_armours_dex: '敏捷胸甲',
    body_armours_int: '智慧胸甲',
    body_armours_str_dex: '力敏胸甲',
    body_armours_str_int: '力智胸甲',
    body_armours_dex_int: '敏智胸甲',
    body_armours_str_dex_int: '力敏智胸甲',
    helmet: '頭盔',
    helmets_str: '力量頭盔',
    helmets_dex: '敏捷頭盔',
    helmets_int: '智慧頭盔',
    helmets_str_dex: '力敏頭盔',
    helmets_str_int: '力智頭盔',
    helmets_dex_int: '敏智頭盔',
    gloves: '手套',
    gloves_str: '力量手套',
    gloves_dex: '敏捷手套',
    gloves_int: '智慧手套',
    gloves_str_dex: '力敏手套',
    gloves_str_int: '力智手套',
    gloves_dex_int: '敏智手套',
    boots: '鞋子',
    boots_str: '力量鞋子',
    boots_dex: '敏捷鞋子',
    boots_int: '智慧鞋子',
    boots_str_dex: '力敏鞋子',
    boots_str_int: '力智鞋子',
    boots_dex_int: '敏智鞋子',
    shield: '盾牌',
    shields_str: '力量盾',
    shields_str_dex: '力敏盾',
    shields_str_int: '力智盾',
    shields_str_dex_int: '力敏智盾',
    buckler: '輕盾',
    focus: '法器',
    claw: '爪',
    dagger: '匕首',
    wand: '法杖',
    'one-hand-sword': '單手劍',
    'two-hand-sword': '雙手劍',
    'one-hand-axe': '單手斧',
    'two-hand-axe': '雙手斧',
    'one-hand-mace': '單手錘',
    'two-hand-mace': '雙手錘',
    sceptre: '權杖',
    spear: '長矛',
    flail: '鏈錘',
    bow: '弓',
    staff: '長杖',
    quarterstaff: '細杖',
    crossbow: '十字弓',
    talisman: '魔符',
    trap: '陷阱',
    'fishing-rod': '魚竿',
    amulet: '項鍊',
    ring: '戒指',
    belt: '腰帶',
    coin: '硬幣',
    quiver: '箭袋',
    jewel: '珠寶',
    ruby: '紅玉',
    emerald: '翠綠碧雲',
    sapphire: '藍玉',
    diamond: '鑽石',
    time_lost_ruby: '時迭紅玉',
    time_lost_emerald: '時迭翠綠碧雲',
    time_lost_sapphire: '時迭藍玉',
    time_lost_diamond: '時迭鑽石',
    flask: '藥劑',
    'life-flask': '生命藥劑',
    'mana-flask': '魔力藥劑',
    charm: '護符',
    'any-flask': '任何藥劑',
    relic: '聖物',
    'urn-relic': '骨灰甕聖物',
    'amphora-relic': '雙耳瓶聖物',
    'vase-relic': '花瓶聖物',
    'seal-relic': '印章聖物',
    'coffer-relic': '寶箱聖物',
    'tapestry-relic': '掛毯聖物',
    'incense-relic': '薰香聖物',
    tablet: '先驅碑牌',
    'breach-tablet': '裂痕碑牌',
    'expedition-tablet': '探險碑牌',
    'delirium-tablet': '譫妄碑牌',
    'ritual-tablet': '祭祀碑牌',
    'irradiated-tablet': '輻照碑牌',
    'overseer-tablet': '總督碑牌',
    'abyss-tablet': '深淵碑牌',
    'temple-tablet': '神廟碑牌',
    waystone: '換界石',
    'waystone-t1': '低階換界石',
    'waystone-t2': '中階換界石',
    'waystone-t3': '高階換界石',
  },
  'zh-CN': {
    'body-armour': '胸甲',
    body_armours_str: '力量胸甲',
    body_armours_dex: '敏捷胸甲',
    body_armours_int: '智慧胸甲',
    body_armours_str_dex: '力敏胸甲',
    body_armours_str_int: '力智胸甲',
    body_armours_dex_int: '敏智胸甲',
    body_armours_str_dex_int: '力敏智胸甲',
    helmet: '头盔',
    helmets_str: '力量头盔',
    helmets_dex: '敏捷头盔',
    helmets_int: '智慧头盔',
    helmets_str_dex: '力敏头盔',
    helmets_str_int: '力智头盔',
    helmets_dex_int: '敏智头盔',
    gloves: '手套',
    gloves_str: '力量手套',
    gloves_dex: '敏捷手套',
    gloves_int: '智慧手套',
    gloves_str_dex: '力敏手套',
    gloves_str_int: '力智手套',
    gloves_dex_int: '敏智手套',
    boots: '鞋子',
    boots_str: '力量鞋子',
    boots_dex: '敏捷鞋子',
    boots_int: '智慧鞋子',
    boots_str_dex: '力敏鞋子',
    boots_str_int: '力智鞋子',
    boots_dex_int: '敏智鞋子',
    shield: '盾牌',
    shields_str: '力量盾',
    shields_str_dex: '力敏盾',
    shields_str_int: '力智盾',
    shields_str_dex_int: '力敏智盾',
    buckler: '轻盾',
    focus: '法器',
    claw: '爪',
    dagger: '匕首',
    wand: '法杖',
    'one-hand-sword': '单手剑',
    'two-hand-sword': '双手剑',
    'one-hand-axe': '单手斧',
    'two-hand-axe': '双手斧',
    'one-hand-mace': '单手锤',
    'two-hand-mace': '双手锤',
    sceptre: '权杖',
    spear: '长矛',
    flail: '连枷',
    bow: '弓',
    staff: '长杖',
    quarterstaff: '节杖',
    crossbow: '十字弓',
    talisman: '魔符',
    trap: '陷阱',
    'fishing-rod': '鱼竿',
    amulet: '项链',
    ring: '戒指',
    belt: '腰带',
    coin: '硬币',
    quiver: '箭袋',
    jewel: '珠宝',
    ruby: '红玉',
    emerald: '翡翠',
    sapphire: '蓝玉',
    diamond: '钻石',
    time_lost_ruby: '时迭红玉',
    time_lost_emerald: '时迭翡翠',
    time_lost_sapphire: '时迭蓝玉',
    time_lost_diamond: '时迭钻石',
    flask: '药剂',
    'life-flask': '生命药剂',
    'mana-flask': '魔力药剂',
    charm: '护符',
    'any-flask': '任何药剂',
    relic: '圣物',
    'urn-relic': '骨灰瓮圣物',
    'amphora-relic': '双耳瓶圣物',
    'vase-relic': '花瓶圣物',
    'seal-relic': '印章圣物',
    'coffer-relic': '宝箱圣物',
    'tapestry-relic': '挂毯圣物',
    'incense-relic': '熏香圣物',
    tablet: '先驱碑牌',
    'breach-tablet': '裂隙碑牌',
    'expedition-tablet': '先祖秘藏碑牌',
    'delirium-tablet': '谵妄碑牌',
    'ritual-tablet': '仪式碑牌',
    'irradiated-tablet': '辐照碑牌',
    'overseer-tablet': '总督碑牌',
    'abyss-tablet': '深渊碑牌',
    'temple-tablet': '神庙碑牌',
    waystone: '引路石',
    'waystone-t1': '低阶引路石',
    'waystone-t2': '中阶引路石',
    'waystone-t3': '高阶引路石',
  },
  en: {
    'body-armour': 'Body Armour',
    body_armours_str: 'STR Body Armour',
    body_armours_dex: 'DEX Body Armour',
    body_armours_int: 'INT Body Armour',
    body_armours_str_dex: 'STR/DEX Body Armour',
    body_armours_str_int: 'STR/INT Body Armour',
    body_armours_dex_int: 'DEX/INT Body Armour',
    body_armours_str_dex_int: 'STR/DEX/INT Body Armour',
    helmet: 'Helmet',
    helmets_str: 'STR Helmet',
    helmets_dex: 'DEX Helmet',
    helmets_int: 'INT Helmet',
    helmets_str_dex: 'STR/DEX Helmet',
    helmets_str_int: 'STR/INT Helmet',
    helmets_dex_int: 'DEX/INT Helmet',
    gloves: 'Gloves',
    gloves_str: 'STR Gloves',
    gloves_dex: 'DEX Gloves',
    gloves_int: 'INT Gloves',
    gloves_str_dex: 'STR/DEX Gloves',
    gloves_str_int: 'STR/INT Gloves',
    gloves_dex_int: 'DEX/INT Gloves',
    boots: 'Boots',
    boots_str: 'STR Boots',
    boots_dex: 'DEX Boots',
    boots_int: 'INT Boots',
    boots_str_dex: 'STR/DEX Boots',
    boots_str_int: 'STR/INT Boots',
    boots_dex_int: 'DEX/INT Boots',
    shield: 'Shield',
    shields_str: 'STR Shield',
    shields_str_dex: 'STR/DEX Shield',
    shields_str_int: 'STR/INT Shield',
    shields_str_dex_int: 'STR/DEX/INT Shield',
    buckler: 'Buckler',
    focus: 'Focus',
    claw: 'Claw',
    dagger: 'Dagger',
    wand: 'Wand',
    'one-hand-sword': 'One-Handed Sword',
    'two-hand-sword': 'Two-Handed Sword',
    'one-hand-axe': 'One-Handed Axe',
    'two-hand-axe': 'Two-Handed Axe',
    'one-hand-mace': 'One-Handed Mace',
    'two-hand-mace': 'Two-Handed Mace',
    sceptre: 'Sceptre',
    spear: 'Spear',
    flail: 'Flail',
    bow: 'Bow',
    staff: 'Staff',
    quarterstaff: 'Quarterstaff',
    crossbow: 'Crossbow',
    talisman: 'Talisman',
    trap: 'Trap',
    'fishing-rod': 'Fishing Rod',
    amulet: 'Amulet',
    ring: 'Ring',
    belt: 'Belt',
    coin: 'Coin',
    quiver: 'Quiver',
    jewel: 'Jewel',
    ruby: 'Ruby',
    emerald: 'Emerald',
    sapphire: 'Sapphire',
    diamond: 'Diamond',
    time_lost_ruby: 'Time-Lost Ruby',
    time_lost_emerald: 'Time-Lost Emerald',
    time_lost_sapphire: 'Time-Lost Sapphire',
    time_lost_diamond: 'Time-Lost Diamond',
    flask: 'Flask',
    'life-flask': 'Life Flask',
    'mana-flask': 'Mana Flask',
    charm: 'Charm',
    'any-flask': 'Any Flask',
    relic: 'Relic',
    'urn-relic': 'Urn Relic',
    'amphora-relic': 'Amphora Relic',
    'vase-relic': 'Vase Relic',
    'seal-relic': 'Seal Relic',
    'coffer-relic': 'Coffer Relic',
    'tapestry-relic': 'Tapestry Relic',
    'incense-relic': 'Incense Relic',
    tablet: 'Precursor Tablet',
    'breach-tablet': 'Breach Tablet',
    'expedition-tablet': 'Expedition Tablet',
    'delirium-tablet': 'Delirium Tablet',
    'ritual-tablet': 'Ritual Tablet',
    'irradiated-tablet': 'Irradiated Tablet',
    'overseer-tablet': 'Overseer Tablet',
    'abyss-tablet': 'Abyss Tablet',
    'temple-tablet': 'Temple Tablet',
    waystone: 'Waystone',
    'waystone-t1': 'Low Tier Waystone',
    'waystone-t2': 'Mid Tier Waystone',
    'waystone-t3': 'Top Tier Waystone',
  },
};

export const typeNamesPoe2: Record<string, string> =
  createActiveUiLocaleProxy(TYPE_NAMES_POE2_BY_LOCALE);

const POE2_ONE_HAND_WEAPON_KEYS = [
  'claw',
  'dagger',
  'wand',
  'one-hand-sword',
  'one-hand-axe',
  'one-hand-mace',
  'sceptre',
  'spear',
  'flail',
];

const POE2_TWO_HAND_WEAPON_KEYS = [
  'two-hand-sword',
  'two-hand-axe',
  'two-hand-mace',
  'bow',
  'crossbow',
  'staff',
  'quarterstaff',
  'talisman',
  'trap',
  'fishing-rod',
];

const POE2_ARMOUR_KEYS = [
  'body-armour',
  'body_armours_str',
  'body_armours_dex',
  'body_armours_int',
  'body_armours_str_dex',
  'body_armours_str_int',
  'body_armours_dex_int',
  'body_armours_str_dex_int',
  'helmet',
  'helmets_str',
  'helmets_dex',
  'helmets_int',
  'helmets_str_dex',
  'helmets_str_int',
  'helmets_dex_int',
  'gloves',
  'gloves_str',
  'gloves_dex',
  'gloves_int',
  'gloves_str_dex',
  'gloves_str_int',
  'gloves_dex_int',
  'boots',
  'boots_str',
  'boots_dex',
  'boots_int',
  'boots_str_dex',
  'boots_str_int',
  'boots_dex_int',
];

const POE2_OFFHAND_KEYS = [
  'shield',
  'shields_str',
  'shields_str_dex',
  'shields_str_int',
  'shields_str_dex_int',
  'buckler',
  'focus',
  'quiver',
];

const POE2_ACCESSORY_KEYS = ['amulet', 'ring', 'belt', 'coin'];

const POE2_JEWEL_KEYS = [
  'jewel',
  'ruby',
  'emerald',
  'sapphire',
  'diamond',
  'time_lost_ruby',
  'time_lost_emerald',
  'time_lost_sapphire',
  'time_lost_diamond',
];

const POE2_FLASK_KEYS = ['flask', 'life-flask', 'mana-flask', 'charm'];

const POE2_WAYSTONE_KEYS = ['waystone', 'waystone-t1', 'waystone-t2', 'waystone-t3'];

const POE2_TABLET_KEYS = [
  'tablet',
  'breach-tablet',
  'expedition-tablet',
  'delirium-tablet',
  'ritual-tablet',
  'irradiated-tablet',
  'overseer-tablet',
  'abyss-tablet',
  'temple-tablet',
];

// 依遊戲實際尺寸排列：小型（2 格）→ 中型（3 格）→ 大型（4 格）
const POE2_RELIC_KEYS = [
  'relic',
  'urn-relic',
  'seal-relic',
  'amphora-relic',
  'tapestry-relic',
  'vase-relic',
  'coffer-relic',
  'incense-relic',
];

const POE2_GROUPS_BY_LOCALE: Readonly<Record<SupportedUiLocale, CategoryGroup[]>> = {
  'zh-TW': [
    { groupLabel: '單手武器', keys: POE2_ONE_HAND_WEAPON_KEYS },
    { groupLabel: '雙手武器', keys: POE2_TWO_HAND_WEAPON_KEYS },
    { groupLabel: '防具', keys: POE2_ARMOUR_KEYS },
    { groupLabel: '副手', keys: POE2_OFFHAND_KEYS },
    { groupLabel: '飾品', keys: POE2_ACCESSORY_KEYS },
    { groupLabel: '珠寶', keys: POE2_JEWEL_KEYS },
    { groupLabel: '藥劑與護符', keys: POE2_FLASK_KEYS },
    { groupLabel: '換界石', keys: POE2_WAYSTONE_KEYS },
    { groupLabel: '先驅碑牌', keys: POE2_TABLET_KEYS },
    { groupLabel: '聖物', keys: POE2_RELIC_KEYS },
  ],
  'zh-CN': [
    { groupLabel: '单手武器', keys: POE2_ONE_HAND_WEAPON_KEYS },
    { groupLabel: '双手武器', keys: POE2_TWO_HAND_WEAPON_KEYS },
    { groupLabel: '防具', keys: POE2_ARMOUR_KEYS },
    { groupLabel: '副手', keys: POE2_OFFHAND_KEYS },
    { groupLabel: '饰品', keys: POE2_ACCESSORY_KEYS },
    { groupLabel: '珠宝', keys: POE2_JEWEL_KEYS },
    { groupLabel: '药剂与护符', keys: POE2_FLASK_KEYS },
    { groupLabel: '引路石', keys: POE2_WAYSTONE_KEYS },
    { groupLabel: '先驱碑牌', keys: POE2_TABLET_KEYS },
    { groupLabel: '圣物', keys: POE2_RELIC_KEYS },
  ],
  en: [
    { groupLabel: 'One-Handed Weapons', keys: POE2_ONE_HAND_WEAPON_KEYS },
    { groupLabel: 'Two-Handed Weapons', keys: POE2_TWO_HAND_WEAPON_KEYS },
    { groupLabel: 'Armour', keys: POE2_ARMOUR_KEYS },
    { groupLabel: 'Off-hand', keys: POE2_OFFHAND_KEYS },
    { groupLabel: 'Accessories', keys: POE2_ACCESSORY_KEYS },
    { groupLabel: 'Jewels', keys: POE2_JEWEL_KEYS },
    { groupLabel: 'Flasks & Charms', keys: POE2_FLASK_KEYS },
    { groupLabel: 'Waystones', keys: POE2_WAYSTONE_KEYS },
    { groupLabel: 'Precursor Tablets', keys: POE2_TABLET_KEYS },
    { groupLabel: 'Relics', keys: POE2_RELIC_KEYS },
  ],
};

export const poe2Groups: CategoryGroup[] = createActiveUiLocaleProxy(POE2_GROUPS_BY_LOCALE);

function buildPoe2RowConfigs(locale: SupportedUiLocale): TypeRowConfig[] {
  const isEn = locale === 'en';
  const isCn = locale === 'zh-CN';
  const s = isEn ? 'STR' : '力';
  const d = isEn ? 'DEX' : '敏';
  const i = isEn ? 'INT' : '智';
  const sd = isEn ? 'S/D' : '力敏';
  const si = isEn ? 'S/I' : '力智';
  const di = isEn ? 'D/I' : '敏智';
  const sdi = isEn ? 'S/D/I' : '力敏智';
  const armourSubKeys = (prefix: string, includeAll = false): Record<string, string> => ({
    [`${prefix}_str`]: s,
    [`${prefix}_dex`]: d,
    [`${prefix}_int`]: i,
    [`${prefix}_str_dex`]: sd,
    [`${prefix}_str_int`]: si,
    [`${prefix}_dex_int`]: di,
    ...(includeAll ? { [`${prefix}_str_dex_int`]: sdi } : {}),
  });

  return [
    { mainKey: 'body-armour', subKeys: armourSubKeys('body_armours', true) },
    { mainKey: 'helmet', subKeys: armourSubKeys('helmets') },
    { mainKey: 'gloves', subKeys: armourSubKeys('gloves') },
    { mainKey: 'boots', subKeys: armourSubKeys('boots') },
    {
      mainKey: 'shield',
      subKeys: {
        shields_str: s,
        shields_str_dex: sd,
        shields_str_int: si,
        shields_str_dex_int: sdi,
      },
    },
    {
      mainKey: 'flask',
      subKeys: isEn
        ? { 'life-flask': 'Life', 'mana-flask': 'Mana' }
        : { 'life-flask': '生命', 'mana-flask': '魔力' },
    },
    {
      mainKey: 'any-flask',
      subKeys: isEn
        ? { 'life-flask': 'Life', 'mana-flask': 'Mana', charm: 'Charm' }
        : isCn
          ? { 'life-flask': '生命', 'mana-flask': '魔力', charm: '护符' }
          : { 'life-flask': '生命', 'mana-flask': '魔力', charm: '護符' },
    },
    {
      mainKey: 'jewel',
      subKeys: isEn
        ? {
            ruby: 'Ruby',
            emerald: 'Emerald',
            sapphire: 'Sapphire',
            diamond: 'Diamond',
            time_lost_ruby: 'TL Ruby',
            time_lost_emerald: 'TL Emerald',
            time_lost_sapphire: 'TL Sapphire',
            time_lost_diamond: 'TL Diamond',
          }
        : isCn
          ? {
              ruby: '红玉',
              emerald: '翡翠',
              sapphire: '蓝玉',
              diamond: '钻石',
              time_lost_ruby: '时迭红玉',
              time_lost_emerald: '时迭翡翠',
              time_lost_sapphire: '时迭蓝玉',
              time_lost_diamond: '时迭钻石',
            }
          : {
              ruby: '紅玉',
              emerald: '翠綠碧雲',
              sapphire: '藍玉',
              diamond: '鑽石',
              time_lost_ruby: '時迭紅玉',
              time_lost_emerald: '時迭翠綠碧雲',
              time_lost_sapphire: '時迭藍玉',
              time_lost_diamond: '時迭鑽石',
            },
    },
    {
      mainKey: 'waystone',
      subKeys: isEn
        ? { 'waystone-t1': 'Low', 'waystone-t2': 'Mid', 'waystone-t3': 'Top' }
        : isCn
          ? { 'waystone-t1': '低阶', 'waystone-t2': '中阶', 'waystone-t3': '高阶' }
          : { 'waystone-t1': '低階', 'waystone-t2': '中階', 'waystone-t3': '高階' },
    },
    {
      mainKey: 'tablet',
      subKeys: isEn
        ? {
            'breach-tablet': 'Breach',
            'expedition-tablet': 'Expedition',
            'delirium-tablet': 'Delirium',
            'ritual-tablet': 'Ritual',
            'irradiated-tablet': 'Irradiated',
            'overseer-tablet': 'Overseer',
            'abyss-tablet': 'Abyss',
            'temple-tablet': 'Temple',
          }
        : isCn
          ? {
              'breach-tablet': '裂隙',
              'expedition-tablet': '先祖秘藏',
              'delirium-tablet': '谵妄',
              'ritual-tablet': '仪式',
              'irradiated-tablet': '辐照',
              'overseer-tablet': '总督',
              'abyss-tablet': '深渊',
              'temple-tablet': '神庙',
            }
          : {
              'breach-tablet': '裂痕',
              'expedition-tablet': '探險',
              'delirium-tablet': '譫妄',
              'ritual-tablet': '祭祀',
              'irradiated-tablet': '輻照',
              'overseer-tablet': '總督',
              'abyss-tablet': '深淵',
              'temple-tablet': '神廟',
            },
    },
    {
      mainKey: 'relic',
      subKeys: isEn
        ? {
            'urn-relic': 'Urn',
            'seal-relic': 'Seal',
            'amphora-relic': 'Amphora',
            'tapestry-relic': 'Tapestry',
            'vase-relic': 'Vase',
            'coffer-relic': 'Coffer',
            'incense-relic': 'Incense',
          }
        : isCn
          ? {
              'urn-relic': '骨灰瓮',
              'seal-relic': '印章',
              'amphora-relic': '双耳瓶',
              'tapestry-relic': '挂毯',
              'vase-relic': '花瓶',
              'coffer-relic': '宝箱',
              'incense-relic': '熏香',
            }
          : {
              'urn-relic': '骨灰甕',
              'seal-relic': '印章',
              'amphora-relic': '雙耳瓶',
              'tapestry-relic': '掛毯',
              'vase-relic': '花瓶',
              'coffer-relic': '寶箱',
              'incense-relic': '薰香',
            },
    },
  ];
}

const TYPE_ROW_CONFIGS_POE2_BY_LOCALE: Readonly<Record<SupportedUiLocale, TypeRowConfig[]>> = {
  'zh-TW': buildPoe2RowConfigs('zh-TW'),
  'zh-CN': buildPoe2RowConfigs('zh-CN'),
  en: buildPoe2RowConfigs('en'),
};

export const typeRowConfigsPoe2: TypeRowConfig[] = createActiveUiLocaleProxy(
  TYPE_ROW_CONFIGS_POE2_BY_LOCALE,
);

export const officialCategoryMapPoe2: Record<string, string> = {
  // === 武器 ===
  'weapon.claw': 'claw',
  'weapon.dagger': 'dagger',
  'weapon.wand': 'wand',
  'weapon.onesword': 'one-hand-sword',
  'weapon.oneaxe': 'one-hand-axe',
  'weapon.onemace': 'one-hand-mace',
  'weapon.sceptre': 'sceptre',
  'weapon.spear': 'spear',
  'weapon.flail': 'flail',
  'weapon.bow': 'bow',
  'weapon.staff': 'staff',
  'weapon.warstaff': 'quarterstaff',
  'weapon.quarterstaff': 'quarterstaff',
  'weapon.twosword': 'two-hand-sword',
  'weapon.twoaxe': 'two-hand-axe',
  'weapon.twomace': 'two-hand-mace',
  'weapon.crossbow': 'crossbow',
  'weapon.talisman': 'talisman',
  'weapon.trap': 'trap',
  'weapon.rod': 'fishing-rod',

  // === 護甲 ===
  'armour.chest': 'body-armour',
  'armour.helmet': 'helmet',
  'armour.gloves': 'gloves',
  'armour.boots': 'boots',
  'armour.shield': 'shield',
  'armour.towershield': 'shields_str',
  'armour.targe': 'shields_str_dex',
  'armour.crestshield': 'shields_str_int',
  'armour.buckler': 'buckler',
  'armour.focus': 'focus',
  'armour.quiver': 'quiver',

  // === 飾品 ===
  'accessory.amulet': 'amulet',
  'accessory.ring': 'ring',
  'accessory.belt': 'belt',

  // === 珠寶 ===
  jewel: 'jewel',

  // === 藥劑 ===
  flask: 'any-flask',
  'flask.life': 'life-flask',
  'flask.mana': 'mana-flask',
  'flask.charm': 'charm',

  // === 終局 ===
  'map.waystone': 'waystone',
  'map.tablet': 'tablet',

  // === 聖物 ===
  'sanctum.relic': 'relic',
  sanctum: 'relic',
};

// 碑牌子類的關鍵字就是 typeMapPoe2 的 sub 標籤（比對時不分大小寫）
const POE2_TABLET_SUBCATEGORIES = Object.entries(typeMapPoe2).flatMap(([key, info]) =>
  info.cat === POE2_TABLET_CAT && info.sub ? [[key, info.sub] as const] : [],
);

export function resolveTabletSubcategoryPoe2(rawText: string): string | null {
  return matchKeywordSubcategory(rawText, POE2_TABLET_SUBCATEGORIES);
}
