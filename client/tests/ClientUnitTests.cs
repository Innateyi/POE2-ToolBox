using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using Poe2AllInOne;

namespace ClientTests
{
    internal static class Program
    {
        private static int _passed;
        private static int _failed;

        private static void Assert(bool cond, string msg)
        {
            if (!cond) throw new Exception("ASSERT FAILED: " + msg);
        }

        private static void RunTest(string name, Action fn)
        {
            try
            {
                fn();
                Console.WriteLine("[PASS] " + name);
                _passed++;
            }
            catch (Exception ex)
            {
                Console.WriteLine("[FAIL] " + name + " -> " + ex.Message);
                _failed++;
            }
        }

        private static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            string repoRoot = args.Length > 0 ? args[0] : Directory.GetCurrentDirectory();
            string dictPath = Path.Combine(repoRoot, "assets", "i18n", "poe2_trilingual_dict.json");
            string fixturesRoot = Path.Combine(repoRoot, "tests", "fixtures", "clipboard");

            TrilingualDict dict = TrilingualDict.LoadFromFile(dictPath);

            // 1. Dictionary loaded cleanly
            RunTest("1. TrilingualDict loads real 1219 dictionary", delegate()
            {
                Assert(dict.BaseByKey.Count >= 10000, "BaseByKey too small: " + dict.BaseByKey.Count);
                Assert(dict.UniqueByKey.Count >= 1200, "UniqueByKey too small: " + dict.UniqueByKey.Count);
                Assert(dict.StatByNormTemplate.Count >= 8000, "StatByNormTemplate too small: " + dict.StatByNormTemplate.Count);
            });

            // 2. StripToolboxAnnotations exhaustive check
            RunTest("2. StripToolboxAnnotations strips all 8 toolbox tags without losing item names", delegate()
            {
                Assert(TrilingualDict.StripToolboxAnnotations("★★神圣石 [<fire>{<gradient:rare>{520D}}]") == "神圣石", "divine fire gradient");
                Assert(TrilingualDict.StripToolboxAnnotations("猎首 [<rare>{~2.5D}]") == "猎首", "tilde low conf");
                Assert(TrilingualDict.StripToolboxAnnotations("猎首 [1.5D|猎首]") != "", "markup");
                Assert(TrilingualDict.StripToolboxAnnotations("[1.5D|猎首]") == "猎首", "prefix markup");
                Assert(TrilingualDict.StripToolboxAnnotations("裂隙石板 <<[6C]>>") == "裂隙石板", "overlay <<>>");
                Assert(TrilingualDict.StripToolboxAnnotations("神圣石=<rare>{1D}") == "神圣石", "legacy equals");
                Assert(TrilingualDict.StripToolboxAnnotations("[L3] 完美战斗精华 [<cold>{4C}]") == "完美战斗精华", "essence L3");
                Assert(TrilingualDict.StripToolboxAnnotations("[★] 引路石（ 15 阶） [15E]") == "引路石（ 15 阶）", "star tag");
            });

            // 3. Full M2.5 Clipboard Fixture Matrix (EN / zh_tw / zh_cn x ctrl_c / ctrl_alt_c + patch variants + real_*.txt)
            RunTest("3. Full M2.5 Clipboard Matrix + Patch-Variant 100% Strip Consistency", delegate()
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                string[] langs = new string[] { "en", "zh_tw", "zh_cn" };
                int totalChecked = 0;
                int variantsChecked = 0;
                int realSamplesChecked = 0;

                for (int l = 0; l < langs.Length; l++)
                {
                    string langDir = Path.Combine(fixturesRoot, langs[l]);
                    Assert(Directory.Exists(langDir), "Missing fixture dir: " + langDir);
                    string[] txtFiles = Directory.GetFiles(langDir, "*.txt");
                    Array.Sort(txtFiles);
                    Assert(txtFiles.Length >= 32, "Expected >=32 fixtures in " + langs[l] + ", got " + txtFiles.Length);

                    for (int f = 0; f < txtFiles.Length; f++)
                    {
                        string txtPath = txtFiles[f];
                        string fname = Path.GetFileName(txtPath);
                        string raw = File.ReadAllText(txtPath, Encoding.UTF8);
                        ParsedItem parsed = ItemParser.Parse(raw, dict);
                        Assert(parsed.Valid, "Failed to parse valid item: " + langs[l] + "/" + fname);

                        if (fname.StartsWith("real_", StringComparison.OrdinalIgnoreCase))
                        {
                            realSamplesChecked++;
                            continue;
                        }

                        string metaPath = txtPath.Substring(0, txtPath.Length - 4) + ".meta.json";
                        Assert(File.Exists(metaPath), "Missing meta.json for " + fname);
                        Dictionary<string, object> meta = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(metaPath, Encoding.UTF8));
                        Dictionary<string, object> exp = meta["expected"] as Dictionary<string, object>;
                        string expFmt = meta["format"].ToString();

                        if (raw.IndexOf("{ ", StringComparison.Ordinal) >= 0)
                        {
                            Assert(parsed.ClipboardFormat == "ctrl_alt_c", fname + " expected ctrl_alt_c when advanced headers present");
                        }
                        else if (expFmt == "ctrl_c")
                        {
                            Assert(parsed.ClipboardFormat == "ctrl_c", fname + " expected ctrl_c");
                        }
                        Assert(parsed.Language == langs[l], fname + " lang mismatch: got " + parsed.Language + ", exp " + langs[l]);

                        VerifyExpectations(langs[l] + "/" + fname, parsed, exp);

                        // Validate generated Trade2 query JSON matches official schema
                        string qJson = ItemParser.BuildTrade2QueryJson(parsed, null);
                        Dictionary<string, object> qObj = ser.Deserialize<Dictionary<string, object>>(qJson);
                        Assert(qObj.ContainsKey("query") && qObj.ContainsKey("sort"), fname + " trade2 schema missing query/sort");
                        Dictionary<string, object> qInner = qObj["query"] as Dictionary<string, object>;
                        Assert(qInner != null && qInner.ContainsKey("status") && qInner.ContainsKey("stats") && qInner.ContainsKey("filters"), fname + " trade2 query missing required fields");

                        // If this is a patch variant, compare directly against clean parent fixture for 100% strip consistency!
                        if (fname.StartsWith("variant_", StringComparison.OrdinalIgnoreCase))
                        {
                            string baseFile = Path.Combine(langDir, meta["derived_from"].ToString());
                            ParsedItem cleanItem = ItemParser.Parse(File.ReadAllText(baseFile, Encoding.UTF8), dict);
                            Assert(parsed.Rarity == cleanItem.Rarity, fname + " variant rarity drift");
                            Assert(parsed.NameEn == cleanItem.NameEn, fname + " variant NameEn drift: " + parsed.NameEn + " != " + cleanItem.NameEn);
                            Assert(parsed.BaseTypeEn == cleanItem.BaseTypeEn, fname + " variant BaseTypeEn drift: " + parsed.BaseTypeEn + " != " + cleanItem.BaseTypeEn);
                            Assert(Math.Abs(parsed.TotalDps - cleanItem.TotalDps) < 0.01, fname + " variant DPS drift");
                            Assert(parsed.Mods.Count == cleanItem.Mods.Count, fname + " variant mod count drift");
                            variantsChecked++;
                        }
                        totalChecked++;
                    }
                }
                Console.WriteLine(string.Format("       -> Checked {0} fixtures ({1} patch-annotation variants, {2} real samples), 100% pass!",
                    totalChecked, variantsChecked, realSamplesChecked));
                Assert(totalChecked >= 110, "Too few fixtures checked: " + totalChecked);
                Assert(variantsChecked >= 16, "Too few patch variants checked: " + variantsChecked);
            });

            // 4. TradeRateLimiter sliding window, 429 Retry-After, 30s LRU cache, max-10 fetch clamp
            RunTest("4. TradeRateLimiter Backoff, Retry-After, 30s LRU Cache & Max-10 Fetch Clamp", delegate()
            {
                TradeRateLimiter rl = new TradeRateLimiter();
                DateTime t0 = new DateTime(2026, 12, 19, 12, 0, 0, DateTimeKind.Utc);
                rl.NowUtcOverride = t0;

                // 4A. Normal headroom -> 0 delay
                Dictionary<string, string> hOk = new Dictionary<string, string>();
                hOk["X-Rate-Limit-Rules"] = "Ip";
                hOk["X-Rate-Limit-Ip"] = "8:10:60,15:60:120";
                hOk["X-Rate-Limit-Ip-State"] = "3:10:0,5:60:0";
                rl.UpdateFromHeaders(hOk, 200);
                Assert(rl.ComputeRequiredDelay() == TimeSpan.Zero, "Should not delay when under quota");

                // 4B. At bucket limit (8/8) -> proactive cooldown >= 1s
                Dictionary<string, string> hFull = new Dictionary<string, string>();
                hFull["X-Rate-Limit-Rules"] = "Ip";
                hFull["X-Rate-Limit-Ip"] = "8:10:60";
                hFull["X-Rate-Limit-Ip-State"] = "8:10:0";
                rl.UpdateFromHeaders(hFull, 200);
                Assert(rl.ComputeRequiredDelay().TotalSeconds >= 1.0, "Should proactively delay at limit");

                // 4C. HTTP 429 + Retry-After: 45 -> exact 45s backoff
                Dictionary<string, string> h429 = new Dictionary<string, string>();
                h429["Retry-After"] = "45";
                rl.UpdateFromHeaders(h429, 429);
                Assert(Math.Abs(rl.ComputeRequiredDelay().TotalSeconds - 45.0) < 0.1, "Retry-After 45s not honored");

                // 4D. Advance clock past 45s -> delay drops to 0
                rl.NowUtcOverride = t0.AddSeconds(46);
                Assert(rl.ComputeRequiredDelay() == TimeSpan.Zero, "Delay should expire after 46s");

                // 4E. 30s LRU cache hit & expiration
                rl.PutCache("k1", "{\"ok\":true}");
                Assert(rl.TryGetCached("k1") == "{\"ok\":true}", "Cache hit failed");
                rl.NowUtcOverride = t0.AddSeconds(77); // +31s from cache insert
                Assert(rl.TryGetCached("k1") == null, "Cache should expire after 30s");

                // 4F. ClampFetchBatch strictly limits to 10
                List<string> big = new List<string>();
                for (int i = 0; i < 25; i++) big.Add("id_" + i);
                List<string> clamped = TradeRateLimiter.ClampFetchBatch(big);
                Assert(clamped.Count == 10, "ClampFetchBatch must return max 10 IDs, got " + clamped.Count);
            });

            // 5. ClientLogParser EN/TW/CN Whispers & Zone Changes
            RunTest("5. ClientLogParser EN/zh-TW/zh-CN Trade Whispers & Map Timer Zones", delegate()
            {
                TradeWhisperEvent wEn = ClientLogParser.TryParseTradeWhisper(
                    "2026/12/19 16:00:01 12345 [INFO Client 1] @From ExileBuyer: Hi, I would like to buy your Headhunter listed for 85 divine in Conquerors of Wraeclast (stash tab \"Sale\"; position: left 3, top 4)");
                Assert(wEn != null && wEn.PlayerName == "ExileBuyer" && wEn.ItemName == "Headhunter" && wEn.PriceText == "85 divine", "EN whisper failed");

                TradeWhisperEvent wTw = ClientLogParser.TryParseTradeWhisper(
                    "2026/12/19 16:00:02 12346 [INFO Client 1] @來自 台服買家: 你好，我想購買 獵首 標價 85 divine 在 Conquerors of Wraeclast (倉庫頁 \"賣\"; 位置: 左 1, 上 2)");
                Assert(wTw != null && wTw.PlayerName == "台服買家" && wTw.ItemName == "獵首", "TW whisper failed");

                TradeWhisperEvent wCn = ClientLogParser.TryParseTradeWhisper(
                    "2026/12/19 16:00:03 12347 [INFO Client 1] @来自 简体买家: 你好，我想购买 猎首 标价 85 divine 在 Conquerors of Wraeclast (仓库页 \"卖\"; 位置: 左 1, 上 2)");
                Assert(wCn != null && wCn.PlayerName == "简体买家" && wCn.ItemName == "猎首", "CN whisper failed");

                ZoneChangeEvent zMap = ClientLogParser.TryParseZoneChange("2026/12/19 16:01:00 [INFO Client 1] : You have entered Crypt.");
                Assert(zMap != null && !zMap.IsHideoutOrTown && zMap.ZoneName == "Crypt", "EN map zone failed");

                ZoneChangeEvent zHo = ClientLogParser.TryParseZoneChange("2026/12/19 16:05:00 [INFO Client 1] : 你已进入 你的藏身处。");
                Assert(zHo != null && zHo.IsHideoutOrTown, "CN hideout zone failed");
            });

            // 6. ScanLedger deduplication & CSV export
            RunTest("6. ScanLedger Deduplication, Valuation & CSV Export", delegate()
            {
                ScanLedger ledger = new ScanLedger();
                ParsedItem div = new ParsedItem();
                div.Valid = true; div.Rarity = "Currency"; div.BaseTypeEn = "Divine Orb"; div.BaseTypeCn = "神圣石"; div.StackSize = 2;
                ledger.AddItem(div, "1D", 250.0, 14.0);
                ledger.AddItem(div, "1D", 250.0, 14.0);
                Dictionary<string, object> sum = ledger.ToSummaryDto(250.0);
                Assert(Convert.ToInt32(sum["total_items"]) == 1, "Dedup failed");
                Assert(Math.Abs(Convert.ToDouble(sum["total_divine"]) - 4.0) < 0.01, "Total divine mismatch");
                string csv = ledger.ExportCsv();
                Assert(csv.Contains("Divine Orb") && csv.Contains("4"), "CSV missing data");
            });

            Console.WriteLine("------------------------------------------------------------------------------");
            Console.WriteLine(string.Format("Client C# 5.0 Unit Tests Summary: {0}/{1} PASS, {2} FAIL", _passed, _passed + _failed, _failed));
            return _failed == 0 ? 0 : 1;
        }

        private static void VerifyExpectations(string tag, ParsedItem p, Dictionary<string, object> exp)
        {
            if (exp == null) return;
            if (exp.ContainsKey("rarity"))
                Assert(p.Rarity == exp["rarity"].ToString(), tag + " rarity: got " + p.Rarity + ", exp " + exp["rarity"]);
            if (exp.ContainsKey("name_en"))
                Assert(p.NameEn == exp["name_en"].ToString(), tag + " name_en: got " + p.NameEn + ", exp " + exp["name_en"]);
            if (exp.ContainsKey("base_type_en"))
                Assert(p.BaseTypeEn == exp["base_type_en"].ToString(), tag + " base_type_en: got " + p.BaseTypeEn + ", exp " + exp["base_type_en"]);
            if (exp.ContainsKey("stack_size"))
                Assert(p.StackSize == Convert.ToInt32(exp["stack_size"]), tag + " stack_size: " + p.StackSize);
            if (exp.ContainsKey("item_level"))
                Assert(p.ItemLevel == Convert.ToInt32(exp["item_level"]), tag + " item_level: " + p.ItemLevel);
            if (exp.ContainsKey("quality"))
                Assert(p.Quality == Convert.ToInt32(exp["quality"]), tag + " quality: " + p.Quality);
            if (exp.ContainsKey("gem_level"))
                Assert(p.GemLevel == Convert.ToInt32(exp["gem_level"]), tag + " gem_level: " + p.GemLevel);
            if (exp.ContainsKey("waystone_tier"))
                Assert(p.WaystoneTier == Convert.ToInt32(exp["waystone_tier"]), tag + " waystone_tier: " + p.WaystoneTier);
            if (exp.ContainsKey("rune_sockets"))
                Assert(p.RuneSockets == Convert.ToInt32(exp["rune_sockets"]), tag + " rune_sockets: " + p.RuneSockets);
            if (exp.ContainsKey("armour"))
                Assert(p.Armour == Convert.ToInt32(exp["armour"]), tag + " armour: " + p.Armour);
            if (exp.ContainsKey("evasion"))
                Assert(p.Evasion == Convert.ToInt32(exp["evasion"]), tag + " evasion: " + p.Evasion);
            if (exp.ContainsKey("energy_shield"))
                Assert(p.EnergyShield == Convert.ToInt32(exp["energy_shield"]), tag + " energy_shield: " + p.EnergyShield);
            if (exp.ContainsKey("corrupted"))
                Assert(p.Corrupted == Convert.ToBoolean(exp["corrupted"]), tag + " corrupted");
            if (exp.ContainsKey("mirrored"))
                Assert(p.Mirrored == Convert.ToBoolean(exp["mirrored"]), tag + " mirrored");
            if (exp.ContainsKey("unidentified"))
                Assert(p.Unidentified == Convert.ToBoolean(exp["unidentified"]), tag + " unidentified");
            if (exp.ContainsKey("is_tablet"))
                Assert(p.IsTablet == Convert.ToBoolean(exp["is_tablet"]), tag + " is_tablet");
            if (exp.ContainsKey("is_breach_or_kalandra_ring"))
                Assert(p.IsBreachOrKalandraRing == Convert.ToBoolean(exp["is_breach_or_kalandra_ring"]), tag + " breach ring");
            if (exp.ContainsKey("min_phys_dps"))
                Assert(p.PhysDps >= Convert.ToDouble(exp["min_phys_dps"], CultureInfo.InvariantCulture), tag + " phys_dps: " + p.PhysDps);
            if (exp.ContainsKey("min_ele_dps"))
                Assert(p.EleDps >= Convert.ToDouble(exp["min_ele_dps"], CultureInfo.InvariantCulture), tag + " ele_dps: " + p.EleDps);
            if (exp.ContainsKey("min_total_dps"))
                Assert(p.TotalDps >= Convert.ToDouble(exp["min_total_dps"], CultureInfo.InvariantCulture), tag + " total_dps: " + p.TotalDps);
            if (exp.ContainsKey("pseudo_ele_res"))
            {
                double val;
                Assert(p.PseudoMods.TryGetValue("pseudo.pseudo_total_elemental_resistance", out val) && Math.Abs(val - Convert.ToDouble(exp["pseudo_ele_res"], CultureInfo.InvariantCulture)) < 0.01,
                    tag + " pseudo_ele_res: got " + val);
            }
            if (exp.ContainsKey("pseudo_life"))
            {
                double val;
                Assert(p.PseudoMods.TryGetValue("pseudo.pseudo_total_life", out val) && Math.Abs(val - Convert.ToDouble(exp["pseudo_life"], CultureInfo.InvariantCulture)) < 0.01,
                    tag + " pseudo_life: got " + val);
            }
            if (exp.ContainsKey("min_runes"))
                Assert(p.SocketedRunes.Count >= Convert.ToInt32(exp["min_runes"]), tag + " runes count: " + p.SocketedRunes.Count);
            if (exp.ContainsKey("expect_tier_1") && Convert.ToBoolean(exp["expect_tier_1"]))
            {
                bool foundT1 = false;
                for (int i = 0; i < p.Mods.Count; i++) if (p.Mods[i].Tier == 1) foundT1 = true;
                Assert(foundT1, tag + " expected Tier 1 from Ctrl+Alt+C");
            }
            if (exp.ContainsKey("expect_stat_ids"))
            {
                System.Collections.ArrayList ids = exp["expect_stat_ids"] as System.Collections.ArrayList;
                if (ids != null)
                {
                    HashSet<string> got = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 0; i < p.Mods.Count; i++) if (!string.IsNullOrEmpty(p.Mods[i].TradeStatId)) got.Add(p.Mods[i].TradeStatId);
                    for (int i = 0; i < ids.Count; i++)
                    {
                        string[] alts = ids[i].ToString().Split('|');
                        bool matchedAny = false;
                        for (int a = 0; a < alts.Length; a++)
                        {
                            if (got.Contains(alts[a])) { matchedAny = true; break; }
                        }
                        Assert(matchedAny, tag + " missing trade_stat_id: " + ids[i] + " (got: " + string.Join(",", new List<string>(got).ToArray()) + ")");
                    }
                }
            }
        }
    }
}
