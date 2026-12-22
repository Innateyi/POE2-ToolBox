using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    internal sealed class BaseItemEntry
    {
        public string MetadataPath;
        public string En;
        public string ZhCn;
        public string ZhTw;
        public string ItemClass;
        public string ClassCn;
        public string ClassTw;
    }

    internal sealed class UniqueEntry
    {
        public string En;
        public string ZhCn;
        public string ZhTw;
    }

    internal sealed class GemEntry
    {
        public string Id;
        public string En;
        public string ZhCn;
        public string ZhTw;
        public bool IsSupport;
    }

    internal sealed class TradeStatEntry
    {
        public string Id;
        public string Type; // explicit, implicit, enchant, rune, fractured, desecrated
        public string En;
        public string ZhCn;
        public string ZhTw;
        public string Scope = "global"; // local | global | jewel | charm | flask
        public bool InvertValue;        // 仅当 Trade2 基准模板正向而中文模板负向（降低/减少）时才为 true
        public List<string> VariantsCn = new List<string>();
        // P0-3：与 VariantsCn 平行的变体级取反标记（仅负向变体模板为 true）
        public List<bool> VariantsInvert = new List<bool>();

        /// <summary>克隆一份仅 InvertValue=true 的变体专用条目（同 Id，不进入 StatById）。</summary>
        public TradeStatEntry CloneInverted()
        {
            return CloneWithInvert(true);
        }

        /// <summary>P2-5：显式指定 InvertValue 克隆 —— 基座 InvertValue == true 时也能构造非反转(false)变体条目。</summary>
        public TradeStatEntry CloneWithInvert(bool inv)
        {
            TradeStatEntry c = new TradeStatEntry();
            c.Id = Id; c.Type = Type; c.En = En; c.ZhCn = ZhCn; c.ZhTw = ZhTw; c.Scope = Scope;
            c.InvertValue = inv;
            c.VariantsCn = VariantsCn;
            c.VariantsInvert = VariantsInvert;
            return c;
        }
    }

    internal sealed class TrilingualDict
    {
        public string SchemaVersion;
        public string GameVersion;
        public string BuildId;
        public string GeneratedAt;

        public readonly Dictionary<string, List<BaseItemEntry>> BaseByKey = new Dictionary<string, List<BaseItemEntry>>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, BaseItemEntry> BaseByMetadata = new Dictionary<string, BaseItemEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly List<BaseItemEntry> AllBases = new List<BaseItemEntry>();
        public readonly Dictionary<string, UniqueEntry> UniqueByKey = new Dictionary<string, UniqueEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, GemEntry> GemByKey = new Dictionary<string, GemEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> ClassToEn = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, List<TradeStatEntry>> StatByNormTemplate = new Dictionary<string, List<TradeStatEntry>>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, TradeStatEntry> StatById = new Dictionary<string, TradeStatEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> ClassToTradeCategory = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly List<Dictionary<string, object>> MappinsRewards = new List<Dictionary<string, object>>();
        public readonly List<Dictionary<string, object>> WorldAreas = new List<Dictionary<string, object>>();
        // P1-9：Tab4 涂油 / 符文 / 工艺 的离线真实数据（oils / anoints / runes / crafts）
        public readonly Dictionary<string, List<Dictionary<string, object>>> CheatSheet = new Dictionary<string, List<Dictionary<string, object>>>(StringComparer.OrdinalIgnoreCase);
        // 快速缓存诊断 & 附加 CSD 模板行（stats[] 中带 trade_stat_ids 的备用措辞）
        public bool LoadedFromFastCache;
        public double LastLoadMs;
        private readonly List<string[]> _extraStatTemplates = new List<string[]>();

        // Toolbox annotation stripping regexes (matches M1.2 poe2_price_labels.py + deco + star tags)
        // [POE2-CN-PRICE-UNIT-STYLE] 价格单位同时兼容 神圣/崇高/混沌 与旧版 D/E/C
        private const string PriceUnitPat = "(?:神圣|崇高|混沌|[CDE])";
        private static readonly Regex ReColorMarkup = new Regex(@"<[A-Za-z][A-Za-z0-9_:,()+\-\s]*>\{([^{}]*)\}", RegexOptions.Compiled);
        private static readonly Regex RePriceText = new Regex(@"~?(?:<1|[0-9]+(?:\.[0-9]+)?)(?:神圣|崇高|混沌|[CDE])", RegexOptions.Compiled);
        private static readonly Regex RePrefixMarkupPrice = new Regex(@"^\s*\[(?:~?(?:<1|[0-9]+(?:\.[0-9]+)?)(?:神圣|崇高|混沌|[CDE])|[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)(?:神圣|崇高|混沌|[CDE])(?:\s+[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)(?:神圣|崇高|混沌|[CDE])){0,2})\|(.+)\]\s*$", RegexOptions.Compiled);
        private static readonly Regex ReSuffixPrice = new Regex(
            @"(?:[ \t]*\[<<~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat + @">>\]"
            + @"|[ \t]*\[~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat + @"\| \]"
            + @"|[ \t]*<<\[~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat + @"\]>>"
            + @"|(?:[ \t]*|\r?\n)\[(?:~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat
            + @"|[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat + @"(?:\s+[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat + @"){0,2})\]"
            + @"|=~?(?:<1|[0-9]+(?:\.[0-9]+)?)" + PriceUnitPat + @")(?=\s*$)", RegexOptions.Compiled);
        private static readonly Regex ReEssenceTierTag = new Regex(@"\s*\[L[1-4]\]\s*", RegexOptions.Compiled);
        private static readonly Regex ReStarBadge = new Regex(@"\s*(?:\[[★☆◆◇●○♥✿✦♦]+\]|[★☆◆◇●○♥✿✦♦]+)\s*", RegexOptions.Compiled);
        private static readonly Regex ReInlineTooltipLink = new Regex(@"\[[^|\[\]]+\|([^\[\]]+)\]", RegexOptions.Compiled);
        private static readonly Regex ReTrailingBilingual = new Regex(@"\s*\(([A-Za-z][A-Za-z0-9'’\-\.\,\:\s&/]*)\)\s*$", RegexOptions.Compiled);
        private static readonly Regex ReQualityPrefix = new Regex(@"^\s*(?:Superior\s+|Exceptional\s+|精良的\s*|卓越的\s*|非凡的\s*)", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly Regex ReNumToken = new Regex(@"[+\-]?\d+(?:\.\d+)?", RegexOptions.Compiled);
        private static readonly Regex ReSpaces = new Regex(@"\s+", RegexOptions.Compiled);
        private static readonly Regex ReSpaceAroundCjkOrSym = new Regex(@"(?<=[\u4e00-\u9fff#%+\-])\s+|\s+(?=[\u4e00-\u9fff#%+\-])", RegexOptions.Compiled);
        private static readonly Regex ReStatQualifierSuffix = new Regex(
            @"\s*\((?:implicit|enchant|rune|fractured|desecrated|augmented|crafted|local|global|sanctified|mutated|bonded|split|固定|附魔|符文|破裂|亵渎|已强化|工艺|固定詞綴|附魔詞綴|符文詞綴|已強化|部分|全域|基底|固有|褻瀆|分裂|污染)\)\s*$",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        /// <summary>
        /// 剥离末尾双语括号 `(English Name)` 并返回括号内英文。例如：
        /// `苍白王谕 [13.57D] (Pale Sovereign's Demand)` -> main=`苍白王谕 [13.57D]`, english=`Pale Sovereign's Demand`
        /// </summary>
        // 括号内是词缀限定/阶位/作用域等注释（如 `(Tier 15)`、`(augmented)`、`(Charm)`），绝不是双语对照译文提示
        // P1-2：(Charm)/(Flask)/(Jewel) 作用域提示必须保留，供 FindBestStatMatch 精确区分药剂/咒符/珠宝词缀
        private static readonly Regex ReAnnotationParen = new Regex(
            @"^(?:tier\b|augmented\b|implicit\b|enchant\b|rune\b|fractured\b|desecrated\b|sanctified\b|split\b|mirrored\b|corrupted\b|localized\b|local\b|global\b|charm\b|flask\b|jewel\b|阶位|階級|阶|階|固定|附魔|符文|破裂|亵渎|亵瀆|已强化|工藝|工艺)",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        public static bool TryExtractTrailingBilingual(string raw, out string main, out string english)
        {
            main = raw ?? "";
            english = "";
            if (string.IsNullOrEmpty(raw)) return false;
            string s = raw.Trim();
            Match m = ReTrailingBilingual.Match(s);
            if (m.Success)
            {
                string inner = m.Groups[1].Value.Trim();
                if (inner.Length > 0 && Regex.IsMatch(inner, @"\d")) return false;
                if (ReAnnotationParen.IsMatch(inner)) return false;
                string before = s.Substring(0, m.Index).Trim();
                if (before.Length > 0)
                {
                    main = before;
                    english = inner;
                    return true;
                }
            }
            return false;
        }

        // 展示层清洗：末尾双语/英文原文括号（允许括号内含数字，如 `(Adds 13 - 16 Fire Damage)`），
        // 但排除 (Tier 15)/(rune)/(augmented) 等注释型括号。
        private static readonly Regex ReTrailingEnglishParen = new Regex(@"\s*\(([^()]*[A-Za-z][^()]*)\)\s*$", RegexOptions.Compiled);

        /// <summary>
        /// 剥离末尾英文原文括号后缀：`遗孀之雹 (Widowhail)` → `遗孀之雹`；`附加 13 - 16 火焰伤害 (Adds 13 - 16 Fire Damage)` → `附加 13 - 16 火焰伤害`。
        /// 括号内含中文或属于 (Tier 15)/(rune)/(implicit) 等词缀注释时保留。
        /// </summary>
        public static string StripTrailingEnglishParen(string raw)
        {
            string s = (raw ?? "").Trim();
            for (int i = 0; i < 4 && s.Length > 0; i++)
            {
                Match m = ReTrailingEnglishParen.Match(s);
                if (!m.Success) break;
                string inner = m.Groups[1].Value.Trim();
                if (inner.Length == 0) break;
                if (Regex.IsMatch(inner, @"[\u4e00-\u9fff]")) break;
                if (ReAnnotationParen.IsMatch(inner)) break;
                if (!Regex.IsMatch(inner, @"[A-Za-z]")) break;
                string before = s.Substring(0, m.Index).Trim();
                if (before.Length == 0) break;
                s = before;
            }
            return s;
        }

        /// <summary>
        /// 官方简中展示文本清洗：剥离英文原文括号 + (rune)/(implicit) 等词缀限定后缀，并压缩多余空白。
        /// 仅用于 UI 展示，不影响发给 Trade2 API 的查询字段。
        /// </summary>
        public static string CleanDisplayText(string raw)
        {
            string s = StripTrailingEnglishParen(raw);
            s = ReStatQualifierSuffix.Replace(s, "").Trim();
            s = Regex.Replace(s, @"\s{2,}", " ").Trim();
            return s;
        }

        /// <summary>剥离品质前缀 Superior / Exceptional / 精良的 / 卓越的 / 非凡的。</summary>
        public static string StripQualityPrefix(string name)
        {
            if (string.IsNullOrEmpty(name)) return "";
            return ReQualityPrefix.Replace(name, "").Trim();
        }

        public static string StripToolboxAnnotations(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            string s = raw;
            // 1. Unwrap nested PoE2 color markup tags `<fire>{<gradient:rare>{520D}}` -> `520D`
            for (int i = 0; i < 5; i++)
            {
                string next = ReColorMarkup.Replace(s, "$1");
                if (next == s) break;
                s = next;
            }
            // 2. Strip trailing bilingual `(English Name)` FIRST (must run before price stripping!),
            //    then bracket/overlay/equals/markup price annotations iteratively.
            //    例：`苍白王谕 [13.57D] (Pale Sovereign's Demand)` / `苍白王谕 [13.57神圣] (Pale Sovereign's Demand)`
            for (int i = 0; i < 8; i++)
            {
                string before = s;
                string mainPart, engPart;
                if (TryExtractTrailingBilingual(s, out mainPart, out engPart))
                {
                    s = mainPart;
                }
                s = ReSuffixPrice.Replace(s, "");
                Match pm = RePrefixMarkupPrice.Match(s);
                if (pm.Success)
                {
                    s = pm.Groups[1].Value;
                }
                if (s == before) break;
            }
            // 3. Strip essence tier markers [L1]~[L4], star/heart/diamond decorations (★★, ♥♥♥, ◆◇●○, [★], [☆])
            s = ReEssenceTierTag.Replace(s, " ");
            s = ReStarBadge.Replace(s, " ");
            // 4. Unwrap PoE2 glossary links `[Shade|幽影]` -> `幽影`
            s = ReInlineTooltipLink.Replace(s, "$1");
            s = ReSpaces.Replace(s, " ").Trim();
            return s;
        }

        public static string NormalizeStatTemplate(string text, out List<double> extractedNumbers)
        {
            extractedNumbers = new List<double>();
            if (string.IsNullOrEmpty(text)) return "";
            string s = text.Trim();
            // 先剥离末尾 (implicit)/(rune)/(enchant)/(Local) 等词缀限定后缀，避免它们挡住前面的双语英文括号
            for (int q = 0; q < 3; q++)
            {
                string nextQ = ReStatQualifierSuffix.Replace(s, "");
                if (nextQ == s) break;
                s = nextQ;
            }
            // 若词缀行本身是中文开头且末尾带双语英文对照括号（即使括号内含数字，如 `(Adds 13 - 16 Fire Damage)`），先剥离对照括号
            if (Regex.IsMatch(s, @"[\u4e00-\u9fff]"))
            {
                s = StripTrailingEnglishParen(s);
            }
            s = StripToolboxAnnotations(s);
            for (int q = 0; q < 3; q++)
            {
                string nextQ = ReStatQualifierSuffix.Replace(s, "");
                if (nextQ == s) break;
                s = nextQ;
            }
            // Strip Ctrl+Alt+C roll ranges like (10-15) or (10.5-15.2) or (-5-10), and single-value range tags like (10) / (-10)
            s = Regex.Replace(s, @"\([+\-]?\d+(?:\.\d+)?\s*[-–—~]\s*[+\-]?\d+(?:\.\d+)?\)", "");
            s = Regex.Replace(s, @"\([+\-]?\d+(?:\.\d+)?\)", "");
            // Strip "+/-" directly before "#" in templates so "+#%" and "#%" collapse cleanly
            s = s.Replace("+#", "#").Replace("-#", "#");
            // P0-4/P0-3：中文「附加 # - # 冰霜伤害」「# 至 #」「# 到 #」统一为 # to #，与剪贴板归一后的 `#to#` 100% 同构（104 条繁/简词缀）
            s = Regex.Replace(s, @"#\s*(?:[-–—~]|至|到)\s*#", "# to #");
            // 中文官方措辞在「基础火焰/冰霜/闪电/物理/混沌」与不带「基础」间漂移（攻击附加 # - # (基础)火焰伤害），统一去「基础」
            s = s.Replace("基础火焰", "火焰").Replace("基础冰霜", "冰霜").Replace("基础闪电", "闪电")
                 .Replace("基础物理", "物理").Replace("基础混沌", "混沌");
            // Compact hyphen ranges like `15-32` must be parsed as a range `15 to 32`, NOT `[15, -32]`
            s = Regex.Replace(s, @"([0-9])\s*(?:[-–—~]|至|到)\s*([0-9])", "$1 to $2");
            List<double> nums = extractedNumbers;
            s = ReNumToken.Replace(s, delegate(Match m)
            {
                double v;
                if (double.TryParse(m.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v))
                {
                    nums.Add(v);
                }
                return "#";
            });
            s = s.ToLowerInvariant();
            s = s.Replace("，", ",").Replace("。", ".").Replace("：", ":").Replace("％", "%").Replace("＋", "+");
            s = s.Replace("+#", "#").Replace("-#", "#");
            // Singular/plural normalization (Slots/Slot, Uses/Use, Charges/Charge ...)
            s = Regex.Replace(s, @"(?<=[a-z])s\b", "");
            s = ReSpaces.Replace(s, " ").Trim();
            s = ReSpaceAroundCjkOrSym.Replace(s, "");
            return s;
        }

        public bool IsLocalPreferredClass(string itemClassHint)
        {
            if (string.IsNullOrEmpty(itemClassHint)) return false;
            string c = itemClassHint.Trim();
            string en;
            if (ClassToEn.TryGetValue(c, out en)) c = en;
            string cl = c.ToLowerInvariant();
            if (cl.Length == 0) return false;
            // 手套/饰品/腰带/珠宝优先 global；武器、盾牌、头盔、胸甲、鞋子、法器、箭袋等本地防御/伤害优先 local
            string[] globalFirst = new string[] { "ring", "amulet", "belt", "jewel", "glove", "flask", "charm", "戒指", "项链", "腰带", "珠宝", "手套" };
            for (int i = 0; i < globalFirst.Length; i++)
            {
                if (cl.IndexOf(globalFirst[i], StringComparison.Ordinal) >= 0) return false;
            }
            // P1-7：移除残留的 quiver/箭袋（箭袋词缀按 global 处理，见 PreferredScopeFor isQuiver → global）
            string[] localFirst = new string[] { "bow", "crossbow", "dagger", "wand", "sword", "axe", "mace", "quarterstaff", "quarterstaves", "staff", "staves", "sceptre", "spear", "flail", "shield", "buckler", "targe", "helmet", "body armour", "boot", "focus", "foci", "弓", "弩", "匕首", "法杖", "剑", "斧", "锤", "杖", "矛", "盾", "头盔", "胸甲", "鞋", "法器" };
            for (int i = 0; i < localFirst.Length; i++)
            {
                if (cl.IndexOf(localFirst[i], StringComparison.Ordinal) >= 0) return true;
            }
            return false;
        }

        public string ResolveTradeCategory(string itemClassEn)
        {
            if (string.IsNullOrEmpty(itemClassEn)) return "";
            string cat;
            if (ClassToTradeCategory.TryGetValue(itemClassEn, out cat)) return cat;
            string en;
            if (ClassToEn.TryGetValue(itemClassEn, out en) && ClassToTradeCategory.TryGetValue(en, out cat)) return cat;
            string low = itemClassEn.Trim().ToLowerInvariant();
            if (low == "tower shields" || low == "crest shields" || low == "targes" || low == "bucklers") return "armour.shield";
            if (low == "tablets") return "map.tablet";
            return "";
        }

        public static TrilingualDict LoadFromFile(string jsonPath)
        {
            TrilingualDict dict = new TrilingualDict();
            if (!File.Exists(jsonPath)) return dict;

            string raw = File.ReadAllText(jsonPath, Encoding.UTF8);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 64 * 1024 * 1024;
            Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(raw);
            if (root == null) return dict;

            dict.SchemaVersion = GetStr(root, "schema_version");
            dict.GameVersion = GetStr(root, "game_version");
            dict.BuildId = GetStr(root, "buildid");
            dict.GeneratedAt = GetStr(root, "generated_at");

            // 1. Base items & Item Classes
            System.Collections.ArrayList baseList = root.ContainsKey("base_items") ? root["base_items"] as System.Collections.ArrayList : null;
            if (baseList != null)
            {
                for (int i = 0; i < baseList.Count; i++)
                {
                    Dictionary<string, object> m = baseList[i] as Dictionary<string, object>;
                    if (m == null) continue;
                    BaseItemEntry e = new BaseItemEntry();
                    e.MetadataPath = GetStr(m, "metadata_path");
                    e.En = GetStr(m, "en");
                    e.ZhCn = GetStr(m, "zh_cn");
                    e.ZhTw = GetStr(m, "zh_tw");
                    e.ItemClass = GetStr(m, "class");
                    e.ClassCn = GetStr(m, "class_cn");
                    e.ClassTw = GetStr(m, "class_tw");

                    if (!string.IsNullOrEmpty(e.MetadataPath)) dict.BaseByMetadata[e.MetadataPath] = e;
                    dict.AllBases.Add(e);
                    dict.AddBaseKey(e.En, e);
                    dict.AddBaseKey(e.ZhCn, e);
                    dict.AddBaseKey(e.ZhTw, e);

                    if (!string.IsNullOrEmpty(e.ItemClass))
                    {
                        dict.ClassToEn[e.ItemClass] = e.ItemClass;
                        if (!string.IsNullOrEmpty(e.ClassCn)) dict.ClassToEn[e.ClassCn] = e.ItemClass;
                        if (!string.IsNullOrEmpty(e.ClassTw)) dict.ClassToEn[e.ClassTw] = e.ItemClass;
                    }
                }
            }

            // 2. Uniques
            System.Collections.ArrayList uniqList = root.ContainsKey("uniques") ? root["uniques"] as System.Collections.ArrayList : null;
            if (uniqList != null)
            {
                for (int i = 0; i < uniqList.Count; i++)
                {
                    Dictionary<string, object> m = uniqList[i] as Dictionary<string, object>;
                    if (m == null) continue;
                    UniqueEntry u = new UniqueEntry();
                    u.En = GetStr(m, "en");
                    u.ZhCn = GetStr(m, "zh_cn");
                    u.ZhTw = GetStr(m, "zh_tw");
                    dict.AddUniqueKey(u.En, u);
                    dict.AddUniqueKey(u.ZhCn, u);
                    dict.AddUniqueKey(u.ZhTw, u);
                }
            }

            // 3. Skills & Supports
            LoadGems(root, "skills", false, dict);
            LoadGems(root, "supports", true, dict);

            // 4. Trade Stats Index (9,207 direct trade2 stat entries in EN / zh_cn / zh_tw)
            Dictionary<string, object> tsi = root.ContainsKey("trade_stats_index") ? root["trade_stats_index"] as Dictionary<string, object> : null;
            if (tsi != null)
            {
                foreach (KeyValuePair<string, object> kv in tsi)
                {
                    Dictionary<string, object> m = kv.Value as Dictionary<string, object>;
                    if (m == null) continue;
                    TradeStatEntry st = new TradeStatEntry();
                    st.Id = GetStr(m, "id");
                    if (string.IsNullOrEmpty(st.Id)) st.Id = kv.Key;
                    st.Type = GetStr(m, "type");
                    st.En = GetStr(m, "en");
                    st.ZhCn = GetStr(m, "zh_cn");
                    st.ZhTw = GetStr(m, "zh_tw");
                    string sc = GetStr(m, "scope");
                    if (!string.IsNullOrEmpty(sc)) st.Scope = sc.ToLowerInvariant();
                    object invObj;
                    if (m.TryGetValue("invert_value", out invObj) && invObj != null)
                    {
                        try { st.InvertValue = Convert.ToBoolean(invObj); } catch { st.InvertValue = false; }
                    }
                    System.Collections.ArrayList vcn = m.ContainsKey("variants_cn") ? m["variants_cn"] as System.Collections.ArrayList : null;
                    System.Collections.ArrayList vinv = m.ContainsKey("variants_cn_invert") ? m["variants_cn_invert"] as System.Collections.ArrayList : null;
                    if (vcn != null)
                    {
                        for (int vi = 0; vi < vcn.Count; vi++)
                        {
                            if (vcn[vi] == null) continue;
                            st.VariantsCn.Add(vcn[vi].ToString());
                            bool vflag = false;
                            if (vinv != null && vi < vinv.Count && vinv[vi] != null)
                            {
                                try { vflag = Convert.ToBoolean(vinv[vi]); } catch { vflag = false; }
                            }
                            st.VariantsInvert.Add(vflag);
                        }
                    }
                    // P0-3：绝不再按英文是否含 reduced 擅自取反（Trade2 原生 reduced 词条要按正数幅度提交）
                    dict.RegisterStatEntry(st);
                }
            }

            // 5. Also index stats[] CSD templates that carry trade_stat_ids (captures alternate CSD phrasings)
            System.Collections.ArrayList statsList = root.ContainsKey("stats") ? root["stats"] as System.Collections.ArrayList : null;
            if (statsList != null)
            {
                for (int i = 0; i < statsList.Count; i++)
                {
                    Dictionary<string, object> m = statsList[i] as Dictionary<string, object>;
                    if (m == null) continue;
                    System.Collections.ArrayList tids = m.ContainsKey("trade_stat_ids") ? m["trade_stat_ids"] as System.Collections.ArrayList : null;
                    if (tids == null || tids.Count == 0) continue;
                    string en = GetStr(m, "en");
                    string cn = GetStr(m, "zh_cn");
                    string tw = GetStr(m, "zh_tw");
                    List<string> tidList = new List<string>();
                    for (int j = 0; j < tids.Count; j++)
                    {
                        string tid = tids[j] != null ? tids[j].ToString() : "";
                        if (string.IsNullOrEmpty(tid)) continue;
                        tidList.Add(tid);
                        TradeStatEntry existing;
                        if (!dict.StatById.TryGetValue(tid, out existing))
                        {
                            existing = new TradeStatEntry();
                            existing.Id = tid;
                            int dot = tid.IndexOf('.');
                            existing.Type = dot > 0 ? tid.Substring(0, dot) : "explicit";
                            existing.En = en;
                            existing.ZhCn = cn;
                            existing.ZhTw = tw;
                            dict.StatById[tid] = existing;
                            dict.IndexStatTemplate(en, existing);
                            dict.IndexStatTemplate(cn, existing);
                            dict.IndexStatTemplate(tw, existing);
                        }
                        else
                        {
                            // P0-3：语义同构（仅差正负向词）才索引，负向/正向与基准相反时挂取反克隆
                            dict.IndexExtraStatTemplate(en, cn, tw, existing);
                        }
                    }
                    if (tidList.Count > 0)
                    {
                        dict._extraStatTemplates.Add(new string[] { en, cn, tw, string.Join(",", tidList.ToArray()) });
                    }
                }
            }

            // 6. Mappins rewards & World Areas (for Cheat Sheet)
            System.Collections.ArrayList mpList = root.ContainsKey("mappins_rewards") ? root["mappins_rewards"] as System.Collections.ArrayList : null;
            if (mpList != null)
            {
                for (int i = 0; i < mpList.Count; i++)
                {
                    Dictionary<string, object> m = mpList[i] as Dictionary<string, object>;
                    if (m != null) dict.MappinsRewards.Add(m);
                }
            }
            System.Collections.ArrayList waList = root.ContainsKey("world_areas") ? root["world_areas"] as System.Collections.ArrayList : null;
            if (waList != null)
            {
                for (int i = 0; i < waList.Count; i++)
                {
                    Dictionary<string, object> m = waList[i] as Dictionary<string, object>;
                    if (m != null) dict.WorldAreas.Add(m);
                }
            }

            // 6b. P1-9：Cheat Sheet Tab4（oils / anoints / runes / crafts）真实离线数据
            Dictionary<string, object> csMap = root.ContainsKey("cheat_sheet") ? root["cheat_sheet"] as Dictionary<string, object> : null;
            if (csMap != null)
            {
                foreach (KeyValuePair<string, object> kv in csMap)
                {
                    System.Collections.ArrayList arr = kv.Value as System.Collections.ArrayList;
                    if (arr == null) continue;
                    List<Dictionary<string, object>> bucket = new List<Dictionary<string, object>>();
                    for (int ci = 0; ci < arr.Count; ci++)
                    {
                        Dictionary<string, object> cm = arr[ci] as Dictionary<string, object>;
                        if (cm != null) bucket.Add(cm);
                    }
                    dict.CheatSheet[kv.Key] = bucket;
                }
            }

            // 7. ItemClass -> Trade2 category option mapping (weapon.bow / armour.helmet / ...)
            Dictionary<string, object> catMap = root.ContainsKey("item_class_to_trade_category") ? root["item_class_to_trade_category"] as Dictionary<string, object> : null;
            if (catMap != null)
            {
                foreach (KeyValuePair<string, object> kv in catMap)
                {
                    if (kv.Value != null) dict.ClassToTradeCategory[kv.Key] = kv.Value.ToString();
                }
            }

            // Extra common PoE2 class aliases (EN/CN/TW)
            dict.SeedCommonClassAliases();
            return dict;
        }

        private void SeedCommonClassAliases()
        {
            string[][] pairs = new string[][]
            {
                new string[] { "Stackable Currency", "可堆叠通货", "可堆疊通貨" },
                new string[] { "Bows", "弓", "弓" },
                new string[] { "Crossbows", "战弩", "十字弓" },
                new string[] { "Quarterstaves", "细杖", "細杖" },
                new string[] { "Staves", "长杖", "長杖" },
                new string[] { "Wands", "法杖", "法杖" },
                new string[] { "Sceptres", "短杖", "權杖" },
                new string[] { "Daggers", "匕首", "匕首" },
                new string[] { "One Hand Swords", "单手剑", "單手劍" },
                new string[] { "Two Hand Swords", "双手剑", "雙手劍" },
                new string[] { "One Hand Maces", "单手锤", "單手錘" },
                new string[] { "Two Hand Maces", "双手锤", "雙手錘" },
                new string[] { "Spears", "长矛", "長鋒" },
                new string[] { "Body Armours", "胸甲", "胸甲" },
                new string[] { "Helmets", "头部", "頭部" },
                new string[] { "Gloves", "手套", "手套" },
                new string[] { "Boots", "鞋子", "鞋子" },
                new string[] { "Shields", "盾牌", "盾牌" },
                new string[] { "Tower Shields", "塔盾", "塔盾" },
                new string[] { "Crest Shields", "纹章盾", "紋章盾" },
                new string[] { "Targes", "圆盾", "圓盾" },
                new string[] { "Foci", "法器", "法器" },
                new string[] { "Quivers", "箭袋", "箭袋" },
                new string[] { "Rings", "戒指", "戒指" },
                new string[] { "Amulets", "项链", "項鍊" },
                new string[] { "Belts", "腰带", "腰帶" },
                new string[] { "Jewels", "珠宝", "珠寶" },
                new string[] { "Life Flasks", "生命药剂", "生命藥劑" },
                new string[] { "Mana Flasks", "魔力药剂", "魔力藥劑" },
                new string[] { "Charms", "咒符", "護符" },
                new string[] { "Skill Gems", "技能宝石", "技能寶石" },
                new string[] { "Support Gems", "辅助宝石", "輔助寶石" },
                new string[] { "Spirit Gems", "精魂宝石", "精魂寶石" },
                new string[] { "Uncut Skill Gems", "未切割技能宝石", "未切割技能寶石" },
                new string[] { "Uncut Spirit Gems", "未切割精魂宝石", "未切割精魂寶石" },
                new string[] { "Waystones", "引路石", "換界石" },
                new string[] { "Map Fragments", "地图碎片", "地圖碎片" },
                new string[] { "Tablet", "先驱石板", "碑牌" },
                new string[] { "Tablets", "石板", "碑牌" },
                new string[] { "Augment", "增幅物", "鑲嵌物" },
                new string[] { "Socketable", "可镶嵌物", "可鑲嵌物" },
                new string[] { "Omen", "预兆", "預兆" },
                new string[] { "Expedition Logbooks", "先祖秘藏日志", "探險日誌" },
            };
            for (int i = 0; i < pairs.Length; i++)
            {
                string en = pairs[i][0];
                ClassToEn[en] = en;
                ClassToEn[pairs[i][1]] = en;
                ClassToEn[pairs[i][2]] = en;
            }
        }

        private static void LoadGems(Dictionary<string, object> root, string key, bool isSupport, TrilingualDict dict)
        {
            System.Collections.ArrayList list = root.ContainsKey(key) ? root[key] as System.Collections.ArrayList : null;
            if (list == null) return;
            for (int i = 0; i < list.Count; i++)
            {
                Dictionary<string, object> m = list[i] as Dictionary<string, object>;
                if (m == null) continue;
                GemEntry g = new GemEntry();
                g.Id = GetStr(m, "id");
                g.En = GetStr(m, "en");
                g.ZhCn = GetStr(m, "zh_cn");
                g.ZhTw = GetStr(m, "zh_tw");
                g.IsSupport = isSupport;
                dict.AddGemKey(g.En, g);
                dict.AddGemKey(g.ZhCn, g);
                dict.AddGemKey(g.ZhTw, g);
            }
        }

        private void AddBaseKey(string name, BaseItemEntry e)
        {
            if (string.IsNullOrEmpty(name)) return;
            string clean = StripToolboxAnnotations(name);
            if (string.IsNullOrEmpty(clean)) return;
            // P0-14：BaseByKey 升级为多值桶，绝不丢弃同简中名的重名底材（19 组冲突）
            List<BaseItemEntry> list;
            if (!BaseByKey.TryGetValue(clean, out list))
            {
                list = new List<BaseItemEntry>();
                BaseByKey[clean] = list;
            }
            for (int i = 0; i < list.Count; i++)
            {
                if (ReferenceEquals(list[i], e)) return;
            }
            list.Add(e);
        }

        private void AddUniqueKey(string name, UniqueEntry u)
        {
            if (string.IsNullOrEmpty(name)) return;
            string clean = StripToolboxAnnotations(name);
            if (string.IsNullOrEmpty(clean)) return;
            if (!UniqueByKey.ContainsKey(clean)) UniqueByKey[clean] = u;
        }

        private void AddGemKey(string name, GemEntry g)
        {
            if (string.IsNullOrEmpty(name)) return;
            string clean = StripToolboxAnnotations(name);
            if (string.IsNullOrEmpty(clean)) return;
            if (!GemByKey.ContainsKey(clean)) GemByKey[clean] = g;
        }

        private void IndexStatTemplate(string tpl, TradeStatEntry st)
        {
            if (string.IsNullOrEmpty(tpl) || st == null) return;
            List<double> ignored;
            string norm = NormalizeStatTemplate(tpl, out ignored);
            IndexNormalizedTemplate(norm, st);
        }

        private void IndexNormalizedTemplate(string norm, TradeStatEntry st)
        {
            if (string.IsNullOrEmpty(norm) || st == null) return;
            List<TradeStatEntry> bucket;
            if (!StatByNormTemplate.TryGetValue(norm, out bucket))
            {
                bucket = new List<TradeStatEntry>();
                StatByNormTemplate[norm] = bucket;
            }
            // 去重键 = Id + InvertValue：同 Id 的正向基准与负向变体克隆允许共存于同一规范模板桶
            for (int i = 0; i < bucket.Count; i++)
            {
                if (bucket[i].Id == st.Id && bucket[i].InvertValue == st.InvertValue) return;
            }
            bucket.Add(st);
        }

        /// <summary>
        /// 注册一条 trade_stats_index 词缀：基础 En/ZhCn/ZhTw 用自身 InvertValue；
        /// 备选中文变体按 variants_cn_invert 逐条决定是否挂载取反克隆（P0-3）。
        /// </summary>
        private void RegisterStatEntry(TradeStatEntry st)
        {
            if (st == null || string.IsNullOrEmpty(st.Id)) return;
            StatById[st.Id] = st;
            IndexStatTemplate(st.En, st);
            IndexStatTemplate(st.ZhCn, st);
            IndexStatTemplate(st.ZhTw, st);
            for (int vi = 0; vi < st.VariantsCn.Count; vi++)
            {
                bool inv = vi < st.VariantsInvert.Count && st.VariantsInvert[vi];
                if (inv == st.InvertValue) IndexStatTemplate(st.VariantsCn[vi], st);
                else IndexStatTemplate(st.VariantsCn[vi], st.CloneWithInvert(inv));
            }
            // P1-3：混语亲和别名 `Grants Lesser Wasting Affinity` → `获得 Lesser Wasting Affinity`
            string en = st.En ?? "";
            if (en.StartsWith("Grants ", StringComparison.OrdinalIgnoreCase)
                && en.EndsWith("Affinity", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrEmpty(st.ZhCn)
                && st.ZhCn.StartsWith("获得", StringComparison.Ordinal))
            {
                IndexStatTemplate("获得 " + en.Substring(7).Trim(), st);
            }
        }

        private static int EnStatPolarity(string enText)
        {
            string t = (enText ?? "").Trim().ToLowerInvariant();
            if (t.Length == 0) return 0;
            if (Regex.IsMatch(t, @"\b(?:reduced|less)\b") || t.StartsWith("-")) return -1;
            if (Regex.IsMatch(t, @"\b(?:increased|more)\b")) return 1;
            return 0;
        }

        private static string PolarityFreeSignature(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            List<double> ignored;
            string s = NormalizeStatTemplate(text, out ignored);
            s = Regex.Replace(s, @"\b(?:increased|reduced)\b", "changed");
            s = Regex.Replace(s, @"\b(?:more|less)\b", "changed");
            return s.Replace(" ", "");
        }

        /// <summary>stats[] 额外 CSD 措辞：仅当与基准模板语义同构时索引；正负向相反时挂取反克隆。</summary>
        private void IndexExtraStatTemplate(string en, string cn, string tw, TradeStatEntry existing)
        {
            if (existing == null) return;
            string baseSig = PolarityFreeSignature(existing.En);
            if (string.IsNullOrEmpty(baseSig) || PolarityFreeSignature(en) != baseSig) return;
            int pBase = EnStatPolarity(existing.En);
            int pTpl = EnStatPolarity(en);
            bool inv = (pBase != 0 && pTpl != 0 && pBase != pTpl);
            TradeStatEntry target = (inv == existing.InvertValue) ? existing : existing.CloneWithInvert(inv);
            IndexStatTemplate(en, target);
            IndexStatTemplate(cn, target);
            IndexStatTemplate(tw, target);
        }

        public TradeStatEntry FindBestStatMatch(string rawLine, string preferredType, out List<double> numbers)
        {
            return FindBestStatMatch(rawLine, preferredType, null, out numbers);
        }

        /// <summary>
        /// 词缀精准匹配 + 按 ItemClass 做 Local/Global 消歧：
        /// 武器/盾牌/护甲本地防御与伤害优先 local；饰品/腰带/手套攻速/珠宝优先 global。
        /// </summary>
        private static readonly Regex ReExplicitScopeSuffix = new Regex(@"\s*\((charm|flask|jewel|咒符|护符|護符|药剂|藥劑|珠宝|珠寶)\)\s*$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly string[] ScopeDefenseKw = new string[] { "armour", "armor", "evasion", "energy shield", "block", "defence", "defense", "护甲", "护甲值", "闪避", "閃避", "能量护盾", "护盾", "護盾", "格挡", "格擋", "防御", "防禦" };
        // P1-7：收窄 ScopeOffenseKw —— 删除宽泛的 "damage"/"伤害"/"傷害"（会把「受到伤害提高」等防御向词缀误判为进攻 local）
        private static readonly string[] ScopeOffenseKw = new string[] { "attack speed", "critical hit chance", "critical strike chance", "accuracy rating", "physical damage", "elemental damage", "added lightning damage", "added fire damage", "added cold damage", "攻速", "攻击速度", "攻擊速度", "暴击", "暴擊", "命中", "物理伤害", "物理傷害", "元素伤害", "元素傷害" };

        private static bool HasAnyToken(string lowerText, string[] keys)
        {
            if (string.IsNullOrEmpty(lowerText)) return false;
            for (int i = 0; i < keys.Length; i++)
            {
                if (lowerText.IndexOf(keys[i], StringComparison.Ordinal) >= 0) return true;
            }
            return false;
        }

        /// <summary>
        /// P1-2：按「部位 × 词缀类型」决定 Local / Global：
        /// 箭袋/饰品/腰带/珠宝 → global；手套/护甲/盾牌 对 护甲/闪避/护盾/格挡 → local，对 攻速/命中/伤害 → global；
        /// 武器 对 物理伤害/元素点伤/攻速/暴击/命中 → local。
        /// </summary>
        public string PreferredScopeFor(string itemClassHint, string normTemplate)
        {
            if (string.IsNullOrEmpty(itemClassHint)) return "";
            string c = itemClassHint.Trim();
            string enClass;
            if (ClassToEn.TryGetValue(c, out enClass) && !string.IsNullOrEmpty(enClass)) c = enClass;
            c = c.ToLowerInvariant();
            string n = (normTemplate ?? "").ToLowerInvariant();

            bool isQuiver = HasAnyToken(c, new string[] { "quiver", "箭袋" });
            bool isJewel = HasAnyToken(c, new string[] { "jewel", "珠宝", "珠寶" });
            bool isCharm = HasAnyToken(c, new string[] { "charm", "咒符", "护符", "護符" });
            bool isFlask = HasAnyToken(c, new string[] { "flask", "药剂", "藥劑" });
            bool isAccessory = HasAnyToken(c, new string[] { "ring", "amulet", "belt", "戒指", "项链", "項鍊", "腰带", "腰帶" });
            bool isGlove = HasAnyToken(c, new string[] { "glove", "手套" });
            bool isArmourSlot = HasAnyToken(c, new string[] { "helmet", "body armour", "body armor", "boot", "shield", "focus", "foci", "buckler", "targe", "头盔", "頭部", "头部", "胸甲", "鞋子", "盾", "法器" });
            bool isWeapon = HasAnyToken(c, new string[] { "bow", "crossbow", "dagger", "wand", "sword", "axe", "mace", "quarterstaff", "quarterstaves", "staff", "staves", "sceptre", "spear", "flail", "claw", "talisman", "弓", "弩", "匕首", "法杖", "剑", "劍", "斧", "锤", "錘", "长杖", "長杖", "细杖", "細杖", "节杖", "短杖", "长矛", "战矛", "長鋒", "连枷", "連枷", "爪" });

            if (isQuiver) return "global";
            if (isAccessory) return "global";
            if (isJewel) return "jewel";
            if (isCharm) return "charm";
            if (isFlask) return "flask";
            bool defense = HasAnyToken(n, ScopeDefenseKw);
            bool offense = HasAnyToken(n, ScopeOffenseKw);
            if (isGlove || isArmourSlot)
            {
                if (offense) return "global";
                if (defense) return "local";
                return "global";
            }
            if (isWeapon)
            {
                if (offense || defense) return "local";
                return "global";
            }
            return "";
        }

        public TradeStatEntry FindBestStatMatch(string rawLine, string preferredType, string itemClassHint, out List<double> numbers)
        {
            string explicitScope = "";
            string raw = rawLine ?? "";
            Match scopeM = ReExplicitScopeSuffix.Match(raw);
            if (scopeM.Success)
            {
                string scTag = scopeM.Groups[1].Value.ToLowerInvariant();
                if (scTag == "charm" || scTag == "咒符" || scTag == "护符" || scTag == "護符") explicitScope = "charm";
                else if (scTag == "flask" || scTag == "药剂" || scTag == "藥劑") explicitScope = "flask";
                else if (scTag == "jewel" || scTag == "珠宝" || scTag == "珠寶") explicitScope = "jewel";
            }
            string norm = NormalizeStatTemplate(raw, out numbers);
            if (string.IsNullOrEmpty(norm)) return null;
            List<TradeStatEntry> candidates;
            if (!StatByNormTemplate.TryGetValue(norm, out candidates) || candidates == null || candidates.Count == 0)
            {
                // 带回 (Charm)/(Flask)/(Jewel) 提示的原句：去掉提示后缀再试一次精准匹配
                if (explicitScope.Length > 0)
                {
                    string stripped = ReExplicitScopeSuffix.Replace(raw, "").Trim();
                    if (stripped.Length > 0 && stripped != raw)
                    {
                        norm = NormalizeStatTemplate(stripped, out numbers);
                        if (!string.IsNullOrEmpty(norm) && StatByNormTemplate.TryGetValue(norm, out candidates) && candidates != null && candidates.Count > 0)
                        {
                            // 继续走候选消歧
                        }
                        else
                        {
                            return null;
                        }
                    }
                    else
                    {
                        return null;
                    }
                }
                else
                {
                    return null;
                }
            }
            if (candidates.Count == 1) return candidates[0];

            List<TradeStatEntry> pool = candidates;
            if (!string.IsNullOrEmpty(preferredType))
            {
                List<TradeStatEntry> typed = new List<TradeStatEntry>();
                for (int i = 0; i < candidates.Count; i++)
                {
                    if (string.Equals(candidates[i].Type, preferredType, StringComparison.OrdinalIgnoreCase)) typed.Add(candidates[i]);
                }
                if (typed.Count > 0) pool = typed;
            }
            if (pool.Count == 1) return pool[0];

            // 1) 行内显式作用域提示 (Charm)/(Flask)/(Jewel) 优先
            if (explicitScope.Length > 0)
            {
                for (int i = 0; i < pool.Count; i++)
                {
                    if (string.Equals(pool[i].Scope, explicitScope, StringComparison.OrdinalIgnoreCase)) return pool[i];
                }
            }
            // 2) 按部位 × 词缀类型消歧 Local / Global
            string want = PreferredScopeFor(itemClassHint, norm);
            if (want.Length > 0)
            {
                for (int i = 0; i < pool.Count; i++)
                {
                    string sc = (pool[i].Scope ?? "global").ToLowerInvariant();
                    if (string.Equals(sc, want, StringComparison.OrdinalIgnoreCase)) return pool[i];
                }
                if (want == "flask" || want == "charm" || want == "jewel")
                {
                    // 药剂/咒符/珠宝部位缺少对应专属词缀时仅允许回退到 global，避免误选其他部位的专属词缀
                    for (int i = 0; i < pool.Count; i++)
                    {
                        string sc = (pool[i].Scope ?? "global").ToLowerInvariant();
                        if (sc == "global" || sc.Length == 0) return pool[i];
                    }
                }
                if (want == "global" || want == "local")
                {
                    // P1-7：want == "local" 时绝不回退到 charm/flask/jewel（仅允许 global 兜底）
                    for (int i = 0; i < pool.Count; i++)
                    {
                        string sc = (pool[i].Scope ?? "global").ToLowerInvariant();
                        if (want == "local")
                        {
                            if (sc == "global") return pool[i];
                        }
                        else if (sc == "global" || sc == "jewel" || sc == "charm" || sc == "flask") return pool[i];
                    }
                }
            }
            // 3) 兜底：优先 explicit，其次首项
            for (int i = 0; i < pool.Count; i++)
            {
                if (string.Equals(pool[i].Type, "explicit", StringComparison.OrdinalIgnoreCase)) return pool[i];
            }
            return pool[0];
        }


        // ===================== 模块 1.2：词典路径优先级 + 轻量预规范化快速缓存 =====================

        /// <summary>优先读取 %LocalAppData%\POE2-ToolBox\cache\i18n\poe2_trilingual_dict.json（若比仓库版更新），否则回退仓库版。</summary>
        public static string ResolveDictPath(string repoRoot, string cacheRoot)
        {
            string repoPath = Path.Combine(Path.Combine(Path.Combine(repoRoot ?? "", "assets"), "i18n"), "poe2_trilingual_dict.json");
            string cached = Path.Combine(ResolveI18nCacheDir(cacheRoot), "poe2_trilingual_dict.json");
            bool repoExists = File.Exists(repoPath);
            bool cachedExists = File.Exists(cached);
            if (cachedExists && (!repoExists || File.GetLastWriteTimeUtc(cached) > File.GetLastWriteTimeUtc(repoPath))) return cached;
            return repoPath;
        }

        public static string ResolveI18nCacheDir(string cacheRoot)
        {
            string root = cacheRoot;
            if (string.IsNullOrEmpty(root))
            {
                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                root = Path.Combine(Path.Combine(local, "POE2-ToolBox"), "cache");
            }
            return Path.Combine(root, "i18n");
        }

        /// <summary>
        /// 冷加载入口：优先命中 dict_fast_cache.bin（按源文件 mtime+size 校验失效），未命中则回退 JSON 解析并重建缓存。
        /// </summary>
        public static TrilingualDict LoadWithFastCache(string repoRoot, string cacheRoot, out string sourcePath)
        {
            Stopwatch sw = Stopwatch.StartNew();
            sourcePath = ResolveDictPath(repoRoot, cacheRoot);
            string fastPath = Path.Combine(ResolveI18nCacheDir(cacheRoot), "dict_fast_cache.bin");
            if (File.Exists(fastPath) && File.Exists(sourcePath))
            {
                try
                {
                    TrilingualDict fast = TryLoadFastCache(fastPath, sourcePath);
                    if (fast != null)
                    {
                        fast.LoadedFromFastCache = true;
                        fast.LastLoadMs = sw.Elapsed.TotalMilliseconds;
                        return fast;
                    }
                }
                catch (Exception)
                {
                }
            }
            TrilingualDict dict = LoadFromFile(sourcePath);
            dict.LastLoadMs = sw.Elapsed.TotalMilliseconds;
            try
            {
                if (dict.StatById.Count > 0) SaveFastCache(fastPath, sourcePath, dict);
            }
            catch (Exception)
            {
            }
            return dict;
        }

        private static string FastField(string v)
        {
            if (string.IsNullOrEmpty(v)) return "";
            return v.Replace("\t", " ").Replace("\r", " ").Replace("\n", " ").Replace("\u001f", " ");
        }

        private static string At(string[] f, int i)
        {
            return (f != null && i >= 0 && i < f.Length && f[i] != null) ? f[i] : "";
        }

        /// <summary>写出精简行格式快速缓存（首行含源文件 mtime ticks + size 用于失效校验）。</summary>
        public static void SaveFastCache(string fastPath, string sourcePath, TrilingualDict dict)
        {
            if (dict == null) return;
            FileInfo src = new FileInfo(sourcePath);
            if (!src.Exists) return;
            string dir = Path.GetDirectoryName(fastPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
            string tmp = fastPath + ".tmp." + Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture);
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            using (StreamWriter sw = new StreamWriter(tmp, false, new UTF8Encoding(false), 65536))
            {
                sw.NewLine = "\n";
                // P1-5：缓存格式版本 2 → 3 —— 快速缓存落盘的是归一化后的文本，老机器升级后必须忽略旧的 104 条 `#至#`/`#到#` 损坏缓存并重建
                sw.WriteLine("POE2DICTFAST|3|" + src.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture) + "|" + src.Length.ToString(CultureInfo.InvariantCulture));
                sw.WriteLine("M\t" + FastField(dict.SchemaVersion) + "\t" + FastField(dict.GameVersion) + "\t" + FastField(dict.BuildId) + "\t" + FastField(dict.GeneratedAt));
                for (int i = 0; i < dict.AllBases.Count; i++)
                {
                    BaseItemEntry b = dict.AllBases[i];
                    sw.WriteLine("B\t" + FastField(b.MetadataPath) + "\t" + FastField(b.En) + "\t" + FastField(b.ZhCn) + "\t" + FastField(b.ZhTw) + "\t" + FastField(b.ItemClass) + "\t" + FastField(b.ClassCn) + "\t" + FastField(b.ClassTw));
                }
                HashSet<UniqueEntry> seenU = new HashSet<UniqueEntry>();
                foreach (KeyValuePair<string, UniqueEntry> kv in dict.UniqueByKey)
                {
                    if (kv.Value == null || seenU.Contains(kv.Value)) continue;
                    seenU.Add(kv.Value);
                    sw.WriteLine("U\t" + FastField(kv.Value.En) + "\t" + FastField(kv.Value.ZhCn) + "\t" + FastField(kv.Value.ZhTw));
                }
                HashSet<GemEntry> seenG = new HashSet<GemEntry>();
                foreach (KeyValuePair<string, GemEntry> kv in dict.GemByKey)
                {
                    if (kv.Value == null || seenG.Contains(kv.Value)) continue;
                    seenG.Add(kv.Value);
                    sw.WriteLine("G\t" + FastField(kv.Value.Id) + "\t" + FastField(kv.Value.En) + "\t" + FastField(kv.Value.ZhCn) + "\t" + FastField(kv.Value.ZhTw) + "\t" + (kv.Value.IsSupport ? "1" : "0"));
                }
                foreach (KeyValuePair<string, TradeStatEntry> kv in dict.StatById)
                {
                    TradeStatEntry st = kv.Value;
                    if (st == null) continue;
                    // P0-13：逐元素清洗控制符后再用 \u001f 拼接，绝不再对拼好的整串调用 FastField（那会删掉分隔符导致全部变体并成一条）
                    StringBuilder vars = new StringBuilder();
                    StringBuilder flags = new StringBuilder();
                    int vc = st.VariantsCn != null ? st.VariantsCn.Count : 0;
                    for (int vi = 0; vi < vc; vi++)
                    {
                        if (vi > 0) vars.Append('\u001f');
                        vars.Append(FastField(st.VariantsCn[vi]));
                        flags.Append((vi < st.VariantsInvert.Count && st.VariantsInvert[vi]) ? '1' : '0');
                    }
                    sw.WriteLine("T\t" + FastField(st.Id) + "\t" + FastField(st.Type) + "\t" + FastField(st.En) + "\t" + FastField(st.ZhCn) + "\t" + FastField(st.ZhTw) + "\t" + FastField(st.Scope) + "\t" + (st.InvertValue ? "1" : "0") + "\t" + vars.ToString() + "\t" + flags.ToString());
                }
                // P0-13：把已规范化好的 norm -> stat_id + invert 映射表一并落盘，冷启动直接灌桶（0 次模板正则）
                foreach (KeyValuePair<string, List<TradeStatEntry>> kv in dict.StatByNormTemplate)
                {
                    string normField = FastField(kv.Key);
                    if (string.IsNullOrEmpty(normField)) continue;
                    List<TradeStatEntry> bucket = kv.Value;
                    if (bucket == null) continue;
                    for (int bi = 0; bi < bucket.Count; bi++)
                    {
                        TradeStatEntry be = bucket[bi];
                        if (be == null || string.IsNullOrEmpty(be.Id)) continue;
                        sw.WriteLine("N\t" + normField + "\t" + FastField(be.Id) + "\t" + (be.InvertValue ? "1" : "0"));
                    }
                }
                for (int i = 0; i < dict._extraStatTemplates.Count; i++)
                {
                    string[] ex = dict._extraStatTemplates[i];
                    sw.WriteLine("S\t" + FastField(At(ex, 0)) + "\t" + FastField(At(ex, 1)) + "\t" + FastField(At(ex, 2)) + "\t" + FastField(At(ex, 3)));
                }
                foreach (KeyValuePair<string, string> kv in dict.ClassToTradeCategory)
                {
                    sw.WriteLine("C\t" + FastField(kv.Key) + "\t" + FastField(kv.Value));
                }
                for (int i = 0; i < dict.MappinsRewards.Count; i++)
                {
                    try { sw.WriteLine("R\t" + ser.Serialize(dict.MappinsRewards[i])); } catch (Exception) { }
                }
                for (int i = 0; i < dict.WorldAreas.Count; i++)
                {
                    try { sw.WriteLine("W\t" + ser.Serialize(dict.WorldAreas[i])); } catch (Exception) { }
                }
                // P1-9：Cheat Sheet Tab4（oils / anoints / runes / crafts）已解析行
                foreach (KeyValuePair<string, List<Dictionary<string, object>>> hkv in dict.CheatSheet)
                {
                    if (hkv.Value == null) continue;
                    for (int hi = 0; hi < hkv.Value.Count; hi++)
                    {
                        Dictionary<string, object> hm = hkv.Value[hi];
                        if (hm == null) continue;
                        sw.WriteLine("H\t" + FastField(hkv.Key) + "\t" + FastField(GetStr(hm, "name_cn")) + "\t" + FastField(GetStr(hm, "name_en")) + "\t" + FastField(GetStr(hm, "group")));
                    }
                }
            }
            if (File.Exists(fastPath))
            {
                try { File.Replace(tmp, fastPath, null); return; } catch (Exception) { }
            }
            File.Copy(tmp, fastPath, true);
            try { File.Delete(tmp); } catch (Exception) { }
        }

        /// <summary>读取快速缓存；文件头校验失败（源词典已更新）返回 null 触发重建。</summary>
        public static TrilingualDict TryLoadFastCache(string fastPath, string sourcePath)
        {
            if (!File.Exists(fastPath) || !File.Exists(sourcePath)) return null;
            FileInfo src = new FileInfo(sourcePath);
            using (StreamReader sr = new StreamReader(fastPath, Encoding.UTF8, true, 65536))
            {
                string header = sr.ReadLine();
                if (header == null) return null;
                string[] hp = header.Split('|');
                if (hp.Length < 4 || hp[0] != "POE2DICTFAST" || hp[1] != "3") return null; // P1-5：版本号升为 3，旧版 "2" 缓存安全忽略并重建
                long ticks, size;
                if (!long.TryParse(hp[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out ticks)) return null;
                if (!long.TryParse(hp[3], NumberStyles.Integer, CultureInfo.InvariantCulture, out size)) return null;
                if (src.LastWriteTimeUtc.Ticks != ticks || src.Length != size) return null;

                TrilingualDict dict = new TrilingualDict();
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                List<string[]> normRows = new List<string[]>();
                string line;
                while ((line = sr.ReadLine()) != null)
                {
                    if (line.Length < 2) continue;
                    char tag = line[0];
                    string body = line.Substring(2);
                    if (tag == 'M')
                    {
                        string[] f = body.Split('\t');
                        dict.SchemaVersion = At(f, 0);
                        dict.GameVersion = At(f, 1);
                        dict.BuildId = At(f, 2);
                        dict.GeneratedAt = At(f, 3);
                    }
                    else if (tag == 'B')
                    {
                        string[] f = body.Split('\t');
                        BaseItemEntry e = new BaseItemEntry();
                        e.MetadataPath = At(f, 0);
                        e.En = At(f, 1);
                        e.ZhCn = At(f, 2);
                        e.ZhTw = At(f, 3);
                        e.ItemClass = At(f, 4);
                        e.ClassCn = At(f, 5);
                        e.ClassTw = At(f, 6);
                        if (!string.IsNullOrEmpty(e.MetadataPath)) dict.BaseByMetadata[e.MetadataPath] = e;
                        dict.AllBases.Add(e);
                        dict.AddBaseKey(e.En, e);
                        dict.AddBaseKey(e.ZhCn, e);
                        dict.AddBaseKey(e.ZhTw, e);
                        if (!string.IsNullOrEmpty(e.ItemClass))
                        {
                            dict.ClassToEn[e.ItemClass] = e.ItemClass;
                            if (!string.IsNullOrEmpty(e.ClassCn)) dict.ClassToEn[e.ClassCn] = e.ItemClass;
                            if (!string.IsNullOrEmpty(e.ClassTw)) dict.ClassToEn[e.ClassTw] = e.ItemClass;
                        }
                    }
                    else if (tag == 'U')
                    {
                        string[] f = body.Split('\t');
                        UniqueEntry u = new UniqueEntry();
                        u.En = At(f, 0);
                        u.ZhCn = At(f, 1);
                        u.ZhTw = At(f, 2);
                        dict.AddUniqueKey(u.En, u);
                        dict.AddUniqueKey(u.ZhCn, u);
                        dict.AddUniqueKey(u.ZhTw, u);
                    }
                    else if (tag == 'G')
                    {
                        string[] f = body.Split('\t');
                        GemEntry g = new GemEntry();
                        g.Id = At(f, 0);
                        g.En = At(f, 1);
                        g.ZhCn = At(f, 2);
                        g.ZhTw = At(f, 3);
                        g.IsSupport = At(f, 4) == "1";
                        dict.AddGemKey(g.En, g);
                        dict.AddGemKey(g.ZhCn, g);
                        dict.AddGemKey(g.ZhTw, g);
                    }
                    else if (tag == 'T')
                    {
                        string[] f = body.Split('\t');
                        TradeStatEntry st = new TradeStatEntry();
                        st.Id = At(f, 0);
                        st.Type = At(f, 1);
                        st.En = At(f, 2);
                        st.ZhCn = At(f, 3);
                        st.ZhTw = At(f, 4);
                        string sc = At(f, 5);
                        if (!string.IsNullOrEmpty(sc)) st.Scope = sc.ToLowerInvariant();
                        st.InvertValue = At(f, 6) == "1";
                        string vars = At(f, 7);
                        string flags = At(f, 8);
                        if (!string.IsNullOrEmpty(vars))
                        {
                            string[] vparts = vars.Split('\u001f');
                            for (int vi = 0; vi < vparts.Length; vi++)
                            {
                                if (string.IsNullOrEmpty(vparts[vi])) continue;
                                st.VariantsCn.Add(vparts[vi]);
                                st.VariantsInvert.Add(vi < flags.Length && flags[vi] == '1');
                            }
                        }
                        // 不在此处做模板正则索引：N 行会直接灌入已规范化的 norm 桶
                        dict.StatById[st.Id] = st;
                    }
                    else if (tag == 'N')
                    {
                        string[] f = body.Split('\t');
                        if (f.Length >= 3) normRows.Add(new string[] { At(f, 0), At(f, 1), At(f, 2) });
                    }
                    else if (tag == 'S')
                    {
                        string[] f = body.Split('\t');
                        dict._extraStatTemplates.Add(new string[] { At(f, 0), At(f, 1), At(f, 2), At(f, 3) });
                    }
                    else if (tag == 'H')
                    {
                        string[] f = body.Split('\t');
                        string hKey = At(f, 0);
                        if (hKey.Length == 0) continue;
                        List<Dictionary<string, object>> hbucket;
                        if (!dict.CheatSheet.TryGetValue(hKey, out hbucket))
                        {
                            hbucket = new List<Dictionary<string, object>>();
                            dict.CheatSheet[hKey] = hbucket;
                        }
                        Dictionary<string, object> hm = new Dictionary<string, object>();
                        hm["name_cn"] = At(f, 1);
                        hm["name_en"] = At(f, 2);
                        hm["group"] = At(f, 3);
                        hbucket.Add(hm);
                    }
                    else if (tag == 'C')
                    {
                        string[] f = body.Split('\t');
                        string k = At(f, 0);
                        if (k.Length > 0) dict.ClassToTradeCategory[k] = At(f, 1);
                    }
                    else if (tag == 'R')
                    {
                        Dictionary<string, object> m = ser.Deserialize<Dictionary<string, object>>(body);
                        if (m != null) dict.MappinsRewards.Add(m);
                    }
                    else if (tag == 'W')
                    {
                        Dictionary<string, object> m = ser.Deserialize<Dictionary<string, object>>(body);
                        if (m != null) dict.WorldAreas.Add(m);
                    }
                }
                // P0-13：直接按已规范化的 norm 映射灌桶（0 次正则 / 0 次模板规范化，冷启动 < 150ms）
                for (int ni = 0; ni < normRows.Count; ni++)
                {
                    string[] nr = normRows[ni];
                    if (string.IsNullOrEmpty(nr[0]) || string.IsNullOrEmpty(nr[1])) continue;
                    TradeStatEntry st;
                    if (!dict.StatById.TryGetValue(nr[1], out st)) continue;
                    bool inv = nr.Length > 2 && nr[2] == "1";
                    dict.IndexNormalizedTemplate(nr[0], st.CloneWithInvert(inv));
                }
                dict.SeedCommonClassAliases();
                if (dict.StatById.Count == 0) return null;
                return dict;
            }
        }

        private static string GetStr(Dictionary<string, object> m, string k)
        {
            object v;
            if (m.TryGetValue(k, out v) && v != null) return v.ToString();
            return "";
        }
    }
}
