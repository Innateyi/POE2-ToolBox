using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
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
    }

    internal sealed class TrilingualDict
    {
        public string SchemaVersion;
        public string GameVersion;
        public string BuildId;
        public string GeneratedAt;

        public readonly Dictionary<string, BaseItemEntry> BaseByKey = new Dictionary<string, BaseItemEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, BaseItemEntry> BaseByMetadata = new Dictionary<string, BaseItemEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, UniqueEntry> UniqueByKey = new Dictionary<string, UniqueEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, GemEntry> GemByKey = new Dictionary<string, GemEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> ClassToEn = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, List<TradeStatEntry>> StatByNormTemplate = new Dictionary<string, List<TradeStatEntry>>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, TradeStatEntry> StatById = new Dictionary<string, TradeStatEntry>(StringComparer.OrdinalIgnoreCase);
        public readonly List<Dictionary<string, object>> MappinsRewards = new List<Dictionary<string, object>>();
        public readonly List<Dictionary<string, object>> WorldAreas = new List<Dictionary<string, object>>();

        // Toolbox annotation stripping regexes (matches M1.2 poe2_price_labels.py + deco + star tags)
        private static readonly Regex ReColorMarkup = new Regex(@"<[A-Za-z][A-Za-z0-9_:,()+\-\s]*>\{([^{}]*)\}", RegexOptions.Compiled);
        private static readonly Regex RePriceText = new Regex(@"~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]", RegexOptions.Compiled);
        private static readonly Regex RePrefixMarkupPrice = new Regex(@"^\s*\[(?:~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]|[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE](?:\s+[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]){0,2})\|(.+)\]\s*$", RegexOptions.Compiled);
        private static readonly Regex ReSuffixPrice = new Regex(@"(?:[ \t]*\[<<~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]>>\]|[ \t]*\[~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]\| \]|[ \t]*<<\[~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]\]>>|(?:[ \t]*|\r?\n)\[(?:~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]|[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE](?:\s+[普魔稀]~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE]){0,2})\]|=~?(?:<1|[0-9]+(?:\.[0-9]+)?)[CDE])(?=\s*$)", RegexOptions.Compiled);
        private static readonly Regex ReEssenceTierTag = new Regex(@"\s*\[L[1-4]\]\s*", RegexOptions.Compiled);
        private static readonly Regex ReStarBadge = new Regex(@"\s*(?:\[★+\]|\[☆+\]|★+|☆+|♥+)\s*", RegexOptions.Compiled);
        private static readonly Regex ReInlineTooltipLink = new Regex(@"\[[^|\[\]]+\|([^\[\]]+)\]", RegexOptions.Compiled);
        private static readonly Regex ReNumberToken = new Regex(@"[+\-]?\d+(?:\.\d+)?", RegexOptions.Compiled);
        private static readonly Regex ReSpaces = new Regex(@"\s+", RegexOptions.Compiled);
        private static readonly Regex ReSpaceAroundCjkOrSym = new Regex(@"(?<=[\u4e00-\u9fff#%+\-])\s+|\s+(?=[\u4e00-\u9fff#%+\-])", RegexOptions.Compiled);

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
            // 2. Strip bracket/overlay/equals/markup price annotations iteratively
            for (int i = 0; i < 6; i++)
            {
                string before = s;
                s = ReSuffixPrice.Replace(s, "");
                Match pm = RePrefixMarkupPrice.Match(s);
                if (pm.Success)
                {
                    s = pm.Groups[1].Value;
                }
                if (s == before) break;
            }
            // 3. Strip essence tier markers [L1]~[L4], star/heart decorations (★★, ♥♥♥, [★], [☆])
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
            string s = StripToolboxAnnotations(text);
            // Strip trailing stat qualifiers like (implicit), (enchant), (rune), (fractured), (desecrated), (augmented), (crafted)
            s = Regex.Replace(s, @"\s*\((?:implicit|enchant|rune|fractured|desecrated|augmented|crafted|固定|附魔|符文|破裂|亵渎|已强化|工艺|固定詞綴|附魔詞綴|符文詞綴|已強化)\)\s*$", "", RegexOptions.IgnoreCase);
            // Strip Ctrl+Alt+C roll ranges like (10-15) or (10.5-15.2) or (-5-10)
            s = Regex.Replace(s, @"\([+\-]?\d+(?:\.\d+)?\s*[-–—~]\s*[+\-]?\d+(?:\.\d+)?\)", "");
            // Strip Ctrl+Alt+C single-value range tags like (10)
            s = Regex.Replace(s, @"\(\d+(?:\.\d+)?\)", "");
            // Strip "+/-" directly before "#" in templates so "+#%" and "#%" collapse cleanly
            s = s.Replace("+#", "#").Replace("-#", "#");
            List<double> nums = extractedNumbers;
            s = ReNumberToken.Replace(s, delegate(Match m)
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
            s = ReSpaces.Replace(s, " ").Trim();
            s = ReSpaceAroundCjkOrSym.Replace(s, "");
            return s;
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
                    dict.StatById[st.Id] = st;
                    dict.IndexStatTemplate(st.En, st);
                    dict.IndexStatTemplate(st.ZhCn, st);
                    dict.IndexStatTemplate(st.ZhTw, st);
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
                    for (int j = 0; j < tids.Count; j++)
                    {
                        string tid = tids[j] != null ? tids[j].ToString() : "";
                        if (string.IsNullOrEmpty(tid)) continue;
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
                        }
                        dict.IndexStatTemplate(en, existing);
                        dict.IndexStatTemplate(cn, existing);
                        dict.IndexStatTemplate(tw, existing);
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
            if (!BaseByKey.ContainsKey(clean)) BaseByKey[clean] = e;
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
            if (string.IsNullOrEmpty(tpl)) return;
            List<double> ignored;
            string norm = NormalizeStatTemplate(tpl, out ignored);
            if (string.IsNullOrEmpty(norm)) return;
            List<TradeStatEntry> bucket;
            if (!StatByNormTemplate.TryGetValue(norm, out bucket))
            {
                bucket = new List<TradeStatEntry>();
                StatByNormTemplate[norm] = bucket;
            }
            for (int i = 0; i < bucket.Count; i++)
            {
                if (bucket[i].Id == st.Id) return;
            }
            bucket.Add(st);
        }

        public TradeStatEntry FindBestStatMatch(string rawLine, string preferredType, out List<double> numbers)
        {
            string norm = NormalizeStatTemplate(rawLine, out numbers);
            if (string.IsNullOrEmpty(norm)) return null;
            List<TradeStatEntry> candidates;
            if (!StatByNormTemplate.TryGetValue(norm, out candidates) || candidates == null || candidates.Count == 0)
            {
                return null;
            }
            if (!string.IsNullOrEmpty(preferredType))
            {
                for (int i = 0; i < candidates.Count; i++)
                {
                    if (string.Equals(candidates[i].Type, preferredType, StringComparison.OrdinalIgnoreCase))
                    {
                        return candidates[i];
                    }
                }
            }
            for (int i = 0; i < candidates.Count; i++)
            {
                if (string.Equals(candidates[i].Type, "explicit", StringComparison.OrdinalIgnoreCase))
                {
                    return candidates[i];
                }
            }
            return candidates[0];
        }

        private static string GetStr(Dictionary<string, object> m, string k)
        {
            object v;
            if (m.TryGetValue(k, out v) && v != null) return v.ToString();
            return "";
        }
    }
}
