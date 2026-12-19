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
    /// 智能词缀价值评估引擎（模块 4.3）：
    /// 读取 assets/rules/mod_weights.json，结合 Tier、Roll 百分比、核心词缀表、空前后缀数量，
    /// 为每条词缀打上「核心加价 / 高阶T1 / 一般 / 低价值」标签并给出综合装备评级与留/卖/工艺建议。
    /// </summary>
    internal sealed class ModWeightEvaluator
    {
        public bool Loaded;

        // tier key (T1..T5/unknown) -> base score
        public readonly Dictionary<string, double> TierBaseScores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        // label key -> min score
        public readonly List<KeyValuePair<string, double>> LabelThresholds = new List<KeyValuePair<string, double>>();
        public readonly Dictionary<string, string> LabelText = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        // core mod: label -> (base score, patterns)
        public sealed class CoreModDef
        {
            public string Label = "";
            public double BaseScore = 0;
            public List<string> Patterns = new List<string>();
        }
        public readonly List<CoreModDef> CoreMods = new List<CoreModDef>();
        public readonly List<string> LowValuePatterns = new List<string>();
        public double RollWeight = 0.35;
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

                ArrayList cores = root.ContainsKey("core_mods") ? root["core_mods"] as ArrayList : null;
                if (cores != null)
                {
                    for (int i = 0; i < cores.Count; i++)
                    {
                        Dictionary<string, object> cm = cores[i] as Dictionary<string, object>;
                        if (cm == null) continue;
                        CoreModDef def = new CoreModDef();
                        if (cm.ContainsKey("label") && cm["label"] != null) def.Label = cm["label"].ToString();
                        double bs;
                        if (cm.ContainsKey("base_score") && TryNum(cm["base_score"], out bs)) def.BaseScore = bs;
                        ArrayList pats = cm.ContainsKey("patterns") ? cm["patterns"] as ArrayList : null;
                        if (pats != null)
                        {
                            for (int k = 0; k < pats.Count; k++)
                            {
                                if (pats[k] != null) def.Patterns.Add(pats[k].ToString().ToLowerInvariant());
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
                        if (lows[i] != null) ev.LowValuePatterns.Add(lows[i].ToString().ToLowerInvariant());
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
            double highTierMin = LabelMin("high_tier", 70);
            double normalMin = LabelMin("normal", 42);
            string coreLabel = LabelDisplay("core", "核心加价");
            string highTierLabel = LabelDisplay("high_tier", "高阶T1");
            string normalLabel = LabelDisplay("normal", "一般");
            string lowLabel = LabelDisplay("low", "低价值");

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

                    // roll percent factor (higher roll inside RollMin..RollMax → up to +15%)，单次加权，修复旧版 rollFactor 双乘
                    if (m.RollMin.HasValue && m.RollMax.HasValue && m.RollMax.Value > m.RollMin.Value && Math.Abs(m.PrimaryValue) > 0)
                    {
                        double span = m.RollMax.Value - m.RollMin.Value;
                        double ratio = span > 0 ? (Math.Abs(m.PrimaryValue) - m.RollMin.Value) / span : 0.5;
                        if (ratio < 0) ratio = 0;
                        if (ratio > 1) ratio = 1;
                        double rollFactor = 0.85 + 0.15 * ratio;
                        score = score * (1.0 - RollWeight + RollWeight * rollFactor);
                    }

                    string en = (m.EnTemplate ?? "").ToLowerInvariant();
                    string cn = (m.CleanText ?? "").ToLowerInvariant();
                    string tx = en + " " + cn;

                    // per-mod hasCore（旧版与整体 hasCore 共用变量导致泄露：一条核心词缀会让同件装备所有高分词缀都标「核心加价」）
                    bool modIsCore = false;
                    for (int c = 0; c < CoreMods.Count; c++)
                    {
                        CoreModDef def = CoreMods[c];
                        bool hit = false;
                        for (int p = 0; p < def.Patterns.Count; p++)
                        {
                            if (def.Patterns[p].Length >= 2 && tx.IndexOf(def.Patterns[p], StringComparison.Ordinal) >= 0) { hit = true; break; }
                        }
                        if (hit)
                        {
                            if (def.BaseScore > score) score = def.BaseScore;
                            if (def.BaseScore >= coreMin) modIsCore = true;
                            break;
                        }
                    }

                    bool isLow = false;
                    for (int l = 0; l < LowValuePatterns.Count; l++)
                    {
                        if (LowValuePatterns[l].Length >= 2 && tx.IndexOf(LowValuePatterns[l], StringComparison.Ordinal) >= 0) { isLow = true; break; }
                    }
                    if (m.InvertValue) { isLow = true; }
                    if (isLow && score > 30) score = 30;
                    if (score > 100) score = 100;
                    if (score < 0) score = 0;

                    m.ValueScore = score;
                    string label = normalLabel;
                    if (modIsCore && score >= coreMin) { label = coreLabel; hasCore = true; }
                    else if (m.Tier.HasValue && m.Tier.Value <= 2 && score >= highTierMin) { label = highTierLabel; hasHighTier = true; }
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