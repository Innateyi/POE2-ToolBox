'use strict';
/**
 * POE2 补丁工具箱 —— PoE Overlay II 市场与类似装备实时汉化模块
 * - 零外部依赖，运行于 PoE Overlay II 的 plugin-host.cjs UtilityProcess 中
 * - 拦截 HttpProxy 响应：
 *     1) /api/trade2/fetch 与 /api/trade2/history：汉化装备卡片（名称/底材/属性/需求/全部词缀）
 *     2) /trade2/en/stats.json：汉化市场左侧词缀筛选下拉框
 *     3) /trade2/en/items.json：汉化市场左侧物品筛选显示（保留英文 type/name，保证搜索与对比列表零冲突）
 *     4) /trade2/en/static.json：汉化静态通货/碎片标签
 * - 拦截 HttpProxy 请求：
 *     5) POST /api/trade2/search：若 query.name / query.type 含中文，兜底反向映射回英文
 * - 全程 fail-open：任何异常静默返回原始数据，绝不影响正常查价与交易。
 */

const fs = require('node:fs');
const path = require('node:path');

const DICT_PATH = path.join(__dirname, 'poe_overlay_zh_dict.json');

const MOD_BUCKETS = [
    ['implicitMods', 'implicit'],
    ['explicitMods', 'explicit'],
    ['fracturedMods', 'fractured'],
    ['desecratedMods', 'desecrated'],
    ['enchantMods', 'enchant'],
    ['runeMods', 'rune'],
    ['craftedMods', 'crafted'],
    ['mutatedMods', 'mutated'],
    ['utilityMods', 'utility'],
    ['veiledMods', 'veiled'],
    ['skillMods', 'skill'],
    ['pseudoMods', 'pseudo'],
    ['scourgeMods', 'scourge'],
    ['crucibleMods', 'crucible'],
    ['vestigialMods', 'vestigial'],
    ['imbuedMods', 'imbued'],
    ['bondedMods', 'bonded'],
    ['ultimatumMods', 'ultimatum'],
    ['rareonlyMods', 'explicit'],
];

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const NUM_RE = /(?<![A-Za-z0-9_])([+-]?\d+(?:\.\d+)?)(?![A-Za-z0-9_])/g;
const INVERTED_HINT_RE = /\b(reduced|less|fewer|slower|shorter|decreased|lower)\b|(?<![A-Za-z0-9_])-\d/i;

let _dict = null;
let _dictFailed = false;
let _reverseCache = null;
let _lowerMaps = null;

function loadDict() {
    if (_dict) return _dict;
    if (_dictFailed) return null;
    try {
        const raw = fs.readFileSync(DICT_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
            _dictFailed = true;
            return null;
        }
        _dict = parsed;
        return _dict;
    } catch (_) {
        _dictFailed = true;
        return null;
    }
}

function getLowerMaps(dict) {
    if (_lowerMaps) return _lowerMaps;
    const makeLower = (obj) => {
        const m = new Map();
        if (obj && typeof obj === 'object') {
            for (const [k, v] of Object.entries(obj)) {
                if (k && v) m.set(k.toLowerCase(), v);
            }
        }
        return m;
    };
    _lowerMaps = {
        baseItems: makeLower(dict.base_items),
        uniques: makeLower(dict.uniques),
        skills: makeLower(dict.skills),
        passives: makeLower(dict.passives),
        properties: makeLower(dict.properties),
        propertyTemplates: makeLower(dict.property_templates),
        requirements: makeLower(dict.requirements),
        itemClasses: makeLower(dict.item_classes),
        propValues: makeLower(dict.prop_values),
    };
    return _lowerMaps;
}

function getReverseMaps(dict) {
    if (_reverseCache) return _reverseCache;
    const zhToEnType = new Map();
    const zhToEnName = new Map();
    if (dict.base_items) {
        for (const [en, zh] of Object.entries(dict.base_items)) {
            if (zh && !zhToEnType.has(zh)) zhToEnType.set(zh, en);
        }
    }
    if (dict.uniques) {
        for (const [en, zh] of Object.entries(dict.uniques)) {
            if (zh && !zhToEnName.has(zh)) zhToEnName.set(zh, en);
        }
    }
    _reverseCache = { zhToEnType, zhToEnName };
    return _reverseCache;
}

function stripPoe2Markup(text) {
    if (typeof text !== 'string' || text.indexOf('[') === -1) return text;
    let cur = text;
    let prev = null;
    let guard = 0;
    while (prev !== cur && cur.indexOf('[') !== -1 && guard < 8) {
        prev = cur;
        cur = cur.replace(/\[[^\[\]|]+\|([^\[\]]+)\]/g, '$1');
        cur = cur.replace(/\[([^\[\]|]+)\]/g, '$1');
        guard += 1;
    }
    return cur;
}

function normalizePattern(text, keepPlus) {
    const clean = stripPoe2Markup(text || '').trim().replace(/\r\n?/g, '\n');
    if (!clean) return '';
    let s;
    if (keepPlus) {
        s = clean.replace(NUM_RE, (m) => (m.startsWith('+') ? '+#' : '#'));
    } else {
        s = clean.replace(NUM_RE, '#').replace(/\+#/g, '#');
    }
    return s
        .split('\n')
        .map((ln) => ln.replace(/\s+/g, ' ').trim())
        .join('\n')
        .toLowerCase();
}

function extractNumbers(text) {
    const clean = stripPoe2Markup(text || '');
    const nums = [];
    NUM_RE.lastIndex = 0;
    let m;
    while ((m = NUM_RE.exec(clean)) !== null) {
        nums.push(m[1]);
    }
    return nums;
}

function fillPlaceholders(zhTemplate, rawNumbers) {
    if (!zhTemplate || !zhTemplate.includes('#')) return zhTemplate;
    let idx = 0;
    return zhTemplate.replace(/([+-])?#/g, (match, tplSign) => {
        if (idx >= rawNumbers.length) return match;
        let val = rawNumbers[idx++];
        if (tplSign === '+') {
            if (val.startsWith('+') || val.startsWith('-')) return val;
            return '+' + val;
        }
        if (tplSign === '-') {
            if (val.startsWith('-')) return val;
            return '-' + val.replace(/^\+/, '');
        }
        return val;
    });
}

function countPlaceholders(tpl) {
    if (!tpl) return 0;
    const m = tpl.match(/#/g);
    return m ? m.length : 0;
}

function lookupEntityName(dict, lower, enText) {
    if (!enText || typeof enText !== 'string') return null;
    const trimmed = stripPoe2Markup(enText).trim();
    if (!trimmed) return null;
    if (dict.base_items && dict.base_items[trimmed]) return dict.base_items[trimmed];
    if (dict.uniques && dict.uniques[trimmed]) return dict.uniques[trimmed];
    if (dict.skills && dict.skills[trimmed]) return dict.skills[trimmed];
    if (dict.passives && dict.passives[trimmed]) return dict.passives[trimmed];
    const lo = trimmed.toLowerCase();
    return (
        lower.baseItems.get(lo) ||
        lower.uniques.get(lo) ||
        lower.skills.get(lo) ||
        lower.passives.get(lo) ||
        null
    );
}

function translateTypeLine(dict, lower, typeLine, baseType, isMagic) {
    if (typeof typeLine !== 'string' || !typeLine.trim() || CJK_RE.test(typeLine)) {
        return typeLine;
    }
    const raw = stripPoe2Markup(typeLine).trim();

    // 1. 精确命中（底材/技能/暗金）
    const direct = lookupEntityName(dict, lower, raw);
    if (direct) return direct;

    // 2. 魔法物品（蓝装）：直接展示干净的中文底材（保留“精良的 ”前缀），与左侧卡片风格一致且无英文前后缀残留
    if (isMagic && typeof baseType === 'string' && baseType.trim()) {
        const isSup = raw.startsWith('Superior ');
        const zhBase = translateTypeLine(dict, lower, baseType, baseType, false);
        if (zhBase && CJK_RE.test(zhBase)) {
            return isSup ? '精良的 ' + zhBase : zhBase;
        }
    }

    // 3. 处理常见品质/版本前缀（Superior / Runemastered / Enriched / Advanced / Expert / Exceptional）
    const prefixRules = [
        ['Superior ', '精良的 '],
        ['Runemastered ', '符文师匠'],
        ['Enriched ', '浓郁'],
        ['Advanced ', '进阶'],
        ['Expert ', '专家'],
        ['Exceptional ', '卓越'],
    ];
    for (const [enPre, zhPre] of prefixRules) {
        if (raw.startsWith(enPre)) {
            const inner = translateTypeLine(dict, lower, raw.slice(enPre.length), baseType, false);
            if (inner && CJK_RE.test(inner)) return zhPre + inner;
        }
    }

    // 4. 处理 "Waystone (Tier N)" / "Uncut Skill Gem (Level N)" 等括号尾缀
    const parenMatch = /^(.+?)\s*\((Tier|Level)\s+(\d+)\)$/i.exec(raw);
    if (parenMatch) {
        const head = translateTypeLine(dict, lower, parenMatch[1], baseType, false);
        if (head && CJK_RE.test(head)) {
            const unit = parenMatch[2].toLowerCase() === 'tier' ? '阶' : '级';
            return `${head}（${parenMatch[3]} ${unit}）`;
        }
    }

    // 5. 其他含 baseType 的兜底替换
    if (typeof baseType === 'string' && baseType.trim() && raw !== baseType.trim()) {
        const zhBase = lookupEntityName(dict, lower, baseType);
        if (zhBase) {
            const idx = raw.indexOf(baseType.trim());
            if (idx !== -1) {
                return raw.slice(0, idx) + zhBase + raw.slice(idx + baseType.trim().length);
            }
        }
    }

    return typeLine;
}

function translateSpecialMod(dict, lower, cleanLine) {
    // Allocates <Passive>
    let m = /^Allocates\s+(.+?)(?:\s*\(([^)]+)\))?$/i.exec(cleanLine);
    if (m) {
        const zhPassive =
            (dict.passives && dict.passives[m[1].trim()]) ||
            lower.passives.get(m[1].trim().toLowerCase());
        if (zhPassive) {
            return m[2] ? `配置 ${zhPassive}（${m[2]}）` : `配置 ${zhPassive}`;
        }
    }

    // Grants Skill: Level <N> <Skill> / Grants Skill: <Skill>
    m = /^Grants Skill:\s*(?:Level\s+(\d+)\s+)?(.+)$/i.exec(cleanLine);
    if (m) {
        const skillName = m[2].trim();
        const zhSkill =
            (dict.skills && dict.skills[skillName]) ||
            lower.skills.get(skillName.toLowerCase()) ||
            lookupEntityName(dict, lower, skillName);
        if (zhSkill) {
            return m[1] ? `授予技能：${m[1]} 级 ${zhSkill}` : `授予技能：${zhSkill}`;
        }
    }

    // Only affects Passives in <Size> Ring / Radius
    m = /^Passive Skills in Radius of (.+) can be Allocated without being connected to your tree$/i.exec(cleanLine);
    if (m) {
        const zhP = lookupEntityName(dict, lower, m[1].trim());
        if (zhP) return `无需连接天赋树即可配置 ${zhP} 范围内的天赋`;
    }

    // Adds # to Level of all <Tag> Skills (fallback if not in patterns)
    return null;
}

function translateSingleLine(dict, lower, line, hashId) {
    if (typeof line !== 'string' || !line.trim() || CJK_RE.test(line)) {
        return line;
    }
    const clean = stripPoe2Markup(line).trim();
    if (!clean) return line;

    // 1. 精确无数字词缀命中
    const loClean = clean.replace(/\s+/g, ' ').toLowerCase();
    if (dict.en_exact_mods && dict.en_exact_mods[loClean]) {
        return dict.en_exact_mods[loClean];
    }

    // 2. 特殊选项型词缀（Allocates / Grants Skill 等）
    const special = translateSpecialMod(dict, lower, clean);
    if (special) return special;

    const nums = extractNumbers(clean);
    const patterns = dict.en_stat_patterns || {};

    // 3. 精确英文骨架匹配（先保留 + 号，再无符号回退），天然区分 increased / reduced 与单复数
    if (nums.length > 0) {
        const kPlus = normalizePattern(clean, true);
        let zhTpl = patterns[kPlus];
        if (!zhTpl) {
            const kPlain = normalizePattern(clean, false);
            zhTpl = patterns[kPlain];
        }
        if (zhTpl) {
            const phCount = countPlaceholders(zhTpl);
            if (phCount === 0 || phCount === nums.length) {
                return fillPlaceholders(zhTpl, nums);
            }
        }
    }

    // 4. 基于 extended.hashes 的 stat_id 精确回退
    if (typeof hashId === 'string' && hashId) {
        const shash = hashId.includes('.') ? hashId.slice(hashId.indexOf('.') + 1) : hashId;
        let zhTpl = null;
        if (INVERTED_HINT_RE.test(clean) && dict.stat_inverted_by_hash && dict.stat_inverted_by_hash[shash]) {
            zhTpl = dict.stat_inverted_by_hash[shash];
        }
        if (!zhTpl && dict.stat_by_id && dict.stat_by_id[hashId]) {
            zhTpl = dict.stat_by_id[hashId];
        }
        if (!zhTpl && dict.stat_by_hash && dict.stat_by_hash[shash]) {
            zhTpl = dict.stat_by_hash[shash];
        }
        if (zhTpl) {
            const phCount = countPlaceholders(zhTpl);
            if (phCount === 0 && nums.length === 0) {
                return zhTpl;
            }
            if (phCount > 0 && phCount === nums.length) {
                return fillPlaceholders(zhTpl, nums);
            }
            // 处理范围型词缀（如 "Adds 10 to 20 Fire Damage" 对应 1 个 # 或 2 个 #）
            if (phCount === 1 && nums.length === 2 && /\b\d+(?:\.\d+)?\s*(?:to|-)\s*\d+(?:\.\d+)?\b/i.test(clean)) {
                return fillPlaceholders(zhTpl, [`${nums[0]}-${nums[1]}`]);
            }
        }
    }

    // 5. 多行词缀逐行回退翻译
    if (clean.includes('\n')) {
        const parts = clean.split('\n');
        let changed = false;
        const translated = parts.map((part) => {
            const out = translateSingleLine(dict, lower, part, null);
            if (out !== part) changed = true;
            return out;
        });
        if (changed) return translated.join('\n');
    }

    return line;
}

function translatePropertyEntry(dict, lower, prop, kind) {
    if (!prop || typeof prop !== 'object') return prop;
    let name = prop.name;
    let values = prop.values;
    let changed = false;

    if (typeof name === 'string' && name.trim() && !CJK_RE.test(name)) {
        const cleanName = stripPoe2Markup(name).trim();
        const lo = cleanName.toLowerCase();
        let zhName = null;

        if (kind === 'requirement') {
            zhName = (dict.requirements && dict.requirements[cleanName]) || lower.requirements.get(lo);
        }

        // displayMode === 3 (Inject) 优先匹配带 {0} 模板
        if (!zhName && prop.displayMode === 3) {
            zhName =
                (dict.property_templates && dict.property_templates[cleanName]) ||
                lower.propertyTemplates.get(lo);
        }

        if (!zhName) {
            zhName =
                (dict.properties && dict.properties[cleanName]) ||
                lower.properties.get(lo) ||
                (dict.item_classes && dict.item_classes[cleanName]) ||
                lower.itemClasses.get(lo) ||
                (dict.property_templates && dict.property_templates[cleanName]) ||
                lower.propertyTemplates.get(lo);
        }

        if (!zhName && (kind === 'socketable' || kind === 'notable' || kind === 'additional')) {
            zhName = lookupEntityName(dict, lower, cleanName);
        }

        // 处理形如 "Level 18 Lightning Bolt" / "Grants Skill: Level 18 Lightning Bolt"
        if (!zhName) {
            const grantM = /^Grants Skill:\s*(?:Level\s+(\d+)\s+)?(.+)$/i.exec(cleanName);
            if (grantM) {
                const zhSkill = lookupEntityName(dict, lower, grantM[2].trim());
                if (zhSkill) {
                    zhName = grantM[1] ? `授予技能：${grantM[1]} 级 ${zhSkill}` : `授予技能：${zhSkill}`;
                }
            } else {
                const lvlM = /^Level\s+(\d+)\s+(.+)$/i.exec(cleanName);
                if (lvlM) {
                    const zhSkill = lookupEntityName(dict, lower, lvlM[2].trim());
                    if (zhSkill) zhName = `${lvlM[1]} 级 ${zhSkill}`;
                }
            }
        }

        // 处理 "Armour, Evasion" 逗号分隔或模板回退
        if (!zhName && cleanName.includes(', ')) {
            const segs = cleanName.split(', ');
            let segChanged = false;
            const trSegs = segs.map((s) => {
                const hit =
                    lower.propValues.get(s.toLowerCase()) ||
                    lower.itemClasses.get(s.toLowerCase()) ||
                    lower.properties.get(s.toLowerCase());
                if (hit) {
                    segChanged = true;
                    return hit;
                }
                return s;
            });
            if (segChanged) zhName = trSegs.join('，');
        }

        // 最后尝试通用词缀翻译（某些 property 如 "Monster Pack Size" 或宝石说明）
        if (!zhName && kind !== 'requirement') {
            const modTry = translateSingleLine(dict, lower, cleanName, null);
            if (modTry !== cleanName) zhName = modTry;
        }

        if (zhName && zhName !== name) {
            name = zhName;
            changed = true;
        }
    }

    // 仅对安全文本型 values 做翻译（不破坏纯数值/伤害范围/百分比，避免影响排序与数值解析）
    if (Array.isArray(values) && values.length > 0 && kind !== 'requirement') {
        let valsChanged = false;
        const nextValues = values.map((pair) => {
            if (!Array.isArray(pair) || typeof pair[0] !== 'string') return pair;
            const rawVal = pair[0];
            if (!rawVal.trim() || CJK_RE.test(rawVal)) return pair;
            // 纯数字/范围/符号值绝对不动
            if (/^[+\-]?\d+(?:\.\d+)?(?:\s*[-–/]\s*[+\-]?\d+(?:\.\d+)?)?%?$/.test(rawVal.trim())) {
                return pair;
            }
            const cleanVal = stripPoe2Markup(rawVal).trim();
            let zhVal = null;

            if (kind === 'grantedSkill') {
                const lvlM = /^Level\s+(\d+)\s+(.+)$/i.exec(cleanVal);
                if (lvlM) {
                    const zhSkill = lookupEntityName(dict, lower, lvlM[2].trim());
                    if (zhSkill) zhVal = `${lvlM[1]} 级 ${zhSkill}`;
                } else {
                    zhVal = lookupEntityName(dict, lower, cleanVal);
                }
            } else if (kind === 'notable' || kind === 'socketable') {
                zhVal = lookupEntityName(dict, lower, cleanVal) || translateSingleLine(dict, lower, cleanVal, null);
                if (zhVal === cleanVal) zhVal = null;
            } else {
                // 仅翻译已知的枚举/标签词（如 Radius: Large、Gem Tags: Attack, Bow, Projectile）
                zhVal = lower.propValues.get(cleanVal.toLowerCase()) || null;
                if (!zhVal && cleanVal.includes(', ')) {
                    const segs = cleanVal.split(', ');
                    let hitAny = false;
                    const mapped = segs.map((s) => {
                        const h = lower.propValues.get(s.trim().toLowerCase());
                        if (h) {
                            hitAny = true;
                            return h;
                        }
                        return s;
                    });
                    if (hitAny) zhVal = mapped.join('，');
                }
                // 处理 "1.60 Metres" / "3.00 sec" 单位
                if (!zhVal) {
                    const unitM = /^([+\-]?\d+(?:\.\d+)?)\s+(Metres?|seconds?|sec)$/i.exec(cleanVal);
                    if (unitM) {
                        const zhUnit = lower.propValues.get(unitM[2].toLowerCase());
                        if (zhUnit) zhVal = `${unitM[1]} ${zhUnit}`;
                    }
                }
            }

            if (zhVal && zhVal !== rawVal) {
                valsChanged = true;
                return [zhVal, ...pair.slice(1)];
            }
            return pair;
        });
        if (valsChanged) {
            values = nextValues;
            changed = true;
        }
    }

    return changed ? { ...prop, name, values } : prop;
}

function normalizeModHash(rawHash, bucket) {
    if (typeof rawHash === 'string' && rawHash) {
        return rawHash.replace('stat.', '');
    }
    if (typeof rawHash === 'number' && Number.isFinite(rawHash)) {
        return `${bucket}.stat_${rawHash}`;
    }
    return null;
}

function translateItem(dict, lower, item) {
    if (!item || typeof item !== 'object') return item;

    const isMagic = item.frameType === 1 || item.rarity === 'Magic';
    const isRare = item.frameType === 2 || item.rarity === 'Rare';
    const isUnique = item.frameType === 3 || item.rarity === 'Unique' || item.frameType === 9;

    // 1. 暗金/非黄装名称（黄装随机风味名保留原文，仅汉化底材）
    if (typeof item.name === 'string' && item.name.trim() && !isRare && !CJK_RE.test(item.name)) {
        const cleanName = stripPoe2Markup(item.name).trim();
        const zhName = isUnique
            ? (dict.uniques && dict.uniques[cleanName]) ||
              lower.uniques.get(cleanName.toLowerCase()) ||
              lookupEntityName(dict, lower, cleanName)
            : lookupEntityName(dict, lower, cleanName);
        if (zhName) item.name = zhName;
    }

    // 2. 底材 / 类型行（baseType 与 typeLine）
    const origBaseType = typeof item.baseType === 'string' ? item.baseType : '';
    if (typeof item.typeLine === 'string' && item.typeLine.trim()) {
        item.typeLine = translateTypeLine(dict, lower, item.typeLine, origBaseType, isMagic);
    }
    if (origBaseType.trim() && !CJK_RE.test(origBaseType)) {
        const zhBase = translateTypeLine(dict, lower, origBaseType, origBaseType, false);
        if (zhBase) item.baseType = zhBase;
    }

    // 注意：绝不修改 item.rarity（5290 / ingame-evaluate 依赖 "Unique"/"Rare" 精确枚举值做配色和逻辑判断）

    // 3. 属性与需求数组
    if (Array.isArray(item.properties)) {
        item.properties = item.properties.map((p) => translatePropertyEntry(dict, lower, p, 'property'));
    }
    if (Array.isArray(item.requirements)) {
        item.requirements = item.requirements.map((p) => translatePropertyEntry(dict, lower, p, 'requirement'));
    }
    if (Array.isArray(item.additionalProperties)) {
        item.additionalProperties = item.additionalProperties.map((p) =>
            translatePropertyEntry(dict, lower, p, 'additional')
        );
    }
    if (Array.isArray(item.socketableProperties)) {
        item.socketableProperties = item.socketableProperties.map((p) =>
            translatePropertyEntry(dict, lower, p, 'socketable')
        );
    }
    if (Array.isArray(item.notableProperties)) {
        item.notableProperties = item.notableProperties.map((p) =>
            translatePropertyEntry(dict, lower, p, 'notable')
        );
    }
    if (Array.isArray(item.tamedBeastProperties)) {
        item.tamedBeastProperties = item.tamedBeastProperties.map((p) =>
            translatePropertyEntry(dict, lower, p, 'notable')
        );
    }
    if (Array.isArray(item.grantedSkills)) {
        item.grantedSkills = item.grantedSkills.map((p) =>
            translatePropertyEntry(dict, lower, p, 'grantedSkill')
        );
    }

    // 4. 全部词缀分组（兼容旧版字符串数组与 POE2 新版对象数组 {description, hash, flags, mods}）
    const hashes = (item.extended && item.extended.hashes) || {};
    for (const [modKey, hashBucket] of MOD_BUCKETS) {
        const arr = item[modKey];
        if (!Array.isArray(arr) || arr.length === 0) continue;
        const bucketHashes = Array.isArray(hashes[hashBucket]) ? hashes[hashBucket] : null;
        item[modKey] = arr.map((entry, i) => {
            const fallbackHash =
                bucketHashes && Array.isArray(bucketHashes[i]) && typeof bucketHashes[i][0] === 'string'
                    ? bucketHashes[i][0]
                    : null;
            if (typeof entry === 'string') {
                return translateSingleLine(dict, lower, entry, fallbackHash);
            }
            if (entry && typeof entry === 'object' && typeof entry.description === 'string') {
                const hashId = normalizeModHash(entry.hash, hashBucket) || fallbackHash;
                const nextDesc = translateSingleLine(dict, lower, entry.description, hashId);
                return nextDesc !== entry.description ? { ...entry, description: nextDesc } : entry;
            }
            return entry;
        });
    }

    // 5. 镶嵌物数组（socketedItems）递归翻译
    if (Array.isArray(item.socketedItems)) {
        item.socketedItems = item.socketedItems.map((si) => translateItem(dict, lower, si));
    }

    // 6. 先祖秘藏日志 logbookMods（同样兼容字符串与 {description, hash} 对象）
    if (Array.isArray(item.logbookMods)) {
        item.logbookMods = item.logbookMods.map((lm) => {
            if (!lm || typeof lm !== 'object' || !Array.isArray(lm.mods)) return lm;
            return {
                ...lm,
                mods: lm.mods.map((m) => {
                    if (typeof m === 'string') return translateSingleLine(dict, lower, m, null);
                    if (m && typeof m === 'object' && typeof m.description === 'string') {
                        const hashId = normalizeModHash(m.hash, 'implicit');
                        const nextDesc = translateSingleLine(dict, lower, m.description, hashId);
                        return nextDesc !== m.description ? { ...m, description: nextDesc } : m;
                    }
                    return m;
                }),
            };
        });
    }

    return item;
}

function translateTradeStatsData(dict, lower, payload) {
    const groups = Array.isArray(payload) ? payload : payload && Array.isArray(payload.result) ? payload.result : null;
    if (!groups) return payload;
    const statGroups = dict.stat_groups || {};

    for (const grp of groups) {
        if (!grp || typeof grp !== 'object') continue;
        if (grp.id && statGroups[grp.id]) {
            grp.label = statGroups[grp.id];
        } else if (typeof grp.label === 'string' && statGroups[grp.label.toLowerCase()]) {
            grp.label = statGroups[grp.label.toLowerCase()];
        }
        if (!Array.isArray(grp.entries)) continue;
        for (const entry of grp.entries) {
            if (!entry || typeof entry !== 'object') continue;
            const sid = typeof entry.id === 'string' ? entry.id : '';
            const shash = sid.includes('.') ? sid.slice(sid.indexOf('.') + 1) : sid;
            let zhText = null;
            if (sid && dict.stat_by_id && dict.stat_by_id[sid]) {
                zhText = dict.stat_by_id[sid];
            } else if (shash && dict.stat_by_hash && dict.stat_by_hash[shash]) {
                zhText = dict.stat_by_hash[shash];
            } else if (typeof entry.text === 'string') {
                const tr = translateSingleLine(dict, lower, entry.text, sid);
                if (tr !== entry.text) zhText = tr;
            }
            if (zhText) entry.text = zhText;

            if (entry.option && Array.isArray(entry.option.options)) {
                for (const opt of entry.option.options) {
                    if (!opt || typeof opt.text !== 'string' || CJK_RE.test(opt.text)) continue;
                    const zhOpt =
                        lookupEntityName(dict, lower, opt.text) ||
                        translateSingleLine(dict, lower, opt.text, null);
                    if (zhOpt && zhOpt !== opt.text) opt.text = zhOpt;
                }
            }
        }
    }
    return payload;
}

function translateTradeItemsData(dict, lower, payload) {
    const groups = Array.isArray(payload) ? payload : payload && Array.isArray(payload.result) ? payload.result : null;
    if (!groups) return payload;
    const itemGroups = dict.item_groups || {};

    for (const grp of groups) {
        if (!grp || typeof grp !== 'object') continue;
        if (grp.id && itemGroups[grp.id]) {
            grp.label = itemGroups[grp.id];
        }
        if (!Array.isArray(grp.entries)) continue;
        for (const entry of grp.entries) {
            if (!entry || typeof entry !== 'object') continue;
            // 重要：保持 entry.type / entry.name / entry.disc 英文不变，仅将展示用的 entry.text 设为中文！
            // PoE Overlay II 的物品搜索框展示 T.M(e) = e.text || `${e.name} ${e.type}`，
            // 选中匹配与 Evaluate -> Compare Listings 均基于英文 type/name 精确匹配，这样既纯中文显示又零搜索冲突。
            const zhName = entry.name ? lookupEntityName(dict, lower, entry.name) : null;
            const zhType = entry.type ? translateTypeLine(dict, lower, entry.type, entry.type) : null;
            const hasZhName = !!(zhName && CJK_RE.test(zhName));
            const hasZhType = !!(zhType && CJK_RE.test(zhType));

            if (entry.name && entry.type) {
                if (hasZhName || hasZhType) {
                    entry.text = `${hasZhName ? zhName : entry.name} ${hasZhType ? zhType : entry.type}`.trim();
                }
            } else if (entry.type && hasZhType) {
                entry.text = zhType;
            } else if (entry.name && hasZhName) {
                entry.text = zhName;
            }
        }
    }
    return payload;
}

function translateTradeStaticData(dict, lower, payload) {
    const groups = Array.isArray(payload) ? payload : payload && Array.isArray(payload.result) ? payload.result : null;
    if (!groups) return payload;
    const staticGroups = dict.static_groups || {};
    const staticIds = dict.static_ids || {};

    for (const grp of groups) {
        if (!grp || typeof grp !== 'object') continue;
        if (grp.id && staticGroups[grp.id]) {
            grp.label = staticGroups[grp.id];
        } else if (typeof grp.label === 'string' && staticGroups[grp.label]) {
            grp.label = staticGroups[grp.label];
        }
        if (!Array.isArray(grp.entries)) continue;
        for (const entry of grp.entries) {
            if (!entry || typeof entry !== 'object') continue;
            const zh =
                (entry.id && staticIds[entry.id]) ||
                (typeof entry.text === 'string' ? lookupEntityName(dict, lower, entry.text) : null);
            if (zh) entry.text = zh;
        }
    }
    return payload;
}

function parseSerializedRequest(args) {
    if (!args || typeof args.serializedRequest !== 'string') return null;
    try {
        return JSON.parse(args.serializedRequest);
    } catch (_) {
        return null;
    }
}

function transformRequest(method, args) {
    try {
        if (method !== 'post') return args;
        const req = parseSerializedRequest(args);
        if (!req || typeof req.url !== 'string' || typeof req.body !== 'string') return args;
        if (!/\/api\/trade2?\/search(?:\/|$|\?)/i.test(req.url)) return args;
        if (!CJK_RE.test(req.body)) return args;

        const dict = loadDict();
        if (!dict) return args;
        const { zhToEnType, zhToEnName } = getReverseMaps(dict);

        const bodyObj = JSON.parse(req.body);
        const q = bodyObj && bodyObj.query;
        if (!q || typeof q !== 'object') return args;

        let changed = false;
        if (typeof q.name === 'string' && CJK_RE.test(q.name)) {
            const en = zhToEnName.get(q.name.trim()) || zhToEnType.get(q.name.trim());
            if (en) {
                q.name = en;
                changed = true;
            }
        }
        if (typeof q.type === 'string' && CJK_RE.test(q.type)) {
            const en = zhToEnType.get(q.type.trim());
            if (en) {
                q.type = en;
                changed = true;
            }
        } else if (q.type && typeof q.type === 'object' && typeof q.type.option === 'string' && CJK_RE.test(q.type.option)) {
            const en = zhToEnType.get(q.type.option.trim());
            if (en) {
                q.type = { ...q.type, option: en };
                changed = true;
            }
        }

        if (!changed) return args;
        const nextReq = { ...req, body: JSON.stringify(bodyObj) };
        return { ...args, serializedRequest: JSON.stringify(nextReq) };
    } catch (_) {
        return args;
    }
}

function transformResponse(method, args, response) {
    try {
        if (method !== 'get') return response;
        if (!response || typeof response !== 'object') return response;
        if (response.error && String(response.error).length > 0) return response;
        if (typeof response.data !== 'string' || response.data.length === 0) return response;

        const req = parseSerializedRequest(args);
        if (!req || typeof req.url !== 'string') return response;
        const url = req.url;

        // 注意：绝不修改 static.json 的 entry.text（ingame-evaluate.js 使用 staticGroups.byText[英文名] 反查通货/精华/碎片 Exchange ID）
        const isFetch = /\/api\/trade2?\/fetch(?:\/|\?|$)/i.test(url);
        const isHistory = /\/api\/trade2?\/history(?:\/|\?|$)/i.test(url);
        const isCdnStats = /poeoverlay\.com\/trade2\/en\/stats\.json(?:\?|$)/i.test(url);
        const isCdnItems = /poeoverlay\.com\/trade2\/en\/items\.json(?:\?|$)/i.test(url);

        if (!isFetch && !isHistory && !isCdnStats && !isCdnItems) {
            return response;
        }

        const dict = loadDict();
        if (!dict) return response;
        const lower = getLowerMaps(dict);

        const parsed = JSON.parse(response.data);
        if (isFetch) {
            const rows = parsed && Array.isArray(parsed.result) ? parsed.result : null;
            if (!rows) return response;
            for (const row of rows) {
                if (row && row.item && typeof row.item === 'object') {
                    translateItem(dict, lower, row.item);
                }
            }
        } else if (isHistory) {
            const rows = parsed && Array.isArray(parsed.result) ? parsed.result : Array.isArray(parsed) ? parsed : null;
            if (!rows) return response;
            for (const row of rows) {
                if (row && row.item && typeof row.item === 'object') {
                    translateItem(dict, lower, row.item);
                }
            }
        } else if (isCdnStats) {
            translateTradeStatsData(dict, lower, parsed);
        } else if (isCdnItems) {
            translateTradeItemsData(dict, lower, parsed);
        }

        return { ...response, data: JSON.stringify(parsed) };
    } catch (_) {
        return response;
    }
}

function normalizeClipboardItemText(text) {
    if (typeof text !== 'string' || !text.includes('--------')) return text;
    // 仅处理中文 POE2 物品剪贴板文本，绝不触碰普通剪贴板文本或英文物品
    if (!/^(?:物品类别|稀\s*有\s*度)\s*:/m.test(text)) return text;

    let out = text;
    // 1. 基底词缀头行：{ 基底属性 ... } -> { 基底词缀 ... }（修复 PoE Overlay II 把基底误判为显性前后缀）
    out = out.replace(/\{\s*基底属性(?=\s|—|\(|（|\})/g, '{ 基底词缀');
    // 2. 固定数值尾注： — 数值不可估量 ->  — 数值不可调整
    out = out.replace(/ — 数值不可估量/g, ' — 数值不可调整');
    // 3. 圣化标记行：整行 "圣化" -> "圣化物品"
    out = out.replace(/(^|\r?\n)圣化(?=\r?\n|$)/g, '$1圣化物品');
    // 4. 腰带咒符栏：咒符栏: -> 咒符栏位:
    out = out.replace(/(^|\r?\n)咒符栏:/g, '$1咒符栏位:');
    // 5. 物品备注行：备注:  -> 说明: 
    out = out.replace(/(^|\r?\n)备注: /g, '$1说明: ');
    // 6. 满级宝石标记： (最大) -> (最高等级)
    out = out.replace(/ \(最大\)/g, '(最高等级)');
    // 7. 未鉴定等阶行：未鉴定 (等阶 5) -> 未鉴定（等阶：5）
    out = out.replace(/(^|\r?\n)未鉴定 \(等阶 (\d+)\)(?=\r?\n|$)/g, '$1未鉴定（等阶：$2）');
    // 8. 词缀阶级括号：(阶级：3) / (阶级: 3) -> (等级：3)
    out = out.replace(/ \(阶级[：:]\s*(\d+)\)/g, ' (等级：$1)');
    return out;
}

function transformClipboardResponse(response) {
    try {
        if (!response || typeof response !== 'object' || !response.success) return response;
        if (typeof response.text !== 'string' || !response.text) return response;
        const nextText = normalizeClipboardItemText(response.text);
        return nextText !== response.text ? { ...response, text: nextText } : response;
    } catch (_) {
        return response;
    }
}

module.exports = {
    transformRequest,
    transformResponse,
    transformClipboardResponse,
    // 导出内部函数便于单元测试直接验证
    _internal: {
        stripPoe2Markup,
        normalizePattern,
        extractNumbers,
        fillPlaceholders,
        translateTypeLine,
        translateSingleLine,
        translateItem,
        translateTradeStatsData,
        translateTradeItemsData,
        translateTradeStaticData,
        normalizeClipboardItemText,
        loadDict,
        getLowerMaps,
    },
};
