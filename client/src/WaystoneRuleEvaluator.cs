using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    /// <summary>
    /// 引路石 / 先驱石板危险词缀预警引擎（模块 4.1）：
    /// 读取 assets/rules/waystone_mod_rules.json（可选被 %LocalAppData%/POE2-ToolBox/waystone_mod_rules.json 覆盖），
    /// 对词缀逐条匹配红/黄/绿规则，汇总数量/稀有度/引路石掉率/怪群规模，给出危险度评分与处理建议。
    /// </summary>
    internal sealed class WaystoneRuleEvaluator
    {
        public sealed class RuleDef
        {
            public string Id = "";
            public string Severity = "yellow"; // red | yellow | green
            public string Label = "";
            public string Reason = "";
            public List<string> Patterns = new List<string>();
        }

        /// <summary>P0-8：结构化命中规则 { severity, label, text }，供前端直接按 severity 上色（不再关键词猜测）。</summary>
        public sealed class MatchedRule
        {
            public string Severity = "yellow";
            public string Label = "";
            public string Text = "";

            public Dictionary<string, object> ToDto()
            {
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["severity"] = Severity ?? "";
                d["label"] = Label ?? "";
                d["text"] = Text ?? "";
                return d;
            }
        }

        public sealed class SummaryFieldDef
        {
            public string Key = "";
            public string Label = "";
            public List<string> Patterns = new List<string>();
        }

        public bool Loaded;
        public readonly Dictionary<string, string> SeverityAction = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> SeverityBanner = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly List<RuleDef> Rules = new List<RuleDef>();
        public readonly List<SummaryFieldDef> SummaryFields = new List<SummaryFieldDef>();
        public string SourcePath = "";

        private static WaystoneRuleEvaluator _instance;
        private static readonly object _instanceLock = new object();

        private static string _defaultRepoRoot = "";
        private static string _defaultDataDir = "";

        /// <summary>P1-10：由 MainForm 构造时注入 AppSettings.RepoRoot / DataDir，保证规则表只从受控目录加载。</summary>
        public static void ConfigureDefault(string repoRoot, string dataDir)
        {
            lock (_instanceLock)
            {
                _defaultRepoRoot = repoRoot ?? "";
                _defaultDataDir = dataDir ?? "";
                _instance = null;
            }
        }

        public static WaystoneRuleEvaluator GetDefault()
        {
            lock (_instanceLock)
            {
                if (_instance == null) _instance = LoadDefault(_defaultRepoRoot, _defaultDataDir);
                return _instance;
            }
        }

        public static void ResetDefault()
        {
            lock (_instanceLock) { _instance = null; }
        }

        public static WaystoneRuleEvaluator LoadDefault(string repoRoot)
        {
            return LoadDefault(repoRoot, "");
        }

        /// <summary>P1-10：优先按调用方的 DataDir（沙箱/用户配置目录）解析规则表，杜绝误读仓库外路径。</summary>
        public static WaystoneRuleEvaluator LoadDefault(string repoRoot, string dataDir)
        {
            if (!string.IsNullOrEmpty(dataDir))
            {
                try
                {
                    string sandboxRules = Path.Combine(Path.Combine(dataDir, "assets"), Path.Combine("rules", "waystone_mod_rules.json"));
                    if (File.Exists(sandboxRules))
                    {
                        WaystoneRuleEvaluator sb = LoadFromFile(sandboxRules);
                        if (sb.Loaded && sb.Rules.Count > 0) return sb;
                    }
                    string sandboxOv = Path.Combine(dataDir, "waystone_mod_rules.json");
                    if (File.Exists(sandboxOv))
                    {
                        WaystoneRuleEvaluator sb = LoadFromFile(sandboxOv);
                        if (sb.Loaded && sb.Rules.Count > 0) return sb;
                    }
                }
                catch (Exception) { }
            }
            string path;
            if (!string.IsNullOrEmpty(repoRoot)) path = Path.Combine(repoRoot, "assets", "rules", "waystone_mod_rules.json");
            else path = RuleFiles.Resolve("rules", "waystone_mod_rules.json");
            WaystoneRuleEvaluator ev = LoadFromFile(path);
            // P1-9：用户覆盖 %LocalAppData%\POE2-ToolBox\waystone_mod_rules.json —— 仅当未显式传入 dataDir（非沙箱/测试）时才允许读取，
            // 沙箱/测试调用严禁穿透读取宿主机路径。
            if (string.IsNullOrEmpty(dataDir))
            {
                try
                {
                    string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    if (!string.IsNullOrEmpty(local))
                    {
                        string ov = Path.Combine(Path.Combine(local, "POE2-ToolBox"), "waystone_mod_rules.json");
                        if (File.Exists(ov))
                        {
                            WaystoneRuleEvaluator over = LoadFromFile(ov);
                            if (over.Loaded && over.Rules.Count > 0)
                            {
                                over.SourcePath = ov;
                                return over;
                            }
                        }
                    }
                }
                catch (Exception) { }
            }
            return ev;
        }

        public static WaystoneRuleEvaluator LoadFromFile(string jsonPath)
        {
            WaystoneRuleEvaluator ev = new WaystoneRuleEvaluator();
            ev.SourcePath = jsonPath ?? "";
            if (string.IsNullOrEmpty(jsonPath) || !File.Exists(jsonPath)) return ev;
            try
            {
                string raw = File.ReadAllText(jsonPath, Encoding.UTF8);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 8 * 1024 * 1024;
                Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(raw);
                if (root == null) return ev;

                Dictionary<string, object> levels = root.ContainsKey("severity_levels") ? root["severity_levels"] as Dictionary<string, object> : null;
                if (levels != null)
                {
                    foreach (KeyValuePair<string, object> kv in levels)
                    {
                        Dictionary<string, object> lm = kv.Value as Dictionary<string, object>;
                        if (lm == null) continue;
                        if (lm.ContainsKey("action") && lm["action"] != null) ev.SeverityAction[kv.Key] = lm["action"].ToString();
                        if (lm.ContainsKey("banner") && lm["banner"] != null) ev.SeverityBanner[kv.Key] = lm["banner"].ToString();
                    }
                }

                ArrayList rules = root.ContainsKey("rules") ? root["rules"] as ArrayList : null;
                if (rules != null)
                {
                    for (int i = 0; i < rules.Count; i++)
                    {
                        Dictionary<string, object> rm = rules[i] as Dictionary<string, object>;
                        if (rm == null) continue;
                        RuleDef rd = new RuleDef();
                        if (rm.ContainsKey("id") && rm["id"] != null) rd.Id = rm["id"].ToString();
                        if (rm.ContainsKey("severity") && rm["severity"] != null) rd.Severity = rm["severity"].ToString().ToLowerInvariant();
                        if (rm.ContainsKey("label") && rm["label"] != null) rd.Label = rm["label"].ToString();
                        if (rm.ContainsKey("reason") && rm["reason"] != null) rd.Reason = rm["reason"].ToString();
                        rd.Patterns = SplitPatterns(rm.ContainsKey("patterns") ? rm["patterns"] : null);
                        if (rd.Patterns.Count > 0) ev.Rules.Add(rd);
                    }
                }

                ArrayList sfs = root.ContainsKey("summary_fields") ? root["summary_fields"] as ArrayList : null;
                if (sfs != null)
                {
                    for (int i = 0; i < sfs.Count; i++)
                    {
                        Dictionary<string, object> sm = sfs[i] as Dictionary<string, object>;
                        if (sm == null) continue;
                        SummaryFieldDef sd = new SummaryFieldDef();
                        if (sm.ContainsKey("key") && sm["key"] != null) sd.Key = sm["key"].ToString();
                        if (sm.ContainsKey("label") && sm["label"] != null) sd.Label = sm["label"].ToString();
                        sd.Patterns = SplitPatterns(sm.ContainsKey("patterns") ? sm["patterns"] : null);
                        if (sd.Key.Length > 0) ev.SummaryFields.Add(sd);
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

        private static List<string> SplitPatterns(object o)
        {
            List<string> list = new List<string>();
            if (o == null) return list;
            // JSON 里的 patterns 是字符串数组（ArrayList）；也兼容以 | ; 换行分隔的纯字符串
            System.Collections.IEnumerable seq = o as System.Collections.IEnumerable;
            if (seq != null && !(o is string))
            {
                foreach (object item in seq)
                {
                    if (item == null) continue;
                    string p = item.ToString().Trim().ToLowerInvariant();
                    if (p.Length >= 2) list.Add(p);
                }
                return list;
            }
            string s = o.ToString();
            string[] parts = s.Split(new char[] { '|', '；', ';', '\n', '\r' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < parts.Length; i++)
            {
                string p = parts[i].Trim().ToLowerInvariant();
                if (p.Length >= 2) list.Add(p);
            }
            return list;
        }

        /// <summary>对引路石/石板物件评估危险词缀，并把结果写入 ParsedItem 的预览字段。</summary>
        public void EvaluateItem(ParsedItem item)
        {
            if (item == null || item.Mods == null) return;
            if (item.WaystoneTier <= 0 && !item.IsTablet) return;

            List<string> warnings = new List<string>();
            List<MatchedRule> matched = new List<MatchedRule>();
            // P0-6：Section-1 Properties 已解析出的收益属性（数量/稀有度/掉率/怪群）单独记入 section1Keys；
            // 仅跳过 Section-1 已提供的同字段显性重复项，同字段多条显性词缀在 Summary 中正常累加。
            Dictionary<string, double> summary = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            HashSet<string> section1Keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (item.WaystoneSummary != null)
            {
                foreach (KeyValuePair<string, double> kv in item.WaystoneSummary)
                {
                    summary[kv.Key] = kv.Value;
                    section1Keys.Add(kv.Key);
                }
            }
            bool anyRed = false;
            bool anyYellow = false;
            bool anyGreen = false;
            int redCount = 0;
            int yellowCount = 0;
            int greenCount = 0;

            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                m.DangerHits.Clear();
                if (m.Category != "explicit" && m.Category != "implicit" && m.Category != "fractured" && m.Category != "desecrated") continue;
                string text = ((m.EnTemplate ?? "") + " " + (m.CleanText ?? "") + " " + (m.RawText ?? "")).ToLowerInvariant();
                if (text.Trim().Length == 0) continue;

                // summary fields numeric extraction (e.g. "物品数量提高 25%" / "25% increased Quantity of Items found")
                for (int s = 0; s < SummaryFields.Count; s++)
                {
                    SummaryFieldDef sd = SummaryFields[s];
                    bool hitField = false;
                    for (int p = 0; p < sd.Patterns.Count; p++)
                    {
                        if (text.IndexOf(sd.Patterns[p], StringComparison.Ordinal) >= 0) { hitField = true; break; }
                    }
                    if (!hitField) continue;
                    // 仅跳过 Section-1 已汇总的同字段显性重复项；同字段多条显性词缀正常累加（不再被 TryGetValue 死代码吞掉）
                    if (section1Keys.Contains(sd.Key)) continue;
                    double val = 0;
                    if (m.PrimaryValue != 0) val = Math.Abs(m.PrimaryValue);
                    else
                    {
                        Match num = Regex.Match(text, @"-?\d+(?:\.\d+)?");
                        if (num.Success) double.TryParse(num.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out val);
                    }
                    double cur;
                    if (!summary.TryGetValue(sd.Key, out cur)) cur = 0;
                    summary[sd.Key] = cur + val;
                }

                for (int r = 0; r < Rules.Count; r++)
                {
                    RuleDef rd = Rules[r];
                    bool hit = false;
                    for (int p = 0; p < rd.Patterns.Count; p++)
                    {
                        if (text.IndexOf(rd.Patterns[p], StringComparison.Ordinal) >= 0) { hit = true; break; }
                    }
                    if (!hit) continue;
                    m.DangerHits.Add(new Dictionary<string,object>{{"rule_id",rd.Id},{"severity",rd.Severity},{"label",rd.Label},{"text",m.CleanText??m.RawText??""}});
                    string tag = "[" + SeverityBannerText(rd.Severity) + "] " + rd.Label;
                    if (!warnings.Contains(tag)) warnings.Add(tag);
                    // P0-8：结构化命中规则（按 severity+label 去重，text 取首条命中词缀的中文原文）
                    bool exists = false;
                    for (int k = 0; k < matched.Count; k++)
                    {
                        if (matched[k].Severity == rd.Severity && matched[k].Label == rd.Label) { exists = true; break; }
                    }
                    if (!exists)
                    {
                        MatchedRule mr = new MatchedRule();
                        mr.Severity = rd.Severity;
                        mr.Label = rd.Label;
                        string clean = !string.IsNullOrEmpty(m.CleanText) ? m.CleanText : (!string.IsNullOrEmpty(m.RawText) ? m.RawText : m.EnTemplate);
                        mr.Text = (clean ?? "").Trim();
                        matched.Add(mr);
                    }
                    if (rd.Severity == "red") { anyRed = true; redCount++; }
                    else if (rd.Severity == "yellow") { anyYellow = true; yellowCount++; }
                    else { anyGreen = true; greenCount++; }
                }
            }

            double danger = 0;
            danger += redCount * 40;
            danger += yellowCount * 15;
            danger -= greenCount * 10;
            if (danger < 0) danger = 0;
            if (danger > 100) danger = 100;

            string level = "none";
            string advice = "";
            if (anyRed)
            {
                level = "red";
                SeverityAction.TryGetValue("red", out advice);
                if (string.IsNullOrEmpty(advice)) advice = "存在危险词缀，建议直接扔掉或重铸";
            }
            else if (anyYellow)
            {
                level = "yellow";
                SeverityAction.TryGetValue("yellow", out advice);
                if (string.IsNullOrEmpty(advice)) advice = "存在高风险词缀，量力而行";
            }
            else if (anyGreen)
            {
                level = "green";
                SeverityAction.TryGetValue("green", out advice);
                if (string.IsNullOrEmpty(advice)) advice = "安全高收益词缀，值得刷完";
            }

            item.WaystoneDangerScore = danger;
            item.WaystoneDangerLevel = level;
            item.WaystoneWarnings = warnings;
            item.WaystoneMatchedRules = matched;
            item.WaystoneDangerAdvice = advice ?? "";
            item.WaystoneSummary = summary;
        }

        private string SeverityBannerText(string severity)
        {
            string b;
            if (SeverityBanner.TryGetValue(severity, out b) && !string.IsNullOrEmpty(b)) return b;
            if (severity == "red") return "危险";
            if (severity == "yellow") return "谨慎";
            if (severity == "green") return "安全";
            return severity ?? "";
        }
    }
}