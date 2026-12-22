using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    /// <summary>定位 assets/rules 等随程序分发的规则文件（exe 同目录/项目根/工作目录向上回溯）。</summary>
    internal static class RuleFiles
    {
        public static string Resolve(string subDir, string fileName)
        {
            string rel = Path.Combine(subDir, fileName);
            List<string> roots = new List<string>();
            try { roots.Add(AppDomain.CurrentDomain.BaseDirectory); } catch (Exception) { }
            try { roots.Add(Environment.CurrentDirectory); } catch (Exception) { }
            for (int r = 0; r < roots.Count; r++)
            {
                string dir = roots[r];
                for (int up = 0; up < 5 && !string.IsNullOrEmpty(dir); up++)
                {
                    try
                    {
                        string cand = Path.Combine(Path.Combine(dir, "assets"), rel);
                        if (File.Exists(cand)) return cand;
                        DirectoryInfo parent = Directory.GetParent(dir);
                        dir = parent != null ? parent.FullName : null;
                    }
                    catch (Exception) { break; }
                }
            }
            return "";
        }
    }

    /// <summary>
    /// 智能词缀价值评估引擎（v3.3.0 精确 stat.id 权重版）：
    /// 读取 assets/rules/mod_weights.json：
    ///  - stat_weights：以精确 trade stat.id（stat_XXXXXXXX）为键的权重评分，彻底取代旧版宽松中文子串匹配；
    ///  - unique_core_mods：随机词缀传奇（泉井之心 / 妄想症 / 逆向之仪 / 时空之物 / 对偶等）核心/低价值词缀白名单；
    ///  - slot_bonus：按装备部位对核心属性做克制加权；
    ///  - auto_select：黄装 / 魔法装 / 珠宝默认只勾选权重最高的 2~3 条词缀。
    /// </summary>
    internal sealed class ModWeightEvaluator
    {
        public bool Loaded;

        public readonly Dictionary<string, double> TierBaseScores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        public readonly List<KeyValuePair<string, double>> LabelThresholds = new List<KeyValuePair<string, double>>();
        public readonly Dictionary<string, string> LabelText = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        public sealed class StatRule
        {
            public double Score = 45;
            public string Label = "";
            public string Group = "";
            public string Note = "";
            public bool Low = false;
        }

        public sealed class CoreModDef
        {
            public string Id = "";
            public string Label = "";
            public double BaseScore = 0;
            public List<string> StatIds = new List<string>();
        }

        public sealed class UniqueCoreDef
        {
            public string EnName = "";
            public string ZhCn = "";
            public readonly HashSet<string> CoreStatIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            public readonly HashSet<string> LowStatIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        }

        public readonly Dictionary<string, StatRule> StatWeights = new Dictionary<string, StatRule>(StringComparer.OrdinalIgnoreCase);
        public readonly List<CoreModDef> CoreMods = new List<CoreModDef>();
        public readonly Dictionary<string, UniqueCoreDef> UniqueCoreMods = new Dictionary<string, UniqueCoreDef>(StringComparer.OrdinalIgnoreCase);
        public readonly List<string> LowValueStatKeys = new List<string>();
        public readonly Dictionary<string, Dictionary<string, double>> SlotBonus = new Dictionary<string, Dictionary<string, double>>(StringComparer.OrdinalIgnoreCase);
        public double RollWeight = 0.35;
        public double AutoMinScore = 45;
        public int AutoMaxGear = 3;
        public int AutoMaxJewel = 2;
        public double UniqueCoreMinScore = 88;
        public readonly Dictionary<string, int> OpenPrefixBonus = new Dictionary<string, int>();
        public readonly Dictionary<string, int> OpenSuffixBonus = new Dictionary<string, int>();
        public readonly Dictionary<string, double> GradeMinScore = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> GradeLabel = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> GradeAdvice = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly List<KeyValuePair<string, string>> AdviceRules = new List<KeyValuePair<string, string>>();

        public static ModWeightEvaluator LoadDefault(string repoRoot)
        {
            string path;
            if (!string.IsNullOrEmpty(repoRoot)) path = Path.Combine(repoRoot, "assets", "rules", "mod_weights.json");
            else path = RuleFiles.Resolve("rules", "mod_weights.json");
            return LoadFromFile(path);
        }

        private static ModWeightEvaluator _instance;
        private static readonly object _instanceLock = new object();

        public static ModWeightEvaluator GetDefault()
        {
            lock (_instanceLock)
            {
                if (_instance == null) _instance = LoadDefault("");
                return _instance;
            }
        }

        public static void ResetDefault()
        {
            lock (_instanceLock) { _instance = null; }
        }

        public static ModWeightEvaluator LoadFromFile(string jsonPath)
        {
            ModWeightEvaluator ev = new ModWeightEvaluator();
            if (string.IsNullOrEmpty(jsonPath) || !File.Exists(jsonPath)) return ev;
            try
            {
                string raw = File.ReadAllText(jsonPath, Encoding.UTF8);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 8 * 1024 * 1024;
                Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(raw);
                if (root == null) return ev;

                Dictionary<string, object> tiers = root.ContainsKey("tier_base_scores") ? root["tier_base_scores"] as Dictionary<string, object> : null;
                if (tiers != null)
                {
                    foreach (KeyValuePair<string, object> kv in tiers)
                    {
                        double v;
                        if (TryNum(kv.Value, out v)) ev.TierBaseScores[kv.Key] = v;
                    }
                }

                double rw;
                if (root.ContainsKey("roll_weight") && TryNum(root["roll_weight"], out rw)) ev.RollWeight = rw;

                Dictionary<string, object> labels = root.ContainsKey("labels") ? root["labels"] as Dictionary<string, object> : null;
                if (labels != null)
                {
                    foreach (KeyValuePair<string, object> kv in labels)
                    {
                        Dictionary<string, object> lm = kv.Value as Dictionary<string, object>;
                        if (lm == null) continue;
                        double minScore;
                        if (lm.ContainsKey("min_score") && TryNum(lm["min_score"], out minScore))
                        {
                            string labelText = lm.ContainsKey("label") && lm["label"] != null ? lm["label"].ToString() : kv.Key;
                            ev.LabelText[kv.Key] = labelText;
                            ev.LabelThresholds.Add(new KeyValuePair<string, double>(kv.Key, minScore));
                        }
                    }
                    ev.LabelThresholds.Sort(delegate(KeyValuePair<string, double> a, KeyValuePair<string, double> b)
                    {
                        return b.Value.CompareTo(a.Value);
                    });
                }

                Dictionary<string, object> autoSel = root.ContainsKey("auto_select") ? root["auto_select"] as Dictionary<string, object> : null;
                if (autoSel != null)
                {
                    double v;
                    if (autoSel.ContainsKey("min_score") && TryNum(autoSel["min_score"], out v)) ev.AutoMinScore = v;
                    if (autoSel.ContainsKey("max_mods_gear") && TryNum(autoSel["max_mods_gear"], out v)) ev.AutoMaxGear = (int)Math.Round(v);
                    if (autoSel.ContainsKey("max_mods_jewel") && TryNum(autoSel["max_mods_jewel"], out v)) ev.AutoMaxJewel = (int)Math.Round(v);
                    if (autoSel.ContainsKey("unique_core_min_score") && TryNum(autoSel["unique_core_min_score"], out v)) ev.UniqueCoreMinScore = v;
                }

                // 精确 stat.id 权重表（唯一评分依据）
                Dictionary<string, object> sw = root.ContainsKey("stat_weights") ? root["stat_weights"] as Dictionary<string, object> : null;
                if (sw != null)
                {
                    foreach (KeyValuePair<string, object> kv in sw)
                    {
                        Dictionary<string, object> rm = kv.Value as Dictionary<string, object>;
                        if (rm == null) continue;
                        StatRule rule = new StatRule();
                        double sc;
                        if (rm.ContainsKey("score") && TryNum(rm["score"], out sc)) rule.Score = sc;
                        if (rm.ContainsKey("label") && rm["label"] != null) rule.Label = rm["label"].ToString();
                        if (rm.ContainsKey("group") && rm["group"] != null) rule.Group = rm["group"].ToString();
                        if (rm.ContainsKey("note") && rm["note"] != null) rule.Note = rm["note"].ToString();
                        rule.Low = string.Equals(rule.Label, "低价值", StringComparison.Ordinal) || rule.Group == "low";
                        string key = NormalizeStatKey(kv.Key);
                        if (key.Length > 0) ev.StatWeights[key] = rule;
                    }
                }

                // 随机词缀传奇核心/低价值词缀表
                Dictionary<string, object> uc = root.ContainsKey("unique_core_mods") ? root["unique_core_mods"] as Dictionary<string, object> : null;
                if (uc != null)
                {
                    foreach (KeyValuePair<string, object> kv in uc)
                    {
                        Dictionary<string, object> um = kv.Value as Dictionary<string, object>;
                        if (um == null) continue;
                        UniqueCoreDef def = new UniqueCoreDef();
                        def.EnName = kv.Key ?? "";
                        if (um.ContainsKey("zh_cn") && um["zh_cn"] != null) def.ZhCn = um["zh_cn"].ToString();
                        ArrayList coreIds = um.ContainsKey("core_stat_ids") ? um["core_stat_ids"] as ArrayList : null;
                        if (coreIds != null)
                        {
                            for (int i = 0; i < coreIds.Count; i++)
                            {
                                string k = NormalizeStatKey(coreIds[i] != null ? coreIds[i].ToString() : "");
                                if (k.Length > 0) def.CoreStatIds.Add(k);
                            }
                        }
                        ArrayList lowIds = um.ContainsKey("low_stat_ids") ? um["low_stat_ids"] as ArrayList : null;
                        if (lowIds != null)
                        {
                            for (int i = 0; i < lowIds.Count; i++)
                            {
                                string k = NormalizeStatKey(lowIds[i] != null ? lowIds[i].ToString() : "");
                                if (k.Length > 0) def.LowStatIds.Add(k);
                            }
                        }
                        ev.UniqueCoreMods[def.EnName] = def;
                        if (def.ZhCn.Length > 0) ev.UniqueCoreMods[def.ZhCn] = def;
                    }
                }

                // 装备部位加成
                Dictionary<string, object> sb = root.ContainsKey("slot_bonus") ? root["slot_bonus"] as Dictionary<string, object> : null;
                if (sb != null)
                {
                    foreach (KeyValuePair<string, object> kv in sb)
                    {
                        Dictionary<string, object> sm = kv.Value as Dictionary<string, object>;
                        if (sm == null) continue;
                        Dictionary<string, double> map = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
                        foreach (KeyValuePair<string, object> b in sm)
                        {
                            double bv;
                            if (TryNum(b.Value, out bv))
                            {
                                string k = NormalizeStatKey(b.Key);
                                if (k.Length > 0) map[k] = bv;
                            }
                        }
                        ev.SlotBonus[kv.Key] = map;
                    }
                }

                ArrayList cores = root.ContainsKey("core_mods") ? root["core_mods"] as ArrayList : null;
                if (cores != null)
                {
                    for (int i = 0; i < cores.Count; i++)
                    {
                        Dictionary<string, object> cm = cores[i] as Dictionary<string, object>;
                        if (cm == null) continue;
                        CoreModDef def = new CoreModDef();
                        if (cm.ContainsKey("id") && cm["id"] != null) def.Id = cm["id"].ToString();
                        if (cm.ContainsKey("label") && cm["label"] != null) def.Label = cm["label"].ToString();
                        double bs;
                        if (cm.ContainsKey("base_score") && TryNum(cm["base_score"], out bs)) def.BaseScore = bs;
                        ArrayList ids = cm.ContainsKey("stat_ids") ? cm["stat_ids"] as ArrayList : null;
                        if (ids != null)
                        {
                            for (int k = 0; k < ids.Count; k++)
                            {
                                string key = NormalizeStatKey(ids[k] != null ? ids[k].ToString() : "");
                                if (key.Length > 0) def.StatIds.Add(key);
                            }
                        }
                        ev.CoreMods.Add(def);
                    }
                }

                ArrayList lows = root.ContainsKey("low_value_patterns") ? root["low_value_patterns"] as ArrayList : null;
                if (lows != null)
                {
                    for (int i = 0; i < lows.Count; i++)
                    {
                        string key = NormalizeStatKey(lows[i] != null ? lows[i].ToString() : "");
                        if (key.Length > 0) ev.LowValueStatKeys.Add(key);
                    }
                }

                Dictionary<string, object> es = root.ContainsKey("empty_slot_bonuses") ? root["empty_slot_bonuses"] as Dictionary<string, object> : null;
                if (es != null)
                {
                    ReadIntMap(es.ContainsKey("open_prefix") ? es["open_prefix"] as Dictionary<string, object> : null, ev.OpenPrefixBonus);
                    ReadIntMap(es.ContainsKey("open_suffix") ? es["open_suffix"] as Dictionary<string, object> : null, ev.OpenSuffixBonus);
                }

                Dictionary<string, object> grades = root.ContainsKey("grades") ? root["grades"] as Dictionary<string, object> : null;
                if (grades != null)
                {
                    foreach (KeyValuePair<string, object> kv in grades)
                    {
                        Dictionary<string, object> gm = kv.Value as Dictionary<string, object>;
                        if (gm == null) continue;
                        double ms;
                        if (gm.ContainsKey("min_score") && TryNum(gm["min_score"], out ms)) ev.GradeMinScore[kv.Key] = ms;
                        if (gm.ContainsKey("label") && gm["label"] != null) ev.GradeLabel[kv.Key] = gm["label"].ToString();
                        if (gm.ContainsKey("advice") && gm["advice"] != null) ev.GradeAdvice[kv.Key] = gm["advice"].ToString();
                    }
                }

                ArrayList rules = root.ContainsKey("advice_rules") ? root["advice_rules"] as ArrayList : null;
                if (rules != null)
                {
                    for (int i = 0; i < rules.Count; i++)
                    {
                        Dictionary<string, object> rm = rules[i] as Dictionary<string, object>;
                        if (rm == null) continue;
                        string when = rm.ContainsKey("when") && rm["when"] != null ? rm["when"].ToString() : "";
                        string adv = rm.ContainsKey("advice") && rm["advice"] != null ? rm["advice"].ToString() : "";
                        if (when.Length > 0 && adv.Length > 0) ev.AdviceRules.Add(new KeyValuePair<string, string>(when, adv));
                    }
                }
                ev.Loaded = true;
            }
            catch (Exception)
            {
                ev.Loaded = false;
            }
            return ev;
        }

        private static void ReadIntMap(Dictionary<string, object> src, Dictionary<string, int> dst)
        {
            if (src == null) return;
            foreach (KeyValuePair<string, object> kv in src)
            {
                double v;
                if (TryNum(kv.Value, out v)) dst[kv.Key] = (int)Math.Round(v);
            }
        }

        private static bool TryNum(object o, out double v)
        {
            v = 0;
            if (o == null) return false;
            if (o is double) { v = (double)o; return true; }
            if (o is int) { v = (int)o; return true; }
            if (o is long) { v = (long)o; return true; }
            if (o is decimal) { v = (double)(decimal)o; return true; }
            return double.TryParse(o.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out v);
        }

        /// <summary>把任意形式的 stat id（explicit.stat_xxx / fractured.stat_xxx|opt）归一化为 stat_xxxxxxxx 键。</summary>
        public static string NormalizeStatKey(string statId)
        {
            if (string.IsNullOrEmpty(statId)) return "";
            string s = statId.Trim();
            int bar = s.IndexOf('|');
            if (bar > 0) s = s.Substring(0, bar);
            int idx = s.LastIndexOf("stat_", StringComparison.OrdinalIgnoreCase);
            if (idx >= 0) s = s.Substring(idx);
            return s.ToLowerInvariant();
        }

        public StatRule LookupStatRule(string statId)
        {
            string key = NormalizeStatKey(statId);
            if (key.Length == 0) return null;
            StatRule rule;
            if (StatWeights.TryGetValue(key, out rule)) return rule;
            // 兼容 core_mods 的精确 stat_ids 列表
            for (int i = 0; i < CoreMods.Count; i++)
            {
                CoreModDef def = CoreMods[i];
                for (int k = 0; k < def.StatIds.Count; k++)
                {
                    if (string.Equals(def.StatIds[k], key, StringComparison.OrdinalIgnoreCase))
                    {
                        StatRule r = new StatRule();
                        r.Score = def.BaseScore;
                        r.Label = def.Label;
                        r.Group = def.Id;
                        r.Low = def.BaseScore < 35;
                        return r;
                    }
                }
            }
            return null;
        }

        /// <summary>精确 stat.id 权重分（未知词缀返回 0，不再用中文子串猜测）。</summary>
        public double GetStatScore(string statId)
        {
            StatRule rule = LookupStatRule(statId);
            return rule != null ? rule.Score : 0;
        }

        public bool IsLowValueStat(string statId)
        {
            string key = NormalizeStatKey(statId);
            if (key.Length == 0) return false;
            for (int i = 0; i < LowValueStatKeys.Count; i++)
            {
                if (string.Equals(LowValueStatKeys[i], key, StringComparison.OrdinalIgnoreCase)) return true;
            }
            StatRule rule = LookupStatRule(statId);
            return rule != null && rule.Low;
        }

        private static string ItemSlotKey(ParsedItem item)
        {
            if (item == null) return "";
            string cls = ((item.ItemClassEn ?? "") + " " + (item.ItemClassRaw ?? "")).ToLowerInvariant();
            if (cls.IndexOf("jewel") >= 0 || cls.IndexOf("珠宝") >= 0) return "jewels";
            string[,] alias = new string[,] {
                { "quarterstaves", "quarterstaves" }, { "长棍", "quarterstaves" }, { "细杖", "quarterstaves" }, { "节杖", "quarterstaves" }, { "細杖", "quarterstaves" },
                { "crossbows", "crossbows" }, { "战弩", "crossbows" }, { "弩", "crossbows" },
                { "body armours", "body armours" }, { "胸甲", "body armours" },
                { "helmets", "helmets" }, { "头盔", "helmets" }, { "头部", "helmets" }, { "頭部", "helmets" },
                { "gloves", "gloves" }, { "手套", "gloves" },
                { "boots", "boots" }, { "鞋子", "boots" }, { "长靴", "boots" },
                { "tower shields", "shields" }, { "crest shields", "shields" }, { "bucklers", "shields" }, { "targes", "shields" }, { "shields", "shields" }, { "盾牌", "shields" },
                { "foci", "foci" }, { "法器", "foci" }, { "副手", "foci" },
                { "amulets", "amulets" }, { "项链", "amulets" }, { "項鍊", "amulets" },
                { "rings", "rings" }, { "戒指", "rings" },
                { "belts", "belts" }, { "腰带", "belts" }, { "腰帶", "belts" },
                { "bows", "bows" }, { "弓", "bows" },
                { "wands", "wands" }, { "法杖", "wands" },
                { "sceptres", "sceptres" }, { "权杖", "sceptres" }, { "權杖", "sceptres" },
                { "staves", "staves" }, { "长杖", "staves" }, { "長杖", "staves" },
                { "spears", "spears" }, { "战矛", "spears" }, { "长矛", "spears" }, { "長鋒", "spears" }
            };
            for (int i = 0; i < alias.GetLength(0); i++)
            {
                if (cls.IndexOf(alias[i, 0], StringComparison.Ordinal) >= 0) return alias[i, 1];
            }
            return "";
        }

        public double GetSlotBonus(ParsedItem item, string statId)
        {
            string slot = ItemSlotKey(item);
            if (slot.Length == 0) return 0;
            Dictionary<string, double> map;
            if (!SlotBonus.TryGetValue(slot, out map) || map == null) return 0;
            string key = NormalizeStatKey(statId);
            double bonus;
            return map.TryGetValue(key, out bonus) ? bonus : 0;
        }

        private UniqueCoreDef FindUniqueCore(ParsedItem item)
        {
            if (item == null || item.Rarity != "Unique") return null;
            string[] names = new string[] { item.NameEn ?? "", item.NameCn ?? "", item.NameRaw ?? "" };
            for (int i = 0; i < names.Length; i++)
            {
                string n = (names[i] ?? "").Trim();
                if (n.Length == 0) continue;
                UniqueCoreDef def;
                if (UniqueCoreMods.TryGetValue(n, out def)) return def;
                foreach (KeyValuePair<string, UniqueCoreDef> kv in UniqueCoreMods)
                {
                    if (kv.Key.Length >= 3 && n.IndexOf(kv.Key, StringComparison.OrdinalIgnoreCase) >= 0) return kv.Value;
                }
            }
            return null;
        }

        public bool IsUniqueCoreMod(ParsedItem item, ParsedMod m)
        {
            if (m == null) return false;
            if (m.InvertValue || m.PrimaryValue < 0) return false;
            string key = NormalizeStatKey(!string.IsNullOrEmpty(m.StatIdBase) ? m.StatIdBase : m.TradeStatId);
            UniqueCoreDef def = FindUniqueCore(item);
            if (def != null)
            {
                if (def.LowStatIds.Contains(key)) return false;
                if (def.CoreStatIds.Contains(key)) return true;
            }
            StatRule rule = LookupStatRule(key);
            return rule != null && !rule.Low && rule.Score >= UniqueCoreMinScore;
        }

        /// <summary>P1-7：通货/碎片/宝石/任务物品/地图类等非穿戴装备不参与词缀估值（绝不给出「C 级低价值建议分解」）。</summary>
        public static bool IsEquippableForScoring(ParsedItem item)
        {
            if (item == null) return false;
            string rarity = (item.Rarity ?? "").Trim();
            if (rarity.Length == 0) return false;
            if (string.Equals(rarity, "Currency", StringComparison.OrdinalIgnoreCase)
                || string.Equals(rarity, "Gem", StringComparison.OrdinalIgnoreCase)
                || string.Equals(rarity, "Divination Card", StringComparison.OrdinalIgnoreCase)) return false;
            string cls = ((item.ItemClassEn ?? "") + " " + (item.ItemClassRaw ?? "")).ToLowerInvariant();
            string[] nonGear = new string[] {
                "currency", "stackable", "gem", "quest", "fragment", "waystone", "breachstone", "tablet",
                "divination", "uncut", "relic", "omen", "catalyst", "distilled", "soul core", "sanctum",
                "通货", "宝石", "寶石", "任务", "任務", "碎片", "引路石", "石板", "裂隙石", "聖物", "圣物",
                "预兆", "預兆", "催化", "液化", "灵魂核心", "靈魂核心", "地图", "地圖", "魔镜", "魔鏡"
            };
            for (int i = 0; i < nonGear.Length; i++)
            {
                if (cls.IndexOf(nonGear[i], StringComparison.Ordinal) >= 0) return false;
            }
            return true;
        }

        public void EvaluateItem(ParsedItem item)
        {
            if (item == null) return;
            // P1-7：通货/碎片/宝石/任务物品直接跳过，不打分、不输出评级与分解建议
            if (!IsEquippableForScoring(item))
            {
                item.EquipmentScore = 0;
                item.EquipmentGrade = "";
                item.EquipmentAdvice = "";
                return;
            }
            double sumScore = 0;
            int scoredCount = 0;
            bool hasCore = false;
            bool hasHighTier = false;

            double coreMin = LabelMin("core", 88);
            double highTierMin = LabelMin("high_tier", 68);
            double normalMin = LabelMin("normal", 40);
            string coreLabel = LabelDisplay("core", "核心");
            string highTierLabel = LabelDisplay("high_tier", "有效");
            string normalLabel = LabelDisplay("normal", "普通");
            string lowLabel = LabelDisplay("low", "低价值");
            UniqueCoreDef uniqueCore = FindUniqueCore(item);

            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (m.Category != "explicit" && m.Category != "fractured" && m.Category != "desecrated" && m.Category != "sanctified") continue;

                double score;
                if (Loaded)
                {
                    score = 50;
                    if (m.Tier.HasValue)
                    {
                        double ts;
                        if (TierBaseScores.TryGetValue("T" + m.Tier.Value, out ts)) score = ts;
                    }
                    else if (TierBaseScores.ContainsKey("unknown"))
                    {
                        score = TierBaseScores["unknown"];
                    }

                    // === v3.3.0 核心：精确 stat.id 权重评分（禁止任何宽松中文子串匹配） ===
                    string statKey = NormalizeStatKey(!string.IsNullOrEmpty(m.StatIdBase) ? m.StatIdBase : m.TradeStatId);
                    StatRule rule = LookupStatRule(statKey);
                    bool modIsCore = false;
                    bool isNegativeDrawback = m.InvertValue || m.PrimaryValue < 0;
                    if (rule != null)
                    {
                        score = rule.Score;
                        score += GetSlotBonus(item, statKey);
                        bool uniqueBoostCore = false;
                        if (uniqueCore != null)
                        {
                            if (uniqueCore.LowStatIds.Contains(statKey)) score = Math.Min(score, 25);
                            else if (uniqueCore.CoreStatIds.Contains(statKey) && !isNegativeDrawback)
                            {
                                score = Math.Max(score, Math.Max(92, coreMin));
                                uniqueBoostCore = true;
                            }
                        }
                        if (rule.Low || IsLowValueStat(statKey)) score = Math.Min(score, 30);
                        if (isNegativeDrawback) score = Math.Min(score, 30);
                        if (score > 100) score = 100;
                        if (score < 0) score = 0;
                        if ((rule.Score >= coreMin || uniqueBoostCore) && score >= coreMin) modIsCore = true;
                    }
                    else
                    {
                        if (uniqueCore != null && uniqueCore.CoreStatIds.Contains(statKey) && !uniqueCore.LowStatIds.Contains(statKey) && !isNegativeDrawback)
                        {
                            score = Math.Max(92, coreMin);
                            modIsCore = true;
                        }
                        else
                        {
                            // 未收录的冷门词缀：只按 Tier + Roll 评分，最高封顶到「有效」，绝不误标核心加价
                            if (m.RollMin.HasValue && m.RollMax.HasValue && m.RollMax.Value > m.RollMin.Value && m.PrimaryValue != 0)
                            {
                                double span = m.RollMax.Value - m.RollMin.Value;
                                double ratio = span > 0 ? (m.PrimaryValue - m.RollMin.Value) / span : 0.5;
                                if (ratio < 0) ratio = 0;
                                if (ratio > 1) ratio = 1;
                                double rollFactor = 0.85 + 0.15 * ratio;
                                score = score * (1.0 - RollWeight + RollWeight * rollFactor);
                            }
                            if (score > highTierMin + 12) score = highTierMin + 12;
                        }
                        if (isNegativeDrawback) score = Math.Min(score, 30);
                        if (score > 100) score = 100;
                        if (score < 0) score = 0;
                    }

                    m.ValueScore = score;
                    string label = normalLabel;
                    if (modIsCore && score >= coreMin) { label = coreLabel; hasCore = true; }
                    else if (score >= highTierMin) { label = highTierLabel; hasHighTier = true; }
                    else if (score < normalMin) label = lowLabel;
                    m.ValueLabel = label;

                    sumScore += score;
                    scoredCount++;
                }
                else
                {
                    m.ValueScore = 50;
                    m.ValueLabel = normalLabel;
                    sumScore += 50;
                    scoredCount++;
                }
            }

            if (scoredCount == 0)
            {
                // 白底/无显性词缀的底材不打综合分，避免被标成「C 级低价值建议分解」
                item.EquipmentScore = 0;
                item.EquipmentGrade = "";
                item.EquipmentAdvice = "";
                return;
            }

            double baseScore = scoredCount > 0 ? sumScore / scoredCount : 40.0;
            if (hasCore) baseScore += 6;
            if (hasHighTier) baseScore += 2;

            // P2-2：20%Q DPS 使用完整 QualityDps20（含 ChaosDps，旧代码漏掉混沌伤）
            double dps20 = item.QualityDps20;
            if (dps20 <= 0 && (item.PhysDps20 + item.EleDps20 + item.ChaosDps) > 0) dps20 = item.PhysDps20 + item.EleDps20 + item.ChaosDps;
            if (dps20 >= 400) baseScore += 8;
            else if (dps20 >= 250) baseScore += 4;
            else if (dps20 >= 150) baseScore += 2;
            double def20 = (double)item.Armour20 + item.Evasion20 + item.EnergyShield20;
            if (def20 >= 1800) baseScore += 6;
            else if (def20 >= 1000) baseScore += 3;
            else if (def20 >= 500) baseScore += 1;

            // empty prefix / suffix bonus
            if (item.AffixKindsKnown)
            {
                int bonus;
                if (item.OpenPrefixes > 0 && OpenPrefixBonus.TryGetValue(item.OpenPrefixes.ToString(), out bonus)) baseScore += bonus;
                if (item.OpenSuffixes > 0 && OpenSuffixBonus.TryGetValue(item.OpenSuffixes.ToString(), out bonus)) baseScore += bonus;
            }
            if (baseScore > 100) baseScore = 100;
            if (baseScore < 0) baseScore = 0;

            item.EquipmentScore = baseScore;
            string grade = "C";
            string advice = "";
            if (Loaded && GradeMinScore.Count > 0)
            {
                string[] order = new string[] { "S", "A", "B", "C" };
                for (int i = 0; i < order.Length; i++)
                {
                    double ms;
                    if (GradeMinScore.TryGetValue(order[i], out ms) && baseScore >= ms)
                    {
                        grade = order[i];
                        break;
                    }
                }
                GradeAdvice.TryGetValue(grade, out advice);
            }
            else
            {
                if (baseScore >= 85) grade = "S";
                else if (baseScore >= 68) grade = "A";
                else if (baseScore >= 45) grade = "B";
                advice = grade == "S" ? "极品：建议摆价出售或收藏" : (grade == "A" ? "优质：建议标价出售" : (grade == "B" ? "过渡：自用或低价速出" : "低价值：分解或重铸"));
            }
            item.EquipmentGrade = grade;
            if (advice == null) advice = "";

            // P2-2：AdviceRules 完整覆盖 S/A/B/C —— open_prefix/open_suffix 规则按 "grade_in_AB" 覆盖到 B 级，grade_S/B/C 逐级命中
            if (item.AffixKindsKnown && (grade == "S" || grade == "A" || grade == "B"))
            {
                if (item.OpenSuffixes >= 1)
                {
                    string add = FindAdvice("open_suffix_ge_1_and_grade_in_AB");
                    if (add.Length > 0 && advice.IndexOf(add, StringComparison.Ordinal) < 0) advice = advice + "；" + add;
                }
                if (item.OpenPrefixes >= 1)
                {
                    string add = FindAdvice("open_prefix_ge_1_and_grade_in_AB");
                    if (add.Length > 0 && advice.IndexOf(add, StringComparison.Ordinal) < 0) advice = advice + "；" + add;
                }
            }
            if (grade == "S" || grade == "A" || grade == "B" || grade == "C")
            {
                string addG = FindAdvice("grade_" + grade);
                if (addG.Length > 0 && advice.IndexOf(addG, StringComparison.Ordinal) < 0) advice = advice + "；" + addG;
            }
            item.EquipmentAdvice = advice;
        }

        /// <summary>
        /// v3.3.0 分层自动勾选：
        ///  - 传奇：核心词缀（精确 stat.id 权重 >= UniqueCoreMinScore 或命中传奇核心词缀表）无论 Roll 高低都自动勾选；超上限词缀必选；符文不选；
        ///  - 黄装/魔法装/珠宝：按精确权重挑选价值最高的 2~3 条词缀（珠宝 2 条，其余 3 条），击杀回复/低价值词缀不自动勾。
        /// </summary>
        public void ApplyAutoSelection(ParsedItem item)
        {
            if (item == null || item.Mods == null) return;
            bool isUnique = item.Rarity == "Unique";
            bool isRareOrMagic = item.Rarity == "Rare" || item.Rarity == "Magic";
            bool isJewel = ItemSlotKey(item) == "jewels";
            int maxSel = isJewel ? AutoMaxJewel : AutoMaxGear;
            if (maxSel < 1) maxSel = 1;

            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (m == null) continue;
                bool isRune = string.Equals(m.Category, "rune", StringComparison.OrdinalIgnoreCase);
                if (isRune)
                {
                    m.Selected = false;
                    m.MinLocked = false;
                    continue;
                }
                if (isUnique)
                {
                    bool core = m.ValueScore >= UniqueCoreMinScore
                        || (m.ValueLabel ?? "").IndexOf("核心", StringComparison.Ordinal) >= 0
                        || IsUniqueCoreMod(item, m);
                    bool autoPick = !string.IsNullOrEmpty(m.TradeStatId) && (m.SuperRoll || core);
                    m.Selected = autoPick;
                    m.MinLocked = autoPick && m.PrimaryValue != 0;
                }
                else if (isRareOrMagic)
                {
                    m.Selected = false;
                    m.MinLocked = false;
                }
            }
            if (!isRareOrMagic) return;

            List<int> candIdx = new List<int>();
            List<double> candScore = new List<double>();
            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (m == null || string.IsNullOrEmpty(m.TradeStatId)) continue;
                if (string.Equals(m.Category, "rune", StringComparison.OrdinalIgnoreCase)) continue;
                bool highTier = ItemParser.IsHighTierMod(m);
                if (ItemParser.IsDefaultDisabledCategory(m.Category) && !highTier) continue;
                if (m.ValueScore < AutoMinScore && !highTier) continue;
                double rank = m.ValueScore + (highTier ? 4.0 : 0.0) + (m.SuperRoll ? 6.0 : 0.0);
                candIdx.Add(i);
                candScore.Add(rank);
            }
            // 简单选择排序取前 maxSel（按精确权重分排序）
            int take = Math.Min(maxSel, candIdx.Count);
            for (int a = 0; a < take; a++)
            {
                int best = a;
                for (int b = a + 1; b < candIdx.Count; b++)
                {
                    if (candScore[b] > candScore[best]) best = b;
                }
                if (best != a)
                {
                    int ti = candIdx[a]; candIdx[a] = candIdx[best]; candIdx[best] = ti;
                    double ts = candScore[a]; candScore[a] = candScore[best]; candScore[best] = ts;
                }
            }
            for (int a = 0; a < take; a++)
            {
                ParsedMod m = item.Mods[candIdx[a]];
                m.Selected = true;
            }
        }

        private double LabelMin(string key, double fallback)
        {
            for (int i = 0; i < LabelThresholds.Count; i++)
            {
                if (string.Equals(LabelThresholds[i].Key, key, StringComparison.OrdinalIgnoreCase)) return LabelThresholds[i].Value;
            }
            return fallback;
        }

        private string LabelDisplay(string key, string fallback)
        {
            string v;
            if (LabelText.TryGetValue(key, out v) && !string.IsNullOrEmpty(v)) return v;
            return fallback;
        }

        /// <summary>P1-7：从 mod_weights.json 的 advice_rules 实际读取建议文案（而非硬编码）。</summary>
        private string FindAdvice(string whenKey)
        {
            for (int i = 0; i < AdviceRules.Count; i++)
            {
                if (string.Equals(AdviceRules[i].Key, whenKey, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(AdviceRules[i].Value))
                {
                    return AdviceRules[i].Value;
                }
            }
            if (whenKey == "open_suffix_ge_1_and_grade_in_AB") return "有空余后缀，可用崇高石搏一条核心词缀";
            if (whenKey == "open_prefix_ge_1_and_grade_in_AB") return "有空余前缀，可用崇高石搏生命/精魂/伤害核心词缀";
            return "";
        }
    }
}
