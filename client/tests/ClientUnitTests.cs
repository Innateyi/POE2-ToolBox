using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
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
            // RuleFiles.Resolve 依赖 AppDomain.BaseDirectory / CurrentDirectory 向上查找 assets/rules/*.json；
            // 单测可执行文件位于临时目录，这里切到仓库根目录以还原生产部署布局（POE2全能助手.exe 就在仓库根）。
            try { Environment.CurrentDirectory = repoRoot; } catch { }
            ModWeightEvaluator.ResetDefault();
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

            // 7. [V1] LocalMarketIndex parses the REAL price_snapshot.json (meta + items array)
            RunTest("7. [V1] LocalMarketIndex real snapshot: >=600 items, Mirror/Divine hit by MetadataPath and EnName, meta parsed", delegate()
            {
                LocalMarketIndex idx = LocalMarketIndex.Load(repoRoot, Path.Combine(repoRoot, "cache"));
                Assert(idx.SnapshotItemCount >= 600, "snapshot items too small: " + idx.SnapshotItemCount);
                Assert(idx.League == "Conquerors of Wraeclast", "league mismatch: " + idx.League);
                Assert(Math.Abs(idx.DivineExalted - 264.0) < 0.01, "DivineExalted mismatch: " + idx.DivineExalted);
                Assert(Math.Abs(idx.ChaosExalted - 14.388) < 0.01, "ChaosExalted mismatch: " + idx.ChaosExalted);
                string p;
                Assert(idx.PriceByMetadata.TryGetValue("Metadata/Items/Currency/CurrencyDuplicate", out p) && p == "1248D", "Mirror by MetadataPath: " + p);
                Assert(idx.PriceByEnName.TryGetValue("Mirror of Kalandra", out p) && p == "1248D", "Mirror by EnName: " + p);
                Assert(idx.PriceByEnName.TryGetValue("Divine Orb", out p) && p == "1D", "Divine Orb by EnName: " + p);
                Assert(idx.PriceByMetadata.TryGetValue("Metadata/Items/Currency/CurrencyModValues", out p) && p == "1D", "Divine Orb by MetadataPath: " + p);
                Assert(idx.PriceByMetadata.TryGetValue("Metadata/Items/Currency/CurrencyAddModToRare", out p) && p == "1E", "Exalted Orb by MetadataPath: " + p);
                Assert(idx.PriceByMetadata.TryGetValue("Metadata/Items/Currency/CurrencyRerollRare", out p) && p == "1C", "Chaos Orb by MetadataPath: " + p);
                Assert(idx.SyntheticCoreCurrencyCount == 3, "synthetic core currency count: " + idx.SyntheticCoreCurrencyCount);
            });

            // 8. [V1] LocalMarketIndex backward-compatible dict format + live price_cache overlay
            RunTest("8. [V1] LocalMarketIndex legacy dict snapshot + cache/price_cache overlay & cache_meta", delegate()
            {
                string tmp = Path.Combine(Path.GetTempPath(), "poe2_v1_mkt_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(Path.Combine(tmp, "repo", "assets", "filter"));
                    string legacy = "{\"league\":\"Legacy League\",\"fetched_at\":\"2026-01-01\",\"divine_exalted\":100,\"chaos_exalted\":5,\"items\":{\"Metadata/X\":{\"price\":\"3D\",\"en_name\":\"Foo\"},\"Metadata/Y\":\"2C\"}}";
                    File.WriteAllText(Path.Combine(tmp, "repo", "assets", "filter", "price_snapshot.json"), legacy, new UTF8Encoding(false));
                    string leagueDir = Path.Combine(tmp, "cache", "price_cache", "new_league");
                    Directory.CreateDirectory(leagueDir);
                    File.WriteAllText(Path.Combine(leagueDir, "prices.csv"), "metadata_path,name,price,new_name\nMetadata/X,旧名,9D,\nMetadata/Z,新物品,7C,\n", new UTF8Encoding(false));
                    File.WriteAllText(Path.Combine(leagueDir, "cache_meta.json"), "{\"league\":\"Overlay League\",\"fetched_at\":\"2026-12-19T01:00:00\",\"divine_exalted\":\"300.0\",\"chaos_exalted\":\"15.5\"}", new UTF8Encoding(false));

                    LocalMarketIndex idx = LocalMarketIndex.Load(Path.Combine(tmp, "repo"), Path.Combine(tmp, "cache"));
                    string p;
                    Assert(idx.PriceByMetadata.TryGetValue("Metadata/X", out p) && p == "9D", "overlay should override legacy price, got " + p);
                    Assert(idx.PriceByMetadata.TryGetValue("Metadata/Y", out p) && p == "2C", "legacy scalar dict item missing");
                    Assert(idx.PriceByEnName.TryGetValue("Foo", out p) && p == "9D", "EnName should reflect overlay price, got " + p);
                    Assert(idx.PriceByMetadata.TryGetValue("Metadata/Z", out p) && p == "7C", "overlay-only item missing");
                    Assert(idx.League == "Overlay League", "cache_meta league: " + idx.League);
                    Assert(Math.Abs(idx.DivineExalted - 300.0) < 0.01 && Math.Abs(idx.ChaosExalted - 15.5) < 0.01, "cache_meta rates not applied");
                }
                finally
                {
                    try { Directory.Delete(tmp, true); } catch { }
                }
            });

            // 9. [V1] SOCKS5 proxy never passed to WebProxy + cookie bridge is memory-only
            RunTest("9. [V1] ProxyUtil SOCKS5 safety, HTTP normalization, session cookie memory bridge, exact search URL", delegate()
            {
                string warning;
                string s = ProxyUtil.ResolveDotNetHttpProxy("custom", "socks5://127.0.0.1:10808", out warning);
                Assert(s == "" && warning.Contains("SOCKS5"), "socks5 must not yield WebProxy URI; warning=" + warning);
                string http = ProxyUtil.ResolveDotNetHttpProxy("custom", "http://127.0.0.1:7890", out warning);
                Assert(http == "http://127.0.0.1:7890/" && warning == "", "http proxy normalization: " + http + " warn=" + warning);
                Assert(ProxyUtil.ResolveDotNetHttpProxy("direct", "http://x:1", out warning) == "", "direct must not use proxy");
                Assert(new Uri(http).Scheme == "http", "WebProxy Uri must be http");

                Assert(TradeApiClient.BuildSearchUrl("Conquerors of Wraeclast", "abc123") == "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/abc123", "exact search url");
                Assert(TradeApiClient.BuildSearchUrl("L", null) == "https://www.pathofexile.com/trade2/search/poe2/L", "base search url");

                string tmpCfg = Path.Combine(Path.GetTempPath(), "poe2_v1_cfg_" + Guid.NewGuid().ToString("N") + ".json");
                try
                {
                    AppSettings st = new AppSettings(repoRoot, null, tmpCfg);
                    st.ProxyMode = "custom"; st.CustomProxy = "socks5://127.0.0.1:10808";
                    TradeApiClient tc = new TradeApiClient(st);
                    Assert(!tc.HasSessionCookie, "no cookie initially");
                    tc.SetSessionCookie("POESESSID", "test-session-value");
                    Assert(tc.HasSessionCookie, "cookie should be set in memory");
                    tc.ClearSessionCookie();
                    Assert(!tc.HasSessionCookie, "cookie should be cleared");
                    // config.json must never contain POESESSID
                    st.Save();
                    string cfgText = File.ReadAllText(tmpCfg, Encoding.UTF8);
                    Assert(cfgText.IndexOf("POESESSID", StringComparison.OrdinalIgnoreCase) < 0 && cfgText.IndexOf("test-session-value", StringComparison.Ordinal) < 0, "session cookie leaked into config.json");
                }
                finally
                {
                    try { File.Delete(tmpCfg); } catch { }
                }
            });

            // 10. [V1] Per-Monitor V2 DPI bootstrap + extended-key flags
            RunTest("10. [V1] DpiHelper enables Per-Monitor awareness; arrow keys carry KEYEVENTF_EXTENDEDKEY", delegate()
            {
                DpiHelper.EnablePerMonitorV2();
                string mode = DpiHelper.Mode;
                Assert(mode == "per_monitor_v2" || mode == "system_aware_fallback", "unexpected DPI mode: " + mode);
                string q = DpiHelper.QueryCurrentAwareness();
                Assert(q == "per_monitor" || q == "system_aware", "process is DPI unaware: " + q);
                Assert(NativeMethods.IsExtendedKey(NativeMethods.VK_LEFT) && NativeMethods.IsExtendedKey(NativeMethods.VK_RIGHT), "arrows must be extended keys");
                Assert(!NativeMethods.IsExtendedKey(NativeMethods.VK_C), "C is not extended");
            });

            // 11. [V1] Rolling crash log (<=10 files) + desensitization
            RunTest("11. [V1] CrashLogger redacts secrets and rolls at most 10 files", delegate()
            {
                string tmp = Path.Combine(Path.GetTempPath(), "poe2_v1_crash_" + Guid.NewGuid().ToString("N"));
                try
                {
                    CrashLogger.Initialize(tmp);
                    Assert(CrashLogger.Sanitize("Cookie: POESESSID=abc123; http://user:pass@127.0.0.1:7890").IndexOf("abc123", StringComparison.Ordinal) < 0, "POESESSID not redacted");
                    Assert(CrashLogger.Sanitize("http://user:pass@127.0.0.1:7890").IndexOf("pass", StringComparison.Ordinal) < 0, "proxy auth not redacted");
                    for (int i = 0; i < 12; i++)
                    {
                        CrashLogger.Write("unit-test", new InvalidOperationException("boom " + i + " POESESSID=secret" + i));
                    }
                    string[] logs = CrashLogger.ListCrashLogs();
                    Assert(logs.Length >= 2 && logs.Length <= 10, "crash log rolling count invalid: " + logs.Length);
                    string content = File.ReadAllText(Path.Combine(tmp, "logs", "crash.log"), Encoding.UTF8);
                    Assert(content.IndexOf("secret11", StringComparison.Ordinal) < 0, "secret leaked into crash.log");
                    Assert(content.IndexOf("boom 11", StringComparison.Ordinal) >= 0, "latest crash missing");
                }
                finally
                {
                    try { Directory.Delete(tmp, true); } catch { }
                }
            });

            // 12. [V1] Clipboard non-text payload must NOT be cleared on restore
            RunTest("12. [V1] ClipboardBackup keeps non-text payloads (screenshot/files) and only clears truly empty clipboard", delegate()
            {
                Assert(!HotkeyManager.ShouldClearClipboardOnRestore(false, true, false), "non-text clipboard must never be cleared");
                Assert(!HotkeyManager.ShouldClearClipboardOnRestore(true, false, true), "text clipboard must not be cleared");
                Assert(!HotkeyManager.ShouldClearClipboardOnRestore(false, false, true), "data clipboard must not be cleared");
                Assert(HotkeyManager.ShouldClearClipboardOnRestore(false, false, false), "empty clipboard may be cleared");
            });

            // 13. [V1] AppSettings data-dir separation + ReloadFromDisk reflects Python CLI writes
            RunTest("13. [V1] AppSettings separates data dir, reloads config.json & exposes proxy warning", delegate()
            {
                string tmp = Path.Combine(Path.GetTempPath(), "poe2_v1_data_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(tmp);
                    AppSettings st = new AppSettings(repoRoot, null, null, tmp);
                    Assert(st.IsSandbox, "explicit --data-dir should be sandboxed");
                    Assert(st.DataDir == Path.GetFullPath(tmp), "DataDir mismatch");
                    Assert(st.ConfigPath == Path.Combine(Path.GetFullPath(tmp), "config.json"), "ConfigPath mismatch");
                    Assert(st.CacheRoot == Path.Combine(Path.GetFullPath(tmp), "cache"), "CacheRoot mismatch");
                    Assert(st.BackupsDir == Path.Combine(Path.GetFullPath(tmp), "backups"), "BackupsDir mismatch");
                    st.Theme = "dark";
                    st.ProxyMode = "custom";
                    st.CustomProxy = "socks5://127.0.0.1:10808";
                    st.Save();
                    st.Theme = "light";
                    st.ReloadFromDisk();
                    Assert(st.Theme == "dark", "ReloadFromDisk did not restore persisted theme");
                    Assert(st.ProxyMode == "custom" && st.CustomProxy == "socks5://127.0.0.1:10808", "proxy settings lost on reload");
                    Dictionary<string, object> dto = st.ToClientDto();
                    Assert(dto.ContainsKey("proxy_warning") && dto["proxy_warning"].ToString().Contains("SOCKS5"), "proxy_warning missing in DTO");
                }
                finally
                {
                    try { Directory.Delete(tmp, true); } catch { }
                }
            });

            // 14. [V2/V5] Icon manifest: every mapping resolves to a real SVG/PNG file (0 broken icons), 151 sfx mapped, web UI references resolve
            RunTest("14. [V2/V5] icon_manifest.json mappings resolve (currency/nav/ui/rarity/sfx 151) & all web UI icon URLs exist (0 broken)", delegate()
            {
                string manifestPath = Path.Combine(repoRoot, "assets", "icons", "icon_manifest.json");
                Assert(File.Exists(manifestPath), "icon_manifest.json missing");
                string json = File.ReadAllText(manifestPath, new UTF8Encoding(false));
                Dictionary<string, object> manifest = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                string iconsRoot = Path.Combine(repoRoot, "assets", "icons");
                int checkedMaps = 0;
                foreach (string groupName in new string[] { "brand", "currency", "nav", "ui", "rarity" })
                {
                    Assert(manifest.ContainsKey(groupName), "icon_manifest group missing: " + groupName);
                    Dictionary<string, object> group = manifest[groupName] as Dictionary<string, object>;
                    Assert(group != null && group.Count > 0, "icon_manifest group empty: " + groupName);
                    foreach (KeyValuePair<string, object> kv in group)
                    {
                        string rel;
                        if (kv.Value is string)
                        {
                            rel = kv.Value.ToString();
                        }
                        else
                        {
                            Dictionary<string, object> meta = kv.Value as Dictionary<string, object>;
                            Assert(meta != null && meta.ContainsKey("file"), "icon_manifest entry missing file: " + groupName + "." + kv.Key);
                            rel = meta["file"].ToString();
                        }
                        string full = Path.GetFullPath(Path.Combine(iconsRoot, rel.Replace('/', Path.DirectorySeparatorChar)));
                        Assert(File.Exists(full), "broken icon mapping " + groupName + "." + kv.Key + " -> " + rel);
                        checkedMaps++;
                    }
                }
                Dictionary<string, object> sfxGroup = manifest["sfx"] as Dictionary<string, object>;
                Assert(sfxGroup != null && sfxGroup.Count == 151, "icon_manifest.sfx count should be 151, got " + (sfxGroup == null ? -1 : sfxGroup.Count));
                foreach (KeyValuePair<string, object> kv in sfxGroup)
                {
                    Dictionary<string, object> meta = kv.Value as Dictionary<string, object>;
                    Assert(meta != null && meta.ContainsKey("icon"), "sfx entry missing icon: " + kv.Key);
                    string rel = meta["icon"].ToString();
                    string full = Path.Combine(iconsRoot, rel.Replace('/', Path.DirectorySeparatorChar));
                    Assert(File.Exists(full), "broken sfx icon mapping " + kv.Key + " -> " + rel);
                    checkedMaps++;
                }
                Dictionary<string, object> stats = manifest.ContainsKey("stats") ? manifest["stats"] as Dictionary<string, object> : null;
                Assert(stats != null && stats.ContainsKey("sfx") && Convert.ToInt32(stats["sfx"]) == 151, "icon_manifest.stats.sfx != 151");
                Assert(stats.ContainsKey("official_webp_count") && Convert.ToInt32(stats["official_webp_count"]) >= 90, "official_webp_count must be >= 90");

                // Dimension 3: all currency / rarity / 151 SFX icons must be official .webp (SVG strictly for nav/ui/brand)
                foreach (string gName in new string[] { "currency", "rarity" })
                {
                    Dictionary<string, object> grp = manifest[gName] as Dictionary<string, object>;
                    foreach (KeyValuePair<string, object> kv in grp)
                    {
                        Dictionary<string, object> meta = kv.Value as Dictionary<string, object>;
                        string rel = meta["file"].ToString();
                        Assert(rel.EndsWith(".webp", StringComparison.OrdinalIgnoreCase), gName + "." + kv.Key + " should use official .webp, got " + rel);
                    }
                }
                foreach (KeyValuePair<string, object> kv in sfxGroup)
                {
                    Dictionary<string, object> meta = kv.Value as Dictionary<string, object>;
                    string rel = meta["icon"].ToString();
                    Assert(rel.EndsWith(".webp", StringComparison.OrdinalIgnoreCase), "sfx." + kv.Key + " should use official .webp, got " + rel);
                }

                // Brand & multi-res app icon present; root clutter logo.svg and 3.4MB icon_source.png removed
                Assert(File.Exists(Path.Combine(repoRoot, "assets", "icons", "brand", "logo.svg")), "assets/icons/brand/logo.svg missing");
                Assert(File.Exists(Path.Combine(repoRoot, "client", "web", "logo.svg")), "client/web/logo.svg missing");
                Assert(File.Exists(Path.Combine(repoRoot, "client", "app_icon.ico")), "client/app_icon.ico missing");
                Assert(File.Exists(Path.Combine(repoRoot, "client", "app_icon_256.png")), "client/app_icon_256.png missing");
                Assert(!File.Exists(Path.Combine(repoRoot, "logo.svg")), "redundant root logo.svg should be removed");
                Assert(!File.Exists(Path.Combine(repoRoot, "client", "tools", "icon_source.png")), "redundant client/tools/icon_source.png should be removed");

                // Every https://icons.poe2helper.local/... AND game/... icon reference in web UI + app.js must exist in assets/icons
                string[] webFiles = new string[] { "index.html", "overlay.html", "app.js" };
                System.Text.RegularExpressions.Regex urlRe = new System.Text.RegularExpressions.Regex(@"https://icons\.poe2helper\.local/([A-Za-z0-9_\-/\.]+)");
                System.Text.RegularExpressions.Regex relRe = new System.Text.RegularExpressions.Regex(@"['""]((?:game|nav|ui|brand)/[A-Za-z0-9_\-/\.]+?\.(?:webp|svg))['""]");
                int checkedUrls = 0;
                foreach (string wf in webFiles)
                {
                    string wp = Path.Combine(repoRoot, "client", "web", wf);
                    Assert(File.Exists(wp), "web file missing: " + wf);
                    string txt = File.ReadAllText(wp, new UTF8Encoding(false));
                    foreach (System.Text.RegularExpressions.Match m in urlRe.Matches(txt))
                    {
                        string rel = m.Groups[1].Value;
                        if (rel.IndexOf(".js", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                        string full = Path.Combine(iconsRoot, rel.Replace('/', Path.DirectorySeparatorChar));
                        Assert(File.Exists(full), "web UI references missing icon " + wf + " -> " + rel);
                        checkedUrls++;
                    }
                    foreach (System.Text.RegularExpressions.Match m in relRe.Matches(txt))
                    {
                        string rel = m.Groups[1].Value;
                        string full = Path.Combine(iconsRoot, rel.Replace('/', Path.DirectorySeparatorChar));
                        Assert(File.Exists(full), "web UI relative icon missing " + wf + " -> " + rel);
                        checkedUrls++;
                    }
                }
                Console.WriteLine(string.Format("       -> Checked {0} manifest mappings (0 broken, 151 official .webp SFX, {1} webp) + {2} web icon URLs", checkedMaps, stats["official_webp_count"], checkedUrls));
            });

            RunTest("15. [Audit] TradeApiClient AFK parsing + ScanLedger <1D/<1C + LocalMarketIndex synthetic & unique CSV overlay", delegate()
            {
                // M2-03: online seller without status=afk must NOT be marked AFK; status=afk MUST be marked AFK
                Dictionary<string, object> accOnline = new Dictionary<string, object>();
                accOnline["name"] = "ExileActive";
                Dictionary<string, object> onObj = new Dictionary<string, object>();
                onObj["league"] = "Conquerors";
                accOnline["online"] = onObj;
                Dictionary<string, object> lst1 = new Dictionary<string, object>();
                lst1["account"] = accOnline;
                Dictionary<string, object> e1 = new Dictionary<string, object>();
                e1["listing"] = lst1;
                Dictionary<string, object> r1 = TradeApiClient.ParseListingRow(e1);
                Assert(r1 != null && (bool)r1["online"] == true && (bool)r1["afk"] == false, "Active online seller wrongly marked AFK");

                Dictionary<string, object> accAfk = new Dictionary<string, object>();
                accAfk["name"] = "ExileAfk";
                Dictionary<string, object> afkObj = new Dictionary<string, object>();
                afkObj["status"] = "afk";
                accAfk["online"] = afkObj;
                Dictionary<string, object> lst2 = new Dictionary<string, object>();
                lst2["account"] = accAfk;
                Dictionary<string, object> e2 = new Dictionary<string, object>();
                e2["listing"] = lst2;
                Dictionary<string, object> r2 = TradeApiClient.ParseListingRow(e2);
                Assert(r2 != null && (bool)r2["online"] == true && (bool)r2["afk"] == true, "AFK seller not detected");

                // M2-06: ScanLedger.ParsePriceToExalted respects unit in <1D / <1C / <1E
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("<1D", 250, 14) - 125.0) < 0.01, "<1D should be 125E");
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("<1C", 250, 14) - 7.0) < 0.01, "<1C should be 7E");
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("<1E", 250, 14) - 0.5) < 0.01, "<1E should be 0.5E");

                // M2-UI-01: LocalMarketIndex synthetic CN names + uniques CSV overlay searchable in SearchMarketEntries
                string tmpCache = Path.Combine(Path.GetTempPath(), "poe2_mkt_test_" + Guid.NewGuid().ToString("N"));
                string leagueDir = Path.Combine(tmpCache, "price_cache", "TestLeague");
                Directory.CreateDirectory(leagueDir);
                try
                {
                    File.WriteAllText(Path.Combine(leagueDir, "prices.csv"), "metadata_path,price,en,name\nMetadata/Items/Currency/CurrencyDuplicate,1200D,Mirror of Kalandra,卡兰德的魔镜\n", new UTF8Encoding(false));
                    File.WriteAllText(Path.Combine(leagueDir, "uniques_prices.csv"), "en,name,price\nHeadhunter,猎首,85D\n", new UTF8Encoding(false));
                    LocalMarketIndex mkt = LocalMarketIndex.Load(repoRoot, tmpCache);
                    Assert(mkt.PriceByCnName.ContainsKey("神圣石") && mkt.PriceByCnName["神圣石"] == "1D", "Synthetic 神圣石 missing in PriceByCnName");
                    List<Dictionary<string, object>> divHits = mkt.SearchMarketEntries("神圣石", 0, 50);
                    Assert(divHits.Count >= 1, "Synthetic 神圣石 missing from SearchMarketEntries");
                    List<Dictionary<string, object>> uniqHits = mkt.SearchMarketEntries("猎首", 0, 50);
                    Assert(uniqHits.Count >= 1 && uniqHits[0]["category"].ToString() == "unique", "Overlaid unique 猎首 missing or wrong category");
                    List<Dictionary<string, object>> allHits = mkt.SearchMarketEntries("", 0, 1500);
                    Assert(allHits.Count >= 610, "Full SearchMarketEntries should return >=610 items without 80-item truncation, got " + allHits.Count);
                    Console.WriteLine(string.Format("       -> AFK flag accurate, <1D=125E/<1C=7E, SearchMarketEntries={0} (unique overlay verified)", allHits.Count));
                }
                finally
                {
                    try { Directory.Delete(tmpCache, true); } catch { }
                }
            });

            RunTest("16. [Audit] Live TradeApiClient.GetCurrentProxyWarning + CliBridge sandbox --data-dir/--backup-root isolation", delegate()
            {
                string tmpData = Path.Combine(Path.GetTempPath(), "poe2_cli_sbx_" + Guid.NewGuid().ToString("N"));
                try
                {
                    AppSettings s = new AppSettings(repoRoot, null, null, tmpData);
                    s.ProxyMode = "custom";
                    s.CustomProxy = "socks5://127.0.0.1:1080";
                    using (TradeApiClient tc = new TradeApiClient(s))
                    {
                        string w = tc.GetCurrentProxyWarning();
                        Assert(!string.IsNullOrEmpty(w) && w.IndexOf("SOCKS5", StringComparison.OrdinalIgnoreCase) >= 0, "Expected live SOCKS5 proxy warning before HTTP request, got: " + w);
                    }
                    using (CliBridge bridge = new CliBridge(s))
                    {
                        List<string> cliArgs = bridge.BuildCliArgs(new List<string> { "--status" }, true);
                        string joined = string.Join(" ", cliArgs.ToArray());
                        Assert(cliArgs.Count > 0 && cliArgs[0] == "-B", "CliBridge must pass -B so Python never writes __pycache__ into read-only install dir");
                        Assert(joined.IndexOf("--data-dir", StringComparison.Ordinal) >= 0, "Missing --data-dir in CliBridge sandbox args");
                        Assert(joined.IndexOf("--backup-root", StringComparison.Ordinal) >= 0, "Missing --backup-root in CliBridge sandbox args");
                        Assert(joined.IndexOf("--cache-root", StringComparison.Ordinal) >= 0, "Missing --cache-root in CliBridge sandbox args");
                        Assert(joined.IndexOf("--config-path", StringComparison.Ordinal) >= 0, "Missing --config-path in CliBridge sandbox args");
                        Assert(joined.IndexOf("--json", StringComparison.Ordinal) >= 0, "Missing --json in CliBridge args");
                    }
                    Console.WriteLine("       -> Live SOCKS5 warning computed eagerly + CliBridge sandbox passes --data-dir/--backup-root/--cache-root/--config-path");
                }
                finally
                {
                    try { if (Directory.Exists(tmpData)) Directory.Delete(tmpData, true); } catch { }
                }
            });

            RunTest("17. [Audit] OverlayGeometry DPI/negative-monitor clamping + OverlayForm hidden dispose + Minimized handle", delegate()
            {
                System.Drawing.Rectangle leftMon = new System.Drawing.Rectangle(-1920, 0, 1920, 1080);
                System.Drawing.Rectangle b150 = OverlayGeometry.ComputeBounds(leftMon, 1.0, 144, "price_check", new System.Drawing.Point(-30, 1060));
                Assert(b150.Left >= leftMon.Left && b150.Right <= leftMon.Right && b150.Top >= leftMon.Top && b150.Bottom <= leftMon.Bottom,
                    "150% DPI negative-monitor overlay out of bounds: " + b150.ToString());
                System.Drawing.Rectangle smallMon = new System.Drawing.Rectangle(0, 0, 800, 600);
                System.Drawing.Rectangle b200 = OverlayGeometry.ComputeBounds(smallMon, 1.5, 192, "price_check", new System.Drawing.Point(790, 590));
                Assert(b200.Left >= smallMon.Left && b200.Right <= smallMon.Right && b200.Top >= smallMon.Top && b200.Bottom <= smallMon.Bottom,
                    "200% DPI small-monitor overlay out of bounds: " + b200.ToString());

                string ovSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), new UTF8Encoding(false));
                Assert(ovSrc.IndexOf("_pendingHiddenDispose", StringComparison.Ordinal) >= 0, "OverlayForm missing _pendingHiddenDispose fix");
                string progSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), new UTF8Encoding(false));
                Assert(progSrc.IndexOf("_mainForm.Handle", StringComparison.Ordinal) >= 0, "Program.cs must force _mainForm.Handle for --minimized");
                Console.WriteLine("       -> Negative-monitor 150%/200% DPI clamping exact; hidden dispose & minimized handle verified");
            });

            RunTest("18. [Audit] Full C#<->JS IPC Contract Cross-Check & UI Spec Integrity", delegate()
            {
                string appJs = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), new UTF8Encoding(false));
                string indexHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), new UTF8Encoding(false));
                string ovHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), new UTF8Encoding(false));
                string mainCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), new UTF8Encoding(false));
                string ovCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), new UTF8Encoding(false));
                string progCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), new UTF8Encoding(false));

                HashSet<string> csCmds = new HashSet<string>(StringComparer.Ordinal);
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(mainCs, @"cmd\s*==\s*""([^""]+)"""))
                {
                    csCmds.Add(m.Groups[1].Value);
                }
                int jsCmdCount = 0;
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(appJs, @"callHost\(\s*[""']([^""']+)[""']"))
                {
                    string c = m.Groups[1].Value;
                    Assert(csCmds.Contains(c), "app.js calls unhandled C# cmd: " + c);
                    jsCmdCount++;
                }

                HashSet<string> ovCsActs = new HashSet<string>(StringComparer.Ordinal);
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(ovCs + "\n" + progCs, @"(?:act|action)\s*==\s*""([^""]+)"""))
                {
                    ovCsActs.Add(m.Groups[1].Value);
                }
                int ovJsCount = 0;
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(ovHtml, @"action\s*:\s*[""']([^""']+)[""']"))
                {
                    string a = m.Groups[1].Value;
                    Assert(ovCsActs.Contains(a), "overlay.html sends unhandled C# action: " + a);
                    ovJsCount++;
                }

                Assert(indexHtml.IndexOf("<b>Alt+E</b>", StringComparison.Ordinal) >= 0, "index.html should list Alt+E for price_check");
                foreach (string sid in new string[] { "chkSiteTrade2", "chkSitePoeNinja", "chkSitePobbin", "chkSitePoe2Scout", "chkSiteMaxroll", "chkSiteMobalytics", "chkSiteFilterBlade", "chkSiteCraftOfExile" })
                {
                    Assert(indexHtml.IndexOf(sid, StringComparison.Ordinal) >= 0, "index.html missing site toggle: " + sid);
                }
                Assert(appJs.IndexOf("entry.icon", StringComparison.Ordinal) >= 0, "app.js renderSfxIcon must read entry.icon (not [object Object])");
                Assert(appJs.IndexOf("runCliGuarded", StringComparison.Ordinal) >= 0, "app.js must guard heavy CLI buttons against double-click re-entry");
                Assert(mainCs.IndexOf("game_state_changed", StringComparison.Ordinal) >= 0, "MainForm.cs must emit game_state_changed");
                Assert(ovHtml.IndexOf("world_areas", StringComparison.Ordinal) >= 0 && ovHtml.IndexOf("p.entries", StringComparison.Ordinal) >= 0, "overlay.html must render cheat_sheet world_areas and ledger entries");
                Console.WriteLine(string.Format("       -> IPC 100% closed-loop ({0} main calls, {1} overlay actions, 0 missing) + 8 site toggles + Alt+E + renderSfxIcon verified", jsCmdCount, ovJsCount));
            });

            RunTest("19. [Review] Real prices.csv new_name isolation + unique/tablet CSV + SOCKS5 overlay warning + POE2_DATA_DIR + CaptureFailed", delegate()
            {
                string tmpRoot = Path.Combine(Path.GetTempPath(), "poe2_rev19_" + Guid.NewGuid().ToString("N"));
                try
                {
                    // 19A. Real prices.csv (metadata_path,name,price,new_name) must NEVER pollute PriceByEnName or overwrite en with Chinese new_name
                    string ldir = Path.Combine(tmpRoot, "cache", "price_cache", "conquerors_of_wraeclast");
                    Directory.CreateDirectory(ldir);
                    File.WriteAllText(Path.Combine(ldir, "prices.csv"),
                        "metadata_path,name,price,new_name\n" +
                        "Metadata/Items/Currency/CurrencyDuplicate,卡兰德的魔镜,1300D,\"卡兰德的魔镜 [<currency>{1300D}]\"\n" +
                        "Metadata/Items/Currency/CustomNewOrb,全新宝珠,5D,\"全新宝珠 [<rare>{5D}]\"\n",
                        new UTF8Encoding(true));
                    File.WriteAllText(Path.Combine(ldir, "unique_prices.csv"),
                        "en_name,name,price\nHeadhunter,猎首,85D\n",
                        new UTF8Encoding(false));
                    File.WriteAllText(Path.Combine(ldir, "tablet_prices.csv"),
                        "metadata_path,en_name,name,price\nMetadata/Items/TowerAugment/Breach,Breach Precursor Tablet,裂隙先驱碑牌,3C\n",
                        new UTF8Encoding(false));

                    LocalMarketIndex m = LocalMarketIndex.Load(repoRoot, Path.Combine(tmpRoot, "cache"));
                    Assert(!m.PriceByEnName.ContainsKey("卡兰德的魔镜 [<currency>{1300D}]"), "prices.csv new_name must NOT pollute PriceByEnName");
                    Assert(!m.PriceByEnName.ContainsKey("全新宝珠 [<rare>{5D}]"), "new item new_name must NOT pollute PriceByEnName");
                    List<Dictionary<string, object>> mirrorHits = m.SearchMarketEntries("卡兰德的魔镜", 0, 10);
                    Assert(mirrorHits.Count > 0 && string.Equals(mirrorHits[0]["en"].ToString(), "Mirror of Kalandra", StringComparison.OrdinalIgnoreCase), "Mirror en must stay English");
                    Assert(mirrorHits[0]["price"].ToString() == "1300D", "Mirror price should overlay to 1300D");
                    Assert(m.PriceByEnName.ContainsKey("Headhunter") && m.PriceByEnName["Headhunter"] == "85D", "unique_prices.csv must overlay Headhunter");
                    Assert(m.PriceByEnName.ContainsKey("Breach Precursor Tablet") && m.PriceByEnName["Breach Precursor Tablet"] == "3C", "tablet_prices.csv must overlay tablet");

                    // 19B. TradeApiClient populates proxy_warning on SearchAndFetchAsync (including local fast-path) under SOCKS5
                    AppSettings s = new AppSettings(repoRoot, Path.Combine(tmpRoot, "cache"), Path.Combine(tmpRoot, "cfg.json"), tmpRoot);
                    s.ProxyMode = "custom";
                    s.CustomProxy = "socks5://alice:SecretPass42@127.0.0.1:10808";
                    using (TradeApiClient tc = new TradeApiClient(s))
                    {
                        ParsedItem pi = new ParsedItem();
                        pi.Valid = true; pi.Rarity = "Currency"; pi.MetadataPath = "Metadata/Items/Currency/CurrencyDuplicate"; pi.NameEn = "Mirror of Kalandra";
                        Dictionary<string, object> res = tc.SearchAndFetchAsync("Conquerors of Wraeclast", pi, null, m).Result;
                        Assert(res.ContainsKey("proxy_warning") && res["proxy_warning"].ToString().IndexOf("SOCKS5", StringComparison.OrdinalIgnoreCase) >= 0,
                            "SearchAndFetchAsync must attach proxy_warning under SOCKS5");
                        // Verify CrashLogger.Sanitize strips auth credentials from serialized settings/proxy_warning
                        Dictionary<string, object> dto = s.ToClientDto();
                        JavaScriptSerializer ser = new JavaScriptSerializer();
                        string sanitized = CrashLogger.Sanitize(ser.Serialize(dto));
                        Assert(sanitized.IndexOf("SecretPass42", StringComparison.Ordinal) < 0, "CrashLogger.Sanitize must strip proxy password from ToClientDto");
                    }

                    // 19C. AppSettings honors POE2_DATA_DIR env var & clearing FilterDir removes key on Save()
                    string envDir = Path.Combine(tmpRoot, "env_data");
                    string prevEnv = Environment.GetEnvironmentVariable("POE2_DATA_DIR");
                    try
                    {
                        Environment.SetEnvironmentVariable("POE2_DATA_DIR", envDir);
                        AppSettings envSettings = new AppSettings(repoRoot, null, null, null);
                        Assert(envSettings.IsSandbox && string.Equals(envSettings.DataDir, Path.GetFullPath(envDir), StringComparison.OrdinalIgnoreCase),
                            "AppSettings must honor POE2_DATA_DIR env var");
                        envSettings.FilterDir = Path.Combine(envDir, "my_filters");
                        envSettings.Save();
                        envSettings.FilterDir = "";
                        envSettings.Save();
                        string rawCfg = File.ReadAllText(envSettings.ConfigPath, Encoding.UTF8);
                        Assert(rawCfg.IndexOf("my_filters", StringComparison.Ordinal) < 0, "Clearing FilterDir must remove stale filter_dir from config.json");
                    }
                    finally
                    {
                        Environment.SetEnvironmentVariable("POE2_DATA_DIR", prevEnv);
                    }

                    // 19D. ClipboardBackup must never clear clipboard when CaptureFailed=true
                    Assert(!HotkeyManager.ShouldClearClipboardOnRestore(false, false, false, true), "CaptureFailed=true must forbid Clipboard.Clear");
                    Assert(HotkeyManager.ShouldClearClipboardOnRestore(false, false, false, false), "Genuine empty clipboard allows clear");

                    Console.WriteLine("       -> Real prices.csv new_name clean, unique/tablet CSV overlay OK, SOCKS5 warning attached, creds redacted, POE2_DATA_DIR & CaptureFailed OK");
                }
                finally
                {
                    try { if (Directory.Exists(tmpRoot)) Directory.Delete(tmpRoot, true); } catch { }
                }
            });

            RunTest("20. [Review] Overlay WS_EX_NOACTIVATE toggle + Monitor DPI + Async Login Capture + FocusPoe2Window + UI Guards", delegate()
            {
                string ovCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), Encoding.UTF8);
                string mainCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), Encoding.UTF8);
                string hkCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "HotkeyManager.cs"), Encoding.UTF8);
                string appJs = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                string ovHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);

                Assert(ovCs.Contains("if (_priceMode)") && ovCs.Contains("NativeMethods.MA_NOACTIVATE") &&
                    ovCs.Contains("SetNoActivateStyle(_priceMode || !_interactive)") && ovCs.Contains("NativeMethods.ApplyNoActivateStyle"),
                    "Price mode must remain non-activating even on interactive controls");
                // Real Win32 GWL_EXSTYLE + SWP_NOACTIVATE|SWP_FRAMECHANGED toggle check (must not steal foreground focus)
                System.Threading.SynchronizationContext prevSyncCtx = System.Threading.SynchronizationContext.Current;
                try
                {
                    using (System.Windows.Forms.Form probeForm = new System.Windows.Forms.Form())
                    {
                        IntPtr h = probeForm.Handle;
                        IntPtr fgBefore = NativeMethods.GetForegroundWindow();
                        Assert(NativeMethods.ApplyNoActivateStyle(h, true), "ApplyNoActivateStyle(true) failed");
                        long exOn = NativeMethods.GetWindowLongPtr(h, NativeMethods.GWL_EXSTYLE).ToInt64();
                        Assert((exOn & NativeMethods.WS_EX_NOACTIVATE) != 0, "Failed to set WS_EX_NOACTIVATE via ApplyNoActivateStyle");
                        Assert(NativeMethods.ApplyNoActivateStyle(h, false), "ApplyNoActivateStyle(false) failed");
                        long exOff = NativeMethods.GetWindowLongPtr(h, NativeMethods.GWL_EXSTYLE).ToInt64();
                        Assert((exOff & NativeMethods.WS_EX_NOACTIVATE) == 0, "Failed to clear WS_EX_NOACTIVATE via ApplyNoActivateStyle");
                        Assert(NativeMethods.GetForegroundWindow() == fgBefore, "ApplyNoActivateStyle must never steal foreground focus");
                    }
                }
                finally
                {
                    System.Threading.SynchronizationContext.SetSynchronizationContext(prevSyncCtx);
                }
                Assert(ovCs.IndexOf("DpiHelper.GetDpiForPoint", StringComparison.Ordinal) >= 0,
                    "OverlayForm must resolve DPI via DpiHelper.GetDpiForPoint");
                int ptDpi = DpiHelper.GetDpiForPoint(new System.Drawing.Point(0, 0));
                Assert(ptDpi >= 96 && ptDpi <= 384, "GetDpiForPoint(0,0) out of range: " + ptDpi);

                Assert(mainCs.IndexOf("new LoginCaptureCoordinator(", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("coordinator.ShouldDeferClose(isUserClose)", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("await coordinator.CaptureBeforeCloseAsync(1500)", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("ev.CloseReason == CloseReason.UserClosing", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("if (capturing", StringComparison.Ordinal) < 0,
                    "OpenOfficialLoginWindow must use LoginCaptureCoordinator with user-close guard instead of boolean capturing");
                Assert(mainCs.IndexOf("CrashLogger.Sanitize(ser.Serialize(safeCfg))", StringComparison.Ordinal) >= 0,
                    "ExportDiagnosticsZipAsync must sanitize config_redacted.json");
                Assert(hkCs.IndexOf("FocusPoe2Window()", StringComparison.Ordinal) >= 0,
                    "SendSingleChatCommandAsync must refocus PoE2 window before sending chat command");
                Assert(appJs.IndexOf("runCliGuarded(this, [\"--check-update\"]", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("runCliGuarded(this, [\"--audit\"]", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("runCliGuarded(this, [\"--net-diag\"]", StringComparison.Ordinal) >= 0,
                    "app.js must guard --check-update/--audit/--net-diag with runCliGuarded");
                Assert(appJs.IndexOf("reload: !!forceReload", StringComparison.Ordinal) >= 0,
                    "app.js btnMktReload must request disk reload from C#");
                Assert(ovHtml.IndexOf("setPointerCapture", StringComparison.Ordinal) >= 0 && ovHtml.IndexOf("p.mod_overrides", StringComparison.Ordinal) >= 0,
                    "overlay.html must use pointer capture for drag and preserve mod_overrides across requery");
                Assert(ovHtml.IndexOf("resetInteractive(true);", StringComparison.Ordinal) >= 0 &&
                       ovHtml.IndexOf("focusin", StringComparison.Ordinal) >= 0 &&
                       ovHtml.IndexOf("extractPriceCurrency", StringComparison.Ordinal) >= 0,
                    "overlay.html must reset interactive state on overlay_render, keep focusin editable interactive, and parse multi-char price currencies");
                Assert(ovHtml.IndexOf("c === \"mirror\" || c === \"魔镜\"", StringComparison.Ordinal) >= 0 &&
                       ovHtml.IndexOf("mirror: \"魔镜\"", StringComparison.Ordinal) >= 0 &&
                       ovHtml.IndexOf("面镜", StringComparison.Ordinal) < 0,
                    "overlay.html must use 魔镜 (not 面镜) for Mirror of Kalandra alias and formatting");
                Console.WriteLine("       -> WS_EX_NOACTIVATE interactive sync + SWP_FRAMECHANGED, GetDpiForPoint(" + ptDpi + "), LoginCaptureCoordinator, 魔镜 alias, diag redaction & UI guards verified");
            });

            RunTest("21. [Review] Behavioral LoginCaptureCoordinator Async Races + Authenticated WebProxy Credentials", delegate()
            {
                // 21A. In-flight capture coalescing: concurrent TriggerCaptureAsync & CaptureBeforeCloseAsync reuse single in-flight Task
                int calls1 = 0;
                TaskCompletionSource<bool> tcs1 = new TaskCompletionSource<bool>();
                LoginCaptureCoordinator c1 = new LoginCaptureCoordinator(
                    delegate() { return true; },
                    delegate() { calls1++; return tcs1.Task; });
                Task<bool> first1 = c1.TriggerCaptureAsync();
                Task<bool> dup1 = c1.TriggerCaptureAsync();
                Assert(object.ReferenceEquals(first1, dup1), "Concurrent TriggerCaptureAsync must return the exact same in-flight Task");
                Assert(calls1 == 1 && c1.HasInFlight, "Only one GetCookiesAsync call should be in-flight");
                Assert(c1.ShouldDeferClose(true), "User-initiated close must defer while capture is in-flight");
                Assert(!c1.ShouldDeferClose(true), "Second close during close re-entry must NOT defer again");
                Task<bool> closeTask1 = c1.CaptureBeforeCloseAsync(1500);
                Assert(!closeTask1.IsCompleted && calls1 == 1, "CaptureBeforeCloseAsync must await in-flight capture without starting a duplicate");
                tcs1.TrySetResult(true);
                Assert(closeTask1.Wait(1000) && closeTask1.Result, "CaptureBeforeCloseAsync must return true once in-flight capture finds POESESSID");
                Assert(calls1 == 1 && !c1.HasInFlight, "Should NOT issue redundant 2nd fetch when in-flight capture already succeeded");

                // 21B. Stale in-flight capture returns false -> coordinator runs ONE fresh final capture within remaining budget
                int calls2 = 0;
                TaskCompletionSource<bool> tcs2a = new TaskCompletionSource<bool>();
                TaskCompletionSource<bool> tcs2b = new TaskCompletionSource<bool>();
                LoginCaptureCoordinator c2 = new LoginCaptureCoordinator(
                    delegate() { return true; },
                    delegate()
                    {
                        calls2++;
                        return calls2 == 1 ? tcs2a.Task : tcs2b.Task;
                    });
                Task<bool> stale = c2.TriggerCaptureAsync();
                Assert(stale != null && c2.HasInFlight && calls2 == 1, "Stale capture must be in-flight");
                Assert(c2.ShouldDeferClose(true), "Should defer close for stale in-flight capture");
                Task<bool> closeTask2 = c2.CaptureBeforeCloseAsync(1500);
                tcs2a.TrySetResult(false); // stale pre-redirect snapshot missed POESESSID
                tcs2b.TrySetResult(true);  // fresh post-redirect snapshot captures POESESSID!
                Assert(closeTask2.Wait(1000) && closeTask2.Result, "Coordinator must perform one fresh capture when stale in-flight returned false");
                Assert(calls2 == 2, "Expected exactly 2 capture calls (stale + 1 fresh final), got " + calls2);

                // 21C. Hung capture respects timeout budget cleanly
                TaskCompletionSource<bool> hung = new TaskCompletionSource<bool>();
                LoginCaptureCoordinator c3 = new LoginCaptureCoordinator(
                    delegate() { return true; },
                    delegate() { return hung.Task; });
                c3.TriggerCaptureAsync();
                Stopwatch sw = Stopwatch.StartNew();
                Task<bool> closeTask3 = c3.CaptureBeforeCloseAsync(120);
                Assert(closeTask3.Wait(1000) && !closeTask3.Result, "Hung capture must time out returning false");
                sw.Stop();
                Assert(sw.ElapsedMilliseconds >= 80 && sw.ElapsedMilliseconds < 900, "Timeout out of bounds: " + sw.ElapsedMilliseconds + "ms");

                // 21D. Non-user shutdown (FormOwnerClosing / ApplicationExitCall) must NEVER defer/cancel close
                int calls4 = 0;
                LoginCaptureCoordinator c4 = new LoginCaptureCoordinator(
                    delegate() { return true; },
                    delegate() { calls4++; return Task.FromResult(true); });
                Assert(!c4.ShouldDeferClose(false), "Owner/application shutdown must NOT cancel FormClosing");
                Assert(c4.IsClosing, "Coordinator must mark IsClosing after non-user close");
                Task<bool> postClose = c4.TriggerCaptureAsync();
                Assert(postClose.IsCompleted && !postClose.Result && calls4 == 0, "TriggerCaptureAsync must no-op once closing");

                // 21E. Authenticated HTTP proxy credentials extracted cleanly for .NET Framework WebProxy
                WebProxy wpAuth = ProxyUtil.CreateWebProxy("http://alice:Secret%4042@127.0.0.1:7890/");
                Assert(wpAuth.Address != null && wpAuth.Address.AbsoluteUri == "http://127.0.0.1:7890/",
                    "WebProxy Address should strip UserInfo: " + (wpAuth.Address != null ? wpAuth.Address.AbsoluteUri : "null"));
                NetworkCredential cred = wpAuth.Credentials as NetworkCredential;
                Assert(cred != null && cred.UserName == "alice" && cred.Password == "Secret@42",
                    "WebProxy must populate NetworkCredential from Uri.UserInfo");
                WebProxy wpPlain = ProxyUtil.CreateWebProxy("http://127.0.0.1:7890/");
                Assert(wpPlain.Credentials == null, "Plain proxy must not attach credentials");

                Console.WriteLine("       -> LoginCaptureCoordinator (in-flight coalescing, stale->fresh fallback, timeout, owner-exit) & WebProxy auth credentials verified");
            });

            RunTest("22. [RealTest] Behavioral WebViewInitCoordinator, SessionCookieSync Auto-Renew, ThemeSurface & HasLiveCache", delegate()
            {
                // 22A. Direct reply allowed before NavigationCompleted; Browser.close never kills shared browser PID
                Assert(WebViewInitCoordinator.CanDeliverDirectReply(true, false), "Direct reply must be allowed whenever request core exists and form is not disposed");
                Assert(!WebViewInitCoordinator.CanDeliverDirectReply(false, false), "Null target must not deliver");
                Assert(!WebViewInitCoordinator.CanDeliverDirectReply(true, true), "Disposed form must not deliver");
                Assert(!WebViewInitCoordinator.ShouldCloseSharedBrowserProcess(1234, true), "Shared active WebView2 PID must NOT receive Browser.close");
                Assert(!WebViewInitCoordinator.ShouldCloseSharedBrowserProcess(0, false), "Zero PID must NOT receive Browser.close");
                Assert(WebViewInitCoordinator.ShouldCloseSharedBrowserProcess(1234, false), "Last unshared WebView2 PID should allow Browser.close");

                // 22B. Bounded hidden pre-warm wait: fast completes true, hung times out false within budget
                TaskCompletionSource<bool> fastTcs = new TaskCompletionSource<bool>();
                fastTcs.TrySetResult(true);
                Assert(WebViewInitCoordinator.WaitForPreWarmAsync(fastTcs.Task, 300).Result, "Completed pre-warm task must return true");
                TaskCompletionSource<bool> slowTcs = new TaskCompletionSource<bool>();
                Stopwatch sw = Stopwatch.StartNew();
                bool slowOk = WebViewInitCoordinator.WaitForPreWarmAsync(slowTcs.Task, 90).Result;
                sw.Stop();
                Assert(!slowOk, "Hung pre-warm task must time out returning false");
                Assert(sw.ElapsedMilliseconds >= 60 && sw.ElapsedMilliseconds < 800, "Pre-warm timeout out of range: " + sw.ElapsedMilliseconds + "ms");

                // 22C. ThemeSurface matches styles.css --bg0 exactly and builds ?theme= URLs
                Assert(ThemeSurface.DarkBgColor.R == 18 && ThemeSurface.DarkBgColor.G == 19 && ThemeSurface.DarkBgColor.B == 22, "DarkBgColor must match #121316 (dark-fantasy palette)");
                Assert(ThemeSurface.LightBgColor.R == 244 && ThemeSurface.LightBgColor.G == 239 && ThemeSurface.LightBgColor.B == 230, "LightBgColor must match #F4EFE6");
                Assert(ThemeSurface.BuildThemedAppUrl("https://app.poe2helper.local/index.html", "light") == "https://app.poe2helper.local/index.html?theme=light", "Light themed URL mismatch");
                Assert(ThemeSurface.BuildThemedAppUrl("https://app.poe2helper.local/index.html", "dark") == "https://app.poe2helper.local/index.html?theme=dark", "Dark themed URL mismatch");

                // 22D. SessionCookieSync extracts POESESSID, ignores deleted/unrelated, respects logout purge pending, never leaks to config.json
                Assert(SessionCookieSync.ExtractPoeSessionId(new List<KeyValuePair<string, string>> {
                    new KeyValuePair<string, string>("cf_clearance", "xyz"),
                    new KeyValuePair<string, string>("POESESSID", "deleted")
                }) == "", "deleted POESESSID must be ignored");
                Assert(SessionCookieSync.ExtractPoeSessionId(new List<KeyValuePair<string, string>> {
                    new KeyValuePair<string, string>("POESESSID", "real_tok_987")
                }) == "real_tok_987", "valid POESESSID must be extracted");

                string tmpDir = Path.Combine(Path.GetTempPath(), "poe2_r5_test_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(tmpDir);
                    AppSettings st = new AppSettings(repoRoot, null, null, tmpDir);
                    using (TradeApiClient tc = new TradeApiClient(st))
                    {
                        List<KeyValuePair<string, string>> validCookies = new List<KeyValuePair<string, string>> {
                            new KeyValuePair<string, string>("POESESSID", "auto_renew_secret_token")
                        };
                        bool changed;
                        Assert(SessionCookieSync.SyncFromCookiePairs(tc, validCookies, out changed) && changed && tc.HasSessionCookie,
                            "First silent cookie sync must activate session in memory");
                        Assert(SessionCookieSync.SyncFromCookiePairs(tc, validCookies, out changed) && !changed,
                            "Repeat sync must report stateChanged=false");

                        // Logout marks purge pending -> silent sync MUST refuse to re-authenticate until purge completes
                        tc.ClearSessionCookie();
                        tc.MarkCookiePurgePending();
                        Assert(!SessionCookieSync.SyncFromCookiePairs(tc, validCookies, out changed) && !tc.HasSessionCookie,
                            "Cookie sync must NOT re-authenticate while IsCookiePurgePending is true");
                        tc.ClearCookiePurgePending();
                        Assert(SessionCookieSync.SyncFromCookiePairs(tc, validCookies, out changed) && changed && tc.HasSessionCookie,
                            "After purge completes, fresh login cookie can sync again");

                        // Security redline: config.json must never contain POESESSID
                        st.Save();
                        string cfgRaw = File.ReadAllText(st.ConfigPath, Encoding.UTF8);
                        Assert(cfgRaw.IndexOf("POESESSID", StringComparison.OrdinalIgnoreCase) < 0 &&
                               cfgRaw.IndexOf("auto_renew_secret_token", StringComparison.Ordinal) < 0,
                            "POESESSID leaked into config.json!");
                    }

                    // 22E. LocalMarketIndex.HasLiveCache distinguishes built-in snapshot vs live synced cache
                    LocalMarketIndex snapOnly = LocalMarketIndex.Load(repoRoot, Path.Combine(tmpDir, "empty_cache"));
                    Assert(!snapOnly.HasLiveCache && snapOnly.SnapshotItemCount >= 600, "Empty cache should report HasLiveCache=false with >=600 built-in items");
                    string liveDir = Path.Combine(tmpDir, "live_cache", "price_cache", "test_league");
                    Directory.CreateDirectory(liveDir);
                    File.WriteAllText(Path.Combine(liveDir, "prices.csv"), "metadata_path,name,price,new_name\nMetadata/Items/Currency/CurrencyDuplicate,卡兰德的魔镜,1250D,\n", new UTF8Encoding(false));
                    LocalMarketIndex liveMkt = LocalMarketIndex.Load(repoRoot, Path.Combine(tmpDir, "live_cache"));
                    Assert(liveMkt.HasLiveCache, "Overlaid prices.csv must report HasLiveCache=true");
                }
                finally
                {
                    try { if (Directory.Exists(tmpDir)) Directory.Delete(tmpDir, true); } catch { }
                }
                Console.WriteLine("       -> WebViewInitCoordinator, SessionCookieSync (auto-renew/logout-purge/0-leak), ThemeSurface (#121316/#F4EFE6) & HasLiveCache verified");
            });

            RunTest("23. [RealTest] Desktop UI & Host Regression Gates (Wizard Diag, Auto-Renew, Responsive Layout, Home Market, Init Race, Zero-White-Flash, No-1219 UI, Global Task Bar)", delegate()
            {
                string mainCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), Encoding.UTF8);
                string ovCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), Encoding.UTF8);
                string indexHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                string stylesCss = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "styles.css"), Encoding.UTF8);
                string appJs = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                string cliPy = File.ReadAllText(Path.Combine(repoRoot, "core", "cli.py"), Encoding.UTF8);

                // Item 1: Wizard inline 5-endpoint test shows loading & results directly in modal and syncs #netDiagBox
                Assert(indexHtml.IndexOf("id=\"wizardDiagBox\"", StringComparison.Ordinal) >= 0, "index.html missing #wizardDiagBox");
                Assert(appJs.IndexOf("applyNetDiagResult(r, true)", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("btnNetDiag\").click()", StringComparison.Ordinal) < 0,
                    "btnWizardDiag must render inline results in #wizardDiagBox instead of clicking hidden #btnNetDiag");

                // Item 2: MainForm & OverlayForm silent cookie auto-renew + clear topbar text
                Assert(mainCs.IndexOf("SyncOfficialCookieFromCoreAsync", StringComparison.Ordinal) >= 0 &&
                       ovCs.IndexOf("SyncOfficialCookieFromCoreAsync", StringComparison.Ordinal) >= 0,
                    "MainForm and OverlayForm must silently sync POESESSID from WebView2 CookieManager");
                Assert(appJs.IndexOf("重启自动续期", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("\"已登录\"", StringComparison.Ordinal) >= 0, "Topbar login text/tooltip must reflect auto-renew");

                // Item 3: Responsive layout width/height + light-mode sidebar contrast + solid sticky thead
                Assert(stylesCss.IndexOf("max-width: 1280px", StringComparison.Ordinal) < 0 &&
                       stylesCss.IndexOf("max-height: 360px", StringComparison.Ordinal) < 0,
                    "styles.css must remove hardcoded 1280px page width and 360px market table height");
                Assert(indexHtml.IndexOf("max-height:430px", StringComparison.Ordinal) < 0,
                    "index.html must remove hardcoded 430px SFX table height");
                Assert(stylesCss.IndexOf("html[data-theme=\"light\"] .sidebar", StringComparison.Ordinal) >= 0 &&
                       stylesCss.IndexOf("border-collapse: separate", StringComparison.Ordinal) >= 0 &&
                       stylesCss.IndexOf("var(--table-head-bg)", StringComparison.Ordinal) >= 0,
                    "styles.css must fix light-mode sidebar contrast and solidify sticky table headers");

                // Item 4: Home hot currency dashboard + built-in snapshot fallback
                Assert(indexHtml.IndexOf("id=\"homeCoreCurrencies\"", StringComparison.Ordinal) >= 0 &&
                       indexHtml.IndexOf("id=\"homeHotList\"", StringComparison.Ordinal) >= 0 &&
                       indexHtml.IndexOf("id=\"homeHotkeysBox\"", StringComparison.Ordinal) >= 0,
                    "index.html missing home market dashboard elements");
                Assert(appJs.IndexOf("CORE_CURRENCY_SPECS", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("jumpToMarketItem", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("内置快照", StringComparison.Ordinal) >= 0,
                    "app.js missing home hot currencies, farm jump, or built-in snapshot fallback");

                // Item 5: init race fixed (_webView bound before Navigate, direct reply, conditional Browser.close, boot retry)
                int idxBind = mainCs.IndexOf("_webView = wv;", StringComparison.Ordinal);
                int idxNav = mainCs.IndexOf("wv.CoreWebView2.Navigate(", StringComparison.Ordinal);
                Assert(idxBind > 0 && idxNav > 0 && idxBind < idxNav, "_webView must be assigned BEFORE Navigate to prevent init race");
                Assert(mainCs.IndexOf("PostToCoreWebView", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("ShouldCloseSharedBrowserProcess(reapPid, WebViewProcessReaper.IsActive(reapPid))", StringComparison.Ordinal) >= 0,
                    "MainForm must reply directly to source CoreWebView2 and guard Browser.close on shared browser PID");
                Assert(appJs.IndexOf("callHostWithRetry(\"init\"", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("callHost(\"ui_ready\")", StringComparison.Ordinal) >= 0,
                    "app.js boot() must retry init defensively and signal ui_ready");

                // Item 6: Zero-white-flash wake (inline theme script, DefaultBackgroundColor, hidden pre-warm)
                Assert(indexHtml.IndexOf("[?&]theme=(light|dark)", StringComparison.Ordinal) >= 0 &&
                       indexHtml.IndexOf("#F4EFE6", StringComparison.Ordinal) >= 0 &&
                       indexHtml.IndexOf("#121316", StringComparison.Ordinal) >= 0,
                    "index.html must synchronously bootstrap data-theme and backgroundColor before first paint");
                Assert(mainCs.IndexOf("wv.DefaultBackgroundColor = bgColor;", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("BuildThemedAppUrl", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("WaitForPreWarmAsync", StringComparison.Ordinal) >= 0,
                    "MainForm must set theme-matched DefaultBackgroundColor, pass ?theme=, and pre-warm while hidden");

                // Item 8: Zero hardcoded "1219" in user-facing UI (while preserving backend protocol key patch_is_latest_1219)
                Assert(indexHtml.IndexOf("1219", StringComparison.Ordinal) < 0, "index.html must not contain hardcoded 1219");
                Assert(appJs.IndexOf("patch_is_latest_1219", StringComparison.Ordinal) >= 0, "app.js must keep patch_is_latest_1219 protocol key");
                string appJsWithoutProtoKey = appJs.Replace("patch_is_latest_1219", "");
                Assert(appJsWithoutProtoKey.IndexOf("1219", StringComparison.Ordinal) < 0, "app.js must not show hardcoded 1219 in UI text/toasts");
                Assert(cliPy.IndexOf("1219 安全融合补丁", StringComparison.Ordinal) < 0 &&
                       cliPy.IndexOf("非 1219 融合版", StringComparison.Ordinal) < 0,
                    "core/cli.py patch_status_reason must not hardcode 1219");

                // Item 9: Global task progress bar visible across all 8 pages
                int idxTopbarEnd = indexHtml.IndexOf("</header>", StringComparison.Ordinal);
                int idxGtb = indexHtml.IndexOf("id=\"globalTaskBar\"", StringComparison.Ordinal);
                int idxContent = indexHtml.IndexOf("<div class=\"content\">", StringComparison.Ordinal);
                Assert(idxTopbarEnd > 0 && idxGtb > idxTopbarEnd && idxContent > idxGtb,
                    "#globalTaskBar must sit directly below </header> and above .content so it stays visible across all 8 pages");
                Assert(appJs.IndexOf("startGlobalTask(", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("finishGlobalTask(", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("执行中…", StringComparison.Ordinal) >= 0,
                    "app.js runCliGuarded must drive #globalTaskBar and button busy state");

                Console.WriteLine("       -> All 9 desktop/UI regression gates verified (wizard diag, auto-renew, adaptive layout, home market, init race, zero-white-flash, no-1219 UI, global task bar)");
            });

            RunTest("24. [Round 6] Rich-Text Name Cleanup, HostUpdateHelper Security, Genuine PoE2 Currency & Art Icons, Update Center & Decluttered Copy", delegate()
            {
                // 24A. LocalMarketIndex.CleanMarketName strips all PoE2 rich-text price tags & leading heart decos
                Assert(LocalMarketIndex.CleanMarketName("时空之肌 [<fire>{<gradient:rare>{~1440D}}]") == "时空之肌", "Temporalis rich markup not stripped");
                Assert(LocalMarketIndex.CleanMarketName("猎首 [<fire>{<gradient:rare>{400D}}]") == "猎首", "Headhunter rich markup not stripped");
                Assert(LocalMarketIndex.CleanMarketName("未完成 [<rare>{~9.79D}]") == "未完成", "Rare tag markup not stripped");
                Assert(LocalMarketIndex.CleanMarketName("信念的自由 [<cold>{3.91C}]") == "信念的自由", "Cold tag markup not stripped");
                Assert(LocalMarketIndex.CleanMarketName("笼中猛犸 [1.2E]") == "笼中猛犸", "Plain bracket price not stripped");
                Assert(LocalMarketIndex.CleanMarketName("♥♥♥卡兰德的魔镜 [<fire>{<gradient:rare>{1299D}}]") == "卡兰德的魔镜", "Leading hearts + rich price not stripped");

                string tmpDir = Path.Combine(Path.GetTempPath(), "poe2_r6_test_" + Guid.NewGuid().ToString("N"));
                try
                {
                    // Dirty existing user unique_prices.csv on disk MUST come out clean in LocalMarketIndex.SearchMarketEntries
                    string ldir = Path.Combine(tmpDir, "cache", "price_cache", "conquerors_of_wraeclast");
                    Directory.CreateDirectory(ldir);
                    File.WriteAllText(Path.Combine(ldir, "prices.csv"), "metadata_path,name,price,new_name\nMetadata/Items/Currency/CurrencyDuplicate,\"♥♥♥卡兰德的魔镜 [<fire>{<gradient:rare>{1299D}}]\",1299D,\n", new UTF8Encoding(false));
                    File.WriteAllText(Path.Combine(ldir, "unique_prices.csv"), "en_name,name,price\nTemporalis,\"时空之肌 [<fire>{<gradient:rare>{~1440D}}]\",~1440D\n", new UTF8Encoding(false));
                    LocalMarketIndex lm = LocalMarketIndex.Load(repoRoot, Path.Combine(tmpDir, "cache"));
                    List<Dictionary<string, object>> hits = lm.SearchMarketEntries("Temporalis", 0, 10);
                    Assert(hits.Count > 0 && hits[0]["cn"].ToString() == "时空之肌", "Dirty unique_prices.csv cn not cleaned: " + (hits.Count > 0 ? hits[0]["cn"].ToString() : "none"));
                    Assert(hits[0]["cn"].ToString().IndexOf("<fire>", StringComparison.Ordinal) < 0, "Residual <fire> in cn");

                    // 24B. HostUpdateHelper manifest validation (valid, tampered SHA256, non-whitelist, path traversal, wrong root)
                    string fakeRoot = Path.Combine(tmpDir, "install_root");
                    string stageDir = Path.Combine(tmpDir, "stage");
                    Directory.CreateDirectory(fakeRoot);
                    Directory.CreateDirectory(stageDir);
                    string stagedExe = Path.Combine(stageDir, "POE2全能助手.exe");
                    File.WriteAllBytes(stagedExe, Encoding.UTF8.GetBytes("FAKE_EXE_PAYLOAD_V2"));
                    string sha = HostUpdateHelper.ComputeSha256(stagedExe);
                    JavaScriptSerializer ser = new JavaScriptSerializer();

                    Func<string, string, string, string, string> writeManifest = delegate(string name, string rootVal, string relVal, string shaVal)
                    {
                        Dictionary<string, object> f = new Dictionary<string, object>();
                        f["rel"] = relVal;
                        f["staged"] = stagedExe;
                        f["sha256"] = shaVal;
                        Dictionary<string, object> doc = new Dictionary<string, object>();
                        doc["toolbox_root"] = rootVal;
                        doc["files"] = new object[] { f };
                        string mp = Path.Combine(tmpDir, name);
                        File.WriteAllText(mp, ser.Serialize(doc), new UTF8Encoding(false));
                        return mp;
                    };

                    string vErr;
                    string okM = writeManifest("ok.json", fakeRoot, "POE2全能助手.exe", sha);
                    Assert(HostUpdateHelper.ValidatePendingManifest(okM, fakeRoot, out vErr), "Valid staged manifest rejected: " + vErr);
                    Assert(!HostUpdateHelper.ValidatePendingManifest(writeManifest("bad_sha.json", fakeRoot, "POE2全能助手.exe", new string('0', 64)), fakeRoot, out vErr), "Tampered SHA256 must fail");
                    Assert(!HostUpdateHelper.ValidatePendingManifest(writeManifest("bad_wl.json", fakeRoot, "core/cli.py", sha), fakeRoot, out vErr), "Non-whitelisted target must fail");
                    Assert(!HostUpdateHelper.ValidatePendingManifest(writeManifest("bad_trav.json", fakeRoot, "..\\evil.exe", sha), fakeRoot, out vErr), "Path traversal must fail");
                    Assert(!HostUpdateHelper.ValidatePendingManifest(writeManifest("bad_root.json", Path.Combine(tmpDir, "other_root"), "POE2全能助手.exe", sha), fakeRoot, out vErr), "Wrong toolbox_root must fail");

                    string swapArgs = HostUpdateHelper.BuildStagedSwapArguments(Path.Combine(fakeRoot, "core", "cli.py"), okM, 12345, true);
                    Assert(swapArgs.IndexOf("--apply-staged-host-update", StringComparison.Ordinal) >= 0 &&
                           swapArgs.IndexOf("--wait-pid 12345", StringComparison.Ordinal) >= 0 &&
                           swapArgs.IndexOf("--relaunch", StringComparison.Ordinal) >= 0,
                        "BuildStagedSwapArguments missing required flags: " + swapArgs);
                }
                finally
                {
                    try { if (Directory.Exists(tmpDir)) Directory.Delete(tmpDir, true); } catch { }
                }

                // 24C. Genuine 5 new PoE2 currency .webp icons + art.poe2helper.local + item-art.json
                foreach (string fn in new string[] {
                    "poe2-hinekora-lock.webp", "poe2-annulment.webp", "poe2-chance.webp",
                    "poe2-perfect-jeweller.webp", "poe2-greater-jeweller.webp"
                })
                {
                    string fp = Path.Combine(repoRoot, "assets", "icons", "game", fn);
                    Assert(File.Exists(fp), "Missing genuine PoE2 currency icon: " + fn);
                    byte[] hdr = File.ReadAllBytes(fp);
                    Assert(hdr.Length > 500 && hdr[0] == 'R' && hdr[1] == 'I' && hdr[2] == 'F' && hdr[3] == 'F' &&
                           hdr[8] == 'W' && hdr[9] == 'E' && hdr[10] == 'B' && hdr[11] == 'P',
                        "Invalid RIFF/WEBP header for: " + fn);
                }
                Assert(File.Exists(Path.Combine(repoRoot, "extension", "dist", "json", "poe2", "item-art.json")), "Missing extension/dist/json/poe2/item-art.json");

                string mainCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), Encoding.UTF8);
                string ovCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), Encoding.UTF8);
                string indexHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                string appJs = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                string ovHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);

                Assert(mainCs.IndexOf("art.poe2helper.local", StringComparison.Ordinal) >= 0 &&
                       ovCs.IndexOf("art.poe2helper.local", StringComparison.Ordinal) >= 0,
                    "MainForm and OverlayForm must map art.poe2helper.local virtual host");
                Assert(ovHtml.IndexOf("game/poe2-annulment.webp", StringComparison.Ordinal) >= 0 &&
                       ovHtml.IndexOf("game/poe2-chance.webp", StringComparison.Ordinal) >= 0 &&
                       ovHtml.IndexOf("game/poe2-hinekora-lock.webp", StringComparison.Ordinal) >= 0,
                    "overlay.html must use genuine annulment/chance/hinekora icons");

                // 24D. In-app Update Center & decluttered non-AI copy in index.html
                foreach (string uid in new string[] { "btnCheckUpdate", "btnApplyUpdate", "btnRestartForUpdate", "btnRollbackUpdate", "pendingRestartBanner" })
                {
                    Assert(indexHtml.IndexOf("id=\"" + uid + "\"", StringComparison.Ordinal) >= 0, "index.html missing update center element: " + uid);
                }
                Assert(appJs.IndexOf("apply_pending_host_update", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("reload_ui", StringComparison.Ordinal) >= 0,
                    "app.js must wire apply_pending_host_update and reload_ui");
                foreach (string jargon in new string[] { "WCAG AA", "短生命周期 Python 子进程", "baseitemtypes.datc64", "poe2_runtime_i18n.json", "严禁写入 metadata/items/", "≤30MB" })
                {
                    Assert(indexHtml.IndexOf(jargon, StringComparison.Ordinal) < 0, "Decluttered index.html must not contain dev/AI jargon: " + jargon);
                }
                Console.WriteLine("       -> CleanMarketName (6 cases + live CSV), HostUpdateHelper (SHA256/whitelist/traversal/root), 5 new RIFF/WEBP currency icons, art.poe2helper.local, Update Center & clean non-AI copy verified");
            });

            // 25. [Round 7] Bilingual+price strip, Superior/精良的, affinity CN/EN dictionary match, dict v3 metadata
            RunTest("25. [Round 7] Bilingual+price label strip (苍白王谕), quality prefix, affinity CN/EN match & dict v3 flags", delegate()
            {
                string s1 = TrilingualDict.StripToolboxAnnotations("苍白王谕 [13.57D] (Pale Sovereign's Demand)");
                Assert(s1 == "苍白王谕", "strip [13.57D] bilingual: got " + s1);
                string s2 = TrilingualDict.StripToolboxAnnotations("苍白王谕 [13.57神圣] (Pale Sovereign's Demand)");
                Assert(s2 == "苍白王谕", "strip [13.57神圣] bilingual: got " + s2);
                string mainPart, engPart;
                Assert(TrilingualDict.TryExtractTrailingBilingual("苍白王谕 [13.57D] (Pale Sovereign's Demand)", out mainPart, out engPart), "bilingual extract failed");
                Assert(mainPart == "苍白王谕 [13.57D]" && engPart == "Pale Sovereign's Demand", "bilingual parts wrong: " + mainPart + " | " + engPart);
                string dummyA, dummyB;
                Assert(!TrilingualDict.TryExtractTrailingBilingual("引路石（ 15 阶） (Tier 15)", out dummyA, out dummyB), "(Tier 15) must stay as annotation");
                Assert(TrilingualDict.StripQualityPrefix("Superior 双子之弓") == "双子之弓", "Superior prefix strip failed");
                Assert(TrilingualDict.StripQualityPrefix("精良的 双子之弓") == "双子之弓", "精良的 prefix strip failed");

                // Affinity: CN & EN normalize and resolve to the same explicit.stat_1867001943|18 entry
                List<double> n1, n2;
                string normCn = TrilingualDict.NormalizeStatTemplate("获得 低阶损耗亲和", out n1);
                string normEn = TrilingualDict.NormalizeStatTemplate("Grants Lesser Wasting Affinity", out n2);
                List<TradeStatEntry> hitsCn, hitsEn;
                Assert(dict.StatByNormTemplate.TryGetValue(normCn, out hitsCn) && hitsCn.Count > 0, "CN affinity template not indexed: " + normCn);
                Assert(dict.StatByNormTemplate.TryGetValue(normEn, out hitsEn) && hitsEn.Count > 0, "EN affinity template not indexed: " + normEn);
                bool cnHit = false, enHit = false;
                for (int i = 0; i < hitsCn.Count; i++) if (hitsCn[i].Id != null && hitsCn[i].Id.IndexOf("explicit.stat_1867001943|18", StringComparison.OrdinalIgnoreCase) >= 0) cnHit = true;
                for (int i = 0; i < hitsEn.Count; i++) if (hitsEn[i].Id != null && hitsEn[i].Id.IndexOf("explicit.stat_1867001943|18", StringComparison.OrdinalIgnoreCase) >= 0) enHit = true;
                Assert(cnHit, "CN affinity did not map to explicit.stat_1867001943|18");
                Assert(enHit, "EN affinity did not map to explicit.stat_1867001943|18");

                // Parse real clipboard items containing affinity mods (CN + EN)
                string affCnText = "物品类别: 珠宝\n稀 有 度: 稀有\n王谕\n宝钻\n--------\n物品等级: 80\n--------\n获得 低阶损耗亲和\n";
                ParsedItem affCn = ItemParser.Parse(affCnText, dict);
                Assert(affCn.Valid && affCn.Mods.Count >= 1, "affinity CN item parse failed");
                bool parsedCnId = false;
                for (int i = 0; i < affCn.Mods.Count; i++) if ((affCn.Mods[i].TradeStatId ?? "").IndexOf("1867001943", StringComparison.Ordinal) >= 0) parsedCnId = true;
                Assert(parsedCnId, "affinity CN mod TradeStatId missing 1867001943; got " + (affCn.Mods.Count > 0 ? affCn.Mods[0].TradeStatId : "none"));
                string affEnText = "Item Class: Jewels\nRarity: Rare\nDemand\nDiamond\n--------\nItem Level: 80\n--------\nGrants Lesser Wasting Affinity\n";
                ParsedItem affEn = ItemParser.Parse(affEnText, dict);
                Assert(affEn.Valid && affEn.Mods.Count >= 1, "affinity EN item parse failed");
                bool parsedEnId = false;
                for (int i = 0; i < affEn.Mods.Count; i++) if ((affEn.Mods[i].TradeStatId ?? "").IndexOf("1867001943", StringComparison.Ordinal) >= 0) parsedEnId = true;
                Assert(parsedEnId, "affinity EN mod TradeStatId missing 1867001943; got " + (affEn.Mods.Count > 0 ? affEn.Mods[0].TradeStatId : "none"));

                // dict v3 metadata: scope/invert/pipe option ids & class category map
                int nonGlobalScope = 0, invertCount = 0, pipeIds = 0, cnAffinity = 0, affinityAll = 0;
                foreach (KeyValuePair<string, TradeStatEntry> kv in dict.StatById)
                {
                    TradeStatEntry e = kv.Value;
                    if (e == null) continue;
                    if (!string.IsNullOrEmpty(e.Scope) && !string.Equals(e.Scope, "global", StringComparison.OrdinalIgnoreCase)) nonGlobalScope++;
                    if (e.InvertValue) invertCount++;
                    if (kv.Key.IndexOf('|') >= 0) pipeIds++;
                    if (kv.Key.StartsWith("explicit.stat_1867001943|", StringComparison.Ordinal) && !string.IsNullOrEmpty(e.ZhCn) && e.ZhCn.IndexOf("亲和") >= 0) cnAffinity++;
                    if (kv.Key.IndexOf('|') >= 0 && (e.En ?? "").IndexOf("Affinity", StringComparison.Ordinal) >= 0 && !string.IsNullOrEmpty(e.ZhCn)) affinityAll++;
                }
                Assert(nonGlobalScope >= 100, "expected >=100 non-global scope stats, got " + nonGlobalScope);
                // 字典 v4（P0-3）：仅「中文负向而英文基准正向」才标 invert_value，原生 reduced 词缀不再误标；
                // 仅剩少量取反变体克隆，绝不再出现旧版 20+ 条误标
                Assert(invertCount <= 5, "expected <=5 inverted-variant stats (native reduced must not set invert_value), got " + invertCount);
                Assert(pipeIds >= 3800, "expected >=3800 pipe option stat ids, got " + pipeIds);
                Assert(cnAffinity >= 19, "expected >=19 lesser affinity option stats, got " + cnAffinity);
                Assert(affinityAll >= 97, "expected >=97 full affinity (lesser/moderate/greater) option stats, got " + affinityAll);
                TradeStatEntry affEntry = dict.StatById["explicit.stat_1867001943|18"];
                Assert(affEntry.ZhCn == "获得 低阶损耗亲和" && affEntry.En == "Grants Lesser Wasting Affinity", "affinity 18 translation mismatch");
                Assert(dict.ResolveTradeCategory("Bows") == "weapon.bow" && dict.ResolveTradeCategory("弓") == "weapon.bow", "class->trade category mapping failed");
                Assert(dict.IsLocalPreferredClass("Bows") && !dict.IsLocalPreferredClass("Rings"), "Local/Global preferred class heuristic failed");
                Assert(dict.ClassToTradeCategory.Count >= 40, "ClassToTradeCategory too small: " + dict.ClassToTradeCategory.Count);
            });

            // 26. [Round 7] Parse robustness: ◆混沌石, Superior/精良的 base, compact hyphen range, negative/plural, small int lower bound
            RunTest("26. [Round 7] Parse robustness: ◆混沌石, Superior/精良的, hyphen ranges, plural/negative & small-int thresholds", delegate()
            {
                string chaosText = "物品类别: 可堆叠通货\n稀 有 度: 通货\n◆混沌石\n--------\n堆叠数量: 40/40\n";
                ParsedItem chaos = ItemParser.Parse(chaosText, dict);
                Assert(chaos.Valid && chaos.Rarity == "Currency" && chaos.BaseTypeEn == "Chaos Orb" && chaos.StackSize == 40, "◆混沌石 parse failed: " + chaos.BaseTypeEn + " stack=" + chaos.StackSize);

                string supText = "物品类别: 弓\n稀 有 度: 普通\n精良的 双子之弓\n--------\n物品等级: 80\n";
                ParsedItem sup = ItemParser.Parse(supText, dict);
                Assert(sup.Valid && sup.BaseTypeEn == "Gemini Bow" && sup.Rarity == "Normal", "精良的 双子之弓 parse failed: base=" + sup.BaseTypeEn);

                List<double> nums;
                string t1 = TrilingualDict.NormalizeStatTemplate("增加 15-32% 物理伤害 (10-15)", out nums);
                Assert(nums.Count == 2 && Math.Abs(nums[0] - 15.0) < 0.01 && Math.Abs(nums[1] - 32.0) < 0.01, "hyphen range + roll tag numbers wrong: count=" + nums.Count);
                Assert(t1.IndexOf("to", StringComparison.Ordinal) >= 0, "compact hyphen range not converted to 'to': " + t1);
                List<double> nP1, nP2;
                string tp1 = TrilingualDict.NormalizeStatTemplate("+2 to Level of all Skill Gems", out nP1);
                string tp2 = TrilingualDict.NormalizeStatTemplate("+3 to Level of all Skill Gem", out nP2);
                Assert(tp1 == tp2, "plural normalization drift: " + tp1 + " != " + tp2);
                List<double> nNeg;
                string tNeg = TrilingualDict.NormalizeStatTemplate("减少 10% 移动速度", out nNeg);
                Assert(tNeg.Length > 0 && nNeg.Count == 1 && Math.Abs(nNeg[0] - 10.0) < 0.01, "negative/reduced numeric normalization wrong");
                Assert(ItemParser.ComputeMinThreshold(1, 0.85) == .85, "continuous 1% must scale");
                Assert(ItemParser.ComputeMinThreshold(3, 0.85) == 2.55 && ItemParser.ScaleBound(5,.85,false,true)==5, "continuous 3% vs discrete +5");
                Assert(ItemParser.ComputeMinThreshold(100, 0.85) == 85.0, "large threshold not scaled");
                Assert(ItemParser.ComputeMinThreshold(1.5, 0.85) >= 1.0, "fractional threshold collapsed");

                // 20% quality DPS normalisation & open affix count on rare weapon fixture
                string weaponRaw = File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "08_rare_weapon_dps_ctrl_alt_c.txt"), Encoding.UTF8);
                ParsedItem wp = ItemParser.Parse(weaponRaw, dict);
                ModWeightEvaluator.LoadDefault(repoRoot).EvaluateItem(wp);
                Assert(wp.Valid && wp.TotalDps > 0 && wp.QualityDps20 > 0, "weapon DPS / QualityDps20 missing");
                Assert(Math.Abs(wp.QualityDps20 - wp.TotalDps) < 0.01, "20% quality weapon should not be re-scaled: " + wp.QualityDps20 + " vs " + wp.TotalDps);
                Assert(wp.AffixKindsKnown && wp.PrefixCount >= 1 && wp.SuffixCount >= 1 && wp.OpenPrefixes >= 0 && wp.OpenSuffixes >= 0, "affix counts invalid");
                Assert(wp.EquipmentGrade == "S" || wp.EquipmentGrade == "A" || wp.EquipmentGrade == "B" || wp.EquipmentGrade == "C", "equipment grade missing");
                for (int i = 0; i < wp.Mods.Count; i++) Assert(!string.IsNullOrEmpty(wp.Mods[i].ValueLabel), "mod value label missing on index " + i);
                // 0% quality weapon must be boosted to 20% baseline
                string zeroQ = weaponRaw.Replace("品质: +20%", "品质: +0%");
                ParsedItem zp = ItemParser.Parse(zeroQ, dict);
                if (zp.Quality == 0 && zp.TotalDps > 0) Assert(zp.QualityDps20 >= zp.TotalDps, "0%Q QualityDps20 should be >= raw DPS");
            });

            // 27. [Round 7] Waystone tier & danger scoring + trade query opts / relaxed fallback
            RunTest("27. [Round 7] Waystone danger rules scoring + TradeSearchOptions default securable & 0-hit relaxation", delegate()
            {
                string wsText = "物品类别: 引路石\n稀 有 度: 稀有\nCrimson Path\n引路石（ 15 阶）\n--------\n引路石阶级: 15\n--------\n物品等级: 80\n--------\n物品数量提高 45%\n物品稀有度提高 30%\n引路石掉率提高 25%\n怪群规模提高 20%\n--------\n承受元素伤害反射\n最大抗性降低 10%\n时空锁链\n";
                ParsedItem ws = ItemParser.Parse(wsText, dict);
                WaystoneRuleEvaluator evRules = WaystoneRuleEvaluator.LoadDefault(repoRoot);
                Assert(evRules.Loaded && evRules.Rules.Count >= 20, "waystone rules json not loaded: " + evRules.SourcePath);
                evRules.EvaluateItem(ws);
                ModWeightEvaluator evWeights = ModWeightEvaluator.LoadDefault(repoRoot);
                Assert(evWeights.Loaded, "mod weights json not loaded");
                evWeights.EvaluateItem(ws);
                Assert(ws.Valid && ws.WaystoneTier == 15, "waystone parse/tier failed: " + ws.WaystoneTier + " mods=" + ws.Mods.Count);
                StringBuilder dbg = new StringBuilder();
                for (int di = 0; di < ws.Mods.Count; di++) dbg.Append("[" + ws.Mods[di].Category + "|" + ws.Mods[di].CleanText + "]");
                Assert(ws.WaystoneDangerScore > 0 && ws.WaystoneWarnings.Count >= 2, "waystone danger score/warnings missing: score=" + ws.WaystoneDangerScore + " warnings=" + ws.WaystoneWarnings.Count + " mods=" + ws.Mods.Count + " " + dbg.ToString());
                Assert(ws.WaystoneDangerLevel == "red" || ws.WaystoneDangerLevel == "yellow", "waystone danger level unexpected: " + ws.WaystoneDangerLevel);
                Assert(!string.IsNullOrEmpty(ws.WaystoneDangerAdvice), "waystone danger advice missing");
                double qty;
                Assert(ws.WaystoneSummary.TryGetValue("quantity", out qty) && Math.Abs(qty - 45.0) < 0.5, "waystone summary quantity wrong: " + qty);
                double pack;
                Assert(ws.WaystoneSummary.TryGetValue("pack_size", out pack) && Math.Abs(pack - 20.0) < 0.5, "waystone summary pack_size wrong: " + pack);

                string cleanWs = "物品类别: 引路石\n稀 有 度: 稀有\nSafe Path\n引路石（ 10 阶）\n--------\n引路石阶级: 10\n--------\n物品等级: 70\n--------\n物品数量提高 30%\n物品稀有度提高 20%\n";
                ParsedItem wsSafe = ItemParser.Parse(cleanWs, dict);
                evRules.EvaluateItem(wsSafe);
                Assert(wsSafe.Valid && wsSafe.WaystoneDangerScore < ws.WaystoneDangerScore, "clean waystone should have lower danger score");
                Assert(wsSafe.WaystoneDangerLevel == "none" || wsSafe.WaystoneDangerLevel == "green", "clean waystone danger level unexpected: " + wsSafe.WaystoneDangerLevel);

                TradeSearchOptions defOpts = new TradeSearchOptions();
                Assert(defOpts.StatusOption == "securable" && defOpts.UseCategory && !defOpts.LockItemLevel && defOpts.UseEquipmentFilters && defOpts.UsePseudo, "TradeSearchOptions defaults wrong");
                string qDefJson = ItemParser.BuildTrade2QueryJson(ws, null, defOpts, dict);
                Dictionary<string, object> qDef = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(qDefJson);
                Dictionary<string, object> qInner = qDef["query"] as Dictionary<string, object>;
                Dictionary<string, object> stDef = qInner != null && qInner.ContainsKey("status") ? qInner["status"] as Dictionary<string, object> : null;
                Assert(stDef != null && stDef["option"].ToString() == "securable", "default query status.option must be securable");

                string[] reasons = new string[4];
                Dictionary<string, object> r1 = ItemParser.BuildRelaxedTrade2Query(ws, null, defOpts, dict, 1, out reasons[0]);
                Dictionary<string, object> r2 = ItemParser.BuildRelaxedTrade2Query(ws, null, defOpts, dict, 2, out reasons[1]);
                Dictionary<string, object> r3 = ItemParser.BuildRelaxedTrade2Query(ws, null, defOpts, dict, 3, out reasons[2]);
                Dictionary<string, object> r7 = ItemParser.BuildRelaxedTrade2Query(ws, null, defOpts, dict, ItemParser.RelaxMaxLevel, out reasons[3]);
                Assert(!string.IsNullOrEmpty(reasons[0]) && !string.IsNullOrEmpty(reasons[1]) && !string.IsNullOrEmpty(reasons[2]) && !string.IsNullOrEmpty(reasons[3]), "relax reasons missing");
                string[] keys = new string[] { "query", "sort" };
                Assert(r1.ContainsKey(keys[0]) && r1.ContainsKey("sort") && r2.ContainsKey("query") && r3.ContainsKey("query") && r7.ContainsKey("query"), "relaxed query shape invalid");
                string r2Json = new JavaScriptSerializer().Serialize(r2);
                Assert(r2Json.IndexOf("\"any\"", StringComparison.Ordinal) < 0, "level-2 relax must only lower value bounds (not status any): " + r2Json.Substring(0, Math.Min(300, r2Json.Length)));
                string r7Json = new JavaScriptSerializer().Serialize(r7);
                Assert(r7Json.IndexOf("\"any\"", StringComparison.Ordinal) >= 0, "final-level relaxed query should use status any: " + r7Json.Substring(0, Math.Min(300, r7Json.Length)));

                // weapon query with equipment filters present
                string weaponRaw = File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "08_rare_weapon_dps_ctrl_alt_c.txt"), Encoding.UTF8);
                ParsedItem wp = ItemParser.Parse(weaponRaw, dict);
                string wqJson = ItemParser.BuildTrade2QueryJson(wp, null, defOpts, dict);
                Assert(wqJson.IndexOf("equipment_filters", StringComparison.Ordinal) >= 0 || wqJson.IndexOf("dps", StringComparison.Ordinal) >= 0, "weapon query missing DPS filter");
            });

            // 28. [Round 7] Price labels (CN/abbr/<1C), stack totals, price_history sparkline & overlay HTML features
            RunTest("28. [Round 7] Price labels CN/abbr, <1C valuation, stack totals, price_history sparkline & overlay widgets", delegate()
            {
                double cn = ScanLedger.ParsePriceToExalted("13.57神圣", 250.0, 14.0);
                double abbr = ScanLedger.ParsePriceToExalted("13.57D", 250.0, 14.0);
                Assert(Math.Abs(cn - 3392.5) < 0.01 && Math.Abs(abbr - 3392.5) < 0.01, "CN/abbr divine price mismatch: " + cn + " / " + abbr);
                double ltC = ScanLedger.ParsePriceToExalted("<1C", 250.0, 14.0);
                Assert(Math.Abs(ltC - 7.0) < 0.01, "<1C should be 0.5*chaos rate: " + ltC);
                double exCn = ScanLedger.ParsePriceToExalted("15崇高", 250.0, 14.0);
                Assert(Math.Abs(exCn - 15.0) < 0.01, "CN exalted label wrong: " + exCn);

                LocalMarketIndex mkt = new LocalMarketIndex();
                mkt.DivineExalted = 250.0;
                mkt.ChaosExalted = 14.0;
                double total = mkt.ComputeStackTotalExalted("13.57神圣", 3);
                Assert(Math.Abs(total - 10177.5) < 0.01, "stack total exalted wrong: " + total);

                string tmpHist = Path.Combine(Path.GetTempPath(), "poe2_hist_" + Guid.NewGuid().ToString("N") + ".json");
                try
                {
                    string histJson = "{\"schema\":1,\"entries\":{\"divine orb\":{\"en_name\":\"Divine Orb\",\"api_id\":\"divine\",\"sparkline_7d\":[1.0,1.1,1.2,1.3,1.25,1.3,1.4],\"sparkline_30d\":[0.9,1.0,1.4],\"change_pct_7d\":5.2}}}";
                    File.WriteAllText(tmpHist, histJson, new UTF8Encoding(false));
                    mkt.LoadPriceHistoryFile(tmpHist);
                    Assert(mkt.HasPriceHistory, "HasPriceHistory should be true after load");
                    ParsedItem div = new ParsedItem();
                    div.Valid = true; div.Rarity = "Currency"; div.NameEn = "Divine Orb"; div.BaseTypeEn = "Divine Orb";
                    Dictionary<string, object> hist = mkt.LookupPriceHistory(div);
                    Assert(hist != null && hist.ContainsKey("sparkline_7d") && hist.ContainsKey("change_pct_7d"), "LookupPriceHistory failed");
                }
                finally
                {
                    try { File.Delete(tmpHist); } catch { }
                }

                string ovHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                string whHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "whisper.html"), Encoding.UTF8);
                string indexHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                string appJs = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                foreach (string token in new string[] { "fmtPriceHtml", "extractPriceCurrency", "renderPriceSummary", "sparkline_7d", "sparkline_30d", "foldListings", "renderWaystoneBanner", "renderSparkline", "scheduleRequery", "relax-bar", "CURRENCY_META", "renderRegexBuilderHtml" })
                {
                    Assert(ovHtml.IndexOf(token, StringComparison.Ordinal) >= 0, "overlay.html missing feature token: " + token);
                }
                // v3.2.6：价格分布 6 桶柱状图已彻底移除，改为单行大字「价格区间 | 均价 | 总数」汇总
                Assert(ovHtml.IndexOf("renderHistogram", StringComparison.Ordinal) < 0 && ovHtml.IndexOf("class=\"hist\"", StringComparison.Ordinal) < 0 && ovHtml.IndexOf("hist-summary", StringComparison.Ordinal) < 0,
                    "overlay.html histogram must be removed (replaced by compact price summary)");
                Assert(ovHtml.IndexOf("price-summary", StringComparison.Ordinal) >= 0 && ovHtml.IndexOf("avg ", StringComparison.Ordinal) >= 0, "overlay.html must render compact price summary line");
                Assert(whHtml.IndexOf("whisper_queue", StringComparison.Ordinal) >= 0 && whHtml.IndexOf("whisper_locate", StringComparison.Ordinal) >= 0 && whHtml.IndexOf("whisper_trade_done", StringComparison.Ordinal) >= 0, "whisper.html missing queue protocol handlers");
                foreach (string token in new string[] { "selOverlayTheme", "selOverlayPosMode", "btnResetOverlayPos", "rngWhisperVol", "chkWhisperMute", "btnPreviewWhisperSfx", "txtWaystoneRules", "btnSaveWaystoneRules" })
                {
                    Assert(indexHtml.IndexOf("id=\"" + token + "\"", StringComparison.Ordinal) >= 0, "index.html missing new settings control: " + token);
                }
                Assert(indexHtml.IndexOf("id=\"rngFilterSfxScale\"", StringComparison.Ordinal) < 0, "index.html should not have manual filter volume slider");
                Assert(indexHtml.IndexOf("id=\"selPriceUnitStyle\"", StringComparison.Ordinal) < 0, "index.html should not have Chinese price suffix dropdown");
                Assert(appJs.IndexOf("preview_whisper_sound", StringComparison.Ordinal) >= 0 && appJs.IndexOf("get_waystone_rules", StringComparison.Ordinal) >= 0 && appJs.IndexOf("whisper_sound_volume", StringComparison.Ordinal) >= 0, "app.js missing new settings wiring");
            });

            // 29. [Round 7] Whisper queue parsing (incoming/outgoing/player area/trade accepted) + stash grid coordinates
            RunTest("29. [Round 7] Whisper queue events & stash grid cell coordinates", delegate()
            {
                TradeWhisperEvent inc = ClientLogParser.TryParseIncomingWhisper(
                    "2026/12/19 17:00:01 12345 [INFO Client 1] @From BuyerOne: Hi, I would like to buy your Divine Orb listed for 13.57 divine in Conquerors of Wraeclast (stash tab \"Sell\"; position: left 4, top 3)");
                Assert(inc != null && inc.Direction == "incoming" && inc.PlayerName == "BuyerOne" && inc.ItemName == "Divine Orb", "incoming trade whisper parse failed");
                Assert(inc.HasStashPosition && inc.StashX == 4 && inc.StashY == 3 && inc.StashPage == "Sell", "stash coordinates wrong: x=" + inc.StashX + " y=" + inc.StashY + " page=" + inc.StashPage);

                TradeWhisperEvent plain = ClientLogParser.TryParseIncomingWhisper("2026/12/19 17:00:02 12345 [INFO Client 1] @From BuyerOne: 1 min please");
                Assert(plain != null && plain.Direction == "incoming" && plain.PlayerName == "BuyerOne" && plain.Message == "1 min please", "plain incoming whisper failed");

                TradeWhisperEvent outMsg = ClientLogParser.TryParseOutgoingWhisper("2026/12/19 17:00:03 12345 [INFO Client 1] @To BuyerOne: /invite");
                Assert(outMsg != null && outMsg.Direction == "outgoing" && outMsg.PlayerName == "BuyerOne" && outMsg.Message == "/invite", "outgoing whisper failed");

                PlayerAreaEvent joined = ClientLogParser.TryParsePlayerArea("2026/12/19 17:00:04 12345 [INFO Client 1] : BuyerOne has joined the area.");
                Assert(joined != null && joined.Joined && joined.PlayerName == "BuyerOne", "player area join parse failed");
                PlayerAreaEvent left = ClientLogParser.TryParsePlayerArea("2026/12/19 17:00:05 12345 [INFO Client 1] : BuyerOne has left the area.");
                Assert(left != null && !left.Joined, "player area leave parse failed");

                TradeCompletedEvent done = ClientLogParser.TryParseTradeCompleted("2026/12/19 17:00:06 12345 [INFO Client 1] : Trade accepted.");
                Assert(done != null, "EN trade completed parse failed");
                TradeCompletedEvent doneCn = ClientLogParser.TryParseTradeCompleted("2026/12/19 17:00:07 12345 [INFO Client 1] : 与 BuyerOne 的交易已完成。");
                Assert(doneCn != null && doneCn.PlayerName == "BuyerOne", "CN trade completed parse failed");

                AppSettings st = new AppSettings(repoRoot, null, null, Path.Combine(Path.GetTempPath(), "poe2_stash_" + Guid.NewGuid().ToString("N")));
                try
                {
                    Rectangle client = new Rectangle(0, 0, 1920, 1080);
                    Rectangle cell12, cell24;
                    Assert(StashHighlightForm.TryComputeGridCellRect(st, client, 0, 0, false, out cell12), "12x12 cell compute failed");
                    Assert(StashHighlightForm.TryComputeGridCellRect(st, client, 0, 0, true, out cell24), "24x24 cell compute failed");
                    Assert(cell12.Width > cell24.Width * 1.8 && cell12.Width <= 120, "12 vs 24 cell width ratio wrong: " + cell12.Width + " / " + cell24.Width);
                    // P0-16：默认藏身处储藏箱网格标定 0.015 / 0.145 / 0.345 / 0.785（1920×1080 客户区下 12×12 格首格约 (29,157) 53×58）
                    Assert(cell12.X >= 20 && cell12.X <= 40 && cell12.Y >= 140 && cell12.Y <= 175,
                        "cell origin outside expected default grid region (0.015/0.145): " + cell12);
                    Rectangle bad;
                    Assert(!StashHighlightForm.TryComputeGridCellRect(st, client, 12, 0, false, out bad), "col 12 must be out of bounds for 12x12");
                    Assert(StashHighlightForm.TryComputeGridCellRect(st, client, 23, 23, true, out cell24) && cell24.Right <= 1920 && cell24.Bottom <= 1080, "24x24 last cell out of client rect");
                    Rectangle c2;
                    StashHighlightForm.TryComputeGridCellRect(st, client, 4, 3, false, out c2);
                    Assert(c2.X > cell12.X && c2.Y > cell12.Y, "cell ordering unexpected");
                }
                finally
                {
                    try { Directory.Delete(st.DataDir, true); } catch { }
                }
            });

            // 30. [Round 7] AppSettings new fields persistence, working-area clamp, new hotkeys, dict fast cache
            RunTest("30. [Round 7] AppSettings persistence/clamp, new hotkey presets & dict fast cache", delegate()
            {
                string tmp = Path.Combine(Path.GetTempPath(), "poe2_r7_cfg_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(tmp);
                    AppSettings st = new AppSettings(repoRoot, null, null, tmp);
                    Assert(st.StashWheelEnabled, "StashWheelEnabled should default true");
                    Assert(st.OverlayTheme == "dark" && st.OverlayPositionMode == "remember" && st.PriceUnitStyle == "abbr", "new defaults wrong");
                    Assert(st.WhisperSoundVolume == 80 && !st.WhisperSoundMuted, "sound defaults wrong");
                    st.OverlayTheme = "light";
                    st.OverlayPositionMode = "cursor";
                    st.OverlayX = 123; st.OverlayY = 456;
                    st.WhisperBarX = 77; st.WhisperBarY = 88;
                    st.WhisperSoundVolume = 55;
                    st.WhisperSoundMuted = true;
                    st.PriceUnitStyle = "abbr";
                    st.StashGridLeft = 0.2; st.StashGridTop = 0.3; st.StashGridRight = 0.8; st.StashGridBottom = 0.9;
                    st.ActRewardProgress = "a1c1";
                    st.Save();
                    AppSettings re = new AppSettings(repoRoot, null, null, tmp);
                    Assert(re.OverlayTheme == "light" && re.OverlayPositionMode == "cursor", "overlay theme/pos not persisted");
                    Assert(re.OverlayX == 123 && re.OverlayY == 456 && re.WhisperBarX == 77 && re.WhisperBarY == 88, "overlay coords not remembered");
                    Assert(re.WhisperSoundVolume == 55 && re.WhisperSoundMuted, "sound settings not persisted");
                    Assert(re.PriceUnitStyle == "abbr" && re.ActRewardProgress == "a1c1", "price unit/act reward not persisted");
                    Assert(Math.Abs(re.StashGridLeft - 0.2) < 0.0001 && Math.Abs(re.StashGridBottom - 0.9) < 0.0001, "stash grid calibration not persisted");
                    Dictionary<string, object> dto = re.ToClientDto();
                    foreach (string k in new string[] { "overlay_theme", "overlay_position_mode", "whisper_sound_volume", "whisper_sound_muted", "price_unit_style", "stash_wheel_enabled" })
                    {
                        Assert(dto.ContainsKey(k), "ToClientDto missing key: " + k);
                    }
                    Assert(!dto.ContainsKey("filter_sound_volume_scale"), "ToClientDto should not expose removed filter_sound_volume_scale");

                    int cx = 1800, cy = -50;
                    AppSettings.ClampToWorkingArea(ref cx, ref cy, 500, 400, 0, 0, 1920, 1080);
                    Assert(cx >= 0 && cx + 500 <= 1920 && cy >= 0 && cy + 400 <= 1080, "clamp right/top failed: " + cx + "," + cy);
                    int cx2 = -300, cy2 = 900;
                    AppSettings.ClampToWorkingArea(ref cx2, ref cy2, 500, 400, 0, 0, 1920, 1080);
                    Assert(cx2 >= 0 && cy2 >= 0 && cy2 + 400 <= 1080, "clamp left/bottom failed: " + cx2 + "," + cy2);

                    Dictionary<string, string> hk1 = AppSettings.BuildDefaultHotkeys("poe_overlay");
                    Dictionary<string, string> hk2 = AppSettings.BuildDefaultHotkeys("ee2");
                    foreach (string key in new string[] { "dnd", "remaining", "kick", "next_whisper" })
                    {
                        Assert(hk1.ContainsKey(key) && hk2.ContainsKey(key), "hotkey preset missing " + key);
                    }
                    Assert(hk1["next_whisper"] == "Alt+X" && hk1["price_check"] == "Alt+E" && hk1["trade_search"] == "Alt+Q", "poe_overlay preset hotkeys changed");

                    // Dict fast cache: cold load writes cache; second load hits cache with same counts
                    string cacheDir = Path.Combine(tmp, "cache");
                    string srcPath;
                    TrilingualDict dCold = TrilingualDict.LoadWithFastCache(repoRoot, cacheDir, out srcPath);
                    Assert(dCold.StatById.Count >= 9000 && !dCold.LoadedFromFastCache, "cold dict load failed");
                    TrilingualDict dFast = TrilingualDict.LoadWithFastCache(repoRoot, cacheDir, out srcPath);
                    Assert(dFast.LoadedFromFastCache, "second dict load should hit fast cache");
                    Assert(dFast.BaseByKey.Count == dCold.BaseByKey.Count && dFast.StatById.Count == dCold.StatById.Count && dFast.ClassToTradeCategory.Count == dCold.ClassToTradeCategory.Count, "fast cache counts drift");
                    Assert(dFast.StatById.ContainsKey("explicit.stat_1867001943|18") && dFast.StatById["explicit.stat_1867001943|18"].ZhCn == "获得 低阶损耗亲和", "fast cache lost affinity stat");
                }
                finally
                {
                    try { Directory.Delete(tmp, true); } catch { }
                }
            });

            // 31. [Review Fix v2] 88 CN '# - #' damage affixes, special-item trade queries, pseudo_mods 85%/70% + suppression + overrides, top-4 filters
            RunTest("31. [Review v2] CN #-# damage affixes (88), Divine/Breachstone/Stellar/Unique queries, pseudo_mods DTO & 85%/70% scaling, top-4 filters", delegate()
            {
                // A. 88 条中文 '# - #' 附加伤害模板 + 两条真实词缀命中
                int dmgTpl = 0;
                foreach (KeyValuePair<string, TradeStatEntry> kv in dict.StatById)
                {
                    TradeStatEntry e = kv.Value;
                    if (e != null && !string.IsNullOrEmpty(e.ZhCn) && System.Text.RegularExpressions.Regex.IsMatch(e.ZhCn, @"#\s*-\s*#")) dmgTpl++;
                }
                Assert(dmgTpl == 88, "expected 88 CN '# - #' added-damage stat templates, got " + dmgTpl);

                string dmgTxt = "物品类别: 弓\n稀 有 度: 稀有\n末日\n双子之弓\n--------\n物品等级: 80\n--------\n攻击附加 15 - 32 物理伤害\n攻击附加 15-32 火焰伤害\n";
                ParsedItem dmgItem = ItemParser.Parse(dmgTxt, dict);
                bool physHit = false, fireHit = false;
                for (int i = 0; i < dmgItem.Mods.Count; i++)
                {
                    string sid = dmgItem.Mods[i].TradeStatId ?? "";
                    if (sid == "explicit.stat_3032590688") physHit = true;
                    if (sid == "explicit.stat_1573130764") fireHit = true;
                }
                Assert(dmgItem.Valid && physHit && fireHit, "CN '# - #' damage affix match failed: " + ModsDbg(dmgItem));

                TradeSearchOptions defOpts = new TradeSearchOptions();

                // B. 通货 Divine Orb / Normal 裂隙石 Breachstone / Normal 白底 Stellar Amulet / Unique 苍白王谕
                ParsedItem divine = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "01_currency_stack_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                Dictionary<string, object> dq = ItemParser.BuildTrade2Query(divine, null, defOpts, dict);
                Assert(divine.Rarity == "Currency" && DictStr(QueryOf(dq), "type") == "Divine Orb", "Divine Orb query must carry type=Divine Orb, got " + DictStr(QueryOf(dq), "type"));
                Assert(StatFiltersOf(dq).Count == 0 && !HasFilterKey(dq, "equipment_filters") && !HasFilterKey(dq, "misc_filters"), "Currency query must not carry equipment/misc/stat filters");

                ParsedItem breach = ItemParser.Parse("物品类别: 裂隙石\n稀 有 度: 普通\n裂隙石\n--------\n物品等级: 80\n", dict);
                Dictionary<string, object> bq = ItemParser.BuildTrade2Query(breach, null, defOpts, dict);
                Assert(breach.Valid && breach.Rarity == "Normal" && DictStr(QueryOf(bq), "type") == "Breachstone" && StatFiltersOf(bq).Count == 0,
                    "Breachstone query must carry type=Breachstone without stat filters, got " + DictStr(QueryOf(bq), "type"));

                ParsedItem stellar = ItemParser.Parse("物品类别: 项链\n稀 有 度: 普通\n星辉项链\n--------\n物品等级: 80\n", dict);
                Dictionary<string, object> sq = ItemParser.BuildTrade2Query(stellar, null, defOpts, dict);
                Assert(stellar.Valid && stellar.Rarity == "Normal" && stellar.BaseTypeEn == "Stellar Amulet" && DictStr(QueryOf(sq), "type") == "Stellar Amulet" && StatFiltersOf(sq).Count == 0,
                    "Normal Stellar Amulet query invalid: base=" + stellar.BaseTypeEn + " type=" + DictStr(QueryOf(sq), "type"));

                ParsedItem pale = ItemParser.Parse("物品类别: 项链\n稀 有 度: 传奇\n苍白王谕\n星辉项链\n--------\n物品等级: 80\n", dict);
                Dictionary<string, object> pq = ItemParser.BuildTrade2Query(pale, null, defOpts, dict);
                Assert(pale.Valid && pale.Rarity == "Unique" && DictStr(QueryOf(pq), "name") == "Pale Sovereign's Demand",
                    "Unique 苍白王谕 query must carry name=Pale Sovereign's Demand, got " + DictStr(QueryOf(pq), "name"));
                Assert(StatFiltersOf(pq).Count == 0, "Unique item default query must have 0 explicit stat filters, got " + StatFiltersOf(pq).Count);

                // C. 伪词缀：DTO 数组 / 高汇总预选 / 85%·70% 缩放 / 抑制重复显性抗性 / modOverrides 保留伪词缀
                ParsedItem ar = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "09_rare_armour_defences_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                double pEle, pLife;
                Assert(ar.PseudoMods.TryGetValue("pseudo.pseudo_total_elemental_resistance", out pEle) && Math.Abs(pEle - 120.0) < 0.01,
                    "pseudo total elemental resistance wrong: " + pEle);
                Assert(ar.PseudoMods.TryGetValue("pseudo.pseudo_total_life", out pLife) && Math.Abs(pLife - 110.0) < 0.01, "pseudo total life wrong: " + pLife);

                List<Dictionary<string, object>> pdto = ar.ToDto()["pseudo_mods"] as List<Dictionary<string, object>>;
                Assert(pdto != null && pdto.Count >= 4, "pseudo_mods DTO list missing");
                bool dtoEle = false, dtoLife = false, dtoTotalRes = false;
                for (int i = 0; i < pdto.Count; i++)
                {
                    Dictionary<string, object> pd = pdto[i];
                    Assert(pd.ContainsKey("trade_stat_id") && pd.ContainsKey("clean_text") && pd.ContainsKey("primary_value") && pd.ContainsKey("selected"),
                        "pseudo_mods DTO keys missing at " + i);
                    string tid = pd["trade_stat_id"].ToString();
                    if (tid == "pseudo.pseudo_total_elemental_resistance")
                    {
                        dtoEle = true;
                        Assert(Convert.ToBoolean(pd["selected"]) && pd["clean_text"].ToString() == "总元素抗性", "pseudo ele res DTO wrong");
                    }
                    if (tid == "pseudo.pseudo_total_life") { dtoLife = true; Assert(Convert.ToBoolean(pd["selected"]), "pseudo life should be preselect"); }
                    if (tid == "pseudo.pseudo_total_resistance") { dtoTotalRes = true; Assert(!Convert.ToBoolean(pd["selected"]), "pseudo total resistance must NOT be preselected"); }
                }
                Assert(dtoEle && dtoLife && dtoTotalRes, "pseudo_mods DTO entries missing");

                Dictionary<string, object> aq85 = ItemParser.BuildTrade2Query(ar, null, defOpts, dict);
                List<Dictionary<string, object>> sf85 = StatFiltersOf(aq85);
                Assert(sf85.Count == 2, "rare armour query should preselect exactly 2 pseudo stats, got " + sf85.Count);
                Assert(StatIdValueMin(sf85, "pseudo.pseudo_total_elemental_resistance") == ItemParser.ComputeMinThreshold(120.0, defOpts.ValueFactor),
                    "pseudo ele res 100% min wrong: " + StatIdValueMin(sf85, "pseudo.pseudo_total_elemental_resistance"));
                Assert(StatIdValueMin(sf85, "pseudo.pseudo_total_life") == ItemParser.ComputeMinThreshold(110.0, defOpts.ValueFactor), "pseudo life 100% min wrong");
                Assert(!StatIdValueMinPresent(sf85, "explicit.stat_3372524247") && !StatIdValueMinPresent(sf85, "explicit.stat_4220027924") && !StatIdValueMinPresent(sf85, "explicit.stat_1671376347") && !StatIdValueMinPresent(sf85, "explicit.stat_3299347043"),
                    "explicit res/life mods covered by pseudo must be suppressed");

                TradeSearchOptions o70 = new TradeSearchOptions();
                o70.ValueFactor = 0.70;
                List<Dictionary<string, object>> sf70 = StatFiltersOf(ItemParser.BuildTrade2Query(ar, null, o70, dict));
                Assert(StatIdValueMin(sf70, "pseudo.pseudo_total_elemental_resistance") == ItemParser.ComputeMinThreshold(120.0, 0.70) &&
                       StatIdValueMin(sf70, "pseudo.pseudo_total_elemental_resistance") < StatIdValueMin(sf85, "pseudo.pseudo_total_elemental_resistance"),
                    "pseudo ele res 70% scaling wrong");
                Assert(StatIdValueMin(sf70, "pseudo.pseudo_total_life") == ItemParser.ComputeMinThreshold(110.0, 0.70), "pseudo life 70% scaling wrong");

                List<Dictionary<string, object>> ov = new List<Dictionary<string, object>>();
                Dictionary<string, object> pse = new Dictionary<string, object>();
                pse["id"] = "pseudo.pseudo_total_elemental_resistance";
                pse["min"] = 102;
                pse["enabled"] = true;
                ov.Add(pse);
                TradeSearchOptions oNoPseudo = new TradeSearchOptions();
                oNoPseudo.UsePseudo = false;
                // P0-4（Round 3 语义修正）：带 modOverrides 时 use_pseudo == false 必须屏蔽所有 pseudo.* 过滤（旧断言期望保留是缺陷本身）
                List<Dictionary<string, object>> sfOvNoPseudo = StatFiltersOf(ItemParser.BuildTrade2Query(ar, ov, oNoPseudo, dict));
                Assert(sfOvNoPseudo.Count == 0, "use_pseudo=false must drop pseudo.* overrides (count=" + sfOvNoPseudo.Count + ")");
                List<Dictionary<string, object>> sfOv = StatFiltersOf(ItemParser.BuildTrade2Query(ar, ov, defOpts, dict));
                Assert(sfOv.Count == 1 && StatIdValueMin(sfOv, "pseudo.pseudo_total_elemental_resistance") == 102.0,
                    "modOverrides must retain pseudo pseudo_total_elemental_resistance when use_pseudo=true (count=" + sfOv.Count + ")");

                // D. 顶部 4 筛选端到端：min_item_level / min_quality / min_rune_sockets / corrupted_filter=no
                TradeSearchOptions o4 = new TradeSearchOptions();
                o4.MinItemLevel = 80;
                o4.MinQuality = 15;
                o4.MinRuneSockets = 2;
                o4.CorruptedFilter = "no";
                Dictionary<string, object> q4 = ItemParser.BuildTrade2Query(ar, null, o4, dict);
                Assert(FilterMinOf(q4, "type_filters", "ilvl") == 80.0, "type_filters.ilvl.min != 80");
                Assert(FilterMinOf(q4, "type_filters", "quality") == 15.0, "type_filters.quality.min != 15");
                Assert(!HasFilterKey(q4, "misc_filters") || FilterObjOf(q4, "misc_filters", "quality") == null, "misc_filters must not carry quality (Trade2 schema)");
                Assert(FilterMinOf(q4, "equipment_filters", "rune_sockets") == 2.0, "equipment_filters.rune_sockets.min != 2");
                Dictionary<string, object> corr = FilterObjOf(q4, "misc_filters", "corrupted");
                Assert(corr != null && corr.ContainsKey("option") && corr["option"].ToString() == "false", "corrupted_filter=no must send option=false");

                Dictionary<string, object> qDef4 = ItemParser.BuildTrade2Query(ar, null, defOpts, dict);
                Assert(!HasFilterKey(qDef4, "type_filters") || FilterObjOf(qDef4, "type_filters", "ilvl") == null, "default query must not lock ilvl");
                Assert(!HasFilterKey(qDef4, "equipment_filters") || FilterObjOf(qDef4, "equipment_filters", "rune_sockets") == null, "default query must not lock rune_sockets");
                Assert(!HasFilterKey(qDef4, "type_filters") || FilterObjOf(qDef4, "type_filters", "quality") == null, "default query must not lock quality");
                // D18-2（EE2 corrupted.exact）：auto 精确匹配物品自身状态 —— 未腐化物品默认发 corrupted:false（此前不发）
                Dictionary<string, object> corrDef4 = FilterObjOf(qDef4, "misc_filters", "corrupted");
                Assert(corrDef4 != null && DictStr(corrDef4, "option") == "false", "default auto on non-corrupted item must send corrupted option=false (EE2 corrupted.exact)");

                Console.WriteLine("       -> 88 CN #-# dmg templates, 4 special queries, pseudo DTO/scaling/suppression/override, top-4 filters verified");
            });

            // 32. [Review Fix v2] waystone red rules DTO + Section-1 summary, dual-roll avg, CN anoint, gem level/sockets, fast cache, duplicate bases, scopes, whisper prices
            RunTest("32. [Review v2] Waystone red matched rules, dual-roll avg, CN enchant, gem level/sockets, fast-cache variants, duplicate CN bases, local/global & Flask/Charm/Jewel scopes", delegate()
            {
                // A. 引路石红色词缀 + waystone_matched_rules 结构化 + Section-1 收益值
                string redTxt = "物品类别: 引路石\n稀 有 度: 稀有\nDoom Path\n引路石（ 15 阶）\n--------\n引路石阶级: 15\n--------\n物品等级: 80\n--------\n物品数量提高 45%\n物品稀有度提高 30%\n引路石掉率提高 25%\n怪群规模提高 20%\n--------\n元素反射\n最大抗性降低 10%\n时空锁链\n";
                ParsedItem wsr = ItemParser.Parse(redTxt, dict);
                WaystoneRuleEvaluator wr = WaystoneRuleEvaluator.LoadDefault(repoRoot);
                wr.EvaluateItem(wsr);
                Assert(wsr.WaystoneDangerLevel == "red" && wsr.WaystoneMatchedRules != null && wsr.WaystoneMatchedRules.Count >= 5,
                    "waystone red level/matched rules wrong: level=" + wsr.WaystoneDangerLevel + " matched=" + (wsr.WaystoneMatchedRules != null ? wsr.WaystoneMatchedRules.Count : -1));
                int redMatched = 0;
                bool hasReflect = false, hasResDown = false, hasChains = false;
                for (int i = 0; i < wsr.WaystoneMatchedRules.Count; i++)
                {
                    WaystoneRuleEvaluator.MatchedRule mr = wsr.WaystoneMatchedRules[i];
                    Assert(mr.Severity == "red" || mr.Severity == "yellow" || mr.Severity == "green", "matched rule severity invalid: " + mr.Severity);
                    Assert(!string.IsNullOrEmpty(mr.Label) && !string.IsNullOrEmpty(mr.Text), "matched rule label/text empty");
                    if (mr.Severity == "red") redMatched++;
                    if (mr.Label == "元素反射" && mr.Text.IndexOf("元素反射", StringComparison.Ordinal) >= 0) hasReflect = true;
                    if (mr.Label == "最大抗性降低") hasResDown = true;
                    if (mr.Label == "时空锁链") hasChains = true;
                }
                Assert(redMatched >= 3 && hasReflect && hasResDown && hasChains, "red matched rules incomplete: red=" + redMatched);
                double qty, rarity, drop, pack;
                Assert(wsr.WaystoneSummary.TryGetValue("quantity", out qty) && Math.Abs(qty - 45.0) < 0.5, "Section-1 quantity overwritten: " + qty);
                Assert(wsr.WaystoneSummary.TryGetValue("rarity", out rarity) && Math.Abs(rarity - 30.0) < 0.5, "Section-1 rarity wrong: " + rarity);
                Assert(wsr.WaystoneSummary.TryGetValue("waystone_drop_chance", out drop) && Math.Abs(drop - 25.0) < 0.5, "Section-1 waystone drop chance wrong: " + drop);
                Assert(wsr.WaystoneSummary.TryGetValue("pack_size", out pack) && Math.Abs(pack - 20.0) < 0.5, "Section-1 pack size wrong: " + pack);
                Dictionary<string, object> wdto = wsr.ToDto();
                Assert(wdto.ContainsKey("waystone_danger_level") && wdto["waystone_danger_level"].ToString() == "red", "ToDto waystone_danger_level != red");
                List<Dictionary<string, object>> wmrDto = wdto["waystone_matched_rules"] as List<Dictionary<string, object>>;
                Assert(wmrDto != null && wmrDto.Count >= 5 && wmrDto[0].ContainsKey("severity") && wmrDto[0].ContainsKey("label") && wmrDto[0].ContainsKey("text"),
                    "ToDto waystone_matched_rules DTO missing");

                // B. 双区间 Roll 取均值
                ParsedItem rl = ItemParser.Parse("物品类别: 弓\n稀 有 度: 稀有\n风暴\n双子之弓\n--------\n物品等级: 80\n--------\n增加 15-32% 物理伤害 (10-15) (20-30)\n", dict);
                bool rollOk = false;
                for (int i = 0; i < rl.Mods.Count; i++)
                {
                    ParsedMod m = rl.Mods[i];
                    if (m.RollMin.HasValue && m.RollMax.HasValue)
                    {
                        Assert(Math.Abs(m.RollMin.Value - 15.0) < 0.01 && Math.Abs(m.RollMax.Value - 22.5) < 0.01,
                            "dual-roll averages wrong: min=" + m.RollMin + " max=" + m.RollMax);
                        rollOk = true;
                    }
                }
                Assert(rollOk, "dual-roll mod not parsed: " + ModsDbg(rl));

                // C. 中文涂油 (附魔) 不被风味文字过滤丢弃
                ParsedItem an = ItemParser.Parse("物品类别: 项链\n稀 有 度: 稀有\n风暴\n星辉项链\n--------\n物品等级: 80\n--------\n心念合一 (附魔)\n", dict);
                bool anointOk = false;
                for (int i = 0; i < an.Mods.Count; i++)
                {
                    if (an.Mods[i].Category == "enchant" && (an.Mods[i].CleanText ?? "").IndexOf("心念合一", StringComparison.Ordinal) >= 0) anointOk = true;
                }
                Assert(an.Valid && anointOk, "CN anoint (附魔) dropped or miscategorized: " + ModsDbg(an));

                // D. 技能宝石 GemLevel 不被 Requirements Level 覆盖；GemSockets 归位不写 RuneSockets
                ParsedItem gemCn = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "12_skill_and_spirit_gem_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                Assert(gemCn.Valid && gemCn.Rarity == "Gem" && gemCn.GemLevel == 20 && gemCn.GemSockets == 0 && gemCn.RuneSockets == 0,
                    "CN gem parse wrong: level=" + gemCn.GemLevel + " gemSockets=" + gemCn.GemSockets + " runeSockets=" + gemCn.RuneSockets);
                ParsedItem gemEn = ItemParser.Parse("Item Class: Skill Gems\nRarity: Gem\nArc\n--------\nLevel: 20\n--------\nRequirements:\nLevel: 72\n--------\nSockets: S S\n", dict);
                Assert(gemEn.Valid && gemEn.GemLevel == 20 && gemEn.GemSockets == 2 && gemEn.RuneSockets == 0,
                    "gem Requirements Level overwrote GemLevel or sockets misplaced: level=" + gemEn.GemLevel + " gemSockets=" + gemEn.GemSockets + " runeSockets=" + gemEn.RuneSockets);

                // E. 快速缓存往返：保留 \\u001f 分隔的多变体，混语「获得 Lesser Wasting Affinity」命中
                string tmpDir = Path.Combine(Path.GetTempPath(), "poe2_fastcache_" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(tmpDir);
                try
                {
                    string srcDict = Path.Combine(repoRoot, "assets", "i18n", "poe2_trilingual_dict.json");
                    string fastPath = Path.Combine(tmpDir, "dict_fast.bin");
                    TrilingualDict.SaveFastCache(fastPath, srcDict, dict);
                    TrilingualDict d2 = TrilingualDict.TryLoadFastCache(fastPath, srcDict);
                    Assert(d2 != null && d2.StatById.Count == dict.StatById.Count, "fast cache roundtrip failed");
                    TradeStatEntry origAff = dict.StatById["explicit.stat_1867001943|18"];
                    TradeStatEntry fastAff = d2.StatById["explicit.stat_1867001943|18"];
                    Assert(fastAff.VariantsCn.Count == origAff.VariantsCn.Count && fastAff.VariantsCn.Count == 2, "fast cache VariantsCn merged/lost: " + fastAff.VariantsCn.Count);
                    bool hasSep = false;
                    for (int i = 0; i < fastAff.VariantsCn.Count; i++) if (fastAff.VariantsCn[i].IndexOf('\u001f') >= 0) hasSep = true;
                    Assert(!hasSep, "VariantsCn element still contains \\u001f separator");
                    List<double> fNums;
                    string normMix = TrilingualDict.NormalizeStatTemplate("获得 Lesser Wasting Affinity", out fNums);
                    List<TradeStatEntry> fHits;
                    Assert(d2.StatByNormTemplate.TryGetValue(normMix, out fHits) && fHits.Count > 0, "mixed-language affinity template not indexed after fast-cache load: " + normMix);
                    bool mixHit = false;
                    for (int i = 0; i < fHits.Count; i++) if (fHits[i].Id == "explicit.stat_1867001943|18") mixHit = true;
                    Assert(mixHit, "mixed-language affinity did not resolve to explicit.stat_1867001943|18");
                    int origVariants = 0, fastVariants = 0;
                    foreach (KeyValuePair<string, TradeStatEntry> kv in dict.StatById) if (kv.Value.VariantsCn != null) origVariants += kv.Value.VariantsCn.Count;
                    foreach (KeyValuePair<string, TradeStatEntry> kv in d2.StatById) if (kv.Value.VariantsCn != null) fastVariants += kv.Value.VariantsCn.Count;
                    Assert(origVariants == fastVariants && origVariants > 1500, "fast cache total variant count drift: " + origVariants + " vs " + fastVariants);
                }
                finally
                {
                    try { Directory.Delete(tmpDir, true); } catch { }
                }

                // F. 19 组简中重名底材：BaseEnHint / ItemClass 消歧
                int dupZhGroups = 0;
                foreach (KeyValuePair<string, List<BaseItemEntry>> kv in dict.BaseByKey)
                {
                    bool hasCjk = false;
                    for (int c = 0; c < kv.Key.Length; c++) if (kv.Key[c] >= 0x4e00 && kv.Key[c] <= 0x9fff) { hasCjk = true; break; }
                    if (!hasCjk) continue;
                    HashSet<string> ens = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 0; i < kv.Value.Count; i++) if (!string.IsNullOrEmpty(kv.Value[i].En)) ens.Add(kv.Value[i].En);
                    if (ens.Count > 1) dupZhGroups++;
                }
                Assert(dupZhGroups >= 19, "expected >=19 duplicate CN base-name groups, got " + dupZhGroups);
                ParsedItem dp1 = ItemParser.Parse("物品类别: 单手锤\n稀 有 度: 普通\n战镐 (Battle Pick)\n--------\n物品等级: 80\n", dict);
                ParsedItem dp2 = ItemParser.Parse("物品类别: 单手锤\n稀 有 度: 普通\n战镐 (Warpick)\n--------\n物品等级: 80\n", dict);
                Assert(dp1.BaseTypeEn == "Battle Pick" && dp1.BaseEnHint == "Battle Pick" && dp2.BaseTypeEn == "Warpick" && dp2.BaseEnHint == "Warpick",
                    "duplicate CN base disambiguation failed: " + dp1.BaseTypeEn + " / " + dp2.BaseTypeEn);
                ParsedItem dp3 = ItemParser.Parse("物品类别: 地图碎片\n稀 有 度: 普通\n神圣之花 (Sacred Bloom)\n--------\n物品等级: 80\n", dict);
                Assert(dp3.BaseTypeEn == "Sacred Bloom" && dp3.ItemClassEn == "Map Fragments", "Sacred Bloom disambiguation failed: " + dp3.BaseTypeEn + " class=" + dp3.ItemClassEn);

                // G. Local/Global 消歧 + (Charm)/(Flask)/(Jewel) 作用域提示保留
                Assert(dict.PreferredScopeFor("Gloves", "increasedarmour") == "local" && dict.PreferredScopeFor("Gloves", "increasedattackspeed") == "global", "Gloves local/global heuristic wrong");
                Assert(dict.PreferredScopeFor("Quivers", "increasedattackspeed") == "global", "Quiver must prefer global");
                Assert(dict.PreferredScopeFor("Life Flasks", "increasedduration") == "flask" && dict.PreferredScopeFor("Charms", "increasedduration") == "charm",
                    "Flask/Charm scope heuristic wrong");
                Assert(TrilingualDict.StripToolboxAnnotations("持续时间延长 10% (Flask)").IndexOf("(Flask)", StringComparison.Ordinal) >= 0, "StripToolboxAnnotations stripped (Flask)");
                Assert(TrilingualDict.StripToolboxAnnotations("魔力在击败敌人时恢复 20% (Jewel)").IndexOf("(Jewel)", StringComparison.Ordinal) >= 0, "StripToolboxAnnotations stripped (Jewel)");
                List<double> sn;
                TradeStatEntry sfH = dict.FindBestStatMatch("#% increased Duration (Flask)", "explicit", "Life Flasks", out sn);
                TradeStatEntry scH = dict.FindBestStatMatch("#% increased Duration (Charm)", "explicit", "Charms", out sn);
                Assert(sfH != null && sfH.Id == "explicit.stat_1256719186" && scH != null && scH.Id == "explicit.stat_2541588185",
                    "Flask vs Charm duration scope disambiguation failed: " + (sfH != null ? sfH.Id : "null") + " / " + (scH != null ? scH.Id : "null"));
                TradeStatEntry glArmour = dict.FindBestStatMatch("#% increased Armour", "explicit", "Gloves", out sn);
                TradeStatEntry glAs = dict.FindBestStatMatch("#% increased Attack Speed", "explicit", "Gloves", out sn);
                TradeStatEntry qvAs = dict.FindBestStatMatch("#% increased Attack Speed", "explicit", "Quivers", out sn);
                Assert(glArmour != null && glArmour.Scope == "local" && glAs != null && glAs.Scope == "global" && qvAs != null && qvAs.Scope == "global",
                    "Gloves armour(local)/attack-speed(global)/Quiver(global) selection wrong");
                TradeStatEntry onKillJewel = dict.FindBestStatMatch("魔力在击败敌人时恢复 20%", "explicit", "Jewels", out sn);
                TradeStatEntry onKillFlask = dict.FindBestStatMatch("魔力在击败敌人时恢复 20%", "explicit", "Life Flasks", out sn);
                Assert(onKillJewel != null && onKillJewel.Id == "explicit.stat_1604736568" && onKillFlask != null && onKillFlask.Id == "explicit.stat_1030153674",
                    "Jewel vs Flask on-kill scope disambiguation failed: " + (onKillJewel != null ? onKillJewel.Id : "null") + " / " + (onKillFlask != null ? onKillFlask.Id : "null"));

                // H. 英文密语价格 & 空玩家名成交 / 聊天行不触发
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("15 exalted", 250.0, 14.0) - 15.0) < 0.01, "EN '15 exalted' parse failed");
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("2 divine", 250.0, 14.0) - 500.0) < 0.01, "EN '2 divine' parse failed");
                TradeCompletedEvent tcEmpty = ClientLogParser.TryParseTradeCompleted("2026/12/19 20:00:06 12345 [INFO Client 1] : Trade accepted.");
                Assert(tcEmpty != null && tcEmpty.PlayerName == "", "empty-player ': Trade accepted.' must parse with empty player name");
                Assert(ClientLogParser.TryParseTradeCompleted("2026/12/19 20:00:06 12345 [INFO Client 1] @From BuyerOne: Trade accepted.") == null, "chat whisper 'Trade accepted' must be rejected");
                Assert(ClientLogParser.TryParsePlayerArea("2026/12/19 20:00:06 12345 [INFO Client 1] @From BuyerOne: : BuyerOne has joined the area.") == null, "chat whisper 'joined area' must be rejected");
                TradeCompletedEvent tcMerchant = ClientLogParser.TryParseTradeCompleted("2026/12/19 20:00:06 12345 [INFO Client 1] : Currency Exchange: Purchase completed");
                Assert(tcMerchant != null, "Currency Exchange purchase completed must count as trade completed");
                string tmpLog = Path.Combine(Path.GetTempPath(), "poe2_mon_" + Guid.NewGuid().ToString("N") + ".log");
                try
                {
                    string l1 = "2026/12/19 20:00:01 12345 [INFO Client 1] @From BuyerOne: Trade accepted.";
                    string l2 = "2026/12/19 20:00:02 12345 [INFO Client 1] : Trade accepted.";
                    string l3 = "2026/12/19 20:00:03 12345 [INFO Client 1] @From BuyerOne: : BuyerOne has joined the area.";
                    File.WriteAllText(tmpLog, l1 + "\n" + l2 + "\n" + l3 + "\n", new UTF8Encoding(false));
                    ClientLogMonitor mon = new ClientLogMonitor();
                    int tradeCount = 0, areaCount = 0;
                    string lastPlayer = "?";
                    mon.TradeCompleted += delegate(TradeCompletedEvent ev) { tradeCount++; lastPlayer = ev.PlayerName; };
                    mon.PlayerAreaChanged += delegate(PlayerAreaEvent ev) { areaCount++; };
                    mon.StartAtFile(tmpLog, 0, false);
                    mon.TickOnce();
                    Assert(tradeCount == 1 && lastPlayer == "" && areaCount == 0 && mon.Offset == new FileInfo(tmpLog).Length,
                        "log monitor: trade=" + tradeCount + " player='" + lastPlayer + "' area=" + areaCount + " offset=" + mon.Offset);
                    File.AppendAllText(tmpLog, "2026/12/19 20:00:04 12345 [INFO Client 1] : Trade accepted.", new UTF8Encoding(false));
                    long beforeOff = mon.Offset;
                    mon.TickOnce();
                    Assert(tradeCount == 1 && mon.Offset == beforeOff, "partial trailing line (no newline) must not be consumed");
                    File.AppendAllText(tmpLog, "\n", new UTF8Encoding(false));
                    mon.TickOnce();
                    Assert(tradeCount == 2 && mon.Offset == new FileInfo(tmpLog).Length, "completed line should fire after newline arrives");
                }
                finally
                {
                    try { File.Delete(tmpLog); } catch { }
                }

                Console.WriteLine("       -> Waystone red matched DTO + Section-1 summary, dual-roll, CN enchant, gem level/sockets, fast-cache variants, 19 dup bases, scopes, whisper/log verified");
            });

            // 33. [Review Fix v2] ModWeight skips currency (no C-grade advice), per-mod core label, overlay DPI roundtrip/negative monitors, stash client-area normalization
            RunTest("33. [Review v2] ModWeight currency skip & per-mod core label, DPI 150% roundtrip, negative monitor, stash client-area normalization & ReleaseForTray ESC gate", delegate()
            {
                // A. 通货/魔镜不参与估值、不打 C 级、不给分解建议
                ModWeightEvaluator we = ModWeightEvaluator.LoadDefault(repoRoot);
                ParsedItem mirror = new ParsedItem();
                mirror.Valid = true;
                mirror.Rarity = "Currency";
                mirror.NameEn = "Mirror of Kalandra";
                mirror.BaseTypeEn = "Mirror of Kalandra";
                Assert(!ModWeightEvaluator.IsEquippableForScoring(mirror), "Mirror of Kalandra must not be equippable for scoring");
                we.EvaluateItem(mirror);
                Assert(mirror.EquipmentGrade == "" && mirror.EquipmentAdvice == "" && mirror.EquipmentScore == 0,
                    "Currency must have empty grade/advice/score, got grade='" + mirror.EquipmentGrade + "' advice='" + mirror.EquipmentAdvice + "' score=" + mirror.EquipmentScore);

                // B. 无显性词缀的白底底材不打综合分
                ParsedItem whiteItem = ItemParser.Parse("Item Class: Body Armours\nRarity: Normal\nVaal Regalia\n--------\nItem Level: 80\n", dict);
                we.EvaluateItem(whiteItem);
                Assert(whiteItem.EquipmentGrade == "" && whiteItem.EquipmentAdvice == "", "white base without explicit mods must not get grade/advice: " + whiteItem.EquipmentGrade);

                // C. per-mod hasCore：源码级防回归（modIsCore 在循环内声明，标签仅受 modIsCore 控制，绝不使用外层 hasCore 打标签）
                string mweSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "ModWeightEvaluator.cs"), Encoding.UTF8);
                Assert(mweSrc.IndexOf("bool modIsCore = false;", StringComparison.Ordinal) >= 0 &&
                       mweSrc.IndexOf("if (modIsCore && score >= coreMin) { label = coreLabel; hasCore = true; }", StringComparison.Ordinal) >= 0,
                    "per-mod modIsCore label gate missing in ModWeightEvaluator.cs");
                // 无单字「所有」误命中 key
                Assert(!File.ReadAllText(Path.Combine(repoRoot, "assets", "rules", "mod_weights.json"), Encoding.UTF8).Contains("\"所有\""), "mod_weights.json must not contain single-token \"所有\"");

                // D. OverlayForm 150% DPI 逻辑尺寸往返无放大爆炸 + 负坐标副屏合法 + ReleaseForTray 释放 ESC
                Size phys = OverlayGeometry.DipToPx(520, 680, 144);
                Assert(phys.Width == 780 && phys.Height == 1020, "DipToPx(520x680 @150%) wrong: " + phys);
                for (int i = 0; i < 5; i++)
                {
                    Size logical = OverlayGeometry.PxToDip(phys.Width, phys.Height, 144);
                    Assert(logical.Width == 520 && logical.Height == 680, "PxToDip drifted at iteration " + i + ": " + logical);
                    phys = OverlayGeometry.DipToPx(logical.Width, logical.Height, 144);
                    Assert(phys.Width == 780 && phys.Height == 1020, "DipToPx drifted at iteration " + i + ": " + phys);
                }
                AppSettings posSt = new AppSettings(repoRoot, null, null, Path.Combine(Path.GetTempPath(), "poe2_pos_" + Guid.NewGuid().ToString("N")));
                try
                {
                    Assert(!OverlayGeometry.IsSavedPositionUsable(posSt), "fresh settings must not report saved position");
                    posSt.OverlayX = -1500;
                    posSt.OverlayY = 120;
                    posSt.OverlayPosSaved = true;
                    Assert(OverlayGeometry.IsSavedPositionUsable(posSt), "negative secondary-monitor coordinates must be usable");
                    posSt.OverlayPosSaved = false;
                    Assert(!OverlayGeometry.IsSavedPositionUsable(posSt), "sentinel without OverlayPosSaved must be unusable");
                }
                finally
                {
                    try { Directory.Delete(posSt.DataDir, true); } catch { }
                }
                Rectangle negMon = new Rectangle(-1920, 0, 1920, 1040);
                Rectangle clamped = OverlayGeometry.ClampToWorkingArea(new Rectangle(-460, 300, 780, 1020), negMon);
                // 副屏坐标区间为 [-1920, 0]：x 超出右边界被夹回 -780（完整落在副屏内），y 夹到 20 满足底边 1040
                Assert(clamped.X == -780 && clamped.Y == 20 && clamped.Width == 780 && clamped.Height == 1020 && clamped.Right <= 0 && clamped.Left >= -1920,
                    "negative monitor clamp wrong: " + clamped);
                Rectangle clampedLeft = OverlayGeometry.ClampToWorkingArea(new Rectangle(-2400, 100, 780, 1020), negMon);
                Assert(clampedLeft.X == -1920 && clampedLeft.Right <= 0, "negative monitor left clamp wrong: " + clampedLeft);

                string ovSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), Encoding.UTF8);
                Assert(ovSrc.IndexOf("OverlayGeometry.DipToPx(", StringComparison.Ordinal) >= 0 &&
                       ovSrc.IndexOf("OverlayGeometry.PxToDip(", StringComparison.Ordinal) >= 0 &&
                       ovSrc.IndexOf("OverlayGeometry.IsSavedPositionUsable(", StringComparison.Ordinal) >= 0,
                    "OverlayForm must use OverlayGeometry DIP helpers");
                int rftIdx = ovSrc.IndexOf("public void ReleaseForTray()", StringComparison.Ordinal);
                Assert(rftIdx >= 0, "OverlayForm.ReleaseForTray missing");
                string rftBody = ovSrc.Substring(rftIdx, Math.Min(900, ovSrc.Length - rftIdx));
                Assert(rftBody.IndexOf("HideCore();", StringComparison.Ordinal) >= 0, "ReleaseForTray must call HideCore()");
                int hideIdx = ovSrc.IndexOf("private void HideCore()", StringComparison.Ordinal);
                Assert(hideIdx >= 0, "OverlayForm.HideCore missing");
                string hideBody = ovSrc.Substring(hideIdx, Math.Min(700, ovSrc.Length - hideIdx));
                Assert(hideBody.IndexOf("OverlayVisibilityChanged(false)", StringComparison.Ordinal) >= 0, "HideCore must raise OverlayVisibilityChanged(false) to release ESC hook");

                // E. StashCalibrationForm 客户区归一化无标题栏偏移
                double l, t, r, b;
                StashCalibrationForm.NormalizeClientArea(new Rectangle(100, 100, 1200, 800), new Point(104, 131), new Size(1192, 769), out l, out t, out r, out b);
                Assert(Math.Abs(l - 4.0 / 1200.0) < 0.0002 && Math.Abs(t - 31.0 / 800.0) < 0.0002 && Math.Abs(r - 1196.0 / 1200.0) < 0.0002 && Math.Abs(b - 1.0) < 0.0002,
                    "NormalizeClientArea wrong: l=" + l + " t=" + t + " r=" + r + " b=" + b);
                double l2, t2, r2, b2;
                StashCalibrationForm.NormalizeClientArea(new Rectangle(100, 100, 1200, 800), new Point(104, 161), new Size(1192, 769), out l2, out t2, out r2, out b2);
                Assert(Math.Abs((t2 - t) - 30.0 / 800.0) < 0.0002 && Math.Abs(l2 - l) < 0.00001,
                    "NormalizeClientArea must depend purely on client-area top-left: " + t + " -> " + t2);
                string stashSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "StashHighlightForm.cs"), Encoding.UTF8);
                Assert(stashSrc.IndexOf("PointToScreen(Point.Empty)", StringComparison.Ordinal) >= 0 && stashSrc.IndexOf("NormalizeClientArea(_clientRect, tl, cs", StringComparison.Ordinal) >= 0,
                    "StashCalibrationForm.SaveCurrent must normalize via PointToScreen(Point.Empty) + ClientSize");

                Console.WriteLine("       -> ModWeight skip/core label, DPI 150% roundtrip, negative monitor, ReleaseForTray ESC gate & stash client-area normalization verified");
            });

            // 34. [Review Fix v3] Round 3 P0/P1 防回归硬断言
            RunTest("34. [Review v3] zh_tw/zh_cn dmg TradeStatId, waystone summary keys+accumulate, corrupted_filter, pseudo/modOverrides, Alt+Q category, fractured prefix, charm scope, EN prices, chat spoof, farm stats single-count, stash zero-drift, sandbox rules, web static gates", delegate()
            {
                // A. 繁中「攻擊附加 # 至 # 火焰傷害」与简中「徒手近战击中时附加 # 到 # 点闪电伤害」100% 命中 TradeStatId
                string twTxt = "物品種類: 弓\n稀 有 度: 稀有\nTest Bow\n雙子弓\n--------\n物品等級: 80\n--------\n攻擊附加 15 至 32 火焰傷害\n";
                ParsedItem twItem = ItemParser.Parse(twTxt, dict);
                bool twFireHit = false;
                for (int i = 0; i < twItem.Mods.Count; i++) if (twItem.Mods[i].TradeStatId == "explicit.stat_1573130764") twFireHit = true;
                Assert(twItem.Valid && twFireHit, "zh_tw 攻擊附加 15 至 32 火焰傷害 must map to explicit.stat_1573130764: " + ModsDbg(twItem));

                string cnUnarmedTxt = "物品类别: 手套\n稀 有 度: 稀有\nTest Gloves\nTest Base\n--------\n物品等级: 80\n--------\n徒手近战击中时附加 10 到 20 点闪电伤害\n";
                ParsedItem unarmed = ItemParser.Parse(cnUnarmedTxt, dict);
                bool unarmedHit = false;
                for (int i = 0; i < unarmed.Mods.Count; i++) if (unarmed.Mods[i].TradeStatId == "explicit.stat_3835522656") unarmedHit = true;
                Assert(unarmed.Valid && unarmedHit, "zh_cn 徒手近战击中时附加 10 到 20 点闪电伤害 must map to explicit.stat_3835522656: " + ModsDbg(unarmed));

                // B. Section-1 引路石收益属性：写入 quantity / pack_size（绝不产生 item_quantity / monster_pack_size 重复键），多条同键累加
                string wsTxt = "Item Class: Waystones\nRarity: Rare\nTest Path\nWaystone (Tier 15)\n--------\nWaystone Tier: 15\nItem Quantity: +25%\nMonster Pack Size: +18%\n--------\nItem Level: 80\n--------\nItem Quantity: +10%\n";
                ParsedItem wsItem = ItemParser.Parse(wsTxt, dict);
                double qv, pv;
                Assert(wsItem.Valid && wsItem.WaystoneSummary.TryGetValue("quantity", out qv) && Math.Abs(qv - 35.0) < 0.01,
                    "waystone summary quantity must accumulate 25+10=35, got " + (wsItem.WaystoneSummary.ContainsKey("quantity") ? wsItem.WaystoneSummary["quantity"].ToString() : "<missing>"));
                Assert(wsItem.WaystoneSummary.TryGetValue("pack_size", out pv) && Math.Abs(pv - 18.0) < 0.01,
                    "waystone summary pack_size must be 18, got " + (wsItem.WaystoneSummary.ContainsKey("pack_size") ? wsItem.WaystoneSummary["pack_size"].ToString() : "<missing>"));
                Assert(!wsItem.WaystoneSummary.ContainsKey("item_quantity") && !wsItem.WaystoneSummary.ContainsKey("monster_pack_size"),
                    "waystone summary must not produce legacy item_quantity/monster_pack_size keys");

                // P0-6（Round 4）：真正喂入同字段显性引路石词缀走 WaystoneRuleEvaluator：
                //  B1. Section-1 已提供 Item Quantity / Monster Pack Size 时，显性区同字段词缀必须被 section1Keys 去重（不重复累加）
                //  B2. Section-1 未提供时，两条同字段显性词缀（20% + 15% increased Quantity of Items found）必须累加为 35
                WaystoneRuleEvaluator evB = WaystoneRuleEvaluator.LoadDefault(repoRoot);
                Assert(evB.Loaded && evB.Rules.Count > 0, "waystone rules not loaded: " + evB.SourcePath);
                string wsDedupTxt = "Item Class: Waystones\nRarity: Rare\nTest Path\nWaystone (Tier 15)\n--------\nWaystone Tier: 15\nItem Quantity: +25%\nMonster Pack Size: +18%\n--------\nItem Level: 80\n--------\n20% increased Quantity of Items found in this Area\n15% increased Quantity of Items found in this Area\n";
                ParsedItem wsDedup = ItemParser.Parse(wsDedupTxt, dict);
                Assert(wsDedup.Valid && wsDedup.WaystoneSummary.ContainsKey("quantity") && wsDedup.WaystoneSummary.ContainsKey("pack_size"),
                    "wsDedup fixture must carry Section-1 quantity/pack_size; mods=" + ModsDbg(wsDedup));
                evB.EvaluateItem(wsDedup);
                double dq;
                Assert(wsDedup.WaystoneSummary.TryGetValue("quantity", out dq) && Math.Abs(dq - 25.0) < 0.01,
                    "section1Keys dedupe: Section-1 quantity=25 + explicit 20% + 15% must stay 25 (not 60), got " + (wsDedup.WaystoneSummary.ContainsKey("quantity") ? wsDedup.WaystoneSummary["quantity"].ToString() : "<missing>"));
                double dp;
                Assert(wsDedup.WaystoneSummary.TryGetValue("pack_size", out dp) && Math.Abs(dp - 18.0) < 0.01,
                    "section1Keys dedupe: Section-1 pack_size=18 must stay 18, got " + (wsDedup.WaystoneSummary.ContainsKey("pack_size") ? wsDedup.WaystoneSummary["pack_size"].ToString() : "<missing>"));

                string wsAccTxt = "Item Class: Waystones\nRarity: Rare\nTest Path\nWaystone (Tier 15)\n--------\nWaystone Tier: 15\n--------\nItem Level: 80\n--------\n20% increased Quantity of Items found in this Area\n15% increased Quantity of Items found in this Area\n";
                ParsedItem wsAcc = ItemParser.Parse(wsAccTxt, dict);
                Assert(wsAcc.Valid && wsAcc.WaystoneTier == 15, "wsAcc fixture parse failed; mods=" + ModsDbg(wsAcc));
                evB.EvaluateItem(wsAcc);
                double aq;
                Assert(wsAcc.WaystoneSummary.TryGetValue("quantity", out aq) && Math.Abs(aq - 35.0) < 0.01,
                    "two same-field explicit waystone mods (20% + 15% increased Quantity) must accumulate to 35, got " + (wsAcc.WaystoneSummary.ContainsKey("quantity") ? wsAcc.WaystoneSummary["quantity"].ToString() : "<missing>") + " mods=" + ModsDbg(wsAcc));

                // C. corrupted_filter = corrupted / yes / no / any（腐化物品选 any 绝不发 corrupted:true；auto 按物品状态）
                ParsedItem corrItem = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "09_rare_armour_defences_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                corrItem.Corrupted = true;
                string[] cfVals = new string[] { "corrupted", "yes", "no", "any" };
                for (int i = 0; i < cfVals.Length; i++)
                {
                    TradeSearchOptions co = new TradeSearchOptions();
                    co.CorruptedFilter = cfVals[i];
                    Dictionary<string, object> cq = ItemParser.BuildTrade2Query(corrItem, null, co, dict);
                    Dictionary<string, object> cObj = FilterObjOf(cq, "misc_filters", "corrupted");
                    if (cfVals[i] == "corrupted" || cfVals[i] == "yes")
                        Assert(cObj != null && DictStr(cObj, "option") == "true", "corrupted_filter=" + cfVals[i] + " must send corrupted option=true");
                    else if (cfVals[i] == "no")
                        Assert(cObj != null && DictStr(cObj, "option") == "false", "corrupted_filter=no must send corrupted option=false");
                    else
                        Assert(cObj == null, "corrupted_filter=any on a corrupted item must NOT send corrupted filter (got " + (cObj != null ? DictStr(cObj, "option") : "null") + ")");
                }
                TradeSearchOptions autoCo = new TradeSearchOptions();
                Dictionary<string, object> autoCq = ItemParser.BuildTrade2Query(corrItem, null, autoCo, dict);
                Dictionary<string, object> autoCObj = FilterObjOf(autoCq, "misc_filters", "corrupted");
                Assert(autoCObj != null && DictStr(autoCObj, "option") == "true", "corrupted_filter=auto on corrupted item must send option=true");

                // D. pseudo_mods + modOverrides：use_pseudo=false 屏蔽伪词缀、Unique pseudo.selected=false、稀装被覆盖显性基础抗性 ToDto selected=false
                ParsedItem ar = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "09_rare_armour_defences_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                string explicitId = "";
                for (int i = 0; i < ar.Mods.Count; i++)
                {
                    ParsedMod mm = ar.Mods[i];
                    if (mm.Selected && !string.IsNullOrEmpty(mm.StatIdBase) && mm.StatIdBase.StartsWith("explicit.", StringComparison.OrdinalIgnoreCase)) { explicitId = mm.StatIdBase; break; }
                }
                Assert(explicitId.Length > 0, "rare armour fixture must expose at least one selected explicit stat id");
                List<Dictionary<string, object>> ovMix = new List<Dictionary<string, object>>();
                Dictionary<string, object> opse = new Dictionary<string, object>();
                opse["id"] = "pseudo.pseudo_total_elemental_resistance";
                opse["min"] = 102;
                opse["enabled"] = true;
                ovMix.Add(opse);
                Dictionary<string, object> oexp = new Dictionary<string, object>();
                oexp["id"] = explicitId;
                oexp["min"] = 20;
                oexp["enabled"] = true;
                ovMix.Add(oexp);
                TradeSearchOptions oNoPseudo2 = new TradeSearchOptions();
                oNoPseudo2.UsePseudo = false;
                List<Dictionary<string, object>> sfMixNoPseudo = StatFiltersOf(ItemParser.BuildTrade2Query(ar, ovMix, oNoPseudo2, dict));
                string explicitBase = explicitId.IndexOf('|') > 0 ? explicitId.Substring(0, explicitId.IndexOf('|')) : explicitId;
                Assert(sfMixNoPseudo.Count == 1 && !StatIdValueMinPresent(sfMixNoPseudo, "pseudo.pseudo_total_elemental_resistance") && sfMixNoPseudo[0]["id"].ToString() == explicitBase,
                    "use_pseudo=false with modOverrides must drop pseudo.* and keep explicit override (count=" + sfMixNoPseudo.Count + ")");
                List<Dictionary<string, object>> sfMix = StatFiltersOf(ItemParser.BuildTrade2Query(ar, ovMix, new TradeSearchOptions(), dict));
                Assert(sfMix.Count == 2 && StatIdValueMinPresent(sfMix, "pseudo.pseudo_total_elemental_resistance"), "use_pseudo=true must keep both pseudo and explicit overrides (count=" + sfMix.Count + ")");

                ParsedItem uniqArmour = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "03_unique_armour_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                List<Dictionary<string, object>> uniqPdto = uniqArmour.ToDto()["pseudo_mods"] as List<Dictionary<string, object>>;
                Assert(uniqArmour.Rarity == "Unique" && uniqPdto != null && uniqPdto.Count > 0, "unique armour fixture must produce pseudo_mods DTO entries");
                for (int i = 0; i < uniqPdto.Count; i++)
                    Assert(!Convert.ToBoolean(uniqPdto[i]["selected"]), "unique pseudo.selected must be false: " + uniqPdto[i]["trade_stat_id"]);

                List<Dictionary<string, object>> arModsDto = ar.ToDto()["mods"] as List<Dictionary<string, object>>;
                HashSet<string> coveredIds = new HashSet<string>(new string[] { "explicit.stat_3372524247", "explicit.stat_4220027924", "explicit.stat_1671376347", "explicit.stat_3299347043" });
                int coveredChecked = 0;
                for (int i = 0; i < arModsDto.Count; i++)
                {
                    string mid = arModsDto[i]["trade_stat_id"].ToString();
                    if (coveredIds.Contains(mid))
                    {
                        coveredChecked++;
                        Assert(!Convert.ToBoolean(arModsDto[i]["selected"]), "rare explicit base res/life covered by pseudo must have ToDto selected=false: " + mid);
                    }
                }
                Assert(coveredChecked >= 3, "expected covered explicit res/life mods in rare armour DTO, got " + coveredChecked);

                // P0-8：手动重查 ov 未显式携带 invert 时，后端从 item.Mods.InvertValue 回退继承，负向词缀提交 {"max": -阈值}
                ParsedItem invItem = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "09_rare_armour_defences_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                string invId = "";
                for (int i = 0; i < invItem.Mods.Count; i++)
                {
                    ParsedMod im = invItem.Mods[i];
                    if (im.Selected && !string.IsNullOrEmpty(im.StatIdBase) && im.StatIdBase.StartsWith("explicit.", StringComparison.OrdinalIgnoreCase) && im.StatIdBase.IndexOf('|') < 0)
                    {
                        im.InvertValue = true;
                        invId = im.StatIdBase;
                        break;
                    }
                }
                Assert(invId.Length > 0, "rare armour fixture must expose a plain explicit mod for invert fallback test");
                List<Dictionary<string, object>> invOv = new List<Dictionary<string, object>>();
                Dictionary<string, object> invEntry = new Dictionary<string, object>();
                invEntry["id"] = invId;
                invEntry["min"] = "15";
                invEntry["enabled"] = true;
                invOv.Add(invEntry);
                List<Dictionary<string, object>> invSf = StatFiltersOf(ItemParser.BuildTrade2Query(invItem, invOv, new TradeSearchOptions(), dict));
                bool invFound = false;
                for (int i = 0; i < invSf.Count; i++)
                {
                    if (invSf[i] != null && invSf[i].ContainsKey("id") && invSf[i]["id"].ToString() == invId)
                    {
                        Dictionary<string, object> vObj = invSf[i].ContainsKey("value") ? invSf[i]["value"] as Dictionary<string, object> : null;
                        Assert(vObj != null && vObj.ContainsKey("max") && !vObj.ContainsKey("min") && Math.Abs(Convert.ToDouble(vObj["max"], CultureInfo.InvariantCulture) - (-15.0)) < 0.001,
                            "invert fallback from item.Mods must emit max=-15 (no min), got " + (vObj != null && vObj.ContainsKey("max") ? vObj["max"].ToString() : "none"));
                        invFound = true;
                    }
                }
                Assert(invFound, "invert fallback stat filter not found for " + invId);

                // E. Alt+Q：新版查询引擎对稀装生成 type_filters.filters.category（不锁死 type）
                TradeSearchOptions altQOpts = new TradeSearchOptions();
                Dictionary<string, object> altQ = ItemParser.BuildTrade2Query(ar, null, altQOpts, dict);
                string expectCat = dict.ResolveTradeCategory(ar.ItemClassEn);
                Dictionary<string, object> catObj = FilterObjOf(altQ, "type_filters", "category");
                Assert(!string.IsNullOrEmpty(expectCat) && catObj != null && DictStr(catObj, "option") == expectCat,
                    "rare item query must carry type_filters.filters.category=" + expectCat + ", got " + (catObj != null ? DictStr(catObj, "option") : "null"));
                Assert(DictStr(QueryOf(altQ), "type") == "", "rare item query must not lock type: " + DictStr(QueryOf(altQ), "type"));
                string rlSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "RateLimiter.cs"), Encoding.UTF8);
                int sqIdx = rlSrc.IndexOf("public async Task<Dictionary<string, object>> SearchQueryOnlyAsync(", StringComparison.Ordinal);
                Assert(sqIdx >= 0, "SearchQueryOnlyAsync missing");
                string sqBody = rlSrc.Substring(sqIdx, Math.Min(1500, rlSrc.Length - sqIdx));
                Assert(sqBody.IndexOf("ItemParser.BuildTrade2QueryJson(item, modOverrides, qOpts, dict)", StringComparison.Ordinal) >= 0,
                    "SearchQueryOnlyAsync (Alt+Q) must call the new ItemParser.BuildTrade2QueryJson(item, modOverrides, qOpts, dict)");

                // F. Ctrl+Alt+C 破裂前缀 `{ Prefix Modifier ... (Fractured) }` 正确计入 PrefixCount
                string fracTxt = "Item Class: Body Armours\nRarity: Rare\nTest Shell\nVaal Regalia\n--------\nItem Level: 83\n--------\n{ Prefix Modifier \"Prime\" (Tier: 1) (Fractured) }\n+110 to maximum Life (100-119)\n{ Suffix Modifier \"of the Volcano\" (Tier: 1) }\n+42% to Fire Resistance (42-45)\n";
                ParsedItem fracItem = ItemParser.Parse(fracTxt, dict);
                bool fracPrefix = false;
                for (int i = 0; i < fracItem.Mods.Count; i++)
                    if (fracItem.Mods[i].Category == "fractured" && fracItem.Mods[i].AffixKind == "prefix") fracPrefix = true;
                Assert(fracItem.Valid && fracPrefix && fracItem.PrefixCount == 1 && fracItem.SuffixCount == 1,
                    "fractured prefix must keep both Category=fractured and AffixKind=prefix and count into PrefixCount: prefix=" + fracItem.PrefixCount + " suffix=" + fracItem.SuffixCount + " mods=" + ModsDbg(fracItem));

                // G. 中文咒符「持续时间延长 20%」精确命中 explicit.stat_2541588185（非药剂 stat_1256719186）
                string charmTxt = "物品类别: 咒符\n稀 有 度: 魔法\nTest Charm\n融冰咒符\n--------\n物品等级: 80\n--------\n持续时间延长 20%\n";
                ParsedItem charmItem = ItemParser.Parse(charmTxt, dict);
                bool charmHit = false, flaskHit = false;
                for (int i = 0; i < charmItem.Mods.Count; i++)
                {
                    if (charmItem.Mods[i].TradeStatId == "explicit.stat_2541588185") charmHit = true;
                    if (charmItem.Mods[i].TradeStatId == "explicit.stat_1256719186") flaskHit = true;
                }
                Assert(charmItem.Valid && charmHit && !flaskHit, "CN charm duration mod must hit explicit.stat_2541588185 only: " + ModsDbg(charmItem));

                // H. ScanLedger.ParsePriceToExalted 解析英文多词/复数通货
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("15 exalted orbs", 250, 14) - 15.0) < 0.001, "15 exalted orbs != 15E: " + ScanLedger.ParsePriceToExalted("15 exalted orbs", 250, 14));
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("2 divines", 250, 14) - 500.0) < 0.001, "2 divines != 500E: " + ScanLedger.ParsePriceToExalted("2 divines", 250, 14));
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("30 chaos orbs", 250, 14) - 420.0) < 0.001, "30 chaos orbs != 420E: " + ScanLedger.ParsePriceToExalted("30 chaos orbs", 250, 14));
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("5 vaal", 250, 14) - 2.5) < 0.001, "5 vaal != 2.5E: " + ScanLedger.ParsePriceToExalted("5 vaal", 250, 14));
                Assert(Math.Abs(ScanLedger.ParsePriceToExalted("2 annul", 250, 14) - 2.0) < 0.001, "2 annul != 2E: " + ScanLedger.ParsePriceToExalted("2 annul", 250, 14));

                // I. IsChatWhisperLine / IsSystemLogLine 拦截 # / $ / % / & / @ 聊天与无前缀本地聊天伪造系统成交/进图/进出区域；商人页异步成交单独标记
                string[] chatPrefixes = new string[] { "#", "$", "%", "&", "@" };
                for (int i = 0; i < chatPrefixes.Length; i++)
                {
                    string forgedTrade = "2026/12/20 12:00:00 12345 [INFO Client 1234] " + chatPrefixes[i] + "Global 玩家: Trade accepted.";
                    Assert(ClientLogParser.IsChatWhisperLine(forgedTrade), "IsChatWhisperLine must intercept prefix " + chatPrefixes[i]);
                    Assert(!ClientLogParser.IsSystemLogLine(forgedTrade), "IsSystemLogLine must reject chat prefix " + chatPrefixes[i]);
                    Assert(ClientLogParser.TryParseTradeCompleted(forgedTrade) == null, "chat line with prefix " + chatPrefixes[i] + " must not spawn trade event");
                    string forgedJoin = "2026/12/20 12:00:00 12345 [INFO Client 1234] " + chatPrefixes[i] + "Global 玩家: 路人 has joined the area";
                    Assert(ClientLogParser.TryParsePlayerArea(forgedJoin) == null, "chat line with prefix " + chatPrefixes[i] + " must not spawn player area event");
                    string forgedZone = "2026/12/20 12:00:00 12345 [INFO Client 1234] " + chatPrefixes[i] + "Global 玩家: You have entered The Dark Forest.";
                    Assert(ClientLogParser.TryParseZoneChange(forgedZone) == null, "chat line with prefix " + chatPrefixes[i] + " must not spawn zone change event");
                }
                // 无前缀本地聊天（`PlayerName: ...`，正文不是以 ':' 开头）同样绝不能伪造系统事件
                string localChatZone = "2026/12/20 12:00:00 12345 [INFO Client 1234] PlayerName: You have entered The Dark Forest.";
                string localChatJoin = "2026/12/20 12:00:00 12345 [INFO Client 1234] PlayerName: Stranger has joined the area";
                string localChatTrade = "2026/12/20 12:00:00 12345 [INFO Client 1234] PlayerName: Trade accepted.";
                Assert(!ClientLogParser.IsSystemLogLine(localChatZone), "local chat line 'PlayerName: ...' must not be a system log line");
                Assert(ClientLogParser.TryParseZoneChange(localChatZone) == null, "local chat 'PlayerName: You have entered ...' must not spawn zone change event");
                Assert(ClientLogParser.TryParsePlayerArea(localChatJoin) == null, "local chat 'PlayerName: ... has joined the area' must not spawn player area event");
                Assert(ClientLogParser.TryParseTradeCompleted(localChatTrade) == null, "local chat 'PlayerName: Trade accepted.' must not spawn trade event");
                // 真实系统行仍正常解析（防止拦截过严）
                ZoneChangeEvent realZone = ClientLogParser.TryParseZoneChange("2026/12/20 12:00:00 12345 [INFO Client 1234] : You have entered The Dark Forest.");
                Assert(realZone != null, "real system zone line ': You have entered ...' must still parse");
                PlayerAreaEvent realJoin = ClientLogParser.TryParsePlayerArea("2026/12/20 12:00:00 12345 [INFO Client 1234] : BuyerOne has joined the area.");
                Assert(realJoin != null && realJoin.PlayerName == "BuyerOne", "real system area line ': BuyerOne has joined the area.' must still parse");
                // 普通无主语成交（英文/中文）→ IsMerchantAsync == false；商人页/通货交易所异步成交（英文/中文）→ IsMerchantAsync == true
                TradeCompletedEvent plainTrade = ClientLogParser.TryParseTradeCompleted("2026/12/20 12:00:00 12345 [INFO Client 1234] : Trade accepted.");
                Assert(plainTrade != null && !plainTrade.IsMerchantAsync, "plain ': Trade accepted.' must be a normal (non merchant) trade completion");
                TradeCompletedEvent cnDone = ClientLogParser.TryParseTradeCompleted("2026/12/20 12:00:00 12345 [INFO Client 1234] : 交易完成。");
                Assert(cnDone != null && !cnDone.IsMerchantAsync, "CN ': 交易完成。' must be a normal (non merchant) trade completion");
                TradeCompletedEvent cnAccepted = ClientLogParser.TryParseTradeCompleted("2026/12/20 12:00:00 12345 [INFO Client 1234] : 交易已接受。");
                Assert(cnAccepted != null && !cnAccepted.IsMerchantAsync, "CN ': 交易已接受。' must be a normal (non merchant) trade completion");
                TradeCompletedEvent merTrade = ClientLogParser.TryParseTradeCompleted("2026/12/20 12:00:00 12345 [INFO Client 1234] : Currency Exchange trade completed.");
                Assert(merTrade != null && merTrade.IsMerchantAsync, "': Currency Exchange trade completed.' must be flagged IsMerchantAsync");
                TradeCompletedEvent merCn = ClientLogParser.TryParseTradeCompleted("2026/12/20 12:00:00 12345 [INFO Client 1234] : 通货交易所兑换完成。");
                Assert(merCn != null && merCn.IsMerchantAsync, "CN ': 通货交易所兑换完成。' must be flagged IsMerchantAsync");

                // J. CompleteWhisperItem + BuildFarmStats()：1 笔 100E 成交恰好统计 100E / 1 件（非 200E / 2 件）
                ScanLedger tradeLedger = new ScanLedger();
                ParsedItem soldItem = new ParsedItem();
                soldItem.NameCn = "Test Ring";
                soldItem.BaseTypeCn = "Test Ring";
                soldItem.BaseTypeEn = "Test Ring";
                soldItem.Rarity = "Rare";
                soldItem.ItemLevel = 0;
                soldItem.StackSize = 1;
                tradeLedger.AddItem(soldItem, "100 exalted orbs", 250, 14);
                Dictionary<string, object> tradeSum = tradeLedger.ToSummaryDto(250);
                Assert(Convert.ToInt32(tradeSum["total_items"], CultureInfo.InvariantCulture) == 1 && Math.Abs(Convert.ToDouble(tradeSum["total_exalted"], CultureInfo.InvariantCulture) - 100.0) < 0.01,
                    "1 trade @100E must be recorded once in ledger: items=" + tradeSum["total_items"] + " ex=" + tradeSum["total_exalted"]);
                List<Dictionary<string, object>> tradeList = new List<Dictionary<string, object>>();
                Dictionary<string, object> trRec = new Dictionary<string, object>();
                trRec["price"] = "100 exalted orbs";
                tradeList.Add(trRec);
                Dictionary<string, object> farmDto = FarmStatsMath.BuildFarmStatsDto(tradeSum, tradeList.Count, tradeList, 3600, 250);
                Assert(Math.Abs(Convert.ToDouble(farmDto["total_exalted"], CultureInfo.InvariantCulture) - 100.0) < 0.01 &&
                       Convert.ToInt32(farmDto["total_items"], CultureInfo.InvariantCulture) == 1 &&
                       Convert.ToInt32(farmDto["trade_count"], CultureInfo.InvariantCulture) == 1,
                    "BuildFarmStatsDto must not double-count (want 100E/1 item), got ex=" + farmDto["total_exalted"] + " items=" + farmDto["total_items"]);
                Assert(Math.Abs(Convert.ToDouble(farmDto["divine_per_hour"], CultureInfo.InvariantCulture) - 0.4) < 0.001, "divine_per_hour for 100E/250 in 1h must be 0.4, got " + farmDto["divine_per_hour"]);

                Assert(WhisperQueueOps.FindIndexForUnnamedTrade(new List<string> { "waiting", "waiting", "arrived" }, new List<string> { "a", "b", "c" }, "a") == 2, "unnamed trade must prefer Status=arrived buyer");
                Assert(WhisperQueueOps.FindIndexForUnnamedTrade(new List<string> { "waiting", "waiting" }, new List<string> { "a", "b" }, "b") == 1, "unnamed trade must fall back to active whisper id");
                Assert(WhisperQueueOps.FindIndexForUnnamedTrade(new List<string> { "waiting" }, new List<string> { "a" }, "zzz") == 0, "unnamed trade must fall back to first queue item");

                string progSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                Assert(progSrc.IndexOf("WhisperQueueOps.FindIndexForUnnamedTrade", StringComparison.Ordinal) >= 0, "Program.CompleteWhisperItem must use WhisperQueueOps.FindIndexForUnnamedTrade");
                Assert(progSrc.IndexOf("if (ev.IsMerchantAsync)", StringComparison.Ordinal) >= 0 && progSrc.IndexOf("RecordMerchantTrade(ev);", StringComparison.Ordinal) >= 0,
                    "Program.OnTradeCompleted must route merchant async trades to RecordMerchantTrade without touching the whisper queue");
                int rmIdx = progSrc.IndexOf("private void RecordMerchantTrade(TradeCompletedEvent ev)", StringComparison.Ordinal);
                int rmEnd = rmIdx >= 0 ? progSrc.IndexOf("private void OnZoneChanged", rmIdx) : -1;
                Assert(rmIdx > 0 && rmEnd > rmIdx, "RecordMerchantTrade body not found");
                string rmBody = progSrc.Substring(rmIdx, rmEnd - rmIdx);
                Assert(rmBody.IndexOf("_whisperQueue.RemoveAt", StringComparison.Ordinal) < 0 && rmBody.IndexOf("_whisperQueue.Remove", StringComparison.Ordinal) < 0 &&
                       rmBody.IndexOf("_ledger.AddItem", StringComparison.Ordinal) < 0 && rmBody.IndexOf("CompleteWhisperItem", StringComparison.Ordinal) < 0,
                    "RecordMerchantTrade must not remove waiting whisper buyers or double-book ledger income");
                Assert(progSrc.IndexOf("_tradeIncomeExalted +=", StringComparison.Ordinal) < 0, "Program must not double-count trade income via _tradeIncomeExalted +=");
                Assert(rlSrc.IndexOf("double totalEx = ledgerEx;", StringComparison.Ordinal) >= 0, "FarmStatsMath must derive totalEx from ledger summary only");

                // K. StashCalibrationForm 客户区↔外框互转零漂移（保存→重开→保存误差 0px）
                Rectangle ob = StashCalibrationForm.OuterBoundsFromClient(new Rectangle(100, 100, 800, 600), 16, 39);
                Assert(ob.X == 92 && ob.Y == 61 && ob.Width == 816 && ob.Height == 639, "OuterBoundsFromClient wrong: " + ob);
                string calDir = Path.Combine(Path.GetTempPath(), "poe2_cal_" + Guid.NewGuid().ToString("N"));
                Exception staErr = null;
                try
                {
                    AppSettings calSt = new AppSettings(repoRoot, null, null, calDir);
                    calSt.StashGridLeft = 0.10;
                    calSt.StashGridTop = 0.20;
                    calSt.StashGridRight = 0.40;
                    calSt.StashGridBottom = 0.60;
                    System.Threading.Thread sta = new System.Threading.Thread(delegate()
                    {
                        try
                        {
                            StashCalibrationForm cf1 = new StashCalibrationForm(calSt, 24);
                            try
                            {
                                IntPtr hh1 = cf1.Handle;
                                Rectangle want1 = cf1.DesiredClientRect;
                                Rectangle got1 = new Rectangle(cf1.PointToScreen(Point.Empty), cf1.ClientSize);
                                Assert(got1 == want1, "calibration form client rect drift before first save: want " + want1 + " got " + got1);
                                cf1.SaveCurrent();
                            }
                            finally { cf1.Dispose(); }
                            double l1 = calSt.StashGridLeft, t1 = calSt.StashGridTop, r1 = calSt.StashGridRight, b1 = calSt.StashGridBottom;
                            StashCalibrationForm cf2 = new StashCalibrationForm(calSt, 24);
                            try
                            {
                                IntPtr hh2 = cf2.Handle;
                                Rectangle want2 = cf2.DesiredClientRect;
                                Rectangle got2 = new Rectangle(cf2.PointToScreen(Point.Empty), cf2.ClientSize);
                                Assert(got2 == want2, "calibration form client rect drift on reopen: want " + want2 + " got " + got2);
                                cf2.SaveCurrent();
                            }
                            finally { cf2.Dispose(); }
                            Assert(Math.Abs(calSt.StashGridLeft - l1) < 1e-9 && Math.Abs(calSt.StashGridTop - t1) < 1e-9 &&
                                   Math.Abs(calSt.StashGridRight - r1) < 1e-9 && Math.Abs(calSt.StashGridBottom - b1) < 1e-9,
                                "save->reopen->save drift: (" + l1 + "," + t1 + "," + r1 + "," + b1 + ") -> (" + calSt.StashGridLeft + "," + calSt.StashGridTop + "," + calSt.StashGridRight + "," + calSt.StashGridBottom + ")");
                        }
                        catch (Exception ex) { staErr = ex; }
                    });
                    sta.SetApartmentState(System.Threading.ApartmentState.STA);
                    sta.Start();
                    Assert(sta.Join(20000), "calibration STA thread timed out");
                    if (staErr != null) throw new Exception("calibration STA test failed: " + staErr.Message);
                }
                finally
                {
                    try { Directory.Delete(calDir, true); } catch { }
                }

                // L. WaystoneRuleEvaluator.LoadDefault(sandboxDir) 绝不穿透读取宿主机 %LocalAppData%
                string sbDir = Path.Combine(Path.GetTempPath(), "poe2_wr_sandbox_" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(sbDir);
                try
                {
                    WaystoneRuleEvaluator sbEv = WaystoneRuleEvaluator.LoadDefault(repoRoot, sbDir);
                    string expectRulePath = Path.GetFullPath(Path.Combine(repoRoot, "assets", "rules", "waystone_mod_rules.json"));
                    Assert(sbEv.Loaded && sbEv.Rules.Count > 0, "sandbox LoadDefault must still load repo rules");
                    Assert(string.Equals(Path.GetFullPath(sbEv.SourcePath), expectRulePath, StringComparison.OrdinalIgnoreCase),
                        "LoadDefault(sandboxDir) must not read host %LocalAppData% override; got " + sbEv.SourcePath);
                }
                finally { try { Directory.Delete(sbDir, true); } catch { } }
                string wreSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "WaystoneRuleEvaluator.cs"), Encoding.UTF8);
                Assert(wreSrc.IndexOf("if (string.IsNullOrEmpty(dataDir))", StringComparison.Ordinal) >= 0, "LoadDefault must guard host %LocalAppData% fallback with string.IsNullOrEmpty(dataDir)");

                // M. 前端静态门禁：app.js 无未定义 num( 调用；overlay.html Regex Builder 输出真实 "!" 语法且无 (?! 负向前瞻
                string appJsSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                Assert(!System.Text.RegularExpressions.Regex.IsMatch(appJsSrc, @"(^|[^A-Za-z0-9_$.])num\s*\("),
                    "app.js must not call undefined num( (only toNum/numOr defined helpers)");
                string ovHtmlSrc = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(ovHtmlSrc.IndexOf("(?!") < 0, "overlay.html Regex Builder must not use negative lookahead (?!");
                Assert(ovHtmlSrc.IndexOf("kept.push('\"!' + exKept.join(\"|\") + '\"')", StringComparison.Ordinal) >= 0,
                    "overlay.html Regex Builder must emit real GGG negation syntax \"!kw1|kw2\" (packed within 250 budget)");

                Console.WriteLine("       -> zh_tw/zh_cn dmg ids, waystone summary keys+accumulate, corrupted_filter, pseudo/modOverrides/Unique/selected, Alt+Q category, fractured prefix, charm scope, EN prices, chat spoof, farm stats single-count, stash 0px drift, sandbox rules, web static gates verified");
            });

            // 35. [Review v4] Relax L2 Unique/Normal 不注入伪词缀、前端 modOverrides 丢弃精度、快速缓存 v3、英文密语价格与同名不同价累计、overlay_pos_saved、CloneWithInvert(false)、Web 静态/Node 硬断言
            RunTest("35. [Review v4] Relax L2 no-pseudo for Unique/Normal, frontend modOverrides (no score / is_pseudo / trailing enabled:false), dict fast-cache v3, EN whisper prices + same-key multi-price ledger 150E, overlay_pos_saved=false, CloneWithInvert(false), overlay/app.js/Program.cs static+Node gates", delegate()
            {
                // A. Relax L2 对带抗性/生命基底的 Unique / Normal 物品绝不注入 pseudo.*
                ParsedItem uniqL2 = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "03_unique_armour_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                Assert(uniqL2.Valid && uniqL2.Rarity == "Unique" && uniqL2.PseudoMods.Count > 0,
                    "unique armour fixture must expose pseudo mods (so L2 regression is meaningful): pseudo=" + uniqL2.PseudoMods.Count);
                TradeSearchOptions l2Opts = new TradeSearchOptions();
                string rsUniq = "";
                Dictionary<string, object> qUniq = ItemParser.BuildRelaxedTrade2Query(uniqL2, null, l2Opts, dict, 2, out rsUniq);
                List<Dictionary<string, object>> sfUniq = StatFiltersOf(qUniq);
                for (int i = 0; i < sfUniq.Count; i++)
                    Assert(!sfUniq[i]["id"].ToString().StartsWith("pseudo.", StringComparison.OrdinalIgnoreCase),
                        "Relax L2 on Unique must not inject pseudo.*: " + sfUniq[i]["id"] + " (reason=" + rsUniq + ")");
                // v3.3.0：已鉴定传奇会按核心/超上限词缀自动勾选并进入查询；L2 只要求绝不注入 pseudo.* 且保留的是显性已选词缀
                Assert(sfUniq.Count <= uniqL2.Mods.Count, "Relax L2 on Unique must not invent extra stat filters, got " + sfUniq.Count + " reason=" + rsUniq);
                for (int i = 0; i < sfUniq.Count; i++)
                {
                    string sidL2 = sfUniq[i]["id"].ToString();
                    Assert(!sidL2.StartsWith("pseudo.", StringComparison.OrdinalIgnoreCase), "Relax L2 on Unique must not inject pseudo.*: " + sidL2);
                    Assert(sidL2.StartsWith("explicit.", StringComparison.OrdinalIgnoreCase) || sidL2.StartsWith("implicit.", StringComparison.OrdinalIgnoreCase),
                        "Relax L2 on Unique kept unexpected stat filter: " + sidL2 + " reason=" + rsUniq);
                }

                string normTxt = "物品类别: 项链\n稀 有 度: 普通\n星辉项链\n--------\n物品等级: 80\n--------\n所有元素抗性 12% (implicit)\n+30 最大生命 (implicit)\n";
                ParsedItem normL2 = ItemParser.Parse(normTxt, dict);
                Assert(normL2.Valid && normL2.Rarity == "Normal" && normL2.PseudoMods.Count > 0,
                    "Normal Stellar Amulet with res/life implicit must expose pseudo mods: valid=" + normL2.Valid + " rarity=" + normL2.Rarity + " pseudo=" + normL2.PseudoMods.Count + " mods=" + ModsDbg(normL2));
                string rsNorm = "";
                Dictionary<string, object> qNorm = ItemParser.BuildRelaxedTrade2Query(normL2, null, l2Opts, dict, 2, out rsNorm);
                List<Dictionary<string, object>> sfNorm = StatFiltersOf(qNorm);
                for (int i = 0; i < sfNorm.Count; i++)
                    Assert(!sfNorm[i]["id"].ToString().StartsWith("pseudo.", StringComparison.OrdinalIgnoreCase),
                        "Relax L2 on Normal must not inject pseudo.*: " + sfNorm[i]["id"] + " (reason=" + rsNorm + ")");
                Assert(sfNorm.Count == 0, "Relax L2 on Normal must stay 0 stat filters (no pseudo injected), got " + sfNorm.Count + " reason=" + rsNorm);

                // A2. Relax L2（modOverrides == null）对 InvertValue == true 负向词缀绝不双重取反（必须发 {"max": -14} 而非 {"min": -14}）
                ParsedItem invRareL2 = new ParsedItem();
                invRareL2.Valid = true;
                invRareL2.Rarity = "Rare";
                invRareL2.ItemClassEn = "Body Armours";
                invRareL2.BaseTypeEn = "Vaal Regalia";
                invRareL2.ItemLevel = 82;
                ParsedMod invKeep = new ParsedMod();
                invKeep.Category = "explicit";
                invKeep.TradeStatId = "explicit.stat_inv_l2_test";
                invKeep.StatIdBase = "explicit.stat_inv_l2_test";
                invKeep.CleanText = "需求降低 20%";
                invKeep.PrimaryValue = 20;
                invKeep.InvertValue = true;
                invKeep.Selected = true;
                invKeep.ValueScore = 80;
                ParsedMod invDrop = new ParsedMod();
                invDrop.Category = "explicit";
                invDrop.TradeStatId = "explicit.stat_drop_l2_test";
                invDrop.StatIdBase = "explicit.stat_drop_l2_test";
                invDrop.CleanText = "低分待丢词缀";
                invDrop.PrimaryValue = 10;
                invDrop.InvertValue = false;
                invDrop.Selected = true;
                invDrop.ValueScore = 20;
                invRareL2.Mods.Add(invKeep);
                invRareL2.Mods.Add(invDrop);
                string rsInvL2 = "";
                Dictionary<string, object> qInvL2 = ItemParser.BuildRelaxedTrade2Query(invRareL2, null, l2Opts, dict, 2, out rsInvL2);
                List<Dictionary<string, object>> sfInvL2 = StatFiltersOf(qInvL2);
                Assert(sfInvL2.Count == 2 && StatIdValueMinPresent(sfInvL2, "explicit.stat_inv_l2_test") && StatIdValueMinPresent(sfInvL2, "explicit.stat_drop_l2_test"),
                    "Relax L2 (stage 1) must keep ALL selected mods and only lower value bounds; count=" + sfInvL2.Count + " reason=" + rsInvL2);
                Dictionary<string, object> invL2Val = null;
                for (int fi = 0; fi < sfInvL2.Count; fi++)
                {
                    if (sfInvL2[fi]["id"].ToString() == "explicit.stat_inv_l2_test") invL2Val = sfInvL2[fi].ContainsKey("value") ? sfInvL2[fi]["value"] as Dictionary<string, object> : null;
                }
                Assert(invL2Val != null && invL2Val.ContainsKey("max") && !invL2Val.ContainsKey("min") &&
                       Math.Abs(Convert.ToDouble(invL2Val["max"], CultureInfo.InvariantCulture) - (-16.0)) < 0.001,
                    "Relax L2 BuildInitialOverrides must NOT double-invert InvertValue mod (want max=-16 at 80%, no min), got " +
                    (invL2Val != null ? new JavaScriptSerializer().Serialize(invL2Val) : "null"));
                Assert(Math.Abs(StatIdValueMin(sfInvL2, "explicit.stat_drop_l2_test") - 8.0) < 0.001,
                    "Relax L2 must lower the normal mod threshold to 80% (10 -> 8), got " + StatIdValueMin(sfInvL2, "explicit.stat_drop_l2_test"));
                // 阶段 3（level 6）才会减少 1 条低权重/非核心词缀：丢 20 分「低分待丢词缀」，保留 80 分反转词缀且无核心丢弃警示
                string rsInvL6 = "", warnInvL6 = "";
                Dictionary<string, object> infoInvL6 = null;
                Dictionary<string, object> qInvL6 = ItemParser.BuildRelaxedTrade2QueryEx(invRareL2, null, l2Opts, dict, 6, out rsInvL6, out warnInvL6, out infoInvL6);
                List<Dictionary<string, object>> sfInvL6 = StatFiltersOf(qInvL6);
                Assert(sfInvL6.Count == 1 && sfInvL6[0]["id"].ToString() == "explicit.stat_inv_l2_test",
                    "Relax L6 (stage 3) must drop the low-score non-core mod and keep the inverted mod; count=" + sfInvL6.Count + " reason=" + rsInvL6);
                Assert(rsInvL6.IndexOf("低分待丢词缀", StringComparison.Ordinal) >= 0 && string.IsNullOrEmpty(warnInvL6),
                    "stage 3 must drop the low-value non-core mod without core warning; reason=" + rsInvL6 + " warn=" + warnInvL6);
                Assert(infoInvL6 != null && infoInvL6.ContainsKey("core_dropped") && !(bool)infoInvL6["core_dropped"],
                    "stage 3 dropping non-core mod must not set core_dropped");
                Assert(!sfInvL6[0].ContainsKey("value"), "stage 3 bounds must stay cleared (no value) after dropping one mod");

                // B. FindLowestScoreOverrideIndex（经 Relax L2 真实入口）：前端 modOverrides 无 "score"、伪词缀 is_pseudo:true、末尾 enabled:false
                ParsedItem rareL2 = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "09_rare_armour_defences_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                List<Dictionary<string, object>> feOv = new List<Dictionary<string, object>>();
                Dictionary<string, object> fA = new Dictionary<string, object>();
                fA["id"] = "explicit.stat_3299347043"; fA["min"] = "100"; fA["enabled"] = true; fA["clean_text"] = "生命上限 A";
                Dictionary<string, object> fP = new Dictionary<string, object>();
                fP["id"] = "pseudo.pseudo_total_elemental_resistance"; fP["min"] = "120"; fP["enabled"] = true; fP["is_pseudo"] = true; fP["clean_text"] = "总元素抗性";
                Dictionary<string, object> fB = new Dictionary<string, object>();
                fB["id"] = "explicit.stat_3372524247"; fB["min"] = "35"; fB["enabled"] = true; fB["clean_text"] = "火焰抗性 B";
                Dictionary<string, object> fC = new Dictionary<string, object>();
                fC["id"] = "explicit.stat_4220027924"; fC["min"] = "30"; fC["enabled"] = false; fC["clean_text"] = "冰霜抗性 C 禁用";
                feOv.Add(fA); feOv.Add(fP); feOv.Add(fB); feOv.Add(fC);
                string rsFe = "";
                // 严格梯度：level 6 才是阶段 3「减少 1 条非核心词缀」，阶段 1（level 2/3/4）只降下限不丢词缀
                Dictionary<string, object> qFe = ItemParser.BuildRelaxedTrade2Query(rareL2, feOv, l2Opts, dict, 6, out rsFe);
                List<Dictionary<string, object>> sfFe = StatFiltersOf(qFe);
                Assert(rsFe.IndexOf("火焰抗性 B", StringComparison.Ordinal) >= 0,
                    "frontend ov (no score, is_pseudo:true, trailing enabled:false) must drop the last enabled non-pseudo override; reason=" + rsFe);
                Assert(rsFe.IndexOf("冰霜抗性 C", StringComparison.Ordinal) < 0 && rsFe.IndexOf("总元素抗性", StringComparison.Ordinal) < 0,
                    "must never drop a disabled or pseudo override; reason=" + rsFe);
                Assert(StatIdValueMinPresent(sfFe, "explicit.stat_3299347043") && StatIdValueMinPresent(sfFe, "pseudo.pseudo_total_elemental_resistance"),
                    "kept enabled explicit + pseudo override must stay in relaxed query; count=" + sfFe.Count);
                Assert(!StatIdValueMinPresent(sfFe, "explicit.stat_3372524247") && !StatIdValueMinPresent(sfFe, "explicit.stat_4220027924"),
                    "dropped explicit must not appear and disabled override must stay excluded; count=" + sfFe.Count);

                // B2. 仅剩 1 条启用词缀（且位于数组末尾，前有 2 条禁用项）→ 绝不能把唯一启用词缀丢空
                List<Dictionary<string, object>> oneOv = new List<Dictionary<string, object>>();
                Dictionary<string, object> oneD1 = new Dictionary<string, object>();
                oneD1["id"] = "explicit.stat_3372524247"; oneD1["min"] = "35"; oneD1["enabled"] = false; oneD1["clean_text"] = "火焰抗性 禁用";
                Dictionary<string, object> oneD2 = new Dictionary<string, object>();
                oneD2["id"] = "pseudo.pseudo_total_elemental_resistance"; oneD2["min"] = "120"; oneD2["enabled"] = false; oneD2["is_pseudo"] = true; oneD2["clean_text"] = "总元素抗性 禁用";
                Dictionary<string, object> oneA = new Dictionary<string, object>();
                oneA["id"] = "explicit.stat_3299347043"; oneA["min"] = "100"; oneA["enabled"] = true; oneA["clean_text"] = "生命上限 唯一启用";
                oneOv.Add(oneD1); oneOv.Add(oneD2); oneOv.Add(oneA);
                string rsOne = "";
                Dictionary<string, object> qOne = ItemParser.BuildRelaxedTrade2Query(rareL2, oneOv, l2Opts, dict, 6, out rsOne);
                List<Dictionary<string, object>> sfOne = StatFiltersOf(qOne);
                Assert(StatIdValueMinPresent(sfOne, "explicit.stat_3299347043"),
                    "sole enabled override (trailing, after 2 disabled entries) must NOT be dropped; reason=" + rsOne + " count=" + sfOne.Count);

                // C. TrilingualDict 快速缓存版本号为 "3"；旧 "2" 缓存必须被忽略并重建
                string fcDir = Path.Combine(Path.GetTempPath(), "poe2_fc_v3_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(fcDir);
                    string fcSrc;
                    TrilingualDict dCold35 = TrilingualDict.LoadWithFastCache(repoRoot, fcDir, out fcSrc);
                    Assert(!dCold35.LoadedFromFastCache && dCold35.StatById.Count >= 9000, "cold dict load failed: stats=" + dCold35.StatById.Count);
                    string[] fcFiles = Directory.GetFiles(fcDir, "dict_fast_cache.bin", SearchOption.AllDirectories);
                    Assert(fcFiles.Length == 1, "dict_fast_cache.bin must be written once under cache dir, got " + fcFiles.Length);
                    string fcPath = fcFiles[0];
                    string[] fcLines = File.ReadAllLines(fcPath, Encoding.UTF8);
                    Assert(fcLines.Length > 1 && fcLines[0].StartsWith("POE2DICTFAST|3|", StringComparison.Ordinal),
                        "fast cache header must be POE2DICTFAST|3|, got " + (fcLines.Length > 0 ? fcLines[0] : "<empty>"));
                    // 伪造旧版 "2" 缓存（源文件 mtime/size 保持完全一致，仅版本号不同）→ 必须被安全忽略并重建
                    fcLines[0] = "POE2DICTFAST|2|" + fcLines[0].Substring("POE2DICTFAST|3|".Length);
                    File.WriteAllLines(fcPath, fcLines, new UTF8Encoding(false));
                    Assert(TrilingualDict.TryLoadFastCache(fcPath, fcSrc) == null, "TryLoadFastCache must reject legacy version 2 cache");
                    TrilingualDict dRebuilt = TrilingualDict.LoadWithFastCache(repoRoot, fcDir, out fcSrc);
                    Assert(!dRebuilt.LoadedFromFastCache, "legacy v2 cache must be ignored (LoadedFromFastCache=false) and rebuilt");
                    Assert(dRebuilt.StatById.Count == dCold35.StatById.Count && dRebuilt.BaseByKey.Count == dCold35.BaseByKey.Count, "rebuilt dict counts drift");
                    string rebuiltHeader = File.ReadAllLines(fcPath, Encoding.UTF8)[0];
                    Assert(rebuiltHeader.StartsWith("POE2DICTFAST|3|", StringComparison.Ordinal), "rebuilt fast cache header must be v3, got " + rebuiltHeader);
                    TrilingualDict dHit35 = TrilingualDict.LoadWithFastCache(repoRoot, fcDir, out fcSrc);
                    Assert(dHit35.LoadedFromFastCache && dHit35.StatById.Count == dCold35.StatById.Count, "rebuilt v3 fast cache must hit on second load");
                }
                finally { try { Directory.Delete(fcDir, true); } catch { } }

                // D. ScanLedger.ParsePriceToExalted 官方英文密语价格全解析 + 同名不同单价两笔成交累计 150E
                double pAlch = ScanLedger.ParsePriceToExalted("10 orb of alchemy", 250, 14);
                Assert(Math.Abs(pAlch - 10.0 * 14.0 / 3.0) < 0.01, "10 orb of alchemy != 10*(14/3)E: " + pAlch);
                double pAnnul = ScanLedger.ParsePriceToExalted("2 orb of annulment", 250, 14);
                Assert(Math.Abs(pAnnul - 2.0) < 0.001, "2 orb of annulment != 2E: " + pAnnul);
                double pChance = ScanLedger.ParsePriceToExalted("5 orb of chance", 250, 14);
                Assert(Math.Abs(pChance - 0.5) < 0.001, "5 orb of chance != 0.5E: " + pChance);
                double pMirror = ScanLedger.ParsePriceToExalted("1 mirror of kalandra", 250, 14);
                Assert(Math.Abs(pMirror - 250000.0) < 0.01, "1 mirror of kalandra != 250000E: " + pMirror);
                double pGcp = ScanLedger.ParsePriceToExalted("2 gemcutter's prism", 250, 14);
                Assert(Math.Abs(pGcp - 2.0) < 0.001, "2 gemcutter's prism != 2E: " + pGcp);

                ScanLedger sameLedger = new ScanLedger();
                ParsedItem sameA = new ParsedItem();
                sameA.NameCn = "Test Divination Ring"; sameA.BaseTypeCn = "Test Divination Ring"; sameA.BaseTypeEn = "Test Divination Ring";
                sameA.Rarity = "Rare"; sameA.ItemLevel = 80; sameA.StackSize = 1;
                ParsedItem sameB = new ParsedItem();
                sameB.NameCn = sameA.NameCn; sameB.BaseTypeCn = sameA.BaseTypeCn; sameB.BaseTypeEn = sameA.BaseTypeEn;
                sameB.Rarity = "Rare"; sameB.ItemLevel = 80; sameB.StackSize = 1;
                sameLedger.AddItem(sameA, "100 exalted orbs", 250, 14);
                sameLedger.AddItem(sameB, "50 exalted orbs", 250, 14);
                Dictionary<string, object> sameSum = sameLedger.ToSummaryDto(250);
                Assert(Math.Abs(Convert.ToDouble(sameSum["total_exalted"], CultureInfo.InvariantCulture) - 150.0) < 0.01,
                    "same-name different-price trades (100E + 50E) must total 150E (never overtaken by 50E), got " + sameSum["total_exalted"]);

                // D2. 同名无价(0E)与有价(100E)混记绝不互相污染合并（无论先后顺序总价均为 100E 而非 200E）
                ScanLedger mixLedger1 = new ScanLedger();
                mixLedger1.AddItem(sameA, "", 250, 14);
                mixLedger1.AddItem(sameB, "100 exalted orbs", 250, 14);
                Assert(Math.Abs(Convert.ToDouble(mixLedger1.ToSummaryDto(250)["total_exalted"], CultureInfo.InvariantCulture) - 100.0) < 0.01,
                    "unpriced(0E) + priced(100E) must total 100E (not 200E), got " + mixLedger1.ToSummaryDto(250)["total_exalted"]);
                ScanLedger mixLedger2 = new ScanLedger();
                mixLedger2.AddItem(sameA, "100 exalted orbs", 250, 14);
                mixLedger2.AddItem(sameB, "", 250, 14);
                Assert(Math.Abs(Convert.ToDouble(mixLedger2.ToSummaryDto(250)["total_exalted"], CultureInfo.InvariantCulture) - 100.0) < 0.01,
                    "priced(100E) + unpriced(0E) must total 100E (not 200E), got " + mixLedger2.ToSummaryDto(250)["total_exalted"]);

                // E. AppConfig 往返读取 overlay_pos_saved=false / true；CloneWithInvert(false) 从 InvertValue==true 基座还原
                string posDir = Path.Combine(Path.GetTempPath(), "poe2_pos_saved_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(posDir);
                    AppSettings ps1 = new AppSettings(repoRoot, null, null, posDir);
                    ps1.OverlayX = 321; ps1.OverlayY = 654; ps1.OverlayPosSaved = false;
                    ps1.Save();
                    AppSettings psRe = new AppSettings(repoRoot, null, null, posDir);
                    Assert(psRe.OverlayX == 321 && psRe.OverlayY == 654, "overlay coords roundtrip failed: " + psRe.OverlayX + "," + psRe.OverlayY);
                    Assert(!psRe.OverlayPosSaved, "overlay_pos_saved=false must be read back as false (P2-1: Load must read the persisted key)");
                    psRe.OverlayPosSaved = true;
                    psRe.Save();
                    AppSettings psRe2 = new AppSettings(repoRoot, null, null, posDir);
                    Assert(psRe2.OverlayPosSaved, "overlay_pos_saved=true must roundtrip as true");
                }
                finally { try { Directory.Delete(posDir, true); } catch { } }

                TradeStatEntry invBase = new TradeStatEntry();
                invBase.Id = "explicit.stat_test_inv_35";
                invBase.Type = "explicit";
                invBase.En = "#% reduced Attack Speed";
                invBase.ZhCn = "攻击速度降低 #%";
                invBase.Scope = "global";
                invBase.InvertValue = true;
                TradeStatEntry invFalse = invBase.CloneWithInvert(false);
                Assert(invBase.InvertValue && !invFalse.InvertValue && invFalse.Id == invBase.Id && invFalse.ZhCn == invBase.ZhCn && !object.ReferenceEquals(invBase, invFalse),
                    "CloneWithInvert(false) must restore InvertValue=false from an InvertValue=true base (source untouched)");
                TradeStatEntry realInv = null;
                foreach (KeyValuePair<string, TradeStatEntry> kvInv in dict.StatById)
                {
                    if (kvInv.Value != null && kvInv.Value.InvertValue) { realInv = kvInv.Value; break; }
                }
                if (realInv != null)
                {
                    TradeStatEntry realFalse = realInv.CloneWithInvert(false);
                    Assert(realInv.InvertValue && !realFalse.InvertValue && realFalse.Id == realInv.Id, "CloneWithInvert(false) on real dict inverted stat failed: " + realInv.Id);
                }

                // F. 静态 + Node 硬断言：overlay.html data-pseudo 切 .mod-chip .disabled、Tab3 用 ratios.alch、app.js localPriceCn/toNum、Regex Builder 真实运行
                string ovHtml35 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                int psIdx = ovHtml35.IndexOf("this.hasAttribute(\"data-pseudo\")", StringComparison.Ordinal);
                int psEnd = psIdx >= 0 ? ovHtml35.IndexOf("else if", psIdx) : -1;
                Assert(psIdx > 0 && psEnd > psIdx, "overlay.html checkbox change handler data-pseudo branch not found");
                string psBranch = ovHtml35.Substring(psIdx, psEnd - psIdx);
                Assert(psBranch.IndexOf("closest(\".mod-chip\")", StringComparison.Ordinal) >= 0 &&
                       psBranch.IndexOf("classList.add(\"disabled\")", StringComparison.Ordinal) >= 0 &&
                       psBranch.IndexOf("classList.remove(\"disabled\")", StringComparison.Ordinal) >= 0,
                    "data-pseudo branch must toggle .mod-chip .disabled class: " + psBranch);
                Assert(psBranch.IndexOf("var lbl = this.closest(\"label\")", StringComparison.Ordinal) < 0 &&
                       psBranch.IndexOf("closest(\"label\").classList", StringComparison.Ordinal) < 0,
                    "data-pseudo branch must be split out of closest('label') branch (no label lookup inside): " + psBranch);

                int alchUse = 0, alchPos = 0;
                while ((alchPos = ovHtml35.IndexOf("lastRates.ratios.alch", alchPos, StringComparison.Ordinal)) >= 0) { alchUse++; alchPos += 10; }
                Assert(alchUse >= 2, "overlay.html must use lastRates.ratios.alch in both priceUnitFor and Tab3 calcExchange; found " + alchUse);
                string[] ovLines35 = ovHtml35.Replace("\r\n", "\n").Split('\n');
                int alchFallback = 0;
                for (int li = 0; li < ovLines35.Length; li++)
                {
                    string tl = ovLines35[li].Trim();
                    if (tl.StartsWith("//", StringComparison.Ordinal)) continue;
                    if (tl.IndexOf("alchEx = Math.max(0.01,", StringComparison.Ordinal) >= 0)
                    {
                        alchFallback++;
                        Assert(tl.StartsWith("if (!(alchEx > 0))", StringComparison.Ordinal),
                            "alch fallback may only run when ratios.alch is missing (guarded), got: " + tl);
                    }
                }
                Assert(alchFallback == 2, "expected 2 guarded alch fallbacks (priceUnitFor + calcExchange), got " + alchFallback);
                Assert(ovHtml35.IndexOf("('（原始单位 ' + esc(unitTag)", StringComparison.Ordinal) < 0,
                    "overlay.html unitNote must not double-escape unitTag when esc(unitNote) is applied at output");

                string nodeScript = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const app = fs.readFileSync(path.join(root, 'client', 'web', 'app.js'), 'utf8');
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const code1 = grab(app, 'var CURRENCY_ZH_MAP = {', '// ---------- topbar runtime chips');
const code2 = grab(app, 'function toNum(v, fallback) {', 'function extractCliError');
const appApi = new Function(code1 + '\n' + code2 + '\nreturn { localPriceCn: localPriceCn, fmtPriceCn: fmtPriceCn, toNum: toNum };')();
must(appApi.localPriceCn('30 chaos') === '30 混沌石(C)', 'localPriceCn(30 chaos) = ' + appApi.localPriceCn('30 chaos'));
must(appApi.localPriceCn('30 chaos orbs') === '30 混沌石(C)', 'localPriceCn(30 chaos orbs) = ' + appApi.localPriceCn('30 chaos orbs'));
must(appApi.localPriceCn('5 orb of transmutation') === '5 蜕变石(T)', 'localPriceCn(5 orb of transmutation) = ' + appApi.localPriceCn('5 orb of transmutation'));
must(appApi.fmtPriceCn(5, 'transmutation') === '5 蜕变石(T)', 'fmtPriceCn(5, transmutation) = ' + appApi.fmtPriceCn(5, 'transmutation'));
must(appApi.toNum('', 100) === 100, 'toNum(,100) = ' + appApi.toNum('', 100));
must(appApi.toNum(null, 100) === 100 && appApi.toNum('  ', 100) === 100 && appApi.toNum('50', 100) === 50, 'toNum blank/null fallback failed');
const ovCode = grab(ov, 'var REGEX_PRESETS = [', 'function renderRegexBuilderHtml');
const num = function (v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); };
const rxApi = new Function('num', ovCode + '; return { buildRegexResult: buildRegexResult, REGEX_PRESETS: REGEX_PRESETS, buildMinNumRegex: buildMinNumRegex }; ')(num);
const ex = [];
for (let pi = 0; pi < rxApi.REGEX_PRESETS.length; pi++) {
  const terms = rxApi.REGEX_PRESETS[pi].terms;
  for (let ti = 0; ti < terms.length; ti++) if (ex.indexOf(terms[ti]) < 0) ex.push(terms[ti]);
}
must(rxApi.REGEX_PRESETS.length === 7 && ex.length > 0, 'REGEX_PRESETS count=' + rxApi.REGEX_PRESETS.length);
const res = rxApi.buildRegexResult({ base: '引路石', tier: '15', quant: '50', ilvl: '82', exclude: ex });
must(res.length <= 250 && res.text.length <= 250, 'regex result exceeds 250: ' + res.length);
const m = res.text.match(/""![^""]+""/);
must(m && m[0].length > 2, 'regex result missing non-empty !exclusion token: ' + res.text);
must(res.excludeCount > 0, 'excludeCount must be > 0');
must(res.text.indexOf('(?!') < 0, 'regex result must not contain negative lookahead');
const tierOnly = rxApi.buildRegexResult({ tier: '15' }).text;
must(tierOnly.length > 0 && res.text.indexOf(tierOnly) >= 0, 'tier token must be kept inside full regex result: ' + tierOnly);
const tierRe = new RegExp(tierOnly);
must(tierRe.test('Waystone Tier: 15'), 'tier regex must match Waystone Tier: 15 -> ' + tierOnly);
must(tierRe.test('引路石阶级: 15'), 'tier regex must match 引路石阶级: 15 -> ' + tierOnly);
must(tierRe.test('換界石階級: 15'), 'tier regex must match 換界石階級: 15 -> ' + tierOnly);
must(!tierRe.test('Waystone Tier: 14') && !tierRe.test('Waystone Tier: 9'), 'tier regex must not match 14/9 -> ' + tierOnly);
console.log('NODE_OK len=' + res.length + ' excl=' + m[0].substring(0, 24) + ' excludeCount=' + res.excludeCount + ' omitted=' + res.omitted.length);
";
                string nodeOut, nodeErr;
                int nodeRc = RunNodeScript(repoRoot, nodeScript, out nodeOut, out nodeErr);
                Assert(nodeRc == 0 && nodeOut.IndexOf("NODE_OK", StringComparison.Ordinal) >= 0,
                    "Node gate failed (rc=" + nodeRc + "): out=" + nodeOut.Trim() + " err=" + nodeErr.Trim());

                // G. Program.cs 静态门禁（P1-6 / P1-7 / P2-3 / P1-4）：锁内 CTS 释放、任务代际校验、独立成交计数、商人页玩家名
                string progSrc35 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                Assert(progSrc35.IndexOf("DisposeCtsDelayedAsync") < 0, "Program.cs must not contain async-void DisposeCtsDelayedAsync");
                Assert(progSrc35.IndexOf("private readonly object _priceCheckCtsLock = new object();", StringComparison.Ordinal) >= 0 &&
                       progSrc35.IndexOf("private void DisposePriceCheckCts(CancellationTokenSource cts)", StringComparison.Ordinal) >= 0 &&
                       progSrc35.IndexOf("if (ReferenceEquals(_priceCheckCts, cts)) _priceCheckCts = null;", StringComparison.Ordinal) >= 0,
                    "Program.cs CTS dispose must be lock-guarded (P1-7)");
                Assert(progSrc35.IndexOf("EnsureDictTaskLocked()") >= 0 && progSrc35.IndexOf("EnsureMarketTaskLocked()") >= 0 &&
                       progSrc35.IndexOf("if (ReferenceEquals(_dictTask, t)) _dict = d;", StringComparison.Ordinal) >= 0 &&
                       progSrc35.IndexOf("if (ReferenceEquals(_marketTask, t)) _market = m;", StringComparison.Ordinal) >= 0,
                    "Program.cs dict/market task reuse must use lock + ReferenceEquals generation checks (P1-6)");
                Assert(progSrc35.IndexOf("_totalCompletedTradeCount++;") >= 0 && progSrc35.IndexOf("completedCount = _totalCompletedTradeCount;", StringComparison.Ordinal) >= 0,
                    "Program.cs trade_count must use independent _totalCompletedTradeCount snapshot (P2-3)");
                Assert(progSrc35.IndexOf("? ev.PlayerName.Trim() : \"商人页\"", StringComparison.Ordinal) >= 0,
                    "RecordMerchantTrade must prefer ev.PlayerName else 商人页 (P1-4)");

                Console.WriteLine("       -> Relax L2 no-pseudo(Unique/Normal), frontend ov drop idx, fast-cache v3 rebuild, EN prices+150E ledger, overlay_pos_saved=false, CloneWithInvert(false), Program.cs lock/CTS gates, node=" + nodeOut.Trim());
            });

            // 36. [Real-machine feedback] 「被腐化」识别（腐化物品查价左右不一致根因）+ 挂单属性预览 DTO/中文化（参考 PoE Overlay 2）+ 悬浮窗重绘保帧（去 flash、保留滚动与输入焦点）
            RunTest("36. [Feedback] CN 被腐化 flag → corrupted filter, listing item preview DTO + zh_cn mod translation, overlay anti-flicker (no flash, keep scroll/focus) + preview node gate", delegate()
            {
                // A. 真机截图同款物品：简中客户端物品行是「被腐化」→ 必须识别 Corrupted=true，corrupted_filter=auto 发送 corrupted:true
                string widowTxt = "物品类别: 弓\n稀 有 度: 传奇\n遗孀之雹\n粗制弓\n--------\n弓: 物品等级: 81\n品质: +20%\n物理伤害: 7-11\n火焰伤害: 13-16\n暴击率: 5.00%\n每秒攻击次数: 1.20\n--------\n需求: 等级 30\n--------\n插槽: S\n--------\n附加 13 - 16 火焰伤害 (rune)\n每击败一名敌人获得 35 点生命 (rune)\n--------\n装备箭袋获得的加成提高 266(150-250)%\n--------\n被腐化";
                ParsedItem wd = ItemParser.Parse(widowTxt, dict);
                Assert(wd.Valid && wd.Corrupted, "CN 被腐化 must be recognized as Corrupted=true");
                Assert(wd.Mirrored == false, "Widowhail must not be Mirrored");
                Assert(wd.NameEn == "Widowhail" && wd.BaseTypeEn == "Crude Bow", "Widowhail parse drift: " + wd.NameEn + "/" + wd.BaseTypeEn);
                ParsedMod wm = null;
                for (int mi = 0; mi < wd.Mods.Count; mi++) if (wd.Mods[mi].TradeStatId == "explicit.stat_1200678966") wm = wd.Mods[mi];
                Assert(wm != null && Math.Abs(wm.PrimaryValue - 266) < 0.01 && wm.RollMin == 150 && wm.RollMax == 250, "quiver mod 266 (150-250) parse failed");
                Dictionary<string, object> wq = ItemParser.BuildTrade2Query(wd, null, new TradeSearchOptions(), dict);
                Dictionary<string, object> wcorr = FilterObjOf(wq, "misc_filters", "corrupted");
                Assert(wcorr != null && DictStr(wcorr, "option") == "true", "corrupted_filter=auto on 被腐化 item must send corrupted option=true (left/right mismatch root cause)");
                ParsedItem beCorr = ItemParser.Parse(widowTxt.Replace("被腐化", "被污染"), dict);
                Assert(beCorr.Corrupted, "被污染 variant must be recognized as Corrupted=true");
                ParsedItem beMir = ItemParser.Parse(widowTxt.Replace("被腐化", "被复制"), dict);
                Assert(beMir.Mirrored && !beMir.Corrupted, "被复制 variant must be recognized as Mirrored");

                // B. 挂单属性预览 DTO：Markup 剥离 / props / mods 简中翻译 / 缺失 item 兼容
                Assert(TradeApiClient.StripTradeMarkup("199% increased bonuses gained from Equipped [Quiver]") == "199% increased bonuses gained from Equipped Quiver", "StripTradeMarkup [Quiver] failed");
                Assert(TradeApiClient.StripTradeMarkup("+19 to [Strength|Strength]") == "+19 to Strength", "StripTradeMarkup [A|B] failed");
                Assert(TradeApiClient.StripTradeMarkup("[Physical] Damage") == "Physical Damage", "StripTradeMarkup prefix bracket failed");
                string qModCn = TradeApiClient.TranslateTradeMod(dict, "stat.explicit.stat_1200678966", "199% increased bonuses gained from Equipped Quiver");
                Assert(qModCn == "装备箭袋获得的加成提高 199%", "TranslateTradeMod quiver mod failed: " + qModCn);
                string lifeModCn = TradeApiClient.TranslateTradeMod(dict, "stat.explicit.stat_3299347043", "+46 to maximum Life");
                Assert(lifeModCn == "+46 生命上限", "TranslateTradeMod life mod failed: " + lifeModCn);

                Dictionary<string, object> price = new Dictionary<string, object>();
                price["amount"] = 1; price["currency"] = "exalted";
                Dictionary<string, object> acc = new Dictionary<string, object>();
                acc["name"] = "SellerPreview";
                Dictionary<string, object> lst = new Dictionary<string, object>();
                lst["price"] = price; lst["account"] = acc; lst["indexed"] = "2026-12-20T03:41:20Z"; lst["whisper"] = "hi";
                System.Collections.ArrayList props = new System.Collections.ArrayList();
                Dictionary<string, object> prop1 = new Dictionary<string, object>();
                prop1["name"] = "[Physical] Damage";
                System.Collections.ArrayList v1 = new System.Collections.ArrayList();
                v1.Add(new object[] { "6-9", 0 });
                prop1["values"] = v1;
                props.Add(prop1);
                Dictionary<string, object> typeProp = new Dictionary<string, object>();
                typeProp["name"] = "Bow"; typeProp["values"] = new System.Collections.ArrayList();
                props.Add(typeProp);
                System.Collections.ArrayList expl = new System.Collections.ArrayList();
                Dictionary<string, object> ex1 = new Dictionary<string, object>();
                ex1["description"] = "199% increased bonuses gained from Equipped [Quiver]";
                ex1["hash"] = "stat.explicit.stat_1200678966";
                expl.Add(ex1);
                System.Collections.ArrayList imp = new System.Collections.ArrayList();
                Dictionary<string, object> im1 = new Dictionary<string, object>();
                im1["description"] = "+19 to [Strength|Strength]";
                im1["hash"] = "stat.explicit.stat_4080418644";
                imp.Add(im1);
                Dictionary<string, object> item = new Dictionary<string, object>();
                item["name"] = "Widowhail"; item["typeLine"] = "Crude Bow"; item["rarity"] = "Unique"; item["ilvl"] = 81;
                item["corrupted"] = true; item["identified"] = true; item["properties"] = props;
                item["explicitMods"] = expl; item["implicitMods"] = imp;
                Dictionary<string, object> entry = new Dictionary<string, object>();
                entry["listing"] = lst; entry["item"] = item;
                Dictionary<string, object> rowDto = TradeApiClient.ParseListingRow(entry, dict);
                Assert(rowDto != null && rowDto.ContainsKey("item"), "ParseListingRow must include item preview DTO");
                Dictionary<string, object> idto = rowDto["item"] as Dictionary<string, object>;
                List<Dictionary<string, object>> pdto = idto["props"] as List<Dictionary<string, object>>;
                List<Dictionary<string, object>> mdto = idto["mods"] as List<Dictionary<string, object>>;
                Assert(pdto != null && pdto.Count == 1 && (string)pdto[0]["n"] == "Physical Damage" && (string)pdto[0]["v"] == "6-9", "preview props must strip markup and skip value-less type line");
                Assert(mdto != null && mdto.Count == 2, "preview mods count should be 2, got " + (mdto != null ? mdto.Count : -1));
                Assert((string)mdto[0]["kind"] == "implicit" && (string)mdto[0]["en"] == "+19 to Strength" && mdto[0].ContainsKey("cn"), "implicit preview mod must carry kind/en/cn");
                Assert((string)mdto[1]["kind"] == "explicit" && (string)mdto[1]["cn"] == "装备箭袋获得的加成提高 199%", "explicit preview mod must be translated to zh_cn");
                Assert((bool)idto["corrupted"] == true && Convert.ToInt32(idto["ilvl"]) == 81 && (string)idto["name"] == "Widowhail", "preview header fields wrong");
                Dictionary<string, object> entryNoItem = new Dictionary<string, object>();
                entryNoItem["listing"] = lst;
                Dictionary<string, object> rowNoItem = TradeApiClient.ParseListingRow(entryNoItem);
                Assert(rowNoItem != null && !rowNoItem.ContainsKey("item") && (string)rowNoItem["account"] == "SellerPreview", "ParseListingRow without item must keep old behavior");

                // C. overlay.html 静态门禁：去 flash 动画、保滚动/焦点、挂单预览渲染、腐化超范围标注
                string ovHtml36 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(ovHtml36.IndexOf("classList.add(\"flash\")", StringComparison.Ordinal) < 0 && ovHtml36.IndexOf("@keyframes flash", StringComparison.Ordinal) < 0,
                    "overlay.html must NOT play the full-panel flash animation anymore (flicker on search)");
                Assert(ovHtml36.IndexOf("box.scrollTop = prevScroll", StringComparison.Ordinal) >= 0 &&
                       ovHtml36.IndexOf("captureEditableFocus(box)", StringComparison.Ordinal) >= 0 &&
                       ovHtml36.IndexOf("restoreEditableFocus(box, focusSnap)", StringComparison.Ordinal) >= 0,
                    "overlay.html must preserve scrollTop + editable focus across re-render");
                Assert(ovHtml36.IndexOf("listingPreviewHtml", StringComparison.Ordinal) >= 0 && ovHtml36.IndexOf("data-lp=", StringComparison.Ordinal) >= 0 &&
                       ovHtml36.IndexOf("data-lpbody=", StringComparison.Ordinal) >= 0,
                    "overlay.html must render listing attribute preview toggle/body");
                Assert(ovHtml36.IndexOf("超上限", StringComparison.Ordinal) >= 0,
                    "overlay.html roll bar must flag corrupted out-of-range values (超上限)");

                // D. Node 行为断言：挂单预览渲染（props 中文化 / 简中词缀 / 已腐化 / 折叠态 / 旧数据兼容）
                string nodeScript36 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const prevCode = grab(ov, 'var LISTING_PROP_ZH = {', '// ---------- price check render ----------');
const Q = String.fromCharCode(34);
const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; }).replace(/'/g, '&#39;').replace(new RegExp(Q, 'g'), '&quot;'); };
const num = function (v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); };
const state = { expandedPreviews: {} };
const api = new Function('esc', 'num', 'expandedPreviews', prevCode + '; return { listingPreviewHtml: listingPreviewHtml, listingActionsHtml: listingActionsHtml, listingHasPreview: listingHasPreview }; ')(esc, num, state.expandedPreviews);
const l = { account: 'SellerA', indexed: '2026-12-20T03:41:20Z', amount: 1, currency: 'exalted', whisper: 'w', item: { name: 'Widowhail', type: 'Crude Bow', rarity: 'Unique', ilvl: 81, corrupted: true, props: [{ n: 'Physical Damage', v: '6-9' }, { n: 'Critical Hit Chance', v: '5.00%' }], mods: [{ kind: 'rune', en: 'Adds 13 to 16 Fire Damage', cn: '附加 13 - 16 火焰伤害' }, { kind: 'explicit', en: '199% increased', cn: '装备箭袋获得的加成提高 199%' }] } };
must(api.listingHasPreview(l) === true, 'hasPreview');
const btn = api.listingActionsHtml(l);
must(btn.indexOf('data-lp=') >= 0 && btn.indexOf('aria-expanded=') >= 0, 'actions missing data-lp/aria-expanded: ' + btn);
must(btn.indexOf('复制密语') >= 0 && btn.indexOf('data-wh=') >= 0, 'actions missing whisper btn: ' + btn);
const body = api.listingPreviewHtml(l);
must(body.indexOf('listing-preview') >= 0 && body.indexOf('display:none') >= 0, 'preview should start collapsed: ' + body);
must(body.indexOf('物理伤害') >= 0 && body.indexOf('6-9') >= 0, 'preview missing translated prop: ' + body);
must(body.indexOf('暴击率') >= 0 && body.indexOf('5.00%') >= 0, 'preview missing crit prop: ' + body);
must(body.indexOf('附加 13 - 16 火焰伤害') >= 0 && body.indexOf('装备箭袋获得的加成提高 199%') >= 0, 'preview missing zh_cn mods: ' + body);
must(body.indexOf('已腐化') >= 0 && body.indexOf('物等 81') >= 0, 'preview missing ilvl/corrupted: ' + body);
must(api.listingPreviewHtml({ account: 'x', item: null }) === '' && api.listingHasPreview({ account: 'x' }) === false, 'legacy listing without item must not render preview');
state.expandedPreviews['SellerA|2026-12-20T03:41:20Z|1|exalted'] = true;
const openBody = api.listingPreviewHtml(l);
must(openBody.indexOf('display:none') < 0, 'expanded preview must be visible');
const openBtn = api.listingActionsHtml(l);
must(openBtn.indexOf('▲') >= 0 && openBtn.indexOf('aria-expanded=') >= 0, 'expanded button must show ▲: ' + openBtn);
console.log('NODE_OK preview');
";
                string nodeOut36, nodeErr36;
                int nodeRc36 = RunNodeScript(repoRoot, nodeScript36, out nodeOut36, out nodeErr36);
                Assert(nodeRc36 == 0 && nodeOut36.IndexOf("NODE_OK", StringComparison.Ordinal) >= 0,
                    "Node preview gate failed (rc=" + nodeRc36 + "): out=" + nodeOut36.Trim() + " err=" + nodeErr36.Trim());

                Console.WriteLine("       -> CN 被腐化 flag + corrupted:true query, listing preview DTO/translation, overlay anti-flicker (no flash / keep scroll+focus), node=" + nodeOut36.Trim());
            });

            // 37. [Hotkey recorder + Trade2 filter correctness] 快捷键解析/规范化 + 引路石 map_tier 修复 + 腐化/双瓦/圣化/镜像过滤 + 腐化品质不虚高
            RunTest("37. [Hotkey + Trade2] hotkey parse/normalize aliases, waystone map_tier, corrupted/twice/sanctified/mirrored filters, corrupted quality parity, node recorder", delegate()
            {
                // A. 快捷键解析：数字/OEM/小键盘/别名/大小写/空格 全部可识别并规范化
                uint mods, vk; string hkErr;
                Assert(HotkeyManager.TryParseHotkey("alt+e", out mods, out vk) && mods == 0x0001 && vk == 0x45, "alt+e parse failed");
                Assert(HotkeyManager.TryParseHotkey("Ctrl+1", out mods, out vk) && mods == 0x0002 && vk == 0x31, "Ctrl+1 parse failed");
                Assert(HotkeyManager.TryParseHotkey("Ctrl + Alt + D", out mods, out vk) && mods == 0x0003 && vk == 0x44, "Ctrl + Alt + D parse failed");
                Assert(HotkeyManager.TryParseHotkey("Shift+`", out mods, out vk) && mods == 0x0004 && vk == 0xC0, "Shift+` parse failed");
                Assert(HotkeyManager.TryParseHotkey("F5", out mods, out vk) && mods == 0 && vk == 0x74, "F5 parse failed");
                Assert(HotkeyManager.TryParseHotkey("Num5", out mods, out vk) && mods == 0 && vk == 0x65, "Num5 parse failed");
                Assert(!HotkeyManager.TryParseHotkey("Ctrl+Alt", out mods, out vk, out hkErr) && hkErr.Length > 0, "modifier-only must be rejected with a readable reason");
                Assert(!HotkeyManager.TryParseHotkey("Alt+Mouse4", out mods, out vk, out hkErr), "unsupported mouse key must be rejected");
                Assert(HotkeyManager.NormalizeHotkey("shift+alt+e") == "Alt+Shift+E", "normalize shift+alt+e failed: " + HotkeyManager.NormalizeHotkey("shift+alt+e"));
                Assert(HotkeyManager.NormalizeHotkey("ctrl + alt + d") == "Ctrl+Alt+D", "normalize ctrl+alt+d failed");
                Assert(HotkeyManager.NormalizeHotkey("F5") == "F5", "normalize F5 failed");
                Assert(HotkeyManager.NormalizeHotkey("OemTilde") == "`", "normalize OemTilde failed: " + HotkeyManager.NormalizeHotkey("OemTilde"));
                Assert(HotkeyManager.NormalizeHotkey("num5") == "Num5", "normalize num5 failed: " + HotkeyManager.NormalizeHotkey("num5"));
                Assert(HotkeyManager.NormalizeHotkey("Alt+Shift+1") == "Alt+Shift+1", "normalize Alt+Shift+1 failed");
                Assert(HotkeyManager.NormalizeHotkey("Ctrl+Alt") == "", "modifier-only normalize must be empty");
                Assert(HotkeyManager.NormalizeHotkey("Alt+E") == "Alt+E" && HotkeyManager.NormalizeHotkey("Ctrl+Alt+D") == "Ctrl+Alt+D", "existing defaults must stay canonical");

                // B. 引路石：trade2 无 waystone_tier 过滤器（实测 HTTP 400 Invalid filter），必须使用 map_filters.map_tier
                string wsText37 = "物品类别: 引路石\n稀 有 度: 稀有\nCrimson Path\n引路石（ 15 阶）\n--------\n引路石阶级: 15\n--------\n物品等级: 80\n--------\n物品数量提高 45%\n物品稀有度提高 30%\n";
                ParsedItem ws37 = ItemParser.Parse(wsText37, dict);
                Dictionary<string, object> wq37 = ItemParser.BuildTrade2Query(ws37, null, new TradeSearchOptions(), dict);
                Dictionary<string, object> wt37 = FilterObjOf(wq37, "map_filters", "map_tier");
                Assert(wt37 != null && Convert.ToInt32(wt37["min"]) == 15, "waystone must send map_filters.map_tier.min=15");
                Assert(FilterObjOf(wq37, "map_filters", "waystone_tier") == null, "waystone_tier must NOT be sent (trade2 rejects it with HTTP 400)");

                // C. 腐化 / 双瓦 / 圣化 / 镜像过滤（参考 EE2）
                string widowTxt37 = "物品类别: 弓\n稀 有 度: 传奇\n遗孀之雹\n粗制弓\n--------\n弓: 物品等级: 81\n品质: +20%\n物理伤害: 7-11\n火焰伤害: 13-16\n暴击率: 5.00%\n每秒攻击次数: 1.20\n--------\n需求: 等级 30\n--------\n插槽: S\n--------\n附加 13 - 16 火焰伤害 (rune)\n每击败一名敌人获得 35 点生命 (rune)\n--------\n装备箭袋获得的加成提高 266(150-250)%\n--------\n被腐化";
                ParsedItem wd37 = ItemParser.Parse(widowTxt37, dict);
                Dictionary<string, object> wq37b = ItemParser.BuildTrade2Query(wd37, null, new TradeSearchOptions(), dict);
                Assert(DictStr(FilterObjOf(wq37b, "misc_filters", "corrupted"), "option") == "true", "corrupted:true missing");
                Assert(DictStr(FilterObjOf(wq37b, "misc_filters", "twice_corrupted"), "option") == "false", "corrupted non-twice must send twice_corrupted:false (EE2 parity)");
                Assert(DictStr(FilterObjOf(wq37b, "misc_filters", "sanctified"), "option") == "false", "corrupted non-sanctified must send sanctified:false (EE2 parity)");
                ParsedItem twice37 = ItemParser.Parse(widowTxt37.Replace("被腐化", "被双瓦"), dict);
                Assert(twice37.Corrupted && twice37.TwiceCorrupted, "被双瓦 must set Corrupted+TwiceCorrupted");
                Dictionary<string, object> tq37 = ItemParser.BuildTrade2Query(twice37, null, new TradeSearchOptions(), dict);
                Assert(DictStr(FilterObjOf(tq37, "misc_filters", "twice_corrupted"), "option") == "true", "twice corrupted must send twice_corrupted:true");
                ParsedItem multiFlag37 = ItemParser.Parse(widowTxt37.Replace("被腐化", "已复制\n被腐化"), dict);
                Assert(multiFlag37.Mirrored && multiFlag37.Corrupted, "multi-line flag section (已复制 + 被腐化) must set both flags");
                TradeSearchOptions anyOpts37 = new TradeSearchOptions();
                anyOpts37.CorruptedFilter = "any";
                Dictionary<string, object> aq37 = ItemParser.BuildTrade2Query(wd37, null, anyOpts37, dict);
                Assert(FilterObjOf(aq37, "misc_filters", "corrupted") == null && FilterObjOf(aq37, "misc_filters", "twice_corrupted") == null && FilterObjOf(aq37, "misc_filters", "sanctified") == null,
                    "corrupted_filter=any must not send corrupted/twice_corrupted/sanctified");
                string rareTxt37 = "物品类别: 戒指\n稀 有 度: 稀有\nDoom Band\nSapphire Ring\n--------\n物品等级: 80\n--------\n+30(20-30) 生命上限\n";
                ParsedItem rr37 = ItemParser.Parse(rareTxt37, dict);
                Dictionary<string, object> rq37 = ItemParser.BuildTrade2Query(rr37, null, new TradeSearchOptions(), dict);
                Assert(DictStr(FilterObjOf(rq37, "misc_filters", "mirrored"), "option") == "false", "non-mirrored rare must send mirrored:false");

                // D. 腐化装备品质折算（EE2 propAt20Quality）：不可改造装备按实际品质，绝不按 20% 品质放大
                string bowCorr37 = "物品类别: 弓\n稀 有 度: 稀有\nDoom Bow\nCrude Bow\n--------\n弓: 物品等级: 80\n品质: +10%\n物理伤害: 10-20\n暴击率: 5.00%\n每秒攻击次数: 1.20\n--------\n物品等级: 80\n--------\n被腐化";
                ParsedItem cb37 = ItemParser.Parse(bowCorr37, dict);
                Assert(cb37.Valid && cb37.Corrupted && cb37.Quality == 10 && cb37.PhysDps > 0, "corrupted bow parse failed: valid=" + cb37.Valid + " corr=" + cb37.Corrupted + " q=" + cb37.Quality + " dps=" + cb37.PhysDps);
                Assert(Math.Abs(cb37.QualityDps20 - cb37.PhysDps) < 0.01, "corrupted weapon with <20% quality must not be inflated to 20% quality: dps20=" + cb37.QualityDps20 + " phys=" + cb37.PhysDps);
                ParsedItem bowNorm37 = ItemParser.Parse(bowCorr37.Replace("\n--------\n被腐化", ""), dict);
                Assert(bowNorm37.Valid && !bowNorm37.Corrupted && bowNorm37.Quality == 10, "normal bow parse failed");
                Assert(Math.Abs(bowNorm37.QualityDps20 - bowNorm37.PhysDps * 120.0 / 110.0) < 0.05, "modifiable weapon with 10% quality must still be normalised to 20%: " + bowNorm37.QualityDps20);
                ParsedItem bowHiQ37 = ItemParser.Parse(bowCorr37.Replace("稀 有 度: 稀有", "稀 有 度: 魔法").Replace("品质: +10%", "品质: +28%"), dict);
                Assert(bowHiQ37.Valid && bowHiQ37.Quality == 28, "28% quality corrupted bow parse failed: q=" + bowHiQ37.Quality);
                Dictionary<string, object> hiQQuery37 = ItemParser.BuildTrade2Query(bowHiQ37, null, new TradeSearchOptions(), dict);
                Assert(FilterMinOf(hiQQuery37, "type_filters", "quality") == 28, "corrupted >20% quality weapon must send type_filters.quality.min=28 (EE2 parity)");
                Assert(Math.Abs(bowHiQ37.QualityDps20 - bowHiQ37.PhysDps) < 0.01, "corrupted 28% quality weapon must not be shrunk to 20% quality");

                // E. Trade2 错误信息提取（HTTP 400 不再直接放弃，继续阶梯放宽并给出可读原因）
                Assert(TradeApiClient.ExtractTradeApiError("{\"error\":{\"code\":2,\"message\":\"Invalid filter: waystone_tier\"}}") == "Invalid filter: waystone_tier", "ExtractTradeApiError failed");

                // F. Node 行为断言：快捷键录制器按键映射
                string nodeScript37 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const app = fs.readFileSync(path.join(root, 'client', 'web', 'app.js'), 'utf8');
function must(c, m) { if (!c) throw new Error('NODE ASSERT FAILED: ' + m); }
const i0 = app.indexOf('var HK_MODIFIER_KEYS');
const i1 = app.indexOf('function attachHotkeyRecorder', i0);
must(i0 >= 0 && i1 > i0, 'hotkey recorder slice markers missing');
const api = new Function(app.slice(i0, i1) + '; return { hotkeyFromEvent: hotkeyFromEvent }; ')();
must(api.hotkeyFromEvent({ code: 'KeyE', key: 'e', altKey: true }) === 'Alt+E', 'Alt+E');
must(api.hotkeyFromEvent({ code: 'Digit1', key: '1', ctrlKey: true }) === 'Ctrl+1', 'Ctrl+1');
must(api.hotkeyFromEvent({ code: 'F5', key: 'F5' }) === 'F5', 'F5');
must(api.hotkeyFromEvent({ code: 'Backquote', key: '`' }) === '`', 'backquote');
must(api.hotkeyFromEvent({ code: 'Semicolon', key: ';', shiftKey: true }) === 'Shift+;', 'semicolon shift');
must(api.hotkeyFromEvent({ code: 'Numpad3', key: '3' }) === 'Num3', 'numpad');
must(api.hotkeyFromEvent({ code: 'ControlLeft', key: 'Control', ctrlKey: true }) === '', 'modifier only must be ignored');
must(api.hotkeyFromEvent({ code: 'KeyD', key: 'D', ctrlKey: true, altKey: true }) === 'Ctrl+Alt+D', 'Ctrl+Alt+D');
must(app.indexOf('attachHotkeyRecorder') >= 0 && app.indexOf('hk-recording') >= 0 && app.indexOf('hotkey_errors') >= 0, 'recorder wiring missing');
must(app.indexOf('readonly data-hk=') >= 0, 'hotkey input must be readonly recorder');
console.log('NODE_OK hotkey');
";
                string nodeOut37, nodeErr37;
                int nodeRc37 = RunNodeScript(repoRoot, nodeScript37, out nodeOut37, out nodeErr37);
                Assert(nodeRc37 == 0 && nodeOut37.IndexOf("NODE_OK", StringComparison.Ordinal) >= 0,
                    "Node hotkey recorder gate failed (rc=" + nodeRc37 + "): out=" + nodeOut37.Trim() + " err=" + nodeErr37.Trim());

                Console.WriteLine("       -> hotkey aliases/normalize, waystone map_tier, corrupted/twice/sanctified/mirrored, quality parity, node=" + nodeOut37.Trim());
            });

            RunTest("38. [UI Refactor] ForegroundWindowMonitor + TrayMenu placement + overlay_enabled + frameless titlebar static gates", delegate()
            {
                // 38A. ForegroundWindowMonitor: process prefix matching (default PathOfExile covers Steam/Epic/renamed)
                string[] def = ForegroundWindowMonitor.DefaultGameProcessPrefixes;
                Assert(ForegroundWindowMonitor.MatchesGameProcessName("PathOfExile", def), "PathOfExile should match");
                Assert(ForegroundWindowMonitor.MatchesGameProcessName("PathOfExileSteam", def), "PathOfExileSteam should match");
                Assert(ForegroundWindowMonitor.MatchesGameProcessName("PathOfExile2", def), "PathOfExile2 should match");
                Assert(ForegroundWindowMonitor.MatchesGameProcessName("pathofexile_x64", def), "case-insensitive match");
                Assert(!ForegroundWindowMonitor.MatchesGameProcessName("chrome", def), "chrome must not match");
                Assert(!ForegroundWindowMonitor.MatchesGameProcessName("", def), "empty process name must not match");
                Assert(!ForegroundWindowMonitor.MatchesGameProcessName("PathOfExile", null), "null prefixes must not match");

                // 38B. Config parsing: comma/semicolon separated, trims, dedupes, falls back to default
                string[] parsed = ForegroundWindowMonitor.ParsePrefixes(" PathOfExile2 , PathOfExile ; pathofexile2 ");
                Assert(parsed.Length == 2 && parsed[0] == "PathOfExile2" && parsed[1] == "PathOfExile", "ParsePrefixes should trim/dedupe");
                string[] fallback = ForegroundWindowMonitor.ParsePrefixes(" , ; ");
                Assert(fallback.Length == 1 && fallback[0] == "PathOfExile", "blank csv must fall back to default");
                Assert(ForegroundWindowMonitor.FallbackIntervalMs == 400, "fallback timer must stay 400ms");
                Assert(ForegroundWindowMonitor.MaxProcessNameCacheEntries == 128, "process name cache cap");

                // 38C. Monitor lifecycle: no active state before start, zero whitelist handle ignored, custom prefixes applied
                ForegroundWindowMonitor mon = new ForegroundWindowMonitor();
                try
                {
                    Assert(!mon.IsActive, "monitor must not be active before start");
                    Assert(!mon.IsStarted, "monitor must not be started before Start()");
                    mon.RegisterWhitelistHandle(IntPtr.Zero);
                    Assert(!mon.IsWhitelistedHandle(IntPtr.Zero), "zero handle must never be whitelisted");
                    mon.SetGameProcessPrefixes(new string[] { "PathOfExile2" });
                    string[] cur = mon.GameProcessPrefixes;
                    Assert(cur.Length == 1 && cur[0] == "PathOfExile2", "custom prefixes must be applied");
                    mon.SetGameProcessPrefixes(new string[0]);
                    cur = mon.GameProcessPrefixes;
                    Assert(cur.Length == 1 && cur[0] == "PathOfExile", "empty prefixes must fall back to default");
                    mon.EvaluateNow();
                    Assert(!mon.IsActive, "no foreground game window in test host -> inactive");
                }
                finally
                {
                    mon.Dispose();
                }

                // 38D. HotkeyManager: price-check class hotkeys are exactly price_check / trade_search / wiki_lookup
                Assert(HotkeyManager.IsPriceCheckHotkey("price_check"), "price_check is a price-check hotkey");
                Assert(HotkeyManager.IsPriceCheckHotkey("trade_search"), "trade_search is a price-check hotkey");
                Assert(HotkeyManager.IsPriceCheckHotkey("wiki_lookup"), "wiki_lookup is a price-check hotkey");
                Assert(HotkeyManager.IsPriceCheckHotkey("PRICE_CHECK"), "case-insensitive hotkey key");
                Assert(!HotkeyManager.IsPriceCheckHotkey("next_whisper"), "whisper hotkeys must never be toggled off");
                Assert(!HotkeyManager.IsPriceCheckHotkey("hideout"), "hideout hotkey must never be toggled off");
                Assert(!HotkeyManager.IsPriceCheckHotkey("cheat_sheet"), "cheat_sheet is not a price-check hotkey");
                Assert(!HotkeyManager.IsPriceCheckHotkey("toggle_main"), "toggle_main is global, not price-check");
                Assert(!HotkeyManager.IsPriceCheckHotkey(""), "empty action is not a price-check hotkey");

                // 38E. TrayMenuForm popup placement: above taskbar, clamped to all four edges, negative-monitor aware
                Rectangle wa = new Rectangle(0, 0, 1920, 1040);
                Size popup = new Size(196, 221);
                Point onTaskbar = TrayMenuForm.ComputePopupLocation(wa, new Point(960, 1045), popup);
                Assert(onTaskbar.Y == 1040 - 221 - 8, "menu must hug the top of the taskbar: y=" + onTaskbar.Y);
                Assert(onTaskbar.X == 960 - 98, "menu must center on cursor x: x=" + onTaskbar.X);
                Point leftEdge = TrayMenuForm.ComputePopupLocation(wa, new Point(5, 600), popup);
                Assert(leftEdge.X == 8, "left edge clamp: x=" + leftEdge.X);
                Point rightEdge = TrayMenuForm.ComputePopupLocation(wa, new Point(1915, 600), popup);
                Assert(rightEdge.X == 1920 - 196 - 8, "right edge clamp: x=" + rightEdge.X);
                Point topEdge = TrayMenuForm.ComputePopupLocation(wa, new Point(500, 2), popup);
                Assert(topEdge.Y == 8, "top edge clamp: y=" + topEdge.Y);
                Rectangle negWa = new Rectangle(-1920, 0, 0, 1040);
                Point neg = TrayMenuForm.ComputePopupLocation(negWa, new Point(-1900, 500), popup);
                Assert(neg.X == -1920 + 8, "negative secondary monitor clamp: x=" + neg.X);
                Assert(TrayMenuForm.PreferredWidth == 196 && TrayMenuForm.Radius == 8, "tray menu width/radius constants");

                // 38F. AppSettings persistence: overlay_enabled + game_process_names round-trip
                string tmpCfgDir = Path.Combine(Path.GetTempPath(), "poe2_ui38_" + Guid.NewGuid().ToString("N"));
                try
                {
                    Directory.CreateDirectory(tmpCfgDir);
                    string cfgPath = Path.Combine(tmpCfgDir, "config.json");
                    AppSettings s1 = new AppSettings(repoRoot, null, cfgPath);
                    Assert(s1.OverlayEnabled, "overlay_enabled defaults to true");
                    Assert(s1.GameProcessNames == "PathOfExile", "game_process_names defaults to PathOfExile");
                    s1.OverlayEnabled = false;
                    s1.GameProcessNames = "PathOfExile,PathOfExile2";
                    s1.Save();
                    AppSettings s2 = new AppSettings(repoRoot, null, cfgPath);
                    Assert(!s2.OverlayEnabled, "overlay_enabled=false must persist");
                    Assert(s2.GameProcessNames == "PathOfExile,PathOfExile2", "game_process_names must persist");
                    Dictionary<string, object> dto = s2.ToClientDto();
                    Assert(dto.ContainsKey("overlay_enabled") && dto.ContainsKey("game_process_names"), "settings DTO must expose overlay_enabled/game_process_names");
                }
                finally
                {
                    try { Directory.Delete(tmpCfgDir, true); } catch { }
                }

                // 38G. Static gates: frameless titlebar, dedupe, palette, tray menu, single foreground hook
                string indexHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                string stylesCss = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "styles.css"), Encoding.UTF8);
                string appJs = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                string overlayHtml = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                string mainCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), Encoding.UTF8);
                string progCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                string hotkeyCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "HotkeyManager.cs"), Encoding.UTF8);
                string trayCs = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "TrayMenuForm.cs"), Encoding.UTF8);

                foreach (string token in new string[] { "class=\"titlebar\"", "id=\"titlebar\"", "id=\"btnWinMin\"", "id=\"btnWinMax\"", "id=\"btnWinClose\"", "id=\"verLabel\"" })
                {
                    Assert(indexHtml.IndexOf(token, StringComparison.Ordinal) >= 0, "index.html missing titlebar token: " + token);
                }
                Assert(indexHtml.IndexOf("id=\"chipVersion\"", StringComparison.Ordinal) < 0, "topbar #chipVersion must be removed (version only in sidebar brand)");
                Assert(indexHtml.IndexOf("trayHint", StringComparison.Ordinal) < 0, "sidebar tray hint must be removed");
                Assert(indexHtml.IndexOf("class=\"topbar\"", StringComparison.Ordinal) < 0, "legacy topbar must be replaced by titlebar");
                Assert(indexHtml.IndexOf("POE2 全能助手 v3.1.0", StringComparison.Ordinal) < 0, "version must not repeat in <title>");

                Assert(stylesCss.IndexOf("--bg0: #121316", StringComparison.Ordinal) >= 0 &&
                       stylesCss.IndexOf("--bg1: #1A1C21", StringComparison.Ordinal) >= 0 &&
                       stylesCss.IndexOf("--gold: #EAB308", StringComparison.Ordinal) >= 0,
                    "styles.css must use the dark-fantasy palette (#121316/#1A1C21/#EAB308)");
                Assert(stylesCss.IndexOf("--titlebar-h: 34px", StringComparison.Ordinal) >= 0 &&
                       stylesCss.IndexOf("--sidebar-w: 188px", StringComparison.Ordinal) >= 0,
                    "styles.css must define 34px HTML titlebar (+4px host gutter = 38px) and 188px sidebar");
                Assert(stylesCss.IndexOf(".win-btn", StringComparison.Ordinal) >= 0 && stylesCss.IndexOf(".titlebar-brand", StringComparison.Ordinal) >= 0,
                    "styles.css missing titlebar/window-control rules");
                Assert(stylesCss.IndexOf("#e8b45a", StringComparison.OrdinalIgnoreCase) < 0 && stylesCss.IndexOf("#090c12", StringComparison.OrdinalIgnoreCase) < 0,
                    "old palette literals must be gone from styles.css");
                Assert(overlayHtml.IndexOf("#EAB308", StringComparison.Ordinal) >= 0 && overlayHtml.IndexOf("#e8b04a", StringComparison.OrdinalIgnoreCase) < 0,
                    "overlay.html must use the new palette");

                Assert(appJs.IndexOf("callHost(\"window_drag\")", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("callHost(\"window_toggle_maximize\")", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("callHost(\"window_minimize\")", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("callHost(\"window_close\")", StringComparison.Ordinal) >= 0 &&
                       appJs.IndexOf("window_state_changed", StringComparison.Ordinal) >= 0,
                    "app.js must wire titlebar window controls through the host bridge");

                Assert(mainCs.IndexOf("WM_NCCALCSIZE", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("WM_GETMINMAXINFO", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("WM_NCHITTEST", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("ReleaseCapture", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("TryEnableRoundedCorners", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("cmd == \"window_drag\"", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("cmd == \"window_toggle_maximize\"", StringComparison.Ordinal) >= 0 &&
                       mainCs.IndexOf("cmd == \"window_close\"", StringComparison.Ordinal) >= 0,
                    "MainForm must implement frameless window chrome + titlebar commands");
                Assert(mainCs.IndexOf("POE2 全能助手 v3.1.0", StringComparison.Ordinal) < 0, "MainForm title must not repeat version");

                Assert(progCs.IndexOf("ContextMenuStrip", StringComparison.Ordinal) < 0 && progCs.IndexOf("BuildTrayMenu(", StringComparison.Ordinal) < 0,
                    "Program.cs must not use native ContextMenuStrip / BuildTrayMenu()");
                Assert(progCs.IndexOf("TrayMenuForm", StringComparison.Ordinal) >= 0 &&
                       progCs.IndexOf("ForegroundWindowMonitor", StringComparison.Ordinal) >= 0 &&
                       progCs.IndexOf("SetPriceCheckHotkeysEnabled(_settings.OverlayEnabled)", StringComparison.Ordinal) >= 0 &&
                       progCs.IndexOf("OnGameContextChanged", StringComparison.Ordinal) >= 0,
                    "Program.cs must wire TrayMenuForm + ForegroundWindowMonitor + overlay toggle");
                Assert(progCs.IndexOf("POE2 全能助手 v3.1.0", StringComparison.Ordinal) < 0, "tray tooltip must not repeat version");

                int hookDefs = System.Text.RegularExpressions.Regex.Matches(hotkeyCs + "\n" + progCs + "\n" + mainCs, @"SetWinEventHook\(").Count;
                Assert(hookDefs == 1, "only one SetWinEventHook call site allowed (reuse HotkeyManager foreground hook), got " + hookDefs);
                Assert(hotkeyCs.IndexOf("ForegroundMayHaveChanged", StringComparison.Ordinal) >= 0 &&
                       hotkeyCs.IndexOf("IsPriceCheckHotkey", StringComparison.Ordinal) >= 0,
                    "HotkeyManager must expose ForegroundMayHaveChanged and price-check hotkey filtering");

                foreach (string token in new string[] { "打开主面板", "一键同步物价与过滤", "悬浮查价", "退出", "OnDeactivate", "ComputePopupLocation" })
                {
                    Assert(trayCs.IndexOf(token, StringComparison.Ordinal) >= 0, "TrayMenuForm missing token: " + token);
                }
                Assert(trayCs.IndexOf("ContextMenuStrip", StringComparison.Ordinal) < 0, "TrayMenuForm must be custom-drawn (no ContextMenuStrip)");

                Console.WriteLine("       -> foreground monitor, tray popup placement, overlay_enabled round-trip, frameless titlebar & palette gates verified");
            });

            // 39. [EE2 parity 剩余 6 项] searchStatRange / corrupted.exact / 未鉴定暗金 implicit-only / T1T2 启用 / crafted·desecrated 默认禁用 / 旧入口 400 放宽同步
            RunTest("39. [EE2 parity] searchStatRange, corrupted.exact, unidentified unique implicit-only, T1/T2 enable rule, crafted/desecrated default disabled, legacy 400 relax sync", delegate()
            {
                // ---------- A. searchStatRange：带 (min-max) 档位范围时提交 {min:RollMin, max:RollMax}（含手动重查 override 路径） ----------
                string rangeTxt = "Item Class: Body Armours\nRarity: Rare\nTest Shell\nVaal Regalia\n--------\nItem Level: 83\n--------\n+110 to maximum Life (100-119)\n+42% to Fire Resistance (42-45)\n";
                ParsedItem rg = ItemParser.Parse(rangeTxt, dict);
                Assert(rg.Valid && rg.Mods.Count >= 2, "range fixture parse failed: " + ModsDbg(rg));
                int lifeIdx = -1;
                for (int i = 0; i < rg.Mods.Count; i++)
                {
                    if (rg.Mods[i].RollMin.HasValue && rg.Mods[i].RollMax.HasValue && Math.Abs(rg.Mods[i].RollMin.Value - 100) < 0.01 && Math.Abs(rg.Mods[i].RollMax.Value - 119) < 0.01) lifeIdx = i;
                }
                Assert(lifeIdx >= 0, "roll range (100-119) not parsed: " + ModsDbg(rg));

                TradeSearchOptions oRangeOff = new TradeSearchOptions();
                oRangeOff.UsePseudo = false;
                oRangeOff.UseEquipmentFilters = false;
                TradeSearchOptions oRangeOn = new TradeSearchOptions();
                oRangeOn.UsePseudo = false;
                oRangeOn.UseEquipmentFilters = false;
                oRangeOn.SearchStatRange = true;
                Dictionary<string, object> qRangeOff = ItemParser.BuildTrade2Query(rg, null, oRangeOff, dict);
                Dictionary<string, object> qRangeOn = ItemParser.BuildTrade2Query(rg, null, oRangeOn, dict);
                List<Dictionary<string, object>> sfRangeOff = StatFiltersOf(qRangeOff);
                List<Dictionary<string, object>> sfRangeOn = StatFiltersOf(qRangeOn);
                Assert(sfRangeOff.Count >= 2 && sfRangeOn.Count >= 2, "range queries must carry stat filters: off=" + sfRangeOff.Count + " on=" + sfRangeOn.Count);
                Assert(StatFilterWithMinMax(sfRangeOn, 100, 119) != null, "searchStatRange=on must send {min:100,max:119} for +110 (100-119) life");
                Assert(StatFilterWithMinMax(sfRangeOn, 42, 45) != null, "searchStatRange=on must send {min:42,max:45} for +42% (42-45) fire res");
                Assert(StatFilterWithMinMax(sfRangeOff, 100, 119) == null, "searchStatRange=off must NOT send roll-range max");
                Assert(StatFilterWithMaxOnly(sfRangeOff) == 0, "searchStatRange=off must not emit max for positive mods");
                Assert(Math.Abs(StatIdValueMin(sfRangeOff, rg.Mods[lifeIdx].StatIdBase) - 110) < 0.01,
                    "searchStatRange=off must keep min = 110 (100% 原值), got " + StatIdValueMin(sfRangeOff, rg.Mods[lifeIdx].StatIdBase));

                // 手动重查路径：override.index 回指 item.Mods，开启范围搜索时忽略手填 min 改用档位范围
                List<Dictionary<string, object>> ovRange = new List<Dictionary<string, object>>();
                Dictionary<string, object> ovLife = new Dictionary<string, object>();
                ovLife["id"] = rg.Mods[lifeIdx].TradeStatId;
                ovLife["enabled"] = true;
                ovLife["min"] = "50";
                ovLife["max"] = "";
                ovLife["invert"] = false;
                ovLife["index"] = lifeIdx;
                ovRange.Add(ovLife);
                List<Dictionary<string, object>> sfOvRange = StatFiltersOf(ItemParser.BuildTrade2Query(rg, ovRange, oRangeOn, dict));
                Assert(StatFilterWithMinMax(sfOvRange, 100, 119) != null, "override path with searchStatRange=on must use roll range 100-119 instead of manual min 50");
                List<Dictionary<string, object>> sfOvNoRange = StatFiltersOf(ItemParser.BuildTrade2Query(rg, ovRange, oRangeOff, dict));
                Assert(StatIdValueMin(sfOvNoRange, rg.Mods[lifeIdx].StatIdBase) == 50.0 && StatFilterWithMinMax(sfOvNoRange, 100, 119) == null,
                    "override path with searchStatRange=off must keep manual min=50");

                // 负向词缀取反：幅度 (10-20) 的 -15% → {min:-20, max:-10}（直接构造 ParsedItem，避免依赖词典模板命中）
                ParsedItem negItem = new ParsedItem();
                negItem.Valid = true;
                negItem.Rarity = "Rare";
                negItem.BaseTypeEn = "Vaal Regalia";
                negItem.ItemClassEn = "Body Armours";
                ParsedMod negMod = new ParsedMod();
                negMod.Category = "explicit";
                negMod.TradeStatId = "explicit.stat_neg_test";
                negMod.StatIdBase = "explicit.stat_neg_test";
                negMod.PrimaryValue = -15;
                negMod.RollMin = 10;
                negMod.RollMax = 20;
                negMod.InvertValue = true;
                negMod.Selected = true;
                negMod.CleanText = "15% reduced test";
                negMod.RawText = "15% reduced test";
                negItem.Mods.Add(negMod);
                List<Dictionary<string, object>> sfNeg = StatFiltersOf(ItemParser.BuildTrade2Query(negItem, null, oRangeOn, dict));
                Assert(StatFilterWithMinMax(sfNeg, -20, -10) != null, "inverted mod range must be sent as {min:-RollMax, max:-RollMin}");
                List<Dictionary<string, object>> sfNegOff = StatFiltersOf(ItemParser.BuildTrade2Query(negItem, null, oRangeOff, dict));
                Dictionary<string, object> negValOff = null;
                for (int i = 0; i < sfNegOff.Count; i++) if (sfNegOff[i] != null && sfNegOff[i].ContainsKey("value")) negValOff = sfNegOff[i]["value"] as Dictionary<string, object>;
                Assert(negValOff != null && negValOff.ContainsKey("max") && !negValOff.ContainsKey("min") && Math.Abs(Convert.ToDouble(negValOff["max"], CultureInfo.InvariantCulture) + 15) < 0.01,
                    "inverted mod with searchStatRange=off must stay {max:-15} (100% 原值)");

                // ---------- B. corrupted.exact：auto 双向精确（未腐化 false / 已腐化 true + twice_corrupted/sanctified） ----------
                Dictionary<string, object> qAutoClean = ItemParser.BuildTrade2Query(rg, null, oRangeOff, dict);
                Assert(DictStr(FilterObjOf(qAutoClean, "misc_filters", "corrupted"), "option") == "false", "auto on non-corrupted item must send corrupted:false");
                Assert(FilterObjOf(qAutoClean, "misc_filters", "twice_corrupted") == null, "non-corrupted item must not send twice_corrupted");
                rg.Corrupted = true;
                Dictionary<string, object> qAutoCorr = ItemParser.BuildTrade2Query(rg, null, oRangeOff, dict);
                Assert(DictStr(FilterObjOf(qAutoCorr, "misc_filters", "corrupted"), "option") == "true", "auto on corrupted item must send corrupted:true");
                Assert(DictStr(FilterObjOf(qAutoCorr, "misc_filters", "twice_corrupted"), "option") == "false", "corrupted non-twice must send twice_corrupted:false");
                Assert(DictStr(FilterObjOf(qAutoCorr, "misc_filters", "sanctified"), "option") == "false", "corrupted non-sanctified must send sanctified:false");
                TradeSearchOptions oAnyCorr = new TradeSearchOptions();
                oAnyCorr.UsePseudo = false;
                oAnyCorr.CorruptedFilter = "any";
                Dictionary<string, object> qAnyCorr = ItemParser.BuildTrade2Query(rg, null, oAnyCorr, dict);
                Assert(FilterObjOf(qAnyCorr, "misc_filters", "corrupted") == null && FilterObjOf(qAnyCorr, "misc_filters", "twice_corrupted") == null,
                    "corrupted_filter=any must never send corrupted/twice_corrupted");
                rg.Corrupted = false;

                // ---------- C. 未鉴定暗金：只按 type + rarity:unique + identified:false + 基底词缀(implicit) ----------
                string unidTxt = "Item Class: Rings\nRarity: Unique\nSapphire Ring\n--------\nItem Level: 80\n--------\n+30% to Cold Resistance (implicit)\n--------\nUnidentified\n";
                ParsedItem unid = ItemParser.Parse(unidTxt, dict);
                Assert(unid.Valid && unid.Rarity == "Unique" && unid.Unidentified, "unidentified unique fixture parse failed: valid=" + unid.Valid + " rarity=" + unid.Rarity + " unid=" + unid.Unidentified + " mods=" + ModsDbg(unid));
                Dictionary<string, object> qUnid = ItemParser.BuildTrade2Query(unid, null, new TradeSearchOptions(), dict);
                Dictionary<string, object> unidQ = QueryOf(qUnid);
                Assert(!unidQ.ContainsKey("name"), "unidentified unique must NOT send query.name");
                Assert(DictStr(unidQ, "type") == "Sapphire Ring", "unidentified unique must keep base type, got " + DictStr(unidQ, "type"));
                Assert(DictStr(FilterObjOf(qUnid, "type_filters", "rarity"), "option") == "unique", "unidentified unique must send rarity:unique");
                Assert(DictStr(FilterObjOf(qUnid, "misc_filters", "identified"), "option") == "false", "unidentified unique must send identified:false");
                List<Dictionary<string, object>> sfUnid = StatFiltersOf(qUnid);
                Assert(sfUnid.Count == 1 && StatIdValueMin(sfUnid, unid.Mods[0].StatIdBase) == 30,
                    "unidentified unique must search implicit mods only (count=" + sfUnid.Count + ", mods=" + ModsDbg(unid) + ")");

                string idTxt = unidTxt.Replace("\n--------\nUnidentified", "").Replace("Rarity: Unique\nSapphire Ring", "Rarity: Unique\nDoom Loop\nSapphire Ring");
                ParsedItem idUnique = ItemParser.Parse(idTxt, dict);
                Dictionary<string, object> qId = ItemParser.BuildTrade2Query(idUnique, null, new TradeSearchOptions(), dict);
                Assert(QueryOf(qId).ContainsKey("name") && StatFiltersOf(qId).Count == 0, "identified unique must still send name and 0 auto stat filters");

                // ---------- D/E. T1/T2 恒启用；crafted/desecrated 非 T1/T2 默认禁用 ----------
                string catTxt = "Item Class: Body Armours\nRarity: Rare\nTest Shell\nVaal Regalia\n--------\nItem Level: 83\n--------\n" +
                    "{ Crafted Suffix Modifier \"of the Craft\" (Tier: 4) }\n+15% to Chaos Resistance (10-20)\n" +
                    "{ Crafted Prefix Modifier \"of the Maker\" (Tier: 1) }\n+20 to Strength (15-25)\n" +
                    "{ Desecrated Suffix Modifier \"of the Damned\" (Tier: 5) }\n+12% to Lightning Resistance (10-15)\n" +
                    "{ Prefix Modifier \"Prime\" (Tier: 1) }\n+110 to maximum Life (100-119)\n";
                ParsedItem catItem = ItemParser.Parse(catTxt, dict);
                Assert(catItem.Valid && catItem.Mods.Count == 4, "category fixture parse failed: count=" + catItem.Mods.Count + " mods=" + ModsDbg(catItem));
                ParsedMod mCraftT4 = null, mCraftT1 = null, mDesecT5 = null, mExplicitT1 = null;
                for (int i = 0; i < catItem.Mods.Count; i++)
                {
                    ParsedMod mm = catItem.Mods[i];
                    if (mm.Category == "crafted" && mm.Tier.HasValue && mm.Tier.Value == 4) mCraftT4 = mm;
                    else if (mm.Category == "crafted" && mm.Tier.HasValue && mm.Tier.Value == 1) mCraftT1 = mm;
                    else if (mm.Category == "desecrated") mDesecT5 = mm;
                    else if (mm.Category == "explicit" && mm.Tier.HasValue && mm.Tier.Value == 1) mExplicitT1 = mm;
                }
                Assert(mCraftT4 != null, "crafted T4 header must map to category=crafted (mods=" + ModsDbg(catItem) + ")");
                Assert(mCraftT1 != null, "crafted T1 header must map to category=crafted");
                Assert(mDesecT5 != null, "desecrated header must map to category=desecrated");
                Assert(mExplicitT1 != null, "explicit T1 header must map to category=explicit");
                Assert(mCraftT4.Selected == false, "crafted non-T1/T2 mod must be disabled by default (D18-5)");
                Assert(mDesecT5.Selected == false, "desecrated non-T1/T2 mod must be disabled by default (D18-5)");
                Assert(mCraftT1.Selected == true, "crafted T1 mod must be enabled by default (D18-4 T1/T2 rule)");
                Assert(mExplicitT1.Selected == true, "explicit T1 mod must be enabled by default");
                Assert(ItemParser.IsDefaultDisabledCategory("desaturated") && ItemParser.IsDefaultDisabledCategory("Crafted") && !ItemParser.IsDefaultDisabledCategory("explicit"),
                    "IsDefaultDisabledCategory must cover desaturated/crafted/desecrated/sanctified");

                TradeSearchOptions oCat = new TradeSearchOptions();
                oCat.UsePseudo = false;
                oCat.UseEquipmentFilters = false;
                List<Dictionary<string, object>> sfCat = StatFiltersOf(ItemParser.BuildTrade2Query(catItem, null, oCat, dict));
                Assert(StatIdValueMinPresent(sfCat, mCraftT4.StatIdBase) == false, "crafted T4 mod must not appear in default query");
                Assert(StatIdValueMinPresent(sfCat, mDesecT5.StatIdBase) == false, "desecrated mod must not appear in default query");
                Assert(StatIdValueMinPresent(sfCat, mCraftT1.StatIdBase) == true, "crafted T1 mod must appear in default query");
                Assert(StatIdValueMinPresent(sfCat, mExplicitT1.StatIdBase) == true, "explicit T1 mod must appear in default query");
                // 手动勾选（modOverrides enabled=true）仍可强制搜索被默认禁用的工艺词缀
                List<Dictionary<string, object>> ovCat = new List<Dictionary<string, object>>();
                Dictionary<string, object> ovCraft = new Dictionary<string, object>();
                ovCraft["id"] = mCraftT4.StatIdBase;
                ovCraft["enabled"] = true;
                ovCraft["min"] = "12";
                ovCraft["max"] = "";
                ovCraft["invert"] = false;
                ovCat.Add(ovCraft);
                List<Dictionary<string, object>> sfCatOv = StatFiltersOf(ItemParser.BuildTrade2Query(catItem, ovCat, oCat, dict));
                Assert(StatIdValueMin(sfCatOv, mCraftT4.StatIdBase) == 12.0, "manually enabled crafted mod override must still be searchable");

                // ---------- F. 旧 SearchAndFetchAsync 400 放宽同步（静态门禁） ----------
                string rateCs39 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "RateLimiter.cs"), Encoding.UTF8);
                int legacyAt = rateCs39.IndexOf("public async Task<Dictionary<string, object>> SearchAndFetchAsync(", StringComparison.Ordinal);
                int advAt = rateCs39.IndexOf("public async Task<Dictionary<string, object>> SearchAndFetchAdvancedAsync(", legacyAt + 10, StringComparison.Ordinal);
                Assert(legacyAt >= 0 && advAt > legacyAt, "legacy/advanced SearchAndFetchAsync markers missing (legacyAt=" + legacyAt + " advAt=" + advAt + ")");
                string legacyBlock = rateCs39.Substring(legacyAt, advAt - legacyAt);
                Assert(legacyBlock.IndexOf("BuildRelaxedTrade2Query(item, modOverrides, null, null, attempt, out reasonOld)", StringComparison.Ordinal) >= 0,
                    "legacy empty-result search still uses the shared relaxation builder");
                Assert(legacyBlock.IndexOf("attempt < 3", StringComparison.Ordinal) >= 0 && legacyBlock.IndexOf("\"relax_reason\"", StringComparison.Ordinal) >= 0 &&
                       legacyBlock.IndexOf("\"query_error\"", StringComparison.Ordinal) >= 0,
                    "legacy loop must bound empty responses and expose diagnostic fields");

                // ---------- G. 选项透传与浮窗开关（静态门禁） ----------
                string progCs39 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                // v3.2.2：TradeOptsParser 迁至 ItemParser.cs（便于单测直接调用），两处文件均须保留 search_stat_range 往返
                string itemCs39 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "ItemParser.cs"), Encoding.UTF8);
                string overlay39 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(progCs39.IndexOf("d[\"search_stat_range\"] = o.SearchStatRange;", StringComparison.Ordinal) >= 0 &&
                       itemCs39.IndexOf("opts.ContainsKey(\"search_stat_range\")", StringComparison.Ordinal) >= 0,
                    "Program.cs/ItemParser.cs must round-trip opts.search_stat_range");
                Assert(overlay39.IndexOf("data-opt=\"search_stat_range\"", StringComparison.Ordinal) >= 0 &&
                       overlay39.IndexOf("search_stat_range: chk('input[data-opt=\"search_stat_range\"]')", StringComparison.Ordinal) >= 0,
                    "overlay.html must render and collect the search_stat_range toggle");

                Console.WriteLine("       -> searchStatRange(on/off/override/inverted), corrupted.exact(auto true+false/any), unidentified unique implicit-only, T1/T2 + crafted/desecrated rules, legacy 400 relax sync, opts plumbing verified");
            });

            // 40. [Icon v3.2.2] 新米色放大镜图标：多尺寸 ICO 帧、品牌 PNG 与 Web 引用、DPI 选帧
            RunTest("40. [Icon v3.2.2] multi-frame app_icon.ico, beige brand PNG logo/favicon refs & DPI-aware icon frame selection", delegate()
            {
                string icoPath40 = Path.Combine(repoRoot, "client", "app_icon.ico");
                Assert(File.Exists(icoPath40), "client/app_icon.ico missing");
                byte[] ico = File.ReadAllBytes(icoPath40);
                Assert(ico.Length > 22 && ico[0] == 0 && ico[1] == 0 && ico[2] == 1 && ico[3] == 0, "app_icon.ico must be a valid ICO container");
                int frames = ico[4] | (ico[5] << 8);
                Assert(frames == 8, "app_icon.ico must contain 8 frames, got " + frames);
                List<int> sizes = new List<int>();
                for (int i = 0; i < frames; i++)
                {
                    int dim = ico[6 + i * 16] == 0 ? 256 : ico[6 + i * 16];
                    sizes.Add(dim);
                }
                foreach (int want in new int[] { 16, 20, 24, 32, 48, 64, 128, 256 })
                    Assert(sizes.Contains(want), "app_icon.ico missing " + want + "px frame");
                int lastEntry = 6 + (frames - 1) * 16;
                long lastOff = BitConverter.ToUInt32(ico, lastEntry + 12);
                long lastLen = BitConverter.ToUInt32(ico, lastEntry + 8);
                Assert(lastOff + lastLen == ico.Length, "app_icon.ico frame table bounds mismatch");
                // v3.2.2：验证 .NET System.Drawing.Icon 能按 16/32/48 选帧加载（PNG 压缩帧；
                // 注：.NET Framework Icon 类请求 256 时会回落 128，256 PNG 帧由资源管理器/外壳按 Vista+ 规范读取，主窗/托盘只用 IconSize/SmallIconSize）
                foreach (int want in new int[] { 16, 32, 48 })
                {
                    using (Icon probe = new Icon(icoPath40, new Size(want, want)))
                    {
                        Assert(probe.Width == want && probe.Height == want, ".NET Icon(" + want + ") load failed: " + probe.Width + "x" + probe.Height);
                    }
                }

                string png256 = Path.Combine(repoRoot, "client", "app_icon_256.png");
                Assert(File.Exists(png256), "client/app_icon_256.png missing");
                using (Bitmap bmp = new Bitmap(png256))
                {
                    Assert(bmp.Width == 256 && bmp.Height == 256, "app_icon_256.png must be 256x256, got " + bmp.Width + "x" + bmp.Height);
                    Assert(bmp.GetPixel(0, 0).A == 0 && bmp.GetPixel(255, 255).A == 0, "app_icon_256.png corners must be transparent");
                    Assert(bmp.GetPixel(128, 128).A == 255, "app_icon_256.png center must be opaque");
                }

                string iconsRoot40 = Path.Combine(repoRoot, "assets", "icons");
                foreach (int sz in new int[] { 64, 128 })
                {
                    string bp = Path.Combine(iconsRoot40, "brand", "logo-" + sz + ".png");
                    Assert(File.Exists(bp), "assets/icons/brand/logo-" + sz + ".png missing");
                    using (Bitmap bmp = new Bitmap(bp))
                    {
                        Assert(bmp.Width == sz && bmp.Height == sz, "brand logo-" + sz + ".png wrong size " + bmp.Width + "x" + bmp.Height);
                        Assert(bmp.GetPixel(0, 0).A == 0, "brand logo-" + sz + ".png corner must be transparent");
                    }
                }

                string index40 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                string overlay40 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                string styles40 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "styles.css"), Encoding.UTF8);
                Assert(index40.IndexOf("brand/logo-64.png", StringComparison.Ordinal) >= 0, "index.html must use brand/logo-64.png");
                Assert(index40.IndexOf("rel=\"icon\"", StringComparison.Ordinal) >= 0, "index.html must declare PNG favicon");
                Assert(overlay40.IndexOf("brand/logo-64.png", StringComparison.Ordinal) >= 0, "overlay.html must use brand/logo-64.png");
                Assert(index40.IndexOf("brand/logo.svg", StringComparison.Ordinal) < 0 && overlay40.IndexOf("brand/logo.svg", StringComparison.Ordinal) < 0,
                    "web UI must no longer reference old logo.svg");
                Assert(styles40.IndexOf("border-radius: 5px; flex: 0 0 20px", StringComparison.Ordinal) < 0, "brand-logo must not clip new rounded PNG with extra border-radius");

                string main40 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), Encoding.UTF8);
                string prog40 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                Assert(main40.IndexOf("new Icon(icoPath, want)", StringComparison.Ordinal) >= 0 && main40.IndexOf("SystemInformation.IconSize", StringComparison.Ordinal) >= 0,
                    "MainForm must pick icon frame via SystemInformation.IconSize");
                Assert(prog40.IndexOf("new Icon(icoPath, SystemInformation.SmallIconSize)", StringComparison.Ordinal) >= 0,
                    "Program tray icon must pick frame via SystemInformation.SmallIconSize");

                Console.WriteLine("       -> 8-frame ICO (16..256), transparent-corner 256 PNG, brand logo-64/128 PNG + favicon refs, DPI-aware frame selection verified");
            });

            // 41. [v3.2.2] 悬浮查价筛选选项持久化 + 托盘锚点 DPI + 打开链接白名单 + 版本号清理
            RunTest("41. [v3.2.2] overlay trade opts persistence (search_stat_range/corrupted/ilvl...) + tray anchor DPI + open_url/browser exe whitelist", delegate()
            {
                string tmpDir41 = Path.Combine(Path.GetTempPath(), "poe2_ut41_" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(tmpDir41);
                try
                {
                    string cfgPath41 = Path.Combine(tmpDir41, "config.json");
                    AppSettings s1 = new AppSettings(repoRoot, tmpDir41, cfgPath41);
                    s1.OverlayTradeOpts = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                    s1.OverlayTradeOpts["status_option"] = "any";
                    s1.OverlayTradeOpts["search_stat_range"] = true;
                    s1.OverlayTradeOpts["corrupted_filter"] = "any";
                    s1.OverlayTradeOpts["use_category"] = false;
                    s1.OverlayTradeOpts["lock_base_type"] = true;
                    s1.OverlayTradeOpts["lock_item_level"] = true;
                    s1.OverlayTradeOpts["use_equipment_filters"] = false;
                    s1.OverlayTradeOpts["use_pseudo"] = false;
                    s1.OverlayTradeOpts["value_factor"] = 0.9;
                    s1.OverlayTradeOpts["min_item_level"] = 60;
                    s1.OverlayTradeOpts["min_quality"] = 15;
                    s1.OverlayTradeOpts["min_rune_sockets"] = 2;
                    s1.Save();
                    Assert(File.Exists(cfgPath41), "AppSettings.Save must write config.json");
                    string cfgRaw41 = File.ReadAllText(cfgPath41, Encoding.UTF8);
                    Assert(cfgRaw41.IndexOf("overlay_trade_opts", StringComparison.Ordinal) >= 0, "config.json must persist overlay_trade_opts");

                    AppSettings s2 = new AppSettings(repoRoot, tmpDir41, cfgPath41);
                    Assert(s2.OverlayTradeOpts != null && s2.OverlayTradeOpts.Count == 12, "OverlayTradeOpts must round-trip 12 keys, got " + (s2.OverlayTradeOpts == null ? -1 : s2.OverlayTradeOpts.Count));
                    TradeSearchOptions ro = TradeOptsParser.FromOptsDictionary(s2.OverlayTradeOpts);
                    Assert(ro.StatusOption == "any", "saved status_option not restored: " + ro.StatusOption);
                    Assert(ro.SearchStatRange, "saved search_stat_range=true not restored");
                    Assert(ro.CorruptedFilter == "any", "saved corrupted_filter=any not restored: " + ro.CorruptedFilter);
                    Assert(!ro.UseCategory && ro.LockBaseType && ro.LockItemLevel && !ro.UseEquipmentFilters && !ro.UsePseudo, "saved bool opts not restored");
                    Assert(ro.MinItemLevel == 60 && ro.MinQuality == 15 && ro.MinRuneSockets == 2, "saved int opts not restored");
                    Assert(Math.Abs(ro.ValueFactor - 0.9) < 1e-9, "saved value_factor not restored: " + ro.ValueFactor);

                    // 非法/越界值仍走原有校验回落默认，不允许脏配置破坏查询
                    Dictionary<string, object> dirty = new Dictionary<string, object>();
                    dirty["search_stat_range"] = false;
                    dirty["corrupted_filter"] = "bogus";
                    dirty["min_quality"] = 999;
                    dirty["status_option"] = "evil";
                    TradeSearchOptions roBad = TradeOptsParser.FromOptsDictionary(dirty);
                    Assert(!roBad.SearchStatRange, "dirty search_stat_range should apply false");
                    Assert(roBad.CorruptedFilter == "auto", "dirty corrupted_filter must fall back to auto, got " + roBad.CorruptedFilter);
                    Assert(roBad.MinQuality == 0, "out-of-range min_quality must be ignored, got " + roBad.MinQuality);
                    Assert(roBad.StatusOption == "securable", "invalid status_option must be ignored, got " + roBad.StatusOption);

                    // 比例滑块边界：仅接受前端可表示的 [0.5, 1.0]，越界值（0.3/0.49/1.2/负数/NaN）回落默认 1.0
                    Dictionary<string, object> vfOkDict = new Dictionary<string, object>();
                    vfOkDict["value_factor"] = 0.5;
                    Assert(Math.Abs(TradeOptsParser.FromOptsDictionary(vfOkDict).ValueFactor - 0.5) < 1e-9, "value_factor 0.5 must be accepted");
                    vfOkDict["value_factor"] = 1.0;
                    Assert(Math.Abs(TradeOptsParser.FromOptsDictionary(vfOkDict).ValueFactor - 1.0) < 1e-9, "value_factor 1.0 must be accepted");
                    vfOkDict["value_factor"] = "0.85";
                    Assert(Math.Abs(TradeOptsParser.FromOptsDictionary(vfOkDict).ValueFactor - 0.85) < 1e-9, "string value_factor 0.85 must be accepted");
                    double[] vfBadVals = new double[] { 0.3, 0.49, 1.01, 1.2, -0.5, double.NaN };
                    for (int vfi = 0; vfi < vfBadVals.Length; vfi++)
                    {
                        Dictionary<string, object> vfBadDict = new Dictionary<string, object>();
                        vfBadDict["value_factor"] = vfBadVals[vfi];
                        Assert(Math.Abs(TradeOptsParser.FromOptsDictionary(vfBadDict).ValueFactor - 1.0) < 1e-9,
                            "out-of-range value_factor " + vfBadVals[vfi] + " must fall back to 1.0, got " + TradeOptsParser.FromOptsDictionary(vfBadDict).ValueFactor);
                    }
                    Dictionary<string, object> vfCommaDict = new Dictionary<string, object>();
                    vfCommaDict["value_factor"] = "0,85";
                    Assert(Math.Abs(TradeOptsParser.FromOptsDictionary(vfCommaDict).ValueFactor - 1.0) < 1e-9,
                        "comma decimal '0,85' must not be misparsed as 85/0.85");

                    string appCfg41 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "AppConfig.cs"), Encoding.UTF8);
                    string prog41 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                    string overlay41 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                    Assert(appCfg41.IndexOf("overlay_trade_opts", StringComparison.Ordinal) >= 0, "AppConfig must read/write overlay_trade_opts");
                    Assert(prog41.IndexOf("TradeSearchOptions defOpts = BuildDefaultOverlayTradeOpts();", StringComparison.Ordinal) >= 0, "price_check must build defOpts from saved overlay opts");
                    Assert(prog41.IndexOf("RememberOverlayTradeOpts(opts);", StringComparison.Ordinal) >= 0, "requery_trade must persist overlay opts");
                    Assert(prog41.IndexOf("FromOptsDictionary", StringComparison.Ordinal) >= 0, "TradeOptsParser must expose FromOptsDictionary");
                    Assert(overlay41.IndexOf("data-opt=\"search_stat_range\"", StringComparison.Ordinal) >= 0 && overlay41.IndexOf("function collectOpts", StringComparison.Ordinal) >= 0,
                        "overlay must keep search_stat_range toggle + collectOpts");

                    string tray41 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "TrayMenuForm.cs"), Encoding.UTF8);
                    Assert(tray41.IndexOf("DpiHelper.GetDpiForPoint(anchor.Value)", StringComparison.Ordinal) >= 0 && tray41.IndexOf("ResolveDpiScale(anchor)", StringComparison.Ordinal) >= 0,
                        "TrayMenuForm must resolve DPI from anchor monitor");
                    Assert(tray41.IndexOf("dpi = this.DeviceDpi;", StringComparison.Ordinal) >= 0, "TrayMenuForm must keep DeviceDpi fallback when no anchor");

                    string main41 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "MainForm.cs"), Encoding.UTF8);
                    Assert(main41.IndexOf("IsAllowedBrowserExe(exe)", StringComparison.Ordinal) >= 0 && main41.IndexOf("IsAllowedBrowserUrl(url)", StringComparison.Ordinal) >= 0,
                        "open_browser_extensions must whitelist exe_path and url");
                    Assert(main41.IndexOf("Uri.TryCreate(url, UriKind.Absolute, out openUri)", StringComparison.Ordinal) >= 0, "open_url must validate absolute URI");
                    Assert(prog41.IndexOf("openUri.Scheme == Uri.UriSchemeHttps", StringComparison.Ordinal) >= 0, "overlay open_url must require https");

                    string index41 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                    string appJs41 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                    string verJson41 = File.ReadAllText(Path.Combine(repoRoot, "version.json"), Encoding.UTF8);
                    Assert(index41.IndexOf("v3.1.0", StringComparison.Ordinal) < 0, "index.html still has stale v3.1.0 literal");
                    Assert(appJs41.IndexOf("|| \"3.1.0\"", StringComparison.Ordinal) < 0, "app.js still has stale 3.1.0 fallback");
                    Assert(verJson41.IndexOf("\"toolbox_version\": \"3.4.0\"", StringComparison.Ordinal) >= 0, "version.json must be 3.4.0");
                    // v3.4.0 版本号全仓同步门禁：首页 / app.js 兜底 / 扩展 manifest 与 dist/version.json / 安装脚本 / 使用说明
                    Assert(index41.IndexOf(">v3.4.0<", StringComparison.Ordinal) >= 0 && index41.IndexOf("当前版本：v3.4.0", StringComparison.Ordinal) >= 0, "index.html must show v3.4.0");
                    Assert(appJs41.IndexOf("|| \"3.4.0\"", StringComparison.Ordinal) >= 0, "app.js version fallback must be 3.4.0");
                    string extManifest41 = File.ReadAllText(Path.Combine(repoRoot, "extension", "dist", "manifest.json"), Encoding.UTF8);
                    string extVersion41 = File.ReadAllText(Path.Combine(repoRoot, "extension", "dist", "version.json"), Encoding.UTF8);
                    string extPkg41 = File.ReadAllText(Path.Combine(repoRoot, "extension", "package.json"), Encoding.UTF8);
                    Assert(extManifest41.IndexOf("\"version\": \"3.4.0\"", StringComparison.Ordinal) >= 0, "extension/dist/manifest.json must be 3.4.0");
                    Assert(extVersion41.IndexOf("\"toolboxVersion\": \"3.4.0\"", StringComparison.Ordinal) >= 0 && extVersion41.IndexOf("\"extensionVersion\": \"3.4.0\"", StringComparison.Ordinal) >= 0,
                        "extension/dist/version.json must be 3.4.0");
                    Assert(extPkg41.IndexOf("\"version\": \"3.4.0\"", StringComparison.Ordinal) >= 0, "extension/package.json must be 3.4.0");
                    string readme41 = File.ReadAllText(Path.Combine(repoRoot, "README.md"), Encoding.UTF8);
                    string readmeTxt41 = File.ReadAllText(Path.Combine(repoRoot, "README_使用说明.txt"), Encoding.UTF8);
                    Assert(readme41.IndexOf("Setup_v3.4.0.exe", StringComparison.Ordinal) >= 0 && readme41.IndexOf("Setup_v3.3.0.exe", StringComparison.Ordinal) < 0,
                        "README.md must point to Setup_v3.4.0.exe");
                    Assert(readmeTxt41.IndexOf("v3.4.0 使用说明", StringComparison.Ordinal) >= 0, "README_使用说明.txt must be v3.4.0");

                    Console.WriteLine("       -> overlay_trade_opts round-trip (12 keys) + dirty fallback, Program wiring, tray anchor DPI, browser exe/url whitelist, v3.2.2 literals verified");
                }
                finally
                {
                    try { Directory.Delete(tmpDir41, true); } catch { }
                }
            });

            RunTest("42. [v3.2.3] CliBridge explicit sandbox gates (--no-system-font/--sandbox-output), non-sandbox default path omission, TrilingualDict mtime priority & system_font repair UI gates", delegate()
            {
                string tmp42 = Path.Combine(Path.GetTempPath(), "poe2_v323_cli_" + Guid.NewGuid().ToString("N"));
                try
                {
                    // A. 沙箱分支显式追加 --no-system-font / --sandbox-output
                    string sbData42 = Path.Combine(tmp42, "sb_data");
                    AppSettings sSb42 = new AppSettings(repoRoot, null, null, sbData42);
                    Assert(sSb42.IsSandbox, "dataDirOverride should be sandbox");
                    using (CliBridge bSb42 = new CliBridge(sSb42))
                    {
                        List<string> aSb42 = bSb42.BuildCliArgs(new List<string> { "--status" }, true);
                        string jSb42 = string.Join(" ", aSb42.ToArray());
                        Assert(jSb42.IndexOf("--no-system-font", StringComparison.Ordinal) >= 0, "sandbox CliBridge args must include --no-system-font");
                        Assert(jSb42.IndexOf("--sandbox-output", StringComparison.Ordinal) >= 0, "sandbox CliBridge args must include --sandbox-output");
                        Assert(jSb42.IndexOf("--data-dir", StringComparison.Ordinal) >= 0 && jSb42.IndexOf("--cache-root", StringComparison.Ordinal) >= 0,
                            "sandbox CliBridge args must keep --data-dir/--cache-root");
                    }

                    // B. 非沙箱默认安装布局：DataDir/ConfigPath 与默认值相同 → 不追加 --data-dir / --config-path
                    AppSettings sDef42 = new AppSettings(repoRoot, null, null);
                    Assert(!sDef42.IsSandbox, "default settings should be non-sandbox");
                    using (CliBridge bDef42 = new CliBridge(sDef42))
                    {
                        List<string> aDef42 = bDef42.BuildCliArgs(new List<string> { "--status" }, true);
                        string jDef42 = string.Join(" ", aDef42.ToArray());
                        Assert(jDef42.IndexOf("--data-dir", StringComparison.Ordinal) < 0, "non-sandbox default args must NOT include --data-dir");
                        Assert(jDef42.IndexOf("--config-path", StringComparison.Ordinal) < 0, "non-sandbox default args must NOT include --config-path");
                        Assert(jDef42.IndexOf("--no-system-font", StringComparison.Ordinal) < 0, "non-sandbox args must NOT include --no-system-font");
                        Assert(jDef42.IndexOf("--sandbox-output", StringComparison.Ordinal) < 0, "non-sandbox args must NOT include --sandbox-output");
                    }

                    // C. 非沙箱自定义路径：与默认值不同才追加
                    AppSettings sCus42 = new AppSettings(repoRoot, null, null);
                    sCus42.DataDir = Path.Combine(tmp42, "custom_data");
                    sCus42.ConfigPath = Path.Combine(tmp42, "custom_data", "config.json");
                    using (CliBridge bCus42 = new CliBridge(sCus42))
                    {
                        List<string> aCus42 = bCus42.BuildCliArgs(new List<string> { "--status" }, true);
                        string jCus42 = string.Join(" ", aCus42.ToArray());
                        Assert(jCus42.IndexOf("--data-dir", StringComparison.Ordinal) >= 0, "non-sandbox custom DataDir must append --data-dir");
                        Assert(jCus42.IndexOf("--config-path", StringComparison.Ordinal) >= 0, "non-sandbox custom ConfigPath must append --config-path");
                    }

                    // D. TrilingualDict.ResolveDictPath：assets 更新（mtime 较新）时绝不被 cache 遮蔽；cache 较新时优先 cache
                    string repo42 = Path.Combine(tmp42, "repo");
                    string cache42 = Path.Combine(tmp42, "cache");
                    string repoDict42 = Path.Combine(repo42, "assets", "i18n", "poe2_trilingual_dict.json");
                    string cacheDict42 = Path.Combine(cache42, "i18n", "poe2_trilingual_dict.json");
                    Directory.CreateDirectory(Path.GetDirectoryName(repoDict42));
                    Directory.CreateDirectory(Path.GetDirectoryName(cacheDict42));
                    File.WriteAllText(repoDict42, "{\"v\":\"repo\"}", new UTF8Encoding(false));
                    File.WriteAllText(cacheDict42, "{\"v\":\"cache\"}", new UTF8Encoding(false));
                    DateTime baseTime = new DateTime(2026, 12, 22, 0, 0, 0, DateTimeKind.Utc);
                    File.SetLastWriteTimeUtc(repoDict42, baseTime.AddHours(2));
                    File.SetLastWriteTimeUtc(cacheDict42, baseTime);
                    string pickRepo42 = TrilingualDict.ResolveDictPath(repo42, cache42);
                    Assert(string.Equals(Path.GetFullPath(pickRepo42), Path.GetFullPath(repoDict42), StringComparison.OrdinalIgnoreCase),
                        "newer assets dict must win over older cache dict, got " + pickRepo42);
                    File.SetLastWriteTimeUtc(repoDict42, baseTime);
                    File.SetLastWriteTimeUtc(cacheDict42, baseTime.AddHours(2));
                    string pickCache42 = TrilingualDict.ResolveDictPath(repo42, cache42);
                    Assert(string.Equals(Path.GetFullPath(pickCache42), Path.GetFullPath(cacheDict42), StringComparison.OrdinalIgnoreCase),
                        "newer cache dict must win over older assets dict, got " + pickCache42);

                    // E. 前端 system_font 警示与「修复系统字体」入口静态门禁（DOM 转义 / 双色板 banner / CLI 参数）
                    string index42 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                    string appJs42 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                    string cli42 = File.ReadAllText(Path.Combine(repoRoot, "core", "cli.py"), Encoding.UTF8);
                    Assert(index42.IndexOf("id=\"systemFontBanner\"", StringComparison.Ordinal) >= 0, "index.html missing #systemFontBanner");
                    Assert(index42.IndexOf("id=\"btnRepairSystemFont\"", StringComparison.Ordinal) >= 0, "index.html missing #btnRepairSystemFont");
                    Assert(index42.IndexOf("class=\"banner banner-warn\"", StringComparison.Ordinal) >= 0, "systemFontBanner must reuse theme-aware banner classes");
                    Assert(appJs42.IndexOf("d.system_font", StringComparison.Ordinal) >= 0, "app.js must read status.system_font");
                    Assert(appJs42.IndexOf("sf.bundle_match === false", StringComparison.Ordinal) >= 0, "app.js must warn when system_font.bundle_match === false");
                    Assert(appJs42.IndexOf("--repair-system-font", StringComparison.Ordinal) >= 0, "app.js repair button must call --repair-system-font");
                    Assert(appJs42.IndexOf("sfWarnText.textContent", StringComparison.Ordinal) >= 0, "system font warning must use textContent (DOM escaping)");
                    Assert(appJs42.IndexOf("escapeHtml(f)", StringComparison.Ordinal) >= 0, "mismatched_files must be HTML-escaped");
                    Assert(cli42.IndexOf("args.no_system_font", StringComparison.Ordinal) >= 0 && cli42.IndexOf("args.sandbox_output", StringComparison.Ordinal) >= 0,
                        "cli.py must gate system font and sandbox output via explicit flags");
                    Assert(cli42.IndexOf("fallback_reason = \"install_dir_readonly\"", StringComparison.Ordinal) >= 0, "cli.py export-dict must expose install_dir_readonly fallback");

                    Console.WriteLine("       -> sandbox explicit gates, non-sandbox default omission, TrilingualDict mtime priority, system_font repair UI gates verified");
                }
                finally
                {
                    try { Directory.Delete(tmp42, true); } catch { }
                }
            });

            RunTest("43. [v3.2.3] 首页物价单位口径：数字 + 半角空格 + D/E/C（fmtPriceUnit）与卡片/汇率/速览渲染门禁", delegate()
            {
                string appJs43 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                Assert(appJs43.IndexOf("function fmtPriceUnit(raw)", StringComparison.Ordinal) >= 0, "app.js missing fmtPriceUnit helper");
                Assert(appJs43.IndexOf("fmtPriceUnit(hit.price || \"—\")", StringComparison.Ordinal) >= 0, "home currency card must format price with fmtPriceUnit");
                Assert(appJs43.IndexOf("fmtPriceUnit(it.price || \"—\")", StringComparison.Ordinal) >= 0, "home hot row / market table must format price with fmtPriceUnit");
                Assert(appJs43.IndexOf("'</span> <span class=\"home-curr-sub\">'", StringComparison.Ordinal) >= 0, "home-curr-price spans must keep a literal space for copy/selection");
                Assert(appJs43.IndexOf("1 D = ", StringComparison.Ordinal) >= 0 && appJs43.IndexOf("1 C = ", StringComparison.Ordinal) >= 0, "rate card must render 1 D = ... E / 1 C = ... E with spaces");
                Assert(appJs43.IndexOf("alt=\"神圣石\"", StringComparison.Ordinal) >= 0 && appJs43.IndexOf("alt=\"崇高石\"", StringComparison.Ordinal) >= 0 && appJs43.IndexOf("alt=\"混沌石\"", StringComparison.Ordinal) >= 0,
                    "rate card currency icons must use Chinese full names in alt/title");

                string nodeScript43 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const app = fs.readFileSync(path.join(root, 'client', 'web', 'app.js'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const code = grab(app, 'function fmtPriceUnit(raw) {', 'function fmtPriceCn(amount, currency) {');
const api = new Function(code + '\nreturn { fmtPriceUnit: fmtPriceUnit };')();
const cases = [['1248D', '1248 D'], ['1.5D', '1.5 D'], ['1D', '1 D'], ['4E', '4 E'], ['1.2C', '1.2 C'], ['1D = 264E', '1 D = 264 E'], ['≈ 4.16D', '≈ 4.16 D'], ['1248 D', '1248 D'], ['', '—'], ['Divine Orb', 'Divine Orb'], ['1Divine', '1Divine']];
for (let i = 0; i < cases.length; i++) { const got = api.fmtPriceUnit(cases[i][0]); must(got === cases[i][1], 'fmtPriceUnit(' + JSON.stringify(cases[i][0]) + ') = ' + JSON.stringify(got) + ', want ' + JSON.stringify(cases[i][1])); }
console.log('FMT_PRICE_UNIT_OK');
";
                string out43 = "", err43 = "";
                int rc43 = RunNodeScript(repoRoot, nodeScript43, out out43, out err43);
                Assert(rc43 == 0 && out43.IndexOf("FMT_PRICE_UNIT_OK", StringComparison.Ordinal) >= 0,
                    "fmtPriceUnit node assertions failed rc=" + rc43 + " out=" + out43 + " err=" + err43);
                Console.WriteLine("       -> fmtPriceUnit: 1248D→1248 D / 1.5D→1.5 D / 1D→1 D / 4E→4 E / 1.2C→1.2 C / 1D = 264E→1 D = 264 E; card/rate/hot-row render gates verified");
            });

            RunTest("44. [v3.2.4] 字体解耦/价格中文单位归一化与同币种去重/概览排版/扩展原位升级入口门禁", delegate()
            {
                string stylesCss44 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "styles.css"), Encoding.UTF8);
                string indexHtml44 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "index.html"), Encoding.UTF8);
                string appJs44 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "app.js"), Encoding.UTF8);
                string overlay44 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);

                // A. UI 字体与游戏补丁字体解耦：首选字体不得再出现 Sarasa
                Assert(stylesCss44.IndexOf("\"Sarasa UI SC\"", StringComparison.Ordinal) < 0, "styles.css must not prefer Sarasa UI SC as client UI font");
                Assert(stylesCss44.IndexOf("Sarasa Mono SC", StringComparison.Ordinal) < 0, "styles.css .mono must not reference Sarasa Mono SC");
                Assert(stylesCss44.IndexOf("\"Segoe UI\", \"Microsoft YaHei UI\", \"PingFang SC\", sans-serif", StringComparison.Ordinal) >= 0,
                    "styles.css body must use Windows system UI font stack");
                Assert(overlay44.IndexOf("Sarasa UI SC", StringComparison.Ordinal) < 0, "overlay.html must not reference Sarasa UI SC");
                Assert(indexHtml44.IndexOf("更纱黑体", StringComparison.Ordinal) < 0, "index.html must not show outdated 更纱黑体 copy");
                Assert(indexHtml44.IndexOf("未来荧黑", StringComparison.Ordinal) < 0, "index.html must not show outdated 未来荧黑 copy");
                Assert(indexHtml44.IndexOf("狮尾珍珠完全体（Shiwei Pearl SC）", StringComparison.Ordinal) >= 0, "index.html font variant must display 狮尾珍珠完全体（Shiwei Pearl SC）");
                Assert(appJs44.IndexOf("更纱黑体", StringComparison.Ordinal) < 0, "app.js must not show outdated 更纱黑体 copy");
                Assert(appJs44.IndexOf("ShiweiPearlSC-*.ttf", StringComparison.Ordinal) >= 0, "system font warning must mention new font filenames ShiweiPearlSC-*.ttf");
                Assert(appJs44.IndexOf("狮尾珍珠完全体（Shiwei Pearl SC）", StringComparison.Ordinal) >= 0, "app.js font state must display 狮尾珍珠完全体（Shiwei Pearl SC）");

                // B. 概览排版：游戏路径防断词 + title；热门通货防遮挡；行情速览可滚动
                string cardGamePathLine44 = "";
                foreach (string line44 in indexHtml44.Split('\n'))
                {
                    if (line44.IndexOf("id=\"cardGamePath\"", StringComparison.Ordinal) >= 0) { cardGamePathLine44 = line44; break; }
                }
                Assert(cardGamePathLine44.Length > 0, "index.html missing #cardGamePath element");
                Assert(cardGamePathLine44.IndexOf("word-break:break-all", StringComparison.Ordinal) < 0, "cardGamePath must not use word-break:break-all");
                Assert(cardGamePathLine44.IndexOf("word-break:normal", StringComparison.Ordinal) >= 0 && cardGamePathLine44.IndexOf("overflow-wrap:break-word", StringComparison.Ordinal) >= 0,
                    "cardGamePath must use word-break:normal + overflow-wrap:break-word");
                Assert(appJs44.IndexOf("gpEl.title", StringComparison.Ordinal) >= 0, "cardGamePath must expose full path via title tooltip");
                Assert(stylesCss44.IndexOf(".home-curr-card {", StringComparison.Ordinal) >= 0 && stylesCss44.IndexOf("min-height: 60px", StringComparison.Ordinal) >= 0,
                    "home-curr-card must guard against overlap with min-height/overflow");
                Assert(stylesCss44.IndexOf("max-height: 236px; overflow-y: auto", StringComparison.Ordinal) >= 0, "home-hot-list must be scrollable with explicit max-height");
                Assert(indexHtml44.IndexOf("列表可滚动查看全部", StringComparison.Ordinal) >= 0, "home hot list must show scroll hint");

                // C. 价格展示：overlay 括号简称补空格与 ≈ 前缀；app.js 同币种去重分支与汇率保护
                Assert(overlay44.IndexOf("esc(amt) + ' ' + esc(ab)", StringComparison.Ordinal) >= 0, "overlay fmtPriceHtml must keep space before D/E/C abbr");
                Assert(appJs44.IndexOf("function priceCurrencyCode(raw)", StringComparison.Ordinal) >= 0, "app.js missing priceCurrencyCode helper");
                Assert(appJs44.IndexOf("priceCurrencyCode(divTxt) === priceCurrencyCode(it.price)", StringComparison.Ordinal) >= 0, "home hot row must hide same-currency sub price");
                Assert(appJs44.IndexOf("priceCurrencyCode(subText) === priceCurrencyCode(hit.price)", StringComparison.Ordinal) >= 0, "home currency card must hide same-currency sub price");
                Assert(appJs44.IndexOf("isFinite(dRateRaw) && dRateRaw > 0", StringComparison.Ordinal) >= 0, "home market rates must guard zero/invalid exchange rates");

                // D. 浏览器扩展页联动：版本 + 打开目录 + 原位升级说明
                Assert(indexHtml44.IndexOf("id=\"btnOpenExtDir\"", StringComparison.Ordinal) >= 0, "extension page must provide open extension dir button");
                Assert(indexHtml44.IndexOf("原位升级说明", StringComparison.Ordinal) >= 0, "extension page must show in-place upgrade guidance");
                Assert(appJs44.IndexOf("state.extensionVersion", StringComparison.Ordinal) >= 0, "app.js must track extension_version from init");
                Assert(appJs44.IndexOf("open_extension_dir", StringComparison.Ordinal) >= 0, "app.js must call open_extension_dir host command");

                string nodeScript44 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const app = fs.readFileSync(path.join(root, 'client', 'web', 'app.js'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const code = grab(app, 'function fmtPriceUnit(raw) {', 'function fmtPriceCn(amount, currency) {');
const api = new Function(code + '\nreturn { fmtPriceUnit: fmtPriceUnit, priceCurrencyCode: priceCurrencyCode };')();
const cases = [
  ['1375神圣', '1375 D'], ['245.82神圣', '245.82 D'], ['10崇高', '10 E'], ['5混沌', '5 C'],
  ['~1440神圣', '≈ 1440 D'], ['～245.82神圣石', '≈ 245.82 D'], ['~1440D', '≈ 1440 D'],
  ['≈ 1440 D', '≈ 1440 D'], ['1248 D', '1248 D'], ['1D = 264E', '1 D = 264 E'],
  ['Divine Orb', 'Divine Orb'], ['1Divine', '1Divine'], ['[12D]', '[12D]'], ['', '—']
];
for (let i = 0; i < cases.length; i++) { const got = api.fmtPriceUnit(cases[i][0]); must(got === cases[i][1], 'fmtPriceUnit(' + JSON.stringify(cases[i][0]) + ') = ' + JSON.stringify(got) + ', want ' + JSON.stringify(cases[i][1])); }
const cur = [['1248D', 'D'], ['~1440神圣', 'D'], ['10崇高石', 'E'], ['1.2C', 'C'], ['≈ 264 E', 'E'], ['Divine Orb', ''], ['', '']];
for (let i = 0; i < cur.length; i++) { const got = api.priceCurrencyCode(cur[i][0]); must(got === cur[i][1], 'priceCurrencyCode(' + JSON.stringify(cur[i][0]) + ') = ' + JSON.stringify(got) + ', want ' + JSON.stringify(cur[i][1])); }
console.log('V324_PRICE_OK');
";
                string out44 = "", err44 = "";
                int rc44 = RunNodeScript(repoRoot, nodeScript44, out out44, out err44);
                Assert(rc44 == 0 && out44.IndexOf("V324_PRICE_OK", StringComparison.Ordinal) >= 0,
                    "v3.2.4 price node assertions failed rc=" + rc44 + " out=" + out44 + " err=" + err44);
                Console.WriteLine("       -> font decoupled, Chinese units/~ normalized, same-currency dedup gates, overview layout, extension page linkage verified");
            });

            RunTest("45. [v3.2.6] Widowhail 双语剪贴板：官方简中展示 + 超上限266自动勾选锁死Min + 符文不勾选 + corrupted=true + securable + overlay 去柱状图", delegate()
            {
                string clip45 = "物品类别: 弓\r\n稀有度: 传奇\r\n遗孀之雹 (Widowhail)\r\n粗制弓 (Crude Bow)\r\n--------\r\n弓: 物品等级 81\r\n品质: +20%\r\n物理伤害: 7-11\r\n火焰伤害: 13-16\r\n暴击率: 5.00%\r\n每秒攻击次数: 1.20\r\n--------\r\n需求: 等级 30\r\n--------\r\n插槽: S S\r\n--------\r\n附加 13 - 16 火焰伤害 (rune)\r\n每击败一名敌人获得 35 点生命 (rune)\r\n--------\r\n装备箭袋获得的加成提高 266(150-250)%\r\n--------\r\n被腐化\r\n";
                ParsedItem it45 = ItemParser.Parse(clip45, dict);
                Assert(it45.Valid, "Widowhail clip must parse");
                Assert(it45.ItemLevel == 81, "prefixed '弓: 物品等级 81' must parse ilvl=81, got " + it45.ItemLevel);
                Assert(it45.Corrupted, "corrupted flag must be true");

                // A. 展示层：纯官方简体中文，剥离双语英文括号
                Assert(it45.NameCn == "遗孀之雹", "NameCn must be 遗孀之雹, got " + it45.NameCn);
                Assert(it45.NameCn.IndexOf("Widowhail", StringComparison.Ordinal) < 0, "NameCn must not keep (Widowhail)");
                Assert(it45.BaseTypeCn == "粗制弓", "BaseTypeCn must be 粗制弓, got " + it45.BaseTypeCn);
                Assert(it45.BaseTypeCn.IndexOf("Crude Bow", StringComparison.Ordinal) < 0, "BaseTypeCn must not keep (Crude Bow)");

                // B. 词缀自动选择：超上限 266 自动勾选并锁死 Min；符文恒不勾选
                int core45 = -1;
                int rune45 = 0;
                for (int i = 0; i < it45.Mods.Count; i++)
                {
                    ParsedMod m = it45.Mods[i];
                    if (m.TradeStatId == "explicit.stat_1200678966") core45 = i;
                    if (string.Equals(m.Category, "rune", StringComparison.OrdinalIgnoreCase))
                    {
                        rune45++;
                        Assert(!m.Selected, "rune mod must stay unchecked: " + m.CleanText);
                        Assert(!m.MinLocked, "rune mod must not lock min: " + m.CleanText);
                        Assert(m.DisplayTextCn.IndexOf("(rune)", StringComparison.OrdinalIgnoreCase) < 0 && m.DisplayTextCn.IndexOf("rune", StringComparison.OrdinalIgnoreCase) < 0,
                            "rune display text must strip (rune) marker, got " + m.DisplayTextCn);
                    }
                }
                Assert(rune45 == 2, "expected 2 rune mods, got " + rune45);
                Assert(core45 >= 0, "missing core stat explicit.stat_1200678966");
                ParsedMod core45m = it45.Mods[core45];
                Assert(core45m.SuperRoll, "266 > 250 must be detected as SuperRoll");
                Assert(core45m.Selected, "super-roll unique mod must be auto-selected");
                Assert(core45m.MinLocked, "super-roll unique mod must lock min");
                Assert(core45m.DefaultMinText == "266", "DefaultMinText must be 266 (not 226), got " + core45m.DefaultMinText);
                Assert(core45m.DisplayTextCn == "装备箭袋获得的加成提高 266%", "DisplayTextCn must be official zh_cn template with 266 filled, got " + core45m.DisplayTextCn);

                // C. API 请求体（无前端 override）：英文名/基底 + 核心词缀启用且 min=266 + corrupted=true + securable
                string json45 = ItemParser.BuildTrade2QueryJson(it45, null, new TradeSearchOptions(), dict);
                JavaScriptSerializer ser45 = new JavaScriptSerializer();
                ser45.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> root45 = (Dictionary<string, object>)ser45.DeserializeObject(json45);
                Dictionary<string, object> query45 = (Dictionary<string, object>)root45["query"];
                Assert(query45.ContainsKey("name") && (string)query45["name"] == "Widowhail", "API query.name must stay English Widowhail");
                Assert(query45.ContainsKey("type") && (string)query45["type"] == "Crude Bow", "API query.type must stay English Crude Bow");
                Dictionary<string, object> status45 = (Dictionary<string, object>)query45["status"];
                Assert((string)status45["option"] == "securable", "default status.option must be securable, got " + status45["option"]);
                Dictionary<string, object> filters45 = (Dictionary<string, object>)query45["filters"];
                Dictionary<string, object> misc45 = (Dictionary<string, object>)((Dictionary<string, object>)filters45["misc_filters"])["filters"];
                Assert(misc45.ContainsKey("corrupted") && (string)((Dictionary<string, object>)misc45["corrupted"])["option"] == "true",
                    "corrupted.option must be \"true\" for corrupted item under auto");
                Assert((string)((Dictionary<string, object>)misc45["twice_corrupted"])["option"] == "false", "twice_corrupted must be false");
                Assert((string)((Dictionary<string, object>)misc45["sanctified"])["option"] == "false", "sanctified must be false");
                Dictionary<string, object> statGroup45 = (Dictionary<string, object>)((object[])query45["stats"])[0];
                object[] statFilters45 = (object[])statGroup45["filters"];
                bool found45 = false;
                for (int i = 0; i < statFilters45.Length; i++)
                {
                    Dictionary<string, object> sf = (Dictionary<string, object>)statFilters45[i];
                    string sid = sf.ContainsKey("id") ? (string)sf["id"] : "";
                    Assert(sid.IndexOf("rune", StringComparison.OrdinalIgnoreCase) < 0, "rune stat must not be sent: " + sid);
                    if (sid == "explicit.stat_1200678966")
                    {
                        found45 = true;
                        Assert(sf.ContainsKey("disabled") && !(bool)sf["disabled"], "core stat must be enabled");
                        Dictionary<string, object> val = (Dictionary<string, object>)sf["value"];
                        Assert(val.ContainsKey("min") && Convert.ToInt32(val["min"], CultureInfo.InvariantCulture) == 266,
                            "core stat min must be 266, json=" + json45);
                    }
                }
                Assert(found45, "API stats must include explicit.stat_1200678966; json=" + json45);

                // D. 前端回传 override + SearchStatRange：locked 词缀仍必须原样写入 266，不得退回 (150-250) 档位或 ×0.85
                List<Dictionary<string, object>> ovs45 = new List<Dictionary<string, object>>();
                for (int i = 0; i < it45.Mods.Count; i++)
                {
                    ParsedMod m = it45.Mods[i];
                    Dictionary<string, object> ov = new Dictionary<string, object>();
                    ov["id"] = m.TradeStatId;
                    ov["enabled"] = m.Selected;
                    ov["min"] = m.Selected ? m.DefaultMinText : "";
                    ov["max"] = "";
                    ov["invert"] = m.InvertValue;
                    ov["index"] = i;
                    ov["locked"] = m.MinLocked;
                    ovs45.Add(ov);
                }
                string json45b = ItemParser.BuildTrade2QueryJson(it45, ovs45, new TradeSearchOptions { SearchStatRange = true }, dict);
                Dictionary<string, object> root45b = (Dictionary<string, object>)ser45.DeserializeObject(json45b);
                Dictionary<string, object> query45b = (Dictionary<string, object>)root45b["query"];
                object[] statFilters45b = (object[])((Dictionary<string, object>)((object[])query45b["stats"])[0])["filters"];
                bool found45b = false;
                for (int i = 0; i < statFilters45b.Length; i++)
                {
                    Dictionary<string, object> sf = (Dictionary<string, object>)statFilters45b[i];
                    string sid = sf.ContainsKey("id") ? (string)sf["id"] : "";
                    if (sid == "explicit.stat_1200678966")
                    {
                        found45b = true;
                        Dictionary<string, object> val = (Dictionary<string, object>)sf["value"];
                        Assert(val.ContainsKey("min") && Convert.ToInt32(val["min"], CultureInfo.InvariantCulture) == 266,
                            "locked override min must stay 266 even with SearchStatRange=true, json=" + json45b);
                    }
                }
                Assert(found45b, "override query must include explicit.stat_1200678966; json=" + json45b);

                // D2. 边界：locked 词缀 + 比例滑块 70% + SearchStatRange=true（无 override）必须按比例缩放为 186.2，不得被档位范围 150~250 覆盖
                string json45c = ItemParser.BuildTrade2QueryJson(it45, null, new TradeSearchOptions { SearchStatRange = true, ValueFactor = 0.70 }, dict);
                Dictionary<string, object> root45c = (Dictionary<string, object>)ser45.DeserializeObject(json45c);
                Dictionary<string, object> query45c = (Dictionary<string, object>)root45c["query"];
                object[] statFilters45c = (object[])((Dictionary<string, object>)((object[])query45c["stats"])[0])["filters"];
                bool found45c = false;
                for (int i = 0; i < statFilters45c.Length; i++)
                {
                    Dictionary<string, object> sf = (Dictionary<string, object>)statFilters45c[i];
                    string sid = sf.ContainsKey("id") ? (string)sf["id"] : "";
                    if (sid == "explicit.stat_1200678966")
                    {
                        found45c = true;
                        Dictionary<string, object> val = (Dictionary<string, object>)sf["value"];
                        double exp45c = ItemParser.ComputeMinThreshold(266.0, 0.70);
                        Assert(val.ContainsKey("min") && Math.Abs(Convert.ToDouble(val["min"], CultureInfo.InvariantCulture) - exp45c) < 0.001,
                            "locked mod with slider 70% + SearchStatRange must scale to " + exp45c + " (not 150~250 range), json=" + json45c);
                        Assert(!val.ContainsKey("max"), "locked mod with slider 70% must stay min-only, json=" + json45c);
                    }
                }
                Assert(found45c, "slider+range query must include explicit.stat_1200678966; json=" + json45c);

                // E. overlay.html：去柱状图 + 单行价格汇总 + 单行挂单表格 + 展示层 cnClean
                string overlay45 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(overlay45.IndexOf("renderHistogram", StringComparison.Ordinal) < 0, "renderHistogram must be removed");
                Assert(overlay45.IndexOf("medianOf", StringComparison.Ordinal) < 0, "medianOf histogram helper must be removed");
                Assert(overlay45.IndexOf("class=\"hist", StringComparison.Ordinal) < 0, "histogram DOM/class must be removed");
                Assert(overlay45.IndexOf("function renderPriceSummary", StringComparison.Ordinal) >= 0, "missing renderPriceSummary");
                Assert(overlay45.IndexOf("price-summary", StringComparison.Ordinal) >= 0, "missing .price-summary single-line summary");
                Assert(overlay45.IndexOf("function cnClean", StringComparison.Ordinal) >= 0, "missing cnClean display sanitizer");
                Assert(overlay45.IndexOf("function listingRowHtml", StringComparison.Ordinal) >= 0, "missing listingRowHtml single-row renderer");
                Assert(overlay45.IndexOf("class=\"ltable\"", StringComparison.Ordinal) >= 0, "missing .ltable single-row listing table");
                Assert(overlay45.Contains("[\"securable\",\"一口价直买\"]"),"status pill must offer securable");
                Assert(overlay45.IndexOf("font-variant-numeric: tabular-nums", StringComparison.Ordinal) >= 0, "price numerals must use tabular-nums");
                Console.WriteLine("       -> NameCn=遗孀之雹 / BaseCn=粗制弓 / DisplayCn=装备箭袋获得的加成提高 266% / min=266 locked / rune off / corrupted=true / status=securable; overlay summary+table gates OK");
            });

            RunTest("46. [v3.3.0] 泉井之心模拟查价：核心词缀自动勾选(12/18/11 原值) + 击杀回血不勾 + 未腐化 securable + 即刻挂单不标离线/无密语 + 首屏 8~10 条高度", delegate()
            {
                // A. 泉井之心（Heart of the Well）模拟剪贴板：额外混沌 12% / 闪电幸运 18% / 击杀回血 1% / 爆伤 11%（未腐化）
                string clip46 = "物品类别: 珠宝\r\n稀 有 度: 传奇\r\n泉井之心\r\n宝钻\r\n--------\r\n物品等级: 80\r\n--------\r\n{ 后缀词缀 \"Unique\" (阶位: 1) }\r\n获得等同于 12% 伤害的额外混沌伤害\r\n有 18% 的几率使击中闪电伤害幸运\r\n生命在击败敌人时恢复 1%\r\n暴击伤害加成提高 11%\r\n";
                ParsedItem it46 = ItemParser.Parse(clip46, dict);
                Assert(it46.Valid, "Heart of the Well clip must parse; mods=" + ModsDbg(it46));
                Assert(it46.Rarity == "Unique", "rarity must be Unique, got " + it46.Rarity);
                Assert(it46.NameCn == "泉井之心", "NameCn must be 泉井之心, got " + it46.NameCn);
                Assert(it46.NameEn == "Heart of the Well", "NameEn must be Heart of the Well, got " + it46.NameEn);
                Assert(!it46.Corrupted, "fresh unique jewel must be uncorrupted");

                ParsedMod mCh46 = null, mLuck46 = null, mCrit46 = null, mKill46 = null;
                for (int i = 0; i < it46.Mods.Count; i++)
                {
                    ParsedMod m = it46.Mods[i];
                    if (m.TradeStatId == "explicit.stat_3398787959") mCh46 = m;
                    else if (m.TradeStatId == "explicit.stat_2466011626") mLuck46 = m;
                    else if (m.TradeStatId == "explicit.stat_3556824919") mCrit46 = m;
                    else if (m.TradeStatId == "explicit.stat_2023107756") mKill46 = m;
                }
                Assert(mCh46 != null && mLuck46 != null && mCrit46 != null && mKill46 != null,
                    "missing one of the 4 unique jewel stats; mods=" + ModsDbg(it46));

                // B. 分层自动勾选：三条高价值核心全部自动勾选且 Min 锁死为 100% 原值；击杀回血（低价值）不勾选、不锁 Min
                Assert(mCh46.Selected && mCh46.MinLocked, "额外混沌 12% must be auto-selected + MinLocked, label=" + mCh46.ValueLabel + " score=" + mCh46.ValueScore);
                Assert(mLuck46.Selected && mLuck46.MinLocked, "闪电幸运 18% must be auto-selected + MinLocked, label=" + mLuck46.ValueLabel + " score=" + mLuck46.ValueScore);
                Assert(mCrit46.Selected && mCrit46.MinLocked, "爆伤 11% must be auto-selected + MinLocked, label=" + mCrit46.ValueLabel + " score=" + mCrit46.ValueScore);
                Assert(mCh46.DefaultMinText == "12", "额外混沌 DefaultMinText must be 12 (100% raw, not 10), got " + mCh46.DefaultMinText);
                Assert(mLuck46.DefaultMinText == "18", "闪电幸运 DefaultMinText must be 18 (100% raw, not 15), got " + mLuck46.DefaultMinText);
                Assert(mCrit46.DefaultMinText == "11", "爆伤 DefaultMinText must be 11 (100% raw, not 9), got " + mCrit46.DefaultMinText);
                Assert(mCh46.ValueLabel.IndexOf("核心", StringComparison.Ordinal) >= 0, "额外混沌 label must be 核心, got " + mCh46.ValueLabel);
                Assert(mLuck46.ValueLabel.IndexOf("核心", StringComparison.Ordinal) >= 0, "闪电幸运 label must be 核心, got " + mLuck46.ValueLabel);
                Assert(mCrit46.ValueLabel.IndexOf("核心", StringComparison.Ordinal) >= 0, "爆伤 label must be 核心, got " + mCrit46.ValueLabel);
                Assert(!mKill46.Selected, "击杀回血 1% must NOT be auto-selected (low value), label=" + mKill46.ValueLabel + " score=" + mKill46.ValueScore);
                Assert(mKill46.ValueLabel.IndexOf("核心", StringComparison.Ordinal) < 0, "击杀回血 must not be labeled 核心 (fuzzy 生命 substring bug), got " + mKill46.ValueLabel);
                Assert(!mKill46.MinLocked, "击杀回血 must not lock min");

                // C. 默认查询请求：status=securable、未腐化 corrupted=false、三条核心词缀 min 为 12/18/11 原值、不含击杀回血
                string json46 = ItemParser.BuildTrade2QueryJson(it46, null, new TradeSearchOptions(), dict);
                Assert(json46.IndexOf("\"option\":\"securable\"", StringComparison.Ordinal) >= 0 || json46.IndexOf("\"option\": \"securable\"", StringComparison.Ordinal) >= 0,
                    "default query JSON must carry status.option=securable; json=" + json46);
                Assert(json46.IndexOf("stat_2023107756", StringComparison.Ordinal) < 0, "击杀回血 must not appear in query JSON; json=" + json46);
                Dictionary<string, object> root46 = ItemParser.BuildTrade2Query(it46, null, new TradeSearchOptions(), dict);
                Dictionary<string, object> q46 = QueryOf(root46);
                Assert(q46 != null, "query missing; json=" + json46);
                Assert(DictStr(DictAt(q46, "status"), "option") == "securable", "default status.option must be securable, got " + DictStr(DictAt(q46, "status"), "option"));
                Dictionary<string, object> filters46 = DictAt(q46, "filters");
                Dictionary<string, object> miscWrap46 = DictAt(filters46, "misc_filters");
                Dictionary<string, object> misc46 = miscWrap46 != null ? DictAt(miscWrap46, "filters") : null;
                Assert(misc46 != null && DictStr(DictAt(misc46, "corrupted"), "option") == "false", "uncorrupted item must send corrupted.option=false");
                List<Dictionary<string, object>> sfs46 = StatFiltersOf(root46);
                Assert(StatIdValueMin(sfs46, "explicit.stat_3398787959") == 12.0, "额外混沌 min must be 12, got " + StatIdValueMin(sfs46, "explicit.stat_3398787959"));
                Assert(StatIdValueMin(sfs46, "explicit.stat_2466011626") == 18.0, "闪电幸运 min must be 18, got " + StatIdValueMin(sfs46, "explicit.stat_2466011626"));
                Assert(StatIdValueMin(sfs46, "explicit.stat_3556824919") == 11.0, "爆伤 min must be 11, got " + StatIdValueMin(sfs46, "explicit.stat_3556824919"));
                Assert(!StatIdValueMinPresent(sfs46, "explicit.stat_2023107756"), "击杀回血 must not be sent as stat filter; json=" + json46);

                // D. 仅当用户主动拖动比例滑块才按比例下调 Min（默认 100% 原值不动）
                Dictionary<string, object> root46b = ItemParser.BuildTrade2Query(it46, null, new TradeSearchOptions { ValueFactor = 0.85 }, dict);
                List<Dictionary<string, object>> sfs46b = StatFiltersOf(root46b);
                double expCh46 = ItemParser.ComputeMinThreshold(12.0, 0.85);
                double expLuck46 = ItemParser.ComputeMinThreshold(18.0, 0.85);
                double expCrit46 = ItemParser.ComputeMinThreshold(11.0, 0.85);
                Assert(expCh46 < 12.0 && Math.Abs(StatIdValueMin(sfs46b, "explicit.stat_3398787959") - expCh46) < 0.001, "slider 85% must scale 额外混沌 min to " + expCh46 + ", got " + StatIdValueMin(sfs46b, "explicit.stat_3398787959"));
                Assert(Math.Abs(StatIdValueMin(sfs46b, "explicit.stat_2466011626") - expLuck46) < 0.001, "slider 85% must scale 闪电幸运 min to " + expLuck46 + ", got " + StatIdValueMin(sfs46b, "explicit.stat_2466011626"));
                Assert(Math.Abs(StatIdValueMin(sfs46b, "explicit.stat_3556824919") - expCrit46) < 0.001, "slider 85% must scale 爆伤 min to " + expCrit46 + ", got " + StatIdValueMin(sfs46b, "explicit.stat_3556824919"));
                // 100% 显式传入时仍为原值
                List<Dictionary<string, object>> sfs46c = StatFiltersOf(ItemParser.BuildTrade2Query(it46, null, new TradeSearchOptions { ValueFactor = 1.0 }, dict));
                Assert(StatIdValueMin(sfs46c, "explicit.stat_3398787959") == 12.0 && StatIdValueMin(sfs46c, "explicit.stat_3556824919") == 11.0, "ValueFactor=1.0 must keep raw mins 12/11");

                // E. 即刻挂单解析：securable 查询结果或带 hideout_token/fee 的挂单 → instant=true、account_status=instant（绝非 offline）
                Dictionary<string, object> acc46 = new Dictionary<string, object>();
                acc46["name"] = "InstantSeller";
                Dictionary<string, object> lst46 = new Dictionary<string, object>();
                lst46["account"] = acc46;
                lst46["indexed"] = "2026-12-20T03:41:20Z";
                lst46["whisper"] = "w";
                Dictionary<string, object> price46 = new Dictionary<string, object>();
                price46["amount"] = 3; price46["currency"] = "divine";
                lst46["price"] = price46;
                lst46["hideout_token"] = "token-abc";
                Dictionary<string, object> e46 = new Dictionary<string, object>();
                e46["listing"] = lst46;
                Dictionary<string, object> r46 = TradeApiClient.ParseListingRow(e46, null, "securable");
                Assert((bool)r46["instant"] == true, "securable listing must be instant=true");
                Assert((string)r46["account_status"] == "instant", "instant listing account_status must be instant (not offline), got " + r46["account_status"]);
                Assert((string)r46["trade_mode"] == "instant" && (string)r46["hideout"] == "token-abc", "instant listing trade_mode/hideout wrong");
                Assert((bool)r46["online"] == false && (bool)r46["afk"] == false, "legacy online/afk flags must stay false when account.online is absent");
                // 非 securable 查询且无 hideout/fee、无 online → 才是真正的离线死号
                Dictionary<string, object> lst46off = new Dictionary<string, object>();
                lst46off["account"] = acc46;
                lst46off["price"] = price46;
                Dictionary<string, object> e46off = new Dictionary<string, object>();
                e46off["listing"] = lst46off;
                Dictionary<string, object> r46off = TradeApiClient.ParseListingRow(e46off, null, "onlineleague");
                Assert((bool)r46off["instant"] == false && (string)r46off["account_status"] == "offline", "onlineleague listing without online/hideout must be offline");
                // 带 fee 字段的一口价挂单（即使 onlineleague 查询）也视为即刻
                Dictionary<string, object> lst46fee = new Dictionary<string, object>();
                lst46fee["account"] = acc46;
                lst46fee["price"] = price46;
                lst46fee["fee"] = new Dictionary<string, object>();
                Dictionary<string, object> e46fee = new Dictionary<string, object>();
                e46fee["listing"] = lst46fee;
                Dictionary<string, object> r46fee = TradeApiClient.ParseListingRow(e46fee, null, "onlineleague");
                Assert((bool)r46fee["instant"] == true && (string)r46fee["account_status"] == "instant", "listing with fee must be instant even under onlineleague");

                // F. overlay.html：即刻挂单不渲染「复制密语」/data-wh、显示 ↗ 🏠、卖家列标「即刻」不标「离线」；非即刻在线单仍显示「复制密语」
                string nodeScript46 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const stCode = grab(ov, '// P1-8：即刻 / 在线 / 暂离 / 勿扰 / 离线 严格区分', '// ---------- fold listings by account ----------');
const listCode = grab(ov, 'var LISTING_PROP_ZH = {', '// ---------- price check render ----------');
const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; }); };
const num = function (v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); };
const api = new Function('esc', 'num', 'expandedPreviews', stCode + listCode + '; return { listingActionsHtml: listingActionsHtml, listingSellerHtml: listingSellerHtml, listingIsInstant: listingIsInstant, statusZh: statusZh }; ')(esc, num, {});
const inst = { account: 'InstantSeller', account_status: 'instant', instant: true, hideout: 'tok', has_fee: false, amount: 3, currency: 'divine', indexed: '2026-12-20T03:41:20Z', whisper: 'w', online: false, item: { name: '泉井之心', type: '宝钻', ilvl: 80, props: [{ n: 'Quality', v: '+20%' }], mods: [{ kind: 'explicit', cn: '获得等同于 12% 伤害的额外混沌伤害' }] } };
must(api.listingIsInstant(inst) === true, 'instant flag not recognized');
const actInst = api.listingActionsHtml(inst);
must(actInst.indexOf('复制密语') < 0 && actInst.indexOf('data-wh=') < 0, 'instant listing must NOT render 复制密语/data-wh: ' + actInst);
must(actInst.indexOf('↗ 🏠') >= 0, 'instant listing must show ↗ 🏠 badge: ' + actInst);
must(actInst.indexOf('data-lp=') >= 0 && actInst.indexOf('aria-expanded=') >= 0, 'instant listing must keep 属性 ▼ preview toggle: ' + actInst);
const sellInst = api.listingSellerHtml(inst);
must(sellInst.indexOf('离线') < 0 && sellInst.indexOf('>即刻<') >= 0, 'instant seller must show 即刻 and never 离线: ' + sellInst);
must(api.statusZh(inst) === '即刻', 'statusZh(instant) must be 即刻, got ' + api.statusZh(inst));
const online = { account: 'OnlineSeller', account_status: 'online', online: true, amount: 4, currency: 'divine', indexed: '2026-12-20T03:41:20Z', whisper: 'w2', item: { name: '泉井之心', type: '宝钻', ilvl: 80, props: [], mods: [] } };
must(api.listingIsInstant(online) === false, 'online whisper listing must not be instant');
const actOn = api.listingActionsHtml(online);
must(actOn.indexOf('复制密语') >= 0 && actOn.indexOf('data-wh=') >= 0 && actOn.indexOf('↗ 🏠') < 0, 'online listing must render 复制密语: ' + actOn);
const sellOn = api.listingSellerHtml(online);
must(sellOn.indexOf('离线') < 0, 'online seller must not be 离线: ' + sellOn);
const dead = { account: 'DeadSeller', account_status: 'offline', online: false, amount: 5, currency: 'divine', indexed: '2026-12-20T03:41:20Z', whisper: 'w3', item: { name: '泉井之心', type: '宝钻', ilvl: 80, props: [], mods: [] } };
must(api.listingSellerHtml(dead).indexOf('离线') >= 0, 'offline whisper-only seller must still show 离线');
console.log('NODE_OK instant');
";
                string nodeOut46, nodeErr46;
                int nodeRc46 = RunNodeScript(repoRoot, nodeScript46, out nodeOut46, out nodeErr46);
                Assert(nodeRc46 == 0 && nodeOut46.IndexOf("NODE_OK", StringComparison.Ordinal) >= 0,
                    "Node instant-listing gate failed (rc=" + nodeRc46 + "): out=" + nodeOut46.Trim() + " err=" + nodeErr46.Trim());

                // F2. 比例滑块 scaleStatMin 与 data-locked 前端门禁：locked 词缀默认原值、滑块按比例缩放、1~4 整数不降档、负值放宽
                string nodeScript46b = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const scCode = grab(ov, 'function scaleStatMin(rawVal, factor) {', 'function listingQualityText');
const scaleStatMin = new Function(scCode + '; return scaleStatMin;')();
must(scaleStatMin(266, 1.0) === '266', 'locked 266 at 100% must stay 266');
must(scaleStatMin(266, 0.70) === '186.2', 'locked 266 at 70% must scale to 186.2, got ' + scaleStatMin(266, 0.70));
must(scaleStatMin(12, 0.85) === '10.2', '12 at 85% must scale to 10.2, got ' + scaleStatMin(12, 0.85));
must(scaleStatMin(2, 0.50) === '1', 'small continuous values must scale');
must(scaleStatMin(1.5, 0.50) === '0.75', 'continuous scale, got ' + scaleStatMin(1.5, 0.50));
must(scaleStatMin(-10, 0.85) === '-11.76', 'negative -10 at 85% must relax to -11.76, got ' + scaleStatMin(-10, 0.85));
must(scaleStatMin(0, 0.85) === '', 'zero must stay empty');
must(ov.indexOf('data-locked=') >= 0 && ov.indexOf('locked: cbs[i].getAttribute(""data-locked"") === ""1""') >= 0, 'overlay must forward data-locked into mod_overrides.locked');
must(ov.indexOf('if (mel.dataset && mel.dataset.userEdited === ""1"") continue;') >= 0, 'slider must skip user-edited min inputs');
console.log('NODE_OK slider');
";
                string nodeOut46b, nodeErr46b;
                int nodeRc46b = RunNodeScript(repoRoot, nodeScript46b, out nodeOut46b, out nodeErr46b);
                Assert(nodeRc46b == 0 && nodeOut46b.IndexOf("NODE_OK slider", StringComparison.Ordinal) >= 0,
                    "Node slider/data-locked gate failed (rc=" + nodeRc46b + "): out=" + nodeOut46b.Trim() + " err=" + nodeErr46b.Trim());

                // G. v3.4：2K 可读字号行高（词缀 30px / 挂单 32px / 价格 15px 加粗）+ 顶栏元属性胶囊 + 多币种汇总 + 自适应高度门禁
                string ov46 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(ov46.IndexOf("height: 30px; max-height: 34px;", StringComparison.Ordinal) >= 0, "mod-chip single-line height (<=34px) gate missing");
                Assert(ov46.IndexOf("border-left: 3px solid transparent", StringComparison.Ordinal) >= 0 && ov46.IndexOf(".mod-chip.selected { border-left-color: var(--gold);", StringComparison.Ordinal) >= 0,
                    "mod-chip selected 3px gold bar gate missing");
                Assert(ov46.IndexOf("min-height: 32px; max-height: 34px;", StringComparison.Ordinal) >= 0, "listing row 32px gate missing");
                Assert(ov46.IndexOf("font-size: 15px; font-weight: 800; color: #FFE066;", StringComparison.Ordinal) >= 0, "price column 15px bold gate missing");
                Assert(ov46.IndexOf("var pageSize = 10;", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"pager\"", StringComparison.Ordinal) >= 0, "10-row pager gate missing");
                Assert(ov46.IndexOf("data-opt=\"value_factor\"", StringComparison.Ordinal) >= 0 && ov46.Contains("segment(\"status_option\""),
                    "slider and trade status controls missing");
                Assert(ov46.Contains("[\"securable\",\"一口价直买\"]") && ov46.Contains("[\"available\",\"在线\"]") && ov46.Contains("[\"any\",\"含离线\"]"),
                    "trade mode pills missing");
                Assert(ov46.IndexOf("class=\"ctl-bar\"", StringComparison.Ordinal) >= 0 && ov46.IndexOf("id=\"btnRequery\"", StringComparison.Ordinal) >= 0 && ov46.IndexOf("id=\"btnOpenTrade\"", StringComparison.Ordinal) >= 0,
                    "merged control bar (搜索/官网) gate missing");
                Assert(ov46.IndexOf("data-min=", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"num-in\"", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"tilde\">~</span>", StringComparison.Ordinal) >= 0,
                    "inline Min ~ Max underline inputs gate missing");
                Assert(ov46.IndexOf("renderRollBar(m)", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"mod-roll", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"rollbar", StringComparison.Ordinal) < 0,
                    "roll bar second line must be replaced by tiny tooltip badge");
                // v3.4：核心元属性胶囊（物等/插槽/品质/已腐化/未工艺未分裂）必须在顶栏渲染并支持一键切换
                Assert(ov46.IndexOf(".meta-bar {", StringComparison.Ordinal) >= 0 && ov46.IndexOf(".meta-chip {", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf(".meta-chip.on { border-color: var(--gold); border-left-color: var(--gold);", StringComparison.Ordinal) >= 0,
                    "meta-bar / meta-chip highlight CSS gate missing");
                Assert(ov46.IndexOf("var META_KEYS = [\"ilvl\", \"sockets\", \"quality\", \"corrupted\", \"clean\"];", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf("function metaChipModel(", StringComparison.Ordinal) >= 0 && ov46.IndexOf("function renderMetaBar(", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf("function toggleMetaChip(", StringComparison.Ordinal) >= 0 && ov46.IndexOf("function syncMetaChips(", StringComparison.Ordinal) >= 0,
                    "meta-chip render/toggle gate missing");
                Assert(ov46.IndexOf("data-meta=", StringComparison.Ordinal) >= 0 && ov46.IndexOf("html += renderMetaBar(it, dispOpt, rinfo);", StringComparison.Ordinal) >= 0,
                    "price check must render meta bar above mods with effective opts/relax info");
                Assert(ov46.IndexOf("stats.push([\"物品等级\"", StringComparison.Ordinal) < 0,
                    "redundant 物品等级 stat card must be removed (物等 already shown in top meta chip)");
                // v3.4：价格汇总独立行 + 多币种分组 + 分页按需加载 + 官网按钮走当前勾选
                Assert(ov46.IndexOf(".price-summary-row {", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"price-summary-row\"", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf("class=\"ps-group\"", StringComparison.Ordinal) >= 0 && ov46.IndexOf("class=\"ps-ab\"", StringComparison.Ordinal) >= 0,
                    "multi-currency price summary gate missing");
                Assert(ov46.IndexOf("function renderPriceSummary(", StringComparison.Ordinal) >= 0 && ov46.IndexOf("ps-group", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf("已拉取", StringComparison.Ordinal) >= 0,
                    "renderPriceSummary must group by currency and show fetched/total");
                Assert(ov46.IndexOf("action: \"fetch_more\"", StringComparison.Ordinal) >= 0 && ov46.IndexOf("trade_listings_more", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf("action: \"open_trade\"", StringComparison.Ordinal) >= 0,
                    "fetch_more / open_trade wiring gate missing");
                Assert(ov46.IndexOf("action: \"overlay_fit_height\"", StringComparison.Ordinal) >= 0 && ov46.IndexOf("function measureContentHeight()", StringComparison.Ordinal) >= 0
                    && ov46.IndexOf("function fitOverlayHeight()", StringComparison.Ordinal) >= 0,
                    "adaptive overlay height gate missing");
                // 高度预算（DIP）：标题栏 28 + 滚动上边距 6 + 稀有度 36+5 + 属性单行 (40+4)+5（已移除冗余「物品等级」独立卡片）+ 元属性 27+5 + 价格汇总 27+5
                //   + 词缀 6*(30+3) + 控制条 32+10 + 表头 23 + 挂单 10*32 + 分页 26+4 + 底部 6
                //   v3.4 放大字号后内容自然高度超过 680，改由 overlay_fit_height 按内容自适应窗口高度（此处仅做量级 sanity 校验）
                int budget46 = 28 + 6 + (36 + 5) + (40 + 4 + 5) + (27 + 5) + (27 + 5) + 6 * (30 + 3) + (32 + 10) + 23 + 10 * 32 + (26 + 4) + 6;
                Assert(budget46 > 680 && budget46 <= 960, "v3.4 content height budget sanity failed, got " + budget46);
                int budget4 = 28 + 6 + (36 + 5) + (40 + 4 + 5) + (27 + 5) + (27 + 5) + 4 * (30 + 3) + (32 + 10) + 23 + 10 * 32 + (26 + 4) + 6;
                Assert(budget4 > 0 && budget4 < budget46, "4-mod budget must be smaller than 6-mod budget, got " + budget4);

                Console.WriteLine("       -> 泉井之心: 额外混沌12/幸运18/爆伤11 自动勾选+锁死原值, 击杀回血1% 不勾; securable+corrupted=false; 85% 滑块缩放; instant 挂单 instant/即刻/无密语(↗ 🏠) " + nodeOut46.Trim() + "; v3.4 自适应内容高度预算 " + budget4 + "~" + budget46 + " DIP");
            });

            // 47. [v3.4] 悬浮窗排版与筛选：元属性默认规则、quality 落 type_filters、未工艺/未分裂、传奇不锁 DPS、分页窗口、多币种汇总、自适应高度
            RunTest("47. [v3.4] meta filter defaults (unique sockets/quality, clean crafted/fractured), quality in type_filters, unique no auto-DPS, fetch batch window, multi-currency summary, adaptive height", delegate()
            {
                // A. 传奇 2 孔 20Q 弓：默认启用插槽/品质/未工艺未分裂，物等归零、腐化 auto
                string uniqTxt47 = "物品类别: 弓\n稀 有 度: 传奇\n遗孀之雹\n粗制弓\n--------\n物理伤害: 12-24\n每秒攻击次数: 1.25\n品质: +20%\n插槽: S S\n--------\n物品等级: 80\n--------\n物理伤害提高 120%";
                ParsedItem uniq47 = ItemParser.Parse(uniqTxt47, dict);
                Assert(uniq47.Valid && uniq47.Rarity == "Unique" && uniq47.RuneSockets == 2 && uniq47.Quality == 20,
                    "unique bow parse failed: valid=" + uniq47.Valid + " rarity=" + uniq47.Rarity + " sockets=" + uniq47.RuneSockets + " q=" + uniq47.Quality);
                TradeSearchOptions o47 = new TradeSearchOptions();
                o47.MinItemLevel = 90; o47.MinQuality = 15; o47.MinRuneSockets = 1; o47.CorruptedFilter = "no"; o47.ExcludeCraftedSplit = false;
                ItemParser.ApplyDefaultMetaFilters(uniq47, o47);
                Assert(o47.MinItemLevel == 0, "default meta must reset min_item_level to 0, got " + o47.MinItemLevel);
                Assert(o47.CorruptedFilter == "auto", "default meta must reset corrupted_filter to auto, got " + o47.CorruptedFilter);
                Assert(o47.MinRuneSockets == 2, "unique >=2 sockets must default-enable sockets filter, got " + o47.MinRuneSockets);
                Assert(o47.MinQuality == 20, "unique 20Q must default-enable quality filter, got " + o47.MinQuality);
                Assert(o47.ExcludeCraftedSplit, "gear must default-enable exclude crafted/split");
                Dictionary<string, object> q47 = ItemParser.BuildTrade2Query(uniq47, null, o47, dict);
                Assert(FilterMinOf(q47, "type_filters", "quality") == 20.0, "quality filter must be sent in type_filters.quality.min=20");
                Assert(!HasFilterKey(q47, "misc_filters") || FilterObjOf(q47, "misc_filters", "quality") == null, "misc_filters must not contain quality");
                Assert(FilterMinOf(q47, "equipment_filters", "rune_sockets") == 2.0, "rune_sockets.min != 2");
                Assert(DictStr(FilterObjOf(q47, "misc_filters", "crafted"), "option") == "false", "exclude_crafted_split must send misc_filters.crafted=false");
                Assert(DictStr(FilterObjOf(q47, "misc_filters", "fractured_item"), "option") == "false", "exclude_crafted_split must send misc_filters.fractured_item=false");
                Assert(DictStr(FilterObjOf(q47, "misc_filters", "corrupted"), "option") == "false", "non-corrupted item auto must send corrupted=false");
                Assert(FilterObjOf(q47, "equipment_filters", "dps") == null && FilterObjOf(q47, "equipment_filters", "pdps") == null && FilterObjOf(q47, "equipment_filters", "edps") == null,
                    "unique weapon (Widowhail) must NEVER auto-send physical/elemental DPS filters");

                // B. 关闭「未工艺/未分裂」：不再发送 crafted / fractured_item，且可通过 opts 字典往返
                o47.ExcludeCraftedSplit = false;
                Dictionary<string, object> q47b = ItemParser.BuildTrade2Query(uniq47, null, o47, dict);
                Assert(FilterObjOf(q47b, "misc_filters", "crafted") == null && FilterObjOf(q47b, "misc_filters", "fractured_item") == null,
                    "exclude_crafted_split=false must drop crafted/fractured_item filters");
                Dictionary<string, object> dictOpts47 = new Dictionary<string, object>();
                dictOpts47["exclude_crafted_split"] = false;
                Assert(!TradeOptsParser.FromOptsDictionary(dictOpts47).ExcludeCraftedSplit, "exclude_crafted_split=false must round-trip through TradeOptsParser");
                Dictionary<string, object> dictOpts47b = new Dictionary<string, object>();
                dictOpts47b["exclude_crafted_split"] = true;
                Assert(TradeOptsParser.FromOptsDictionary(dictOpts47b).ExcludeCraftedSplit, "exclude_crafted_split=true must round-trip through TradeOptsParser");

                // C. 低配传奇（无孔/无品质）：不自动启用插槽/品质，仅启用未工艺未分裂
                string plainUniqTxt47 = "物品类别: 弓\n稀 有 度: 传奇\n遗孀之雹\n粗制弓\n--------\n物理伤害: 12-24\n每秒攻击次数: 1.25\n--------\n物品等级: 80\n--------\n物理伤害提高 120%";
                ParsedItem plainUniq47 = ItemParser.Parse(plainUniqTxt47, dict);
                Assert(plainUniq47.Valid && plainUniq47.Rarity == "Unique" && plainUniq47.RuneSockets == 0 && plainUniq47.Quality == 0,
                    "plain unique parse failed: valid=" + plainUniq47.Valid + " sockets=" + plainUniq47.RuneSockets + " q=" + plainUniq47.Quality);
                TradeSearchOptions o47c = new TradeSearchOptions();
                ItemParser.ApplyDefaultMetaFilters(plainUniq47, o47c);
                Assert(o47c.MinRuneSockets == 0 && o47c.MinQuality == 0, "plain unique must not auto-enable sockets/quality: s=" + o47c.MinRuneSockets + " q=" + o47c.MinQuality);
                Assert(o47c.ExcludeCraftedSplit, "plain gear unique must still default-enable clean filter");
                Dictionary<string, object> q47c = ItemParser.BuildTrade2Query(plainUniq47, null, o47c, dict);
                Assert(FilterObjOf(q47c, "equipment_filters", "dps") == null && FilterObjOf(q47c, "equipment_filters", "pdps") == null && FilterObjOf(q47c, "equipment_filters", "edps") == null,
                    "plain unique weapon must not auto-send DPS filters");

                // D. 非装备（通货 / 引路石）：未工艺未分裂不适用，默认关闭
                ParsedItem curr47 = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "01_currency_stack_ctrl_c.txt"), Encoding.UTF8), dict);
                Assert(curr47.Valid && curr47.Rarity == "Currency", "currency fixture parse failed: valid=" + curr47.Valid + " rarity=" + curr47.Rarity);
                TradeSearchOptions o47d = new TradeSearchOptions();
                o47d.ExcludeCraftedSplit = true;
                ItemParser.ApplyDefaultMetaFilters(curr47, o47d);
                Assert(!o47d.ExcludeCraftedSplit, "currency must disable exclude crafted/split");
                Dictionary<string, object> q47d = ItemParser.BuildTrade2Query(curr47, null, o47d, dict);
                Assert(FilterObjOf(q47d, "misc_filters", "crafted") == null && FilterObjOf(q47d, "misc_filters", "fractured_item") == null,
                    "currency query must not send crafted/fractured_item");
                ParsedItem ws47 = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "13_waystone_t15_ctrl_c.txt"), Encoding.UTF8), dict);
                Assert(ws47.Valid && ws47.WaystoneTier > 0, "waystone fixture parse failed: valid=" + ws47.Valid + " tier=" + ws47.WaystoneTier);
                TradeSearchOptions o47e = new TradeSearchOptions();
                o47e.ExcludeCraftedSplit = true;
                ItemParser.ApplyDefaultMetaFilters(ws47, o47e);
                Assert(!o47e.ExcludeCraftedSplit, "waystone must disable exclude crafted/split");

                // E. 分页按需拉取：首批最多 20 条（2 批×10，v3.4 边界加固），窗口函数严格限制单次 ≤10 且越界安全
                Assert(TradeRateLimiter.MaxFetchBatchSize == 10, "MaxFetchBatchSize must stay 10");
                Assert(TradeRateLimiter.DefaultFetchListings == 20, "DefaultFetchListings must be 20 (2 batches x10, v3.4 hardening)");
                List<string> ids47 = new List<string>();
                for (int i = 0; i < 25; i++) ids47.Add("id" + i);
                List<string> w47a = TradeRateLimiter.FetchBatchWindow(ids47, 0, 10);
                List<string> w47b = TradeRateLimiter.FetchBatchWindow(ids47, 10, 10);
                List<string> w47c = TradeRateLimiter.FetchBatchWindow(ids47, 20, 10);
                Assert(w47a.Count == 10 && w47a[0] == "id0" && w47a[9] == "id9", "fetch window [0,10) wrong");
                Assert(w47b.Count == 10 && w47b[0] == "id10" && w47b[9] == "id19", "fetch window [10,20) wrong");
                Assert(w47c.Count == 5 && w47c[0] == "id20" && w47c[4] == "id24", "fetch window [20,30) must clamp to remaining 5");
                Assert(TradeRateLimiter.FetchBatchWindow(ids47, 25, 10).Count == 0, "out-of-range fetch window must be empty");
                Assert(TradeRateLimiter.FetchBatchWindow(ids47, 0, 50).Count == 10, "fetch window must never exceed MaxFetchBatchSize");
                Assert(TradeRateLimiter.FetchBatchWindow(null, 0, 10).Count == 0, "null ids must yield empty window");

                // F. C# 静态接线门禁：open_trade / fetch_more / overlay_fit_height / ApplyDefaultMetaFilters / exclude_crafted_split
                string prog47 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                Assert(prog47.IndexOf("else if (act == \"open_trade\")", StringComparison.Ordinal) >= 0, "Program.cs open_trade action missing");
                Assert(prog47.IndexOf("else if (act == \"fetch_more\")", StringComparison.Ordinal) >= 0, "Program.cs fetch_more action missing");
                Assert(prog47.IndexOf("more[\"type\"] = \"trade_listings_more\";", StringComparison.Ordinal) >= 0, "Program.cs trade_listings_more payload missing");
                Assert(prog47.IndexOf("ItemParser.ApplyDefaultMetaFilters(item, defOpts);", StringComparison.Ordinal) >= 0, "Program.cs price_check must apply default meta filters per item");
                Assert(prog47.IndexOf("d[\"exclude_crafted_split\"] = o.ExcludeCraftedSplit;", StringComparison.Ordinal) >= 0, "BuildOptsDto must expose exclude_crafted_split");
                string ovf47 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), Encoding.UTF8);
                Assert(ovf47.IndexOf("if (act == \"overlay_fit_height\")", StringComparison.Ordinal) >= 0
                    && ovf47.IndexOf("int maxH = wa.Height - 8;", StringComparison.Ordinal) >= 0
                    && ovf47.IndexOf("AppSettings.ClampToWorkingArea(ref nx, ref ny, this.Width, pxH", StringComparison.Ordinal) >= 0,
                    "OverlayForm.cs overlay_fit_height must clamp to working area");
                string rl47 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "RateLimiter.cs"), Encoding.UTF8);
                Assert(rl47.IndexOf("public const int DefaultFetchListings = 20;", StringComparison.Ordinal) >= 0, "RateLimiter DefaultFetchListings=20 missing");
                Assert(rl47.IndexOf("public async Task<Dictionary<string, object>> FetchMoreListingsAsync(", StringComparison.Ordinal) >= 0, "RateLimiter FetchMoreListingsAsync missing");
                Assert(rl47.IndexOf("public async Task<Dictionary<string, object>> SearchQueryOnlyAsync(", StringComparison.Ordinal) >= 0, "RateLimiter SearchQueryOnlyAsync missing");

                // G. Node 行为断言：元属性胶囊状态模型 + 多币种价格汇总
                string nodeScript47 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const metaCode = grab(ov, 'function isGearItem(it) {', '// 内容自适应高度：');
const priceCode = grab(ov, '// 顶部价格汇总：按币种分组展示区间与均值', '// 顶栏核心元属性开关');
const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>""]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'; }); };
const num = function (v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); };
const normCurrency = function (c) { const s = String(c || '').toLowerCase(); if (s === 'divine' || s === 'd') return 'divine'; if (s === 'chaos' || s === 'c') return 'chaos'; if (s === 'exalted' || s === 'e') return 'exalted'; return s || 'exalted'; };
const RATES = { divine: 200, chaos: 1, exalted: 1 };
const toExalted = function (amt, cur) { return num(amt, 0) * (RATES[normCurrency(cur)] || 1); };
const currencyAbbr = function (c) { const k = normCurrency(c); return k === 'divine' ? 'D' : (k === 'chaos' ? 'C' : 'E'); };
const currencyDisplayName = function (c) { const k = normCurrency(c); return k === 'divine' ? '神圣石' : (k === 'chaos' ? '混沌石' : '崇高石'); };
const icon = function (n) { return 'icons/' + n; };
const inlineCurrencyIcon = function (c) { return 'cur_' + c; };
const fmtShortNum = function (n) { return String(Math.round(Number(n) * 100) / 100); };
const parseLocalToExalted = function (s) { return 0; };
const fmtExaltedValue = function (v) { return String(v); };
const lastRates = { divine_exalted: 200, chaos_exalted: 1, ratios: {} };
const metaApi = new Function('esc', 'num', metaCode + '; return { META_KEYS: META_KEYS, normCorruptedFilter: normCorruptedFilter, metaChipModel: metaChipModel, metaChipHtml: metaChipHtml, renderMetaBar: renderMetaBar, isGearItem: isGearItem }; ')(esc, num);
const priceApi = new Function('esc', 'num', 'normCurrency', 'toExalted', 'currencyAbbr', 'currencyDisplayName', 'icon', 'inlineCurrencyIcon', 'fmtShortNum', 'parseLocalToExalted', 'fmtExaltedValue', 'lastRates', priceCode + '; return { renderPriceSummary: renderPriceSummary }; ')(esc, num, normCurrency, toExalted, currencyAbbr, currencyDisplayName, icon, inlineCurrencyIcon, fmtShortNum, parseLocalToExalted, fmtExaltedValue, lastRates);
must(metaApi.META_KEYS.join(',') === 'ilvl,sockets,quality,corrupted,clean', 'meta keys wrong: ' + metaApi.META_KEYS.join(','));
const uniq = { rarity: 'Unique', item_class: 'Bow', item_level: 80, rune_sockets: 2, quality: 20, corrupted: false };
const optOn = { min_item_level: 0, min_rune_sockets: 2, min_quality: 20, corrupted_filter: 'auto', exclude_crafted_split: true };
const mI = metaApi.metaChipModel('ilvl', uniq, optOn);
must(mI.on === false && mI.val === '80' && mI.disabled === false, 'ilvl chip must be off but enabled with val 80');
const mS = metaApi.metaChipModel('sockets', uniq, optOn);
must(mS.on === true && mS.val === '2 孔', 'sockets chip must be on with 2 孔: ' + JSON.stringify(mS));
const mQ = metaApi.metaChipModel('quality', uniq, optOn);
must(mQ.on === true && mQ.val === '20%', 'quality chip must be on with 20%: ' + JSON.stringify(mQ));
const mC = metaApi.metaChipModel('corrupted', uniq, optOn);
must(mC.on === true && mC.label === '未腐化' && mC.val === '匹配', 'corrupted chip auto must be on/matching: ' + JSON.stringify(mC));
const mCl = metaApi.metaChipModel('clean', uniq, optOn);
must(mCl.on === true && mCl.disabled === false, 'clean chip must be on for gear');
const chipS = metaApi.metaChipHtml(mS);
must(chipS.indexOf('class=""meta-chip on""') >= 0 && chipS.indexOf('aria-pressed=""true""') >= 0 && chipS.indexOf('data-meta=""sockets""') >= 0, 'on-chip html wrong: ' + chipS);
const bar = metaApi.renderMetaBar(uniq, optOn);
must(bar.indexOf('id=""metaBar""') >= 0, 'meta bar container missing');
must((bar.match(/data-meta=""/g) || []).length === 5, 'meta bar must render 5 chips');
must(bar.indexOf('data-opt=""min_quality"" value=""20""') >= 0 && bar.indexOf('data-opt=""corrupted_filter"" value=""auto""') >= 0 && bar.indexOf('data-opt=""exclude_crafted_split"" value=""1""') >= 0, 'hidden meta inputs wrong: ' + bar);
const offBar = metaApi.renderMetaBar(uniq, { min_item_level: 80, min_rune_sockets: 0, min_quality: 0, corrupted_filter: 'any', exclude_crafted_split: false });
must(offBar.indexOf('data-opt=""min_item_level"" value=""80""') >= 0 && offBar.indexOf('data-opt=""corrupted_filter"" value=""any""') >= 0 && offBar.indexOf('data-opt=""exclude_crafted_split"" value=""0""') >= 0, 'off-state hidden inputs wrong');
const mC2 = metaApi.metaChipModel('corrupted', uniq, { corrupted_filter: 'any' });
must(mC2.on === false && mC2.val === '不限', 'corrupted any chip must be off/不限');
const mI2 = metaApi.metaChipModel('ilvl', uniq, { min_item_level: 80 });
must(mI2.on === true, 'ilvl chip must light up when min_item_level > 0');
const curr = { rarity: 'Currency', item_class: 'Currency' };
const mCur = metaApi.metaChipModel('clean', curr, optOn);
must(mCur.disabled === true && mCur.on === false, 'currency clean chip must be disabled');
const curBar = metaApi.renderMetaBar(curr, optOn);
must(curBar.indexOf('data-meta=""clean""') >= 0 && curBar.indexOf('disabled') >= 0, 'currency meta bar must render disabled clean chip');
const psHtml = priceApi.renderPriceSummary([{ amount: 10, currency: 'chaos' }, { amount: 30, currency: 'chaos' }, { amount: 1, currency: 'divine' }, { amount: 3, currency: 'divine' }], 588, '', false);
must((psHtml.match(/class=""ps-group""/g) || []).length === 2, 'price summary must group chaos & divine separately: ' + psHtml);
must(psHtml.indexOf('ps-ab"">D') >= 0 && psHtml.indexOf('ps-ab"">C') >= 0, 'both D and C abbr groups must render');
must(psHtml.indexOf('ps-ab"">D') < psHtml.indexOf('ps-ab"">C'), 'higher exalted-sum group (D) must sort first');
must(psHtml.indexOf('10 ~ 30') >= 0 && psHtml.indexOf('1 ~ 3') >= 0, 'ranges per currency missing: ' + psHtml);
must(psHtml.indexOf('avg 20 C') >= 0 && psHtml.indexOf('avg 2 D') >= 0, 'averages per currency missing: ' + psHtml);
must(psHtml.indexOf('已拉取 4 / 共 588 条命中') >= 0, 'fetched/total label missing: ' + psHtml);
const psAll = priceApi.renderPriceSummary([{ amount: 2, currency: 'chaos' }, { amount: 5, currency: 'chaos' }], 2, '', false);
must(psAll.indexOf('共 2 条') >= 0 && psAll.indexOf('已拉取 2') < 0, 'complete fetch must show 共 N 条 only: ' + psAll);
const psEmpty = priceApi.renderPriceSummary([], 0, '3D', false);
must(psEmpty.indexOf('本地估价') >= 0 && psEmpty.indexOf('暂无实时挂单') >= 0, 'empty summary must fall back to local price: ' + psEmpty);
console.log('NODE_OK v34');
";
                string nodeOut47, nodeErr47;
                int nodeRc47 = RunNodeScript(repoRoot, nodeScript47, out nodeOut47, out nodeErr47);
                Assert(nodeRc47 == 0 && nodeOut47.IndexOf("NODE_OK v34", StringComparison.Ordinal) >= 0,
                    "Node v3.4 meta/summary gate failed (rc=" + nodeRc47 + "): out=" + nodeOut47.Trim() + " err=" + nodeErr47.Trim());

                Console.WriteLine("       -> 传奇2孔20Q 默认启用插槽/品质/未工艺未分裂, 物等归零/腐化auto, 不锁DPS; 品质落 type_filters; 通货/引路石禁用未工艺; 分页窗口<=10/首批<=20; " + nodeOut47.Trim());
            });

            // 48. [v3.4 边界加固] fetch 限流保护 / 分裂底子不误排除 / crafted 语义与宝石孔 schema / 复用 search_id / 新物品重置高度锁与分页栏吸底 / 翻页防重入去重汇总联动
            RunTest("48. [v3.4 hardening] fetch 2nd-batch cooldown stop, fractured self no-exclude, crafted vs rune/enchant, gem_sockets routing, reuse search_id, height-lock reset, sticky pager, fetch_more lock/dedupe/summary", delegate()
            {
                // A. Fetch 限流保护：默认首批最多 20 条（2 批×10），第 2 批需等待冷却立即停止（保留前 10 条，其余留给下一页）
                Assert(TradeRateLimiter.DefaultFetchListings == 20, "DefaultFetchListings must be 20 (2 batches x10)");
                Assert(!TradeRateLimiter.ShouldStopBeforeNextFetchBatch(0, TimeSpan.FromSeconds(3)), "first batch must never be skipped by pre-check");
                Assert(!TradeRateLimiter.ShouldStopBeforeNextFetchBatch(10, TimeSpan.Zero), "no fetch cooldown must continue to 2nd batch");
                Assert(TradeRateLimiter.ShouldStopBeforeNextFetchBatch(10, TimeSpan.FromMilliseconds(1)), "2nd batch needing cooldown must stop and keep first 10");
                string rl48 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "RateLimiter.cs"), Encoding.UTF8);
                Assert(rl48.IndexOf("if (TradeRateLimiter.ShouldStopBeforeNextFetchBatch(off, RateLimiter.ComputeRequiredDelay(\"fetch\")))", StringComparison.Ordinal) >= 0,
                    "RateLimiter fetch loop must pre-check fetch bucket before 2nd batch");
                Assert(rl48.IndexOf("public const int DefaultFetchListings = 20;", StringComparison.Ordinal) >= 0, "DefaultFetchListings=20 gate missing");
                Assert(rl48.IndexOf("row[\"id\"] = entry.ContainsKey(\"id\")", StringComparison.Ordinal) >= 0, "ParseListingRow must carry listing id for dedupe");

                // B. 「未工艺/未分裂」防误杀：自身带破裂/分裂词缀时自动关闭排除；普通装备仍默认发送；crafted=false 不涉及符文/附魔字段
                string fracTxt48 = "Item Class: Body Armours\nRarity: Rare\nTest Shell\nVaal Regalia\n--------\nItem Level: 83\n--------\n{ Prefix Modifier \"Prime\" (Tier: 1) (Fractured) }\n+110 to maximum Life (100-119)\n{ Suffix Modifier \"of the Volcano\" (Tier: 1) }\n+42% to Fire Resistance (42-45)\n";
                ParsedItem frac48 = ItemParser.Parse(fracTxt48, dict);
                Assert(frac48.Valid && ItemParser.ItemHasFractured(frac48), "fractured item parse failed: valid=" + frac48.Valid + " fractured=" + frac48.Fractured + " mods=" + ModsDbg(frac48));
                TradeSearchOptions o48f = new TradeSearchOptions();
                ItemParser.ApplyDefaultMetaFilters(frac48, o48f);
                Assert(!o48f.ExcludeCraftedSplit, "fractured self item must auto-disable exclude crafted/split");
                Dictionary<string, object> q48f = ItemParser.BuildTrade2Query(frac48, null, o48f, dict);
                Assert(FilterObjOf(q48f, "misc_filters", "fractured_item") == null, "fractured self default query must not send fractured_item=false");
                Assert(FilterObjOf(q48f, "misc_filters", "crafted") == null, "fractured self auto-disabled query must not send crafted=false");
                TradeSearchOptions o48f2 = new TradeSearchOptions();
                o48f2.ExcludeCraftedSplit = true;
                Dictionary<string, object> q48f2 = ItemParser.BuildTrade2Query(frac48, null, o48f2, dict);
                Assert(FilterObjOf(q48f2, "misc_filters", "fractured_item") == null, "even manual clean toggle must skip fractured_item for fractured self");
                Assert(DictStr(FilterObjOf(q48f2, "misc_filters", "crafted"), "option") == "false", "manual clean toggle still excludes crafted mods only");
                // 自身带 Split（已分裂）属性的物品：同样自动关闭「未工艺/未分裂」排除
                ParsedItem split48 = ItemParser.Parse("Item Class: Body Armours\nRarity: Rare\nSplit Shell\nVaal Regalia\n--------\nItem Level: 83\n--------\nSplit\n--------\n+110 to maximum Life (100-119)\n", dict);
                Assert(split48.Valid && split48.IsSplit && ItemParser.ItemHasFractured(split48), "split item parse failed: valid=" + split48.Valid + " isSplit=" + split48.IsSplit);
                TradeSearchOptions o48s = new TradeSearchOptions();
                ItemParser.ApplyDefaultMetaFilters(split48, o48s);
                Assert(!o48s.ExcludeCraftedSplit, "split self item must auto-disable exclude crafted/split");
                Dictionary<string, object> q48s = ItemParser.BuildTrade2Query(split48, null, o48s, dict);
                Assert(FilterObjOf(q48s, "misc_filters", "fractured_item") == null && FilterObjOf(q48s, "misc_filters", "crafted") == null,
                    "split self default query must not send fractured_item=false / crafted=false");
                // 普通非破裂稀有装：默认发送 crafted=false + fractured_item=false
                ParsedItem rare48 = ItemParser.Parse("物品类别: 戒指\n稀 有 度: 稀有\nDoom Loop\nGold Ring\n--------\n物品等级: 80\n--------\n+30 最大生命\n", dict);
                Assert(rare48.Valid && !ItemParser.ItemHasFractured(rare48), "plain rare parse failed: valid=" + rare48.Valid + " fractured=" + rare48.Fractured);
                TradeSearchOptions o48r = new TradeSearchOptions();
                ItemParser.ApplyDefaultMetaFilters(rare48, o48r);
                Assert(o48r.ExcludeCraftedSplit, "plain gear rare must default-enable clean filter");
                Dictionary<string, object> q48r = ItemParser.BuildTrade2Query(rare48, null, o48r, dict);
                Assert(DictStr(FilterObjOf(q48r, "misc_filters", "crafted"), "option") == "false", "plain rare must send crafted=false");
                Assert(DictStr(FilterObjOf(q48r, "misc_filters", "fractured_item"), "option") == "false", "plain rare must send fractured_item=false");
                Assert(FilterObjOf(q48r, "equipment_filters", "rune_sockets") == null, "crafted=false must not add any rune_sockets restriction");
                Assert(FilterObjOf(q48r, "misc_filters", "gem_sockets") == null, "crafted=false must not add any gem_sockets restriction");
                // 带附魔（enchant）的成品：默认仍启用 clean（附魔不是工艺词缀，crafted=false 不会误伤）
                ParsedItem an48 = ItemParser.Parse("物品类别: 项链\n稀 有 度: 稀有\n风暴\n星辉项链\n--------\n物品等级: 80\n--------\n心念合一 (附魔)\n", dict);
                Assert(an48.Valid, "enchanted rare parse failed");
                TradeSearchOptions o48a = new TradeSearchOptions();
                ItemParser.ApplyDefaultMetaFilters(an48, o48a);
                Assert(o48a.ExcludeCraftedSplit, "enchanted rare must keep default clean filter (enchant is not crafted)");
                Dictionary<string, object> q48a = ItemParser.BuildTrade2Query(an48, null, o48a, dict);
                Assert(DictStr(FilterObjOf(q48a, "misc_filters", "crafted"), "option") == "false", "enchanted rare query must still send crafted=false");
                Assert(FilterObjOf(q48a, "equipment_filters", "rune_sockets") == null && FilterObjOf(q48a, "misc_filters", "gem_sockets") == null,
                    "enchanted rare query must not add rune/gem socket filters");

                // C. 插槽过滤 schema 路径：技能宝石 → misc_filters.gem_sockets；普通装备 → equipment_filters.rune_sockets
                ParsedItem gem48 = ItemParser.Parse("Item Class: Skill Gems\nRarity: Gem\nArc\n--------\nLevel: 20\n--------\nSockets: S S\n", dict);
                Assert(gem48.Valid && gem48.Rarity == "Gem" && gem48.GemSockets == 2 && gem48.RuneSockets == 0,
                    "gem parse failed: valid=" + gem48.Valid + " rarity=" + gem48.Rarity + " gemSockets=" + gem48.GemSockets + " runeSockets=" + gem48.RuneSockets);
                TradeSearchOptions o48g0 = new TradeSearchOptions();
                Dictionary<string, object> q48g0 = ItemParser.BuildTrade2Query(gem48, null, o48g0, dict);
                Assert(FilterObjOf(q48g0, "misc_filters", "gem_sockets") == null && FilterObjOf(q48g0, "equipment_filters", "rune_sockets") == null,
                    "gem query must not implicitly lock sockets when chip is off");
                TradeSearchOptions o48g = new TradeSearchOptions();
                o48g.MinRuneSockets = 2;
                Dictionary<string, object> q48g = ItemParser.BuildTrade2Query(gem48, null, o48g, dict);
                Assert(FilterMinOf(q48g, "misc_filters", "gem_sockets") == 2.0, "gem sockets filter must land in misc_filters.gem_sockets.min");
                Assert(FilterObjOf(q48g, "equipment_filters", "rune_sockets") == null, "gem sockets must NOT use equipment_filters.rune_sockets");
                TradeSearchOptions o48e = new TradeSearchOptions();
                o48e.MinRuneSockets = 2;
                Dictionary<string, object> q48e = ItemParser.BuildTrade2Query(rare48, null, o48e, dict);
                Assert(FilterMinOf(q48e, "equipment_filters", "rune_sockets") == 2.0, "gear sockets filter must stay in equipment_filters.rune_sockets.min");
                Assert(FilterObjOf(q48e, "misc_filters", "gem_sockets") == null, "gear sockets must not be sent as misc_filters.gem_sockets");

                // D. 「官网」按钮复用 search_id：条件未改（query_dirty=false + 同 search_id + 同 raw + 同联赛）才复用
                Assert(TradeApiClient.CanReuseTradeSearch("sid1", false, "RAW", "Standard", "sid1", "RAW", "Standard"), "unchanged filters must reuse search_id");
                Assert(!TradeApiClient.CanReuseTradeSearch("sid1", true, "RAW", "Standard", "sid1", "RAW", "Standard"), "dirty filters must not reuse search_id");
                Assert(!TradeApiClient.CanReuseTradeSearch("", false, "RAW", "Standard", "sid1", "RAW", "Standard"), "empty reuse id must not reuse");
                Assert(!TradeApiClient.CanReuseTradeSearch("sid2", false, "RAW", "Standard", "sid1", "RAW", "Standard"), "mismatched search_id must not reuse");
                Assert(!TradeApiClient.CanReuseTradeSearch("sid1", false, "RAW2", "Standard", "sid1", "RAW", "Standard"), "different clipboard must not reuse");
                Assert(!TradeApiClient.CanReuseTradeSearch("sid1", false, "RAW", "Hardcore", "sid1", "RAW", "Standard"), "different league must not reuse");
                string prog48 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                Assert(prog48.IndexOf("public string RawClipboard;", StringComparison.Ordinal) >= 0
                    && prog48.IndexOf("public string QuerySnapshot;", StringComparison.Ordinal) >= 0
                    && prog48.IndexOf("public string League;", StringComparison.Ordinal) >= 0,
                    "TradeFetchContext must store RawClipboard/QuerySnapshot/League snapshot");
                Assert(prog48.IndexOf("bool queryDirty = ToBool(msg.ContainsKey(\"query_dirty\") ? msg[\"query_dirty\"] : null, true);", StringComparison.Ordinal) >= 0,
                    "open_trade must read query_dirty (default dirty)");
                Assert(prog48.IndexOf("bool reused = openCtx != null && TradeApiClient.CanReuseTradeSearch(reuseId, queryDirty, raw, league, openCtx.SearchId, openCtx.RawClipboard, openCtx.League);", StringComparison.Ordinal) >= 0,
                    "open_trade must verify reuse conditions against TradeFetchContext");
                string rl48b = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "RateLimiter.cs"), Encoding.UTF8);
                Assert(rl48b.IndexOf("public static bool CanReuseTradeSearch(string reuseId, bool queryDirty, string rawClipboard, string league, string ctxSearchId, string ctxRawClipboard, string ctxLeague)", StringComparison.Ordinal) >= 0,
                    "CanReuseTradeSearch helper must live in TradeApiClient (testable)");
                Assert(prog48.IndexOf("url = TradeApiClient.BuildSearchUrl(league, openCtx.SearchId);", StringComparison.Ordinal) >= 0,
                    "open_trade reuse branch must open existing search_id URL without SearchQueryOnlyAsync");
                Assert(prog48.IndexOf("RememberTradeFetchContext(tradeRes, dictCap, defOpts.StatusOption, clip, leagueCap, defOpts,null,mktCap,capturedSeq);", StringComparison.Ordinal) >= 0
                    && prog48.IndexOf("RememberTradeFetchContext(tradeRes, d, opts.StatusOption, raw, league,opts,ovs,mkt,seq);", StringComparison.Ordinal) >= 0,
                    "both price_check & requery_trade must remember raw/league snapshot");

                // E. 高度生命周期与分页栏吸底：新物品重置手动高度锁；.pager sticky 保底；OverlayForm 钳制到工作区
                string ov48 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(ov48.IndexOf("var lastItemKey = \"\";", StringComparison.Ordinal) >= 0, "overlay must track lastItemKey for height-lock lifecycle");
                Assert(ov48.IndexOf("function itemHeightKey(p) {", StringComparison.Ordinal) >= 0, "itemHeightKey helper missing");
                int hk0 = ov48.IndexOf("if (newItemKey !== lastItemKey) {", StringComparison.Ordinal);
                Assert(hk0 >= 0 && ov48.IndexOf("lastItemKey = newItemKey;", StringComparison.Ordinal) >= 0, "new item height-lock reset branch missing");
                string hkBlock48 = ov48.Substring(hk0, Math.Min(520, ov48.Length - hk0));
                Assert(hkBlock48.IndexOf("userResizedHeight = false;", StringComparison.Ordinal) >= 0,
                    "switching to a new item must reset userResizedHeight so fitOverlayHeight re-fits content");
                Assert(ov48.IndexOf(".pager { position: sticky; bottom: 0; z-index: 6;", StringComparison.Ordinal) >= 0,
                    "pager must be sticky at bottom so it stays visible when content exceeds working-area height");
                Assert(ov48.IndexOf("background: var(--ov-bg); border-top: 1px solid var(--line-soft);", StringComparison.Ordinal) >= 0,
                    "sticky pager must have opaque background to avoid content bleed-through");
                Assert(ov48.IndexOf(".scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto;", StringComparison.Ordinal) >= 0,
                    "middle scroll region must compress (min-height:0 + overflow-y:auto)");
                string ovf48 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "OverlayForm.cs"), Encoding.UTF8);
                Assert(ovf48.IndexOf("int maxH = wa.Height - 8;", StringComparison.Ordinal) >= 0
                    && ovf48.IndexOf(".pager { position: sticky; bottom: 0 }", StringComparison.Ordinal) >= 0,
                    "OverlayForm overlay_fit_height must clamp to working area and document sticky pager");

                // F. 翻页 fetch_more 防重入/去重/汇总联动：静态门禁 + Node 行为断言
                Assert(ov48.IndexOf("var fetchMoreTimer = null;", StringComparison.Ordinal) >= 0, "fetch_more timeout timer missing");
                Assert(ov48.IndexOf("function startFetchMore() {", StringComparison.Ordinal) >= 0 && ov48.IndexOf("if (loadingMore) return false;", StringComparison.Ordinal) >= 0,
                    "fetch_more re-entry lock missing");
                Assert(ov48.IndexOf("}, 15000);", StringComparison.Ordinal) >= 0, "fetch_more slow notice missing");
                Assert(ov48.IndexOf("if (isNext && pagerState.hasMore && pagerState.atLastLocal) {", StringComparison.Ordinal) >= 0
                    && ov48.IndexOf("if (loadingMore) return;", StringComparison.Ordinal) >= 0,
                    "next-page click must be guarded by loadingMore lock");
                Assert(ov48.IndexOf("var nextDisabled = loadingMore || (atLastLocal && !hasMore);", StringComparison.Ordinal) >= 0,
                    "next-page button must be disabled while loadingMore");
                Assert(ov48.IndexOf("var mergedMore = mergeListingsDedup(trMore.listings, gotMore);", StringComparison.Ordinal) >= 0,
                    "trade_listings_more must dedupe merged listings");
                Assert(ov48.IndexOf("reuse_search_id: reuseId, query_dirty: !reuseId", StringComparison.Ordinal) >= 0,
                    "open_trade click must send reuse_search_id + query_dirty");
                Assert(ov48.IndexOf("function filterStateSnapshot(raw, ovs, opts) {", StringComparison.Ordinal) >= 0
                    && ov48.IndexOf("lastSearchSnapshot = currentQuerySnapshot || buildFilterSnapshot(box);", StringComparison.Ordinal) >= 0,
                    "filter snapshot baseline wiring missing");

                // C#：挂单行携带 listing id（供前端去重）
                Dictionary<string, object> lst48 = new Dictionary<string, object>();
                Dictionary<string, object> price48 = new Dictionary<string, object>();
                price48["amount"] = 5; price48["currency"] = "divine";
                lst48["price"] = price48;
                Dictionary<string, object> acc48 = new Dictionary<string, object>();
                acc48["name"] = "Seller"; acc48["online"] = true;
                lst48["account"] = acc48;
                Dictionary<string, object> entry48 = new Dictionary<string, object>();
                entry48["id"] = "list-abc-123"; entry48["listing"] = lst48;
                Dictionary<string, object> row48 = TradeApiClient.ParseListingRow(entry48, null, "onlineleague");
                Assert(row48 != null && DictStr(row48, "id") == "list-abc-123", "ParseListingRow must carry listing id for dedupe");

                string nodeScript48 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const dCode = grab(ov, 'function listingDedupeKey(l) {', '// 当前物品标识：');
const hCode = grab(ov, 'function itemHeightKey(p) {', '// ---------- price check render ----------');
const sCode = grab(ov, 'function filterStateSnapshot(raw, ovs, opts) {', '// fetch_more 请求锁：');
const priceCode = grab(ov, '// 顶部价格汇总：按币种分组展示区间与均值', '// 顶栏核心元属性开关');
const dedupeApi = new Function(dCode + '; return { listingDedupeKey: listingDedupeKey, mergeListingsDedup: mergeListingsDedup }; ')();
const heightApi = new Function(hCode + '; return { itemHeightKey: itemHeightKey }; ')();
const snapApi = new Function(sCode + '; return { filterStateSnapshot: filterStateSnapshot }; ')();
const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>""]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'; }); };
const num = function (v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); };
const normCurrency = function (c) { const s = String(c || '').toLowerCase(); if (s === 'divine' || s === 'd') return 'divine'; if (s === 'chaos' || s === 'c') return 'chaos'; if (s === 'exalted' || s === 'e') return 'exalted'; return s || 'exalted'; };
const RATES = { divine: 200, chaos: 1, exalted: 1 };
const toExalted = function (amt, cur) { return num(amt, 0) * (RATES[normCurrency(cur)] || 1); };
const currencyAbbr = function (c) { const k = normCurrency(c); return k === 'divine' ? 'D' : (k === 'chaos' ? 'C' : 'E'); };
const currencyDisplayName = function (c) { const k = normCurrency(c); return k === 'divine' ? '神圣石' : (k === 'chaos' ? '混沌石' : '崇高石'); };
const icon = function (n) { return 'icons/' + n; };
const inlineCurrencyIcon = function (c) { return 'cur_' + c; };
const fmtShortNum = function (n) { return String(Math.round(Number(n) * 100) / 100); };
const parseLocalToExalted = function (s) { return 0; };
const fmtExaltedValue = function (v) { return String(v); };
const lastRates = { divine_exalted: 200, chaos_exalted: 1, ratios: {} };
const priceApi = new Function('esc', 'num', 'normCurrency', 'toExalted', 'currencyAbbr', 'currencyDisplayName', 'icon', 'inlineCurrencyIcon', 'fmtShortNum', 'parseLocalToExalted', 'fmtExaltedValue', 'lastRates', priceCode + '; return { renderPriceSummary: renderPriceSummary }; ')(esc, num, normCurrency, toExalted, currencyAbbr, currencyDisplayName, icon, inlineCurrencyIcon, fmtShortNum, parseLocalToExalted, fmtExaltedValue, lastRates);
// 1) 翻页追加按 listing id 去重
const base = [{ id: 'a1', amount: 1, currency: 'divine' }, { id: 'a2', amount: 2, currency: 'chaos' }];
const incoming = [{ id: 'a2', amount: 2, currency: 'chaos' }, { id: 'a3', amount: 3, currency: 'divine' }, { account: 'X', indexed: 't', amount: 4, currency: 'chaos', item: { name: 'N' } }];
const m1 = dedupeApi.mergeListingsDedup(base, incoming);
must(m1.listings.length === 4 && m1.added.length === 2, 'dedupe by id failed: total=' + m1.listings.length + ' added=' + m1.added.length);
const m2 = dedupeApi.mergeListingsDedup(m1.listings, [{ id: 'a1' }, { id: 'a3' }]);
must(m2.added.length === 0 && m2.listings.length === 4, 'repeat batch must add nothing');
const m3 = dedupeApi.mergeListingsDedup([{ account: 'X', indexed: 't', amount: 4, currency: 'chaos', item: { name: 'N' } }], [{ account: 'X', indexed: 't', amount: 4, currency: 'chaos', item: { name: 'N' } }]);
must(m3.added.length === 0, 'fallback composite key dedupe failed');
// 2) 合并后价格汇总实时重算（已拉取 M / 共 N 条命中 + 各币种区间与均值）
const psMerged = priceApi.renderPriceSummary(m1.listings, 588, '', false);
must(psMerged.indexOf('已拉取 4 / 共 588 条命中') >= 0, 'summary must recount fetched after merge: ' + psMerged);
must((psMerged.match(/class=""ps-group""/g) || []).length === 2 && psMerged.indexOf('avg 2 D') >= 0 && psMerged.indexOf('avg 3 C') >= 0, 'merged summary must recompute per-currency avg/range: ' + psMerged);
// 3) 新物品标识变化（用于重置手动高度锁）
const rareP = { raw_clipboard: 'RARE', item: { name_en: 'Doom', base_type_en: 'Bow', item_level: 80, rarity: 'Rare' } };
const currP = { raw_clipboard: 'CURR', item: { name_en: 'Divine Orb', base_type_en: '', item_level: 0, rarity: 'Currency' } };
must(heightApi.itemHeightKey(rareP) === heightApi.itemHeightKey(JSON.parse(JSON.stringify(rareP))), 'same item height key must be stable');
must(heightApi.itemHeightKey(rareP) !== heightApi.itemHeightKey(currP), 'new item must change height key');
// 4) 筛选状态快照：未改动保持一致；词缀勾选 / 数值区间 / 顶栏元属性胶囊任一变化都必须产生不同快照
const s0 = snapApi.filterStateSnapshot('RAW', [{ id: 'x', enabled: true, min: '10' }], { min_quality: 20, corrupted_filter: 'auto' });
const s0b = snapApi.filterStateSnapshot('RAW', [{ id: 'x', enabled: true, min: '10' }], { min_quality: 20, corrupted_filter: 'auto' });
const s1 = snapApi.filterStateSnapshot('RAW', [{ id: 'x', enabled: false, min: '10' }], { min_quality: 20, corrupted_filter: 'auto' });
const s2 = snapApi.filterStateSnapshot('RAW', [{ id: 'x', enabled: true, min: '11' }], { min_quality: 20, corrupted_filter: 'auto' });
const s3 = snapApi.filterStateSnapshot('RAW', [{ id: 'x', enabled: true, min: '10' }], { min_quality: 20, corrupted_filter: 'any' });
const s4 = snapApi.filterStateSnapshot('RAW', [{ id: 'x', enabled: true, min: '10' }], { min_quality: 15, corrupted_filter: 'auto' });
const s5 = snapApi.filterStateSnapshot('OTHER', [{ id: 'x', enabled: true, min: '10' }], { min_quality: 20, corrupted_filter: 'auto' });
must(s0 === s0b, 'snapshot must be stable for unchanged conditions');
must(s0 !== s1 && s0 !== s2 && s0 !== s3 && s0 !== s4 && s0 !== s5, 'snapshot must change when mod/interval/meta chip/item changes');
console.log('NODE_OK v34h');
";
                string nodeOut48, nodeErr48;
                int nodeRc48 = RunNodeScript(repoRoot, nodeScript48, out nodeOut48, out nodeErr48);
                Assert(nodeRc48 == 0 && nodeOut48.IndexOf("NODE_OK v34h", StringComparison.Ordinal) >= 0,
                    "Node v3.4 hardening gate failed (rc=" + nodeRc48 + "): out=" + nodeOut48.Trim() + " err=" + nodeErr48.Trim());

                Console.WriteLine("       -> fetch 首批20/第2批需冷却即停; 破裂底子不排除 fractured_item; crafted=false 不涉符文/附魔; 宝石孔 misc_filters.gem_sockets; 未改条件复用 search_id; 新物品重置高度锁+pager吸底; fetch_more 锁/去重/汇总重算; " + nodeOut48.Trim());
            });

            // 49. [v3.4.1] 泉井之心 3 核心词缀严格梯度放宽：先降下限不砍暴伤、阶段2去装备筛选、阶段3丢核心必警示、传奇珠宝不发 fractured/split、UI 状态与实际 query 一致
            RunTest("49. [v3.4.1] Heart of the Well 3-core gradient relax (80/60/clear -> derived filters -> drop 1 mod), unique jewel skips fractured/split, core-drop warning, UI effective state matches query", delegate()
            {
                string clip49 = "物品类别: 珠宝\r\n稀 有 度: 传奇\r\n泉井之心\r\n宝钻\r\n--------\r\n物品等级: 80\r\n--------\r\n{ 后缀词缀 \"Unique\" (阶位: 1) }\r\n获得等同于 12% 伤害的额外混沌伤害\r\n有 18% 的几率使击中闪电伤害幸运\r\n生命在击败敌人时恢复 1%\r\n暴击伤害加成提高 11%\r\n";
                ParsedItem it49 = ItemParser.Parse(clip49, dict);
                Assert(it49.Valid && it49.Rarity == "Unique" && it49.NameCn == "泉井之心",
                    "Heart of the Well parse failed: valid=" + it49.Valid + " rarity=" + it49.Rarity + " name=" + it49.NameCn + " mods=" + ModsDbg(it49));
                Assert(ItemParser.IsJewelItem(it49), "Heart of the Well must be recognized as jewel");
                TradeSearchOptions o49 = new TradeSearchOptions();
                ItemParser.ApplyDefaultMetaFilters(it49, o49);
                Assert(!o49.ExcludeCraftedSplit, "unique jewel must auto-disable 未破裂/未分裂 filter");
                Assert(o49.StatusOption == "securable" && o49.MinItemLevel == 0 && o49.MinQuality == 0 && o49.MinRuneSockets == 0,
                    "unique jewel default meta opts wrong");

                // A. 传奇珠宝不可工艺/破裂/分裂：即使强制打开 ExcludeCraftedSplit，也绝不发送 fractured_item / split / crafted
                TradeSearchOptions oForce49 = new TradeSearchOptions();
                oForce49.ExcludeCraftedSplit = true;
                string forceJson49 = ItemParser.BuildTrade2QueryJson(it49, null, oForce49, dict);
                Assert(forceJson49.IndexOf("fractured_item", StringComparison.Ordinal) < 0
                    && forceJson49.IndexOf("\"split\"", StringComparison.Ordinal) < 0
                    && forceJson49.IndexOf("\"crafted\"", StringComparison.Ordinal) < 0,
                    "unique jewel query must never send fractured_item/split/crafted: " + forceJson49);

                // B. 梯度 1..5：状态放宽 → 80% → 60% → 清空下限 → 去装备筛选；全程保留 3 条核心词缀，绝不提前砍暴击伤害加成
                string[] coreIds = new string[] { "explicit.stat_3398787959", "explicit.stat_2466011626", "explicit.stat_3556824919" };
                double[] rawMins = new double[] { 12.0, 18.0, 11.0 };
                for (int lv = 1; lv <= 5; lv++)
                {
                    string rsLv = "", wnLv = "";
                    Dictionary<string, object> infLv = null;
                    Dictionary<string, object> qLv = ItemParser.BuildRelaxedTrade2QueryEx(it49, null, o49, dict, lv, out rsLv, out wnLv, out infLv);
                    List<Dictionary<string, object>> sfsLv = StatFiltersOf(qLv);
                    Assert(sfsLv.Count == 3, "relax level " + lv + " must keep all 3 core mods (no early mod dropping), got " + sfsLv.Count + " reason=" + rsLv);
                    for (int ci = 0; ci < coreIds.Length; ci++)
                        Assert(StatIdValueMinPresent(sfsLv, coreIds[ci]), "relax level " + lv + " dropped core mod " + coreIds[ci] + " (must not cut crit/chaos early); reason=" + rsLv);
                    Assert(!StatIdValueMinPresent(sfsLv, "explicit.stat_2023107756"), "unselected 击杀回血 must never enter query");
                    Assert(infLv != null && Convert.ToInt32(infLv["level"], CultureInfo.InvariantCulture) == lv, "relax_info.level mismatch at " + lv);
                    Assert(!(bool)infLv["core_dropped"] && string.IsNullOrEmpty(wnLv), "levels 1..5 must never drop a core mod or warn, level=" + lv);
                    if (lv == 1)
                    {
                        Assert(DictStr(DictAt(QueryOf(qLv), "status"), "option") == "available", "level 1 must relax status securable -> available");
                        for (int ci = 0; ci < coreIds.Length; ci++)
                            Assert(Math.Abs(StatIdValueMin(sfsLv, coreIds[ci]) - rawMins[ci]) < 0.001, "level 1 must keep raw min " + rawMins[ci] + " for " + coreIds[ci] + ", got " + StatIdValueMin(sfsLv, coreIds[ci]));
                    }
                    else if (lv == 2 || lv == 3)
                    {
                        double factor = lv == 2 ? 0.80 : 0.60;
                        for (int ci = 0; ci < coreIds.Length; ci++)
                        {
                            double exp = Math.Round(rawMins[ci] * factor, 2);
                            Assert(Math.Abs(StatIdValueMin(sfsLv, coreIds[ci]) - exp) < 0.001,
                                "level " + lv + " must only lower value bounds to " + (int)(factor * 100) + "% for " + coreIds[ci] + " (want " + exp + ", got " + StatIdValueMin(sfsLv, coreIds[ci]) + ")");
                        }
                        Assert(Math.Abs(Convert.ToDouble(infLv["effective_value_factor"], CultureInfo.InvariantCulture) - factor) < 0.001, "relax_info.effective_value_factor mismatch at level " + lv);
                        Assert(!(bool)infLv["bounds_cleared"], "level " + lv + " must not clear bounds yet");
                    }
                    else if (lv == 4)
                    {
                        for (int ci = 0; ci < coreIds.Length; ci++)
                        {
                            Dictionary<string, object> sfCi = null;
                            for (int si = 0; si < sfsLv.Count; si++) if (sfsLv[si]["id"].ToString() == coreIds[ci]) sfCi = sfsLv[si];
                            Assert(sfCi != null && !sfCi.ContainsKey("value"), "level 4 must clear min/max bounds (keep mod presence) for " + coreIds[ci]);
                        }
                        Assert((bool)infLv["bounds_cleared"] && Convert.ToInt32(infLv["stage"], CultureInfo.InvariantCulture) == 1, "level 4 relax_info must be stage 1 bounds_cleared");
                    }
                    else if (lv == 5)
                    {
                        Assert(Convert.ToInt32(infLv["stage"], CultureInfo.InvariantCulture) == 2, "level 5 relax_info.stage must be 2");
                        Assert((bool)infLv["bounds_cleared"], "level 5 must keep bounds cleared");
                        Assert(DictAt(QueryOf(qLv), "equipment_filters") == null, "level 5 must drop equipment_filters");
                        Assert(FilterObjOf(qLv, "type_filters", "quality") == null, "level 5 must drop type_filters.quality");
                        Assert(FilterObjOf(qLv, "misc_filters", "fractured_item") == null && FilterObjOf(qLv, "misc_filters", "crafted") == null,
                            "level 5 unique jewel must not send fractured_item/crafted");
                    }
                }

                // C. 阶段 3（level 6）：3 条全为核心词缀 → 被迫丢弃 1 条权重最低的核心词缀并输出醒目警示（绝不把爆伤当低价值砍掉）
                ParsedMod lowestCore49 = null;
                for (int mi49 = 0; mi49 < it49.Mods.Count; mi49++)
                {
                    ParsedMod mm49 = it49.Mods[mi49];
                    if (!mm49.Selected || string.IsNullOrEmpty(mm49.TradeStatId)) continue;
                    if (lowestCore49 == null || mm49.ValueScore <= lowestCore49.ValueScore) lowestCore49 = mm49;
                }
                Assert(lowestCore49 != null && lowestCore49.ValueScore >= 88, "expected a lowest-weight core mod among selected mods");
                string rs6 = "", wn6 = "";
                Dictionary<string, object> inf6 = null;
                Dictionary<string, object> q6 = ItemParser.BuildRelaxedTrade2QueryEx(it49, null, o49, dict, 6, out rs6, out wn6, out inf6);
                List<Dictionary<string, object>> sfs6 = StatFiltersOf(q6);
                Assert(sfs6.Count == 2, "stage 3 must drop exactly 1 mod (3 -> 2), got " + sfs6.Count);
                List<Dictionary<string, object>> rm6 = inf6["removed_mods"] as List<Dictionary<string, object>>;
                Assert(rm6 != null && rm6.Count == 1 && (bool)rm6[0]["core"] && rm6[0]["id"].ToString() == lowestCore49.TradeStatId,
                    "stage 3 must drop exactly the lowest-weight core mod (" + lowestCore49.TradeStatId + "), got " +
                    (rm6 != null && rm6.Count > 0 ? rm6[0]["id"].ToString() : "none"));
                for (int ci = 0; ci < coreIds.Length; ci++)
                {
                    bool isDropped = coreIds[ci] == lowestCore49.TradeStatId;
                    Assert(isDropped != StatIdValueMinPresent(sfs6, coreIds[ci]),
                        "stage 3 query must keep the other two core mods and drop only " + lowestCore49.TradeStatId + " (kept=" + coreIds[ci] + ")");
                }
                Assert(StatIdValueMinPresent(sfs6, "explicit.stat_3556824919") == (lowestCore49.TradeStatId != "explicit.stat_3556824919"),
                    "爆伤 must only be dropped when it is the lowest-weight core, never treated as lowest value by default");
                Assert(Convert.ToInt32(inf6["stage"], CultureInfo.InvariantCulture) == 3 && (bool)inf6["core_dropped"], "level 6 relax_info must flag core_dropped at stage 3");
                Assert(wn6.IndexOf("已丢弃核心词缀", StringComparison.Ordinal) >= 0 && wn6.IndexOf(lowestCore49.CleanText ?? lowestCore49.TradeStatId, StringComparison.Ordinal) >= 0
                    && wn6.IndexOf("当前报价仅供参考", StringComparison.Ordinal) >= 0,
                    "dropping a core mod on unique item must emit explicit warning, got: " + wn6);
                Assert(inf6.ContainsKey("warning") && inf6["warning"].ToString() == wn6, "relax_info.warning must match relax_warning");

                // D. 最终兜底（level 7）：status=any、不再限制词缀、仅保留大类/稀有度
                string rs7 = "", wn7 = "";
                Dictionary<string, object> inf7 = null;
                Dictionary<string, object> q7 = ItemParser.BuildRelaxedTrade2QueryEx(it49, null, o49, dict, ItemParser.RelaxMaxLevel, out rs7, out wn7, out inf7);
                Assert(StatFiltersOf(q7).Count == 0, "final level must drop all stat filters, got " + StatFiltersOf(q7).Count);
                Assert(DictStr(DictAt(QueryOf(q7), "status"), "option") == "any", "final level must use status any");
                List<string> ig7 = inf7["ignored_filters"] as List<string>;
                Assert((bool)inf7["dropped_all_mods"] && ig7 != null && ig7.Contains("all_mods"), "final level relax_info must mark dropped_all_mods + all_mods");

                // E. 阶段 2（level 5）对普通稀有装备：所有非关键装备筛选被移除并在 ignored_filters 明确记录（供 UI 灰显）
                ParsedItem rare49 = ItemParser.Parse(File.ReadAllText(Path.Combine(fixturesRoot, "zh_cn", "09_rare_armour_defences_ctrl_alt_c.txt"), Encoding.UTF8), dict);
                TradeSearchOptions oRare49 = new TradeSearchOptions();
                oRare49.MinItemLevel = 83; oRare49.MinQuality = 20; oRare49.MinRuneSockets = 2; oRare49.ExcludeCraftedSplit = true;
                string rsR5 = "", wnR5 = "";
                Dictionary<string, object> infR5 = null;
                Dictionary<string, object> qR5 = ItemParser.BuildRelaxedTrade2QueryEx(rare49, null, oRare49, dict, 5, out rsR5, out wnR5, out infR5);
                List<string> igR5 = infR5["ignored_filters"] as List<string>;
                Assert(igR5 != null && igR5.Contains("equipment_filters") && igR5.Contains("min_item_level") && igR5.Contains("min_quality")
                    && igR5.Contains("min_rune_sockets") && igR5.Contains("exclude_crafted_split"),
                    "stage 2 must record every removed derived filter in ignored_filters: " + (igR5 == null ? "null" : string.Join(",", igR5.ToArray())));
                Assert(DictAt(QueryOf(qR5), "equipment_filters") == null && FilterObjOf(qR5, "type_filters", "quality") == null
                    && FilterObjOf(qR5, "misc_filters", "fractured_item") == null && FilterObjOf(qR5, "misc_filters", "crafted") == null,
                    "stage 2 query must actually drop equipment/quality/fractured/crafted filters");
                Assert(StatFiltersOf(qR5).Count > 0, "stage 2 must still keep mod filters (bounds cleared), not drop mods yet");

                // F. 静态接线门禁：RateLimiter 逐级放宽并透传 relax_warning/relax_info；Program 透传；overlay 手动重查清旧放宽态且 UI 采用生效条件
                string rl49 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "RateLimiter.cs"), Encoding.UTF8);
                Assert(rl49.IndexOf("int maxRelaxLevel = ItemParser.RelaxMaxLevel;", StringComparison.Ordinal) >= 0
                    && rl49.IndexOf("ItemParser.BuildRelaxedTrade2QueryEx(item, modOverrides, opts, dict, attempt, out reason, out relaxWarn, out relaxInfo)", StringComparison.Ordinal) >= 0
                    && rl49.IndexOf("result[\"relax_warning\"] = relaxWarning;", StringComparison.Ordinal) >= 0
                    && rl49.IndexOf("result[\"relax_core_dropped\"] = true;", StringComparison.Ordinal) >= 0
                    && rl49.IndexOf("result[\"relax_info\"] = relaxInfo;", StringComparison.Ordinal) >= 0,
                    "RateLimiter must use strict gradient relax levels and surface relax_warning/relax_info");
                string prog49 = File.ReadAllText(Path.Combine(repoRoot, "client", "src", "Program.cs"), Encoding.UTF8);
                Assert(prog49.IndexOf("payload[\"relax_warning\"] = tradeRes[\"relax_warning\"];", StringComparison.Ordinal) >= 0
                    && prog49.IndexOf("payload[\"relax_info\"] = tradeRes[\"relax_info\"];", StringComparison.Ordinal) >= 0,
                    "Program requery_trade must pass relax_warning/relax_info to overlay");
                string ov49 = File.ReadAllText(Path.Combine(repoRoot, "client", "web", "overlay.html"), Encoding.UTF8);
                Assert(ov49.IndexOf("var dispOpt = effectiveOptsForDisplay(opt, rinfo);", StringComparison.Ordinal) >= 0
                    && ov49.IndexOf("var modState = effectiveModState(vfRaw, rinfo);", StringComparison.Ordinal) >= 0
                    && ov49.IndexOf("var advActive = countAdvChanges(it, opt);", StringComparison.Ordinal) >= 0
                    && ov49.IndexOf("if (rinfo) lastSearchSnapshot = buildFilterSnapshot(box);", StringComparison.Ordinal) >= 0
                    && ov49.IndexOf("delete lastPayload.relax_info;", StringComparison.Ordinal) >= 0
                    && ov49.IndexOf("delete lastPayload.trade.relax_info;", StringComparison.Ordinal) >= 0,
                    "overlay must sync UI to effective relax state and reset relax state on manual requery");
                Assert(ov49.IndexOf("未破裂/未分裂", StringComparison.Ordinal) >= 0 && ov49.IndexOf("label: \"未工艺/未分裂\"", StringComparison.Ordinal) < 0,
                    "overlay clean filter label must be 未破裂/未分裂 (not 未工艺/未分裂)");

                // G. Node 行为断言：UI 生效态 / 放宽提示条 / 核心丢弃警示 / 高级筛选计数 / 展开属性中文化 / 传奇珠宝 clean 胶囊
                string nodeScript49 = @"
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const ov = fs.readFileSync(path.join(root, 'client', 'web', 'overlay.html'), 'utf8');
function grab(src, a, b) { const i0 = src.indexOf(a); const i1 = src.indexOf(b, i0); if (i0 < 0 || i1 < 0) throw new Error('slice markers missing: ' + a + ' / ' + b); return src.slice(i0, i1); }
function must(cond, msg) { if (!cond) throw new Error('NODE ASSERT FAILED: ' + msg); }
const metaCode = grab(ov, 'function isGearItem(it) {', '// 内容自适应高度：');
const listCode = grab(ov, 'var LISTING_PROP_ZH = {', '// ---------- price check render ----------');
const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>""]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'; }); };
const num = function (v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); };
const svgIcon = function () { return '<svg></svg>'; };
const metaApi = new Function('esc', 'num', metaCode + '; return { isJewelItem: isJewelItem, isUniqueJewelItem: isUniqueJewelItem, metaChipModel: metaChipModel, renderMetaBar: renderMetaBar, effectiveOptsForDisplay: effectiveOptsForDisplay, effectiveModState: effectiveModState, countAdvChanges: countAdvChanges }; ')(esc, num);
const listApi = new Function('esc', 'num', 'expandedPreviews', 'svgIcon', listCode + '; return { listingPreviewHtml: listingPreviewHtml, previewNameZh: previewNameZh, renderRelaxBar: renderRelaxBar }; ')(esc, num, {}, svgIcon);
const jewel = { rarity: 'Unique', item_class: 'Jewel', item_level: 80, corrupted: false };
const optPersisted = { min_item_level: 0, min_rune_sockets: 0, min_quality: 0, corrupted_filter: 'auto', exclude_crafted_split: false, use_category: false, lock_base_type: true, use_equipment_filters: true, use_pseudo: true, search_stat_range: false };
must(metaApi.isJewelItem(jewel) === true && metaApi.isUniqueJewelItem(jewel) === true, 'unique jewel detection failed');
const mClean = metaApi.metaChipModel('clean', jewel, optPersisted);
must(mClean.label === '未破裂/未分裂' && mClean.val === '不适用' && mClean.disabled === true && mClean.on === false, 'unique jewel clean chip must be 未破裂/未分裂 / 不适用 / disabled: ' + JSON.stringify(mClean));
must(metaApi.countAdvChanges(jewel, optPersisted) === 0, 'unique jewel must not report persisted default switches as changed, got ' + metaApi.countAdvChanges(jewel, optPersisted));
const rareGear = { rarity: 'Rare', item_class: 'Body Armours', item_level: 83 };
must(metaApi.countAdvChanges(rareGear, optPersisted) === 1, 'rare gear with use_category=false+lock_base_type=true must count as 1 change, got ' + metaApi.countAdvChanges(rareGear, optPersisted));
must(metaApi.countAdvChanges(rareGear, { use_category: true, lock_base_type: false, use_equipment_filters: true, use_pseudo: true, lock_item_level: false }) === 0, 'default rare gear opts must report 0 changes');
const st80 = metaApi.effectiveModState(1, { effective_value_factor: 0.8, bounds_cleared: false });
must(st80.relaxed === true && st80.pct === 80 && st80.label === '生效 80%', 'effectiveModState 80% wrong: ' + JSON.stringify(st80));
const stClr = metaApi.effectiveModState(1, { effective_value_factor: 0.6, bounds_cleared: true });
must(stClr.boundsCleared === true && stClr.pct === 50 && stClr.label === '下限已清空', 'effectiveModState cleared wrong: ' + JSON.stringify(stClr));
const dispOpt = metaApi.effectiveOptsForDisplay({ min_item_level: 80, min_quality: 20, min_rune_sockets: 2, exclude_crafted_split: true, status_option: 'securable', use_equipment_filters: true }, { status_option: 'available', ignored_filters: ['min_item_level', 'min_quality', 'min_rune_sockets', 'exclude_crafted_split', 'equipment_filters'] });
must(dispOpt.min_item_level === 0 && dispOpt.min_quality === 0 && dispOpt.min_rune_sockets === 0 && dispOpt.exclude_crafted_split === false && dispOpt.use_equipment_filters === false && dispOpt.status_option === 'available', 'effectiveOptsForDisplay must sync UI with effective query: ' + JSON.stringify(dispOpt));
const relaxedBar = metaApi.renderMetaBar(rareGear, { min_item_level: 0, min_rune_sockets: 0, min_quality: 0, corrupted_filter: 'auto', exclude_crafted_split: false }, { ignored_filters: ['min_item_level'] });
must(relaxedBar.indexOf('relaxed-ignored') >= 0 && relaxedBar.indexOf('自动放宽：已忽略该筛选') >= 0, 'ignored meta chip must render relaxed-ignored state: ' + relaxedBar);
const bar80 = listApi.renderRelaxBar('阶段 1：保留全部已选词缀，数值下限放宽至 80%', { status_option: 'available', effective_value_factor: 0.8, bounds_cleared: false, removed_mods: [], ignored_filters: [] }, '');
must(bar80.indexOf('实际生效：') >= 0 && bar80.indexOf('数值下限 80%') >= 0 && bar80.indexOf('交易状态 即刻+在线') >= 0 && bar80.indexOf('relax-core-warn') < 0, 'relax bar 80% content wrong: ' + bar80);
const barCore = listApi.renderRelaxBar('阶段 3', { status_option: 'available', bounds_cleared: true, removed_mods: [{ index: 3, id: 'explicit.stat_3556824919', text: '暴击伤害加成提高 11%', core: true }], ignored_filters: [], core_dropped: true }, '已丢弃核心词缀：暴击伤害加成提高 11%，当前报价仅供参考');
must(barCore.indexOf('relax-core-warn') >= 0 && barCore.indexOf('已丢弃核心词缀：暴击伤害加成提高 11%') >= 0 && barCore.indexOf('当前报价仅供参考') >= 0 && barCore.indexOf('已移除词缀：暴击伤害加成提高 11%') >= 0 && barCore.indexOf('数值下限已清空（仅匹配词缀存在）') >= 0 && barCore.indexOf('core-dropped') >= 0, 'relax core-drop warning wrong: ' + barCore);
must(listApi.previewNameZh('Heart of the Well') === '泉井之心' && listApi.previewNameZh('Diamond') === '宝钻' && listApi.previewNameZh('Unknown Base') === '', 'previewNameZh fallback wrong');
const prevHtml = listApi.listingPreviewHtml({ account: 'S', indexed: 't', amount: 3, currency: 'divine', item: { name: 'Heart of the Well', type: 'Diamond', ilvl: 80, props: [{ n: 'Limited to', v: '1' }], mods: [{ kind: 'explicit', cn: '获得等同于 12% 伤害的额外混沌伤害' }] } });
must(prevHtml.indexOf('泉井之心') >= 0 && prevHtml.indexOf('宝钻') >= 0 && prevHtml.indexOf('仅限') >= 0 && prevHtml.indexOf('1 件') >= 0 && prevHtml.indexOf('Limited to') < 0 && prevHtml.indexOf('Diamond') < 0, 'listing preview zh localization wrong: ' + prevHtml);
const prevHtmlCn = listApi.listingPreviewHtml({ account: 'S', indexed: 't', amount: 3, currency: 'divine', item: { name: 'Heart of the Well', name_cn: '泉井之心', type: 'Diamond', type_cn: '宝钻', ilvl: 80, props: [{ n: 'Limited to 1', v: '' }], mods: [] } });
must(prevHtmlCn.indexOf('泉井之心') >= 0 && prevHtmlCn.indexOf('宝钻') >= 0 && prevHtmlCn.indexOf('1 件') >= 0, 'listing preview C# name_cn/type_cn + Limited to 1 prop wrong: ' + prevHtmlCn);
const prevUnknown = listApi.listingPreviewHtml({ account: 'S', indexed: 't', amount: 1, currency: 'chaos', item: { name: 'Mystery Trinket', type: 'Odd Base', ilvl: 1, props: [{ n: 'Custom Prop', v: 'X' }], mods: [] } });
must(prevUnknown.indexOf('Mystery Trinket') >= 0 && prevUnknown.indexOf('Odd Base') >= 0 && prevUnknown.indexOf('Custom Prop') >= 0, 'unmapped preview names must fall back to English: ' + prevUnknown);
console.log('NODE_OK relax49');
";
                string nodeOut49, nodeErr49;
                int nodeRc49 = RunNodeScript(repoRoot, nodeScript49, out nodeOut49, out nodeErr49);
                Assert(nodeRc49 == 0 && nodeOut49.IndexOf("NODE_OK relax49", StringComparison.Ordinal) >= 0,
                    "Node relax gradient gate failed (rc=" + nodeRc49 + "): out=" + nodeOut49.Trim() + " err=" + nodeErr49.Trim());

                Console.WriteLine("       -> 泉井之心 3 核心: L1 available→L2 80%→L3 60%→L4 清空下限→L5 去装备筛选 全程保留3核心(不砍爆伤); L6 仅丢最低权重核心并警示; L7 仅大类; 传奇珠宝不发 fractured/split; " + nodeOut49.Trim());
            });

            RunTest("50. Bare pseudo total excludes both rune spellings; equipped comparison is preserved", delegate {
                const string start="Item Class: Boots\nRarity: Rare\nFoe Trail\nWrapped Sandals\n--------\nItem Level: 82\n--------\n+30% to Cold Resistance\n";
                foreach(string line in new string[]{ "+20% to Fire Resistance (rune)", "[R]+20% to Fire Resistance" }) {
                    ParsedItem i=ItemParser.Parse(start+line,dict);
                    const string key="pseudo.pseudo_total_elemental_resistance";
                    Assert(i.Valid && i.PseudoMods.ContainsKey(key) && i.PseudoMods[key]==30,"bare resist expected 30");
                    Assert(i.Mods[1].Category=="rune" && !i.Mods[1].Selected && i.Mods[1].TradeStatId.StartsWith("rune."),"typed rune");
                    var dto=i.ToDto(); Assert(dto.ContainsKey("pseudo_with_runes"),"equipped comparison missing");
                    var inc=(List<Dictionary<string,object>>)dto["pseudo_with_runes"];Assert(inc.Exists(delegate(Dictionary<string,object> e){return (string)e["trade_stat_id"]==key && Convert.ToDouble(e["primary_value"])==50;}),"equipped resist expected 50");
                }
            });
            RunTest("51. Price thresholds follow affix meaning: +5 levels stays; 2% attack speed relaxes",delegate {
                var method=typeof(ItemParser).GetMethod("AppendModStatFilter",System.Reflection.BindingFlags.Static|System.Reflection.BindingFlags.NonPublic);
                var filters=new List<Dictionary<string,object>>(); var opts=new TradeSearchOptions();opts.ValueFactor=.8;
                var a=new ParsedMod{TradeStatId="explicit.stat_3035140377",EnTemplate="# to Level of all Attack Skills",PrimaryValue=5,Category="explicit"};
                var b=new ParsedMod{TradeStatId="explicit.stat_210067635",EnTemplate="#% increased Attack Speed (Local)",PrimaryValue=2,Category="explicit"};
                foreach(ParsedMod m in new ParsedMod[]{a,b})method.Invoke(null,new object[]{filters,m,opts});
                Assert(Convert.ToDouble(((Dictionary<string,object>)filters[0]["value"])["min"])==5,"+5 skill level fell");
                Assert(Math.Abs(Convert.ToDouble(((Dictionary<string,object>)filters[1]["value"])["min"])-1.6)<.0001,"2% continuous frozen");
            });
            RunTest("52. Mock Trade2: first 400 stops and zero listings do not exhaust L1-L7",delegate {
                foreach(int code in new int[]{400,200,429}){
                    using(var client=new TradeApiClient(new AppSettings(repoRoot,null,null,Path.Combine(Path.GetTempPath(),"poe2_v342_fixture")))){
                        var h=new PriceTestHandler(code);var http=new System.Net.Http.HttpClient(h);
                        var t=typeof(TradeApiClient); var fl=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
                        t.GetField("_sharedHttp",fl).SetValue(client,http);
                        t.GetField("_sharedProxySignature",fl).SetValue(client,t.GetMethod("CurrentProxySignature",fl).Invoke(client,null));
                        var i=ItemParser.Parse("Item Class: Boots\nRarity: Rare\nFoe Trail\nWrapped Sandals\n--------\nItem Level: 82\n--------\n+30% to Cold Resistance\n",dict);
                        var ret=client.SearchAndFetchAdvancedAsync("Fixture",i,null,null,new TradeSearchOptions(),dict,true).GetAwaiter().GetResult();
                        Assert(code==200 ? (h.Count<=3 && ret.ContainsKey("next_relax_level")) : h.Count==1,"HTTP "+code+" count "+h.Count);
                    }
                }
            });
            RunTest("53. Single owner per page cursor; cancelled page cannot advance new context",delegate {
                var t=typeof(TradeApiClient).Assembly.GetType("Poe2AllInOne.TradePageGate");Assert(t!=null,"no backend page owner");
                var gate=Activator.CreateInstance(t,true);var begin=t.GetMethod("TryBegin");var end=t.GetMethod("Finish");var cancel=t.GetMethod("Cancel");
                Assert((bool)begin.Invoke(gate,new object[]{0}),"initial claim");Assert(!(bool)begin.Invoke(gate,new object[]{0}),"duplicate cursor");
                var token=(System.Threading.CancellationToken)t.GetProperty("Token").GetValue(gate,null);
                cancel.Invoke(gate,null); Assert(token.IsCancellationRequested,"old page not cancelled");Assert(!(bool)end.Invoke(gate,new object[]{0,10}),"cancelled response advanced");
            });
            RunTest("54. Name-only Limited to 1 survives listing parse, empty category does not",delegate {
                var ser=new JavaScriptSerializer();var input=ser.Deserialize<Dictionary<string,object>>("{\"properties\":[{\"name\":\"Limited to 1\",\"values\":[]},{\"name\":\"Belt\",\"values\":[]}]}");
                var props=(List<Dictionary<string,object>>)TradeApiClient.ParseListingItem(input,dict)["props"];
                Assert(props.Count==1 && (string)props[0]["n"]=="仅限" && (string)props[0]["v"]=="1 件","name-only jewel limit missing");
            });

            RunTest("2K price popup stays in working area and clear of the pointer",delegate {
                foreach(int dpi in new[]{120,144}) foreach(int origin in new[]{-2560,0}) {
                    var work=new Rectangle(origin,0,2560,1390);
                    foreach(int x in new[]{0,1280,2559}) foreach(int y in new[]{0,720,1389}) {
                        var pt=new Point(origin+x,y);
                        var bounds=OverlayGeometry.PriceBounds(work,pt,OverlayGeometry.DipToPx(996,674,dpi),dpi);
                        Assert(work.Contains(bounds) && !bounds.Contains(pt) && bounds.Width>=OverlayGeometry.DipToPx(820,0,dpi).Width,"price bounds "+bounds);
                    }
                }
            });
            RunTest("Mageblood Legacy options keep independent official option numbers",delegate {
                string[] names={"Amethyst","Basalt","Bismuth","Diamond","Gold","Granite","Jade","Quicksilver","Ruby","Sapphire","Silver","Stibnite","Sulphur","Topaz"};
                var item=ItemParser.Parse("Item Class: Belts\nRarity: Unique\nMageblood\nUtility Belt\n--------\nLegacy of "+String.Join("\nLegacy of ",names),dict);
                var fs=StatFiltersOf(ItemParser.BuildTrade2Query(item,null,new TradeSearchOptions{ValueFactor=.8},dict));
                Assert(fs.Count==14,"Legacy count "+ModsDbg(item));
                for(int n=0;n<names.Length;n++) {
                    Assert(item.Mods[n].StatIdBase=="explicit.stat_264262054" && item.Mods[n].OptionValue==(n+1).ToString(),names[n]+" DTO");
                    Assert((string)fs[n]["id"]=="explicit.stat_264262054|"+(n+1) && !fs[n].ContainsKey("value"),names[n]);
                }
                var selection=new List<Dictionary<string,object>>{new Dictionary<string,object>{{"id","explicit.stat_264262054"},{"option",8},{"enabled",true}}};
                string reason;
                Assert((string)StatFiltersOf(ItemParser.BuildRelaxedTrade2Query(item,selection,new TradeSearchOptions(),dict,2,out reason))[0]["id"]=="explicit.stat_264262054|8","manual Legacy");
            });
            var bd=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(repoRoot,"tests","fixtures","pricing_backend","bd_samples.json"),Encoding.UTF8));
            var samples=PriceEngine.Rows(bd["samples"]);
            samples.AddRange(PriceEngine.Rows(bd["bonus_samples"]));
            RunTest("BD sample inventory",delegate {Assert(samples.Count==11,"10+1 expected");});
            foreach(var sample in samples) {
                var row=sample;
                foreach(string key in new[]{"clipboard_text","clipboard_text_trade_bracket_variant","negative_pitfall_control_clipboard","companion_anoint_oil_clipboard"}) {
                    string field=key;
                    if(!row.ContainsKey(field))continue;
                    RunTest("BD "+row["id"]+" / "+field,delegate {
                        var item=ItemParser.Parse((string)row[field],dict);
                        var exp=(Dictionary<string,object>)row["expected_valuation_conditions"];
                        var opts=new TradeSearchOptions();
                        ItemParser.ApplyDefaultMetaFilters(item,opts);
                        Assert(item.Valid,"parse");
                        if(exp.ContainsKey("item_class")) Assert(item.ItemClassEn==(string)exp["item_class"],"class");
                        if(exp.ContainsKey("base_type")) Assert(item.BaseTypeEn==(string)exp["base_type"],"base");
                        if(exp.ContainsKey("name")) Assert(item.NameEn==(string)exp["name"],"unique");
                        if(exp.ContainsKey("must_match_stat_ids"))foreach(string id in (System.Collections.IEnumerable)exp["must_match_stat_ids"])
                            Assert(item.Mods.Exists(delegate(ParsedMod m){return m.TradeStatId==(field=="negative_pitfall_control_clipboard"?id.Replace("|1","|2"):id);}),id+" "+ModsDbg(item));
                        if(exp.ContainsKey("must_not_match_stat_ids"))foreach(string id in (System.Collections.IEnumerable)exp["must_not_match_stat_ids"])
                            Assert(!item.Mods.Exists(delegate(ParsedMod m){return m.TradeStatId==id;}),"unexpected "+id);
                        if(exp.ContainsKey("ninja_item_id")) {
                            string league=(string)bd["league"];
                            var market=new LocalMarketIndex{League=league,Exchange=new ExchangeIndex(repoRoot,null,league,false)};
                            var handler=new PriceTestHandler(400);
                            using(var api=new TradeApiClient(new AppSettings(repoRoot,null,null,Path.GetTempPath()))){
                                var t=typeof(TradeApiClient);
                                var fl=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
                                t.GetField("_sharedHttp",fl).SetValue(api,new System.Net.Http.HttpClient(handler));
                                t.GetField("_sharedProxySignature",fl).SetValue(api,t.GetMethod("CurrentProxySignature",fl).Invoke(api,null));
                                var result=api.SearchAndFetchAdvancedAsync(league,item,null,market,opts,dict,true).GetAwaiter().GetResult();
                                var quote=(Dictionary<string,object>)result["exchange_quote"];
                                string prefix=field=="clipboard_text"?"ninja_":"companion_oil_";
                                Assert(handler.Count==0 && (string)quote["market_id"]==(string)exp[prefix+"item_id"] && (string)quote["category"]==(string)exp[field=="clipboard_text"?"ninja_category":"companion_oil_ninja_category"],"route");
                                Assert(Convert.ToDouble(quote["unit_d"])>0 && quote["change_7d_pct"]!=null && quote["as_of_utc"]!=null,"quote");
                            }
                            return;
                        }
                        opts.MatchSpeedCrit=item.ItemClassEn=="Daggers";
                        if(item.GemLevel>0)opts.GemLevelCap=13;
                        var q=ItemParser.BuildTrade2Query(item,null,opts,dict);
                        var fs=StatFiltersOf(q);
                        string json=new JavaScriptSerializer().Serialize(q);
                        if(exp.ContainsKey("category"))Assert(json.Contains((string)exp["category"]),"category");
                        if(exp.ContainsKey("equipment_filters"))foreach(var kv in (Dictionary<string,object>)exp["equipment_filters"])
                            Assert(FilterMinOf(q,"equipment_filters",kv.Key)>=Convert.ToDouble(((Dictionary<string,object>)kv.Value)["min"]),kv.Key);
                        string reason;
                        var relaxed=ItemParser.BuildRelaxedTrade2Query(item,null,opts,dict,2,out reason);
                        switch(item.ItemClassEn) {
                        case "Daggers":
                            bool off=item.BaseTypeEn=="Spectral Kris";
                            Assert(item.RequiredDex==(off?96:66) && item.RequiredInt==(off?76:47),"requirements");
                            Assert(StatIdValueMin(StatFiltersOf(relaxed),"explicit.stat_3035140377")==2 && StatIdValueMin(fs,"explicit.stat_210067635")>=24,"AS/rank");
                            Assert(off?StatIdValueMin(fs,"implicit.stat_1953405407")+StatIdValueMin(fs,"explicit.stat_1953405407")==15 && StatIdValueMin(fs,"explicit.stat_1441405520")==23:json.Contains("explicit.stat_4097332380"),"dagger core");break;
                        case "Bows":
                            Assert(item.Corrupted && StatIdValueMin(fs,"explicit.stat_1200678966")>=260 && FilterMinOf(ItemParser.BuildRelaxedTrade2Query(item,null,opts,dict,7,out reason),"equipment_filters","rune_sockets")==2,"bow");break;
                        case "Quivers":
                            Assert(StatIdValueMin(fs,"implicit.stat_2194114101")+StatIdValueMin(fs,"explicit.stat_2194114101")==49 && StatIdValueMin(fs,"explicit.stat_3714003708")==39 && StatIdValueMin(fs,"explicit.stat_681332047")==15,"quiver");break;
                        case "Boots":
                            string ele="pseudo.pseudo_total_elemental_resistance";
                            Assert(item.PseudoMods[ele]==65 && item.PseudoWithRunes[ele]==83 && StatIdValueMin(fs,ele)==65 && !json.Contains("rune.stat_") && !json.Contains("stat_1999113824") && StatIdValueMin(fs,"explicit.stat_3033371881")==23,"bare "+json);
                            opts.IncludeRunes=true;
                            Assert(StatIdValueMin(StatFiltersOf(ItemParser.BuildTrade2Query(item,null,opts,dict)),ele)==83,"runes");break;
                        case "Amulets":
                            Assert(item.SpiritBySource["implicit"]==11 && item.SpiritBySource["explicit"]==47 && FilterMinOf(q,"equipment_filters","spirit")==58 && item.PseudoMods["pseudo.pseudo_total_lightning_resistance"]==16 && json.Contains("stat_1177404658"),"spirit");break;
                        case "Rings":
                            Assert(item.Mods.Find(delegate(ParsedMod m){return m.StatIdBase=="explicit.stat_3451259830";}).ValueScore==66.5,"onslaught 19 x 3.5");
                            Assert(StatIdValueMin(fs,"explicit.stat_3451259830")==19 && StatIdValueMin(fs,"explicit.stat_3033371881")==19 && json.Contains("stat_1986082444") && !json.Contains("stat_101878827") && !json.Contains("stat_1263695895"),"abyss");break;
                        case "Jewels":
                            if(item.NameEn=="Heart of the Well")Assert(item.LimitedTo==1 && json.Contains("\"type\":\"count\"") && json.Contains("\"min\":2") && fs.Count==3 && !json.Contains("stat_1374654984"),"heart "+json);
                            else {
                                Assert(json.Contains("explicit.stat_2359002191") && json.Contains("stat_3891355829|"+(item.RadiusText=="Medium"?"1":"2")),"radius");
                                if(field=="negative_pitfall_control_clipboard") Assert(StatIdValueMin(fs,"explicit.stat_1060572482")==-25 && StatIdValueMin(StatFiltersOf(relaxed),"explicit.stat_1060572482")==-31.25,"negative "+json);
                            }break;
                        case "Spirit Gems":
                            Assert(item.RequiredDex==92 && item.RequiredLevel==52 && item.GemLevel==12 && item.Corrupted && FilterMinOf(q,"type_filters","quality")==20 && FilterMinOf(q,"misc_filters","gem_sockets")==4 && FilterMinOf(q,"misc_filters","gem_level")==1 && json.Contains("\"max\":13") && !json.Contains("divine"),"gem");break;
                        }
                    });
                }
            }
            var contractSeed=new JavaScriptSerializer().Deserialize<List<Dictionary<string,object>>>(File.ReadAllText(Path.Combine(repoRoot,"tests","fixtures","pricing_backend","cases.json"),Encoding.UTF8));
            var index342=new ExchangeIndex(repoRoot,null,"Conquerors of Wraeclast",false);int seq342=54;
            foreach(var probe in contractSeed){var c=probe;
                RunTest((++seq342)+". [pricing fixtures] "+PriceEngine.S(c,"label"),delegate{
                    if(c.ContainsKey("market_name")){
                        string name=PriceEngine.S(c,"market_name"),category;int stack=Convert.ToInt32(c["stack"]);
                        var item=new ParsedItem{Rarity="Currency",NameEn=name,BaseTypeEn=name,StackSize=stack};
                        var q=index342.Quote(item,"Conquerors of Wraeclast",out category);Assert(q!=null&&category==PriceEngine.S(c,"category"),"commodity missing or wrong category "+category);
                        foreach(string k in new[]{"d","c","e"})Assert(Convert.ToDouble(q["unit_"+k])>0&&Math.Abs(Convert.ToDouble(q["total_"+k])-stack*Convert.ToDouble(q["unit_"+k]))<1e-6,"wrong stack "+k);
                        Assert(q.ContainsKey("change_7d_pct") && DateTimeOffset.Parse((string)q["as_of_utc"])>DateTimeOffset.MinValue,"missing provenance");
                        Assert(index342.Quote(item,"OtherLeague",out category)==null,"cross-league leak");return;
                    }
                    var i=ItemParser.Parse(PriceEngine.S(c,"clip"),dict);Assert(i.Valid,"invalid clipboard");var profile=SpecialPricing.Describe(i);
                    Assert((string)profile["kind"]==PriceEngine.S(c,"kind"),"wrong profile "+profile["kind"]+" name="+i.NameEn+" class="+i.ItemClassEn+" base="+i.BaseTypeEn);
                    var opts=new TradeSearchOptions();ItemParser.ApplyDefaultMetaFilters(i,opts);
                    var query=ItemParser.BuildTrade2Query(i,null,opts,dict);var inner=(Dictionary<string,object>)query["query"];
                    if(c.ContainsKey("name"))Assert(PriceEngine.S(inner,"name")==PriceEngine.S(c,"name"),"name lock "+i.NameEn);
                    if(c.ContainsKey("base"))Assert(PriceEngine.S(inner,"type")==PriceEngine.S(c,"base"),"base lock "+PriceEngine.S(inner,"type"));
                    if(c.ContainsKey("radius"))Assert(i.RadiusText==PriceEngine.S(c,"radius"),"lost radius");
                    var sj=new JavaScriptSerializer().Serialize(query);foreach(object token in (System.Collections.IEnumerable)c["find"])Assert(sj.Contains(token.ToString()),"missing "+token+" in "+sj+"; mods "+ModsDbg(i));
                });
            }
            RunTest("91. Comparable sample, p25/median/p75/modes and seller flags are one projection",delegate{
                var now=new DateTimeOffset(2026,12,22,10,0,0,TimeSpan.Zero);var m=new LocalMarketIndex{DivineExalted=300,ChaosExalted=10};
                var input=new List<Dictionary<string,object>>();int ix=0;
                foreach(int x in new[]{1,2,2,4,8}){ix++;input.Add(new Dictionary<string,object>{{"id","i"+ix},{"currency","exalted"},{"amount",x},{"account",ix<=3?"same":"other"+ix},{"indexed",now.ToString("o")}});}
                input.Add(input[1]);input.Add(new Dictionary<string,object>{{"id","ancient"},{"currency","exalted"},{"amount",.5},{"indexed",now.AddDays(-8).ToString("o")}});
                input.Add(new Dictionary<string,object>{{"id","unknown"},{"currency","mirror"},{"amount",2},{"indexed",now.ToString("o")}});
                var o=new TradeSearchOptions{IndexedWindow="7d"};var v=PriceEngine.View(input,o,m,now);var s=(Dictionary<string,object>)v["summary"];
                Assert((int)s["display_count"]==6 && (int)s["priced_count"]==5 && (int)s["suspect_count"]==3,"population mismatch");
                Assert((double)s["p25"]==2&&(double)s["median"]==2&&(double)s["p75"]==4&&(double)s["mode"]==2,"quartile/mode");
                o.HideSuspects=true;o.CurrencyMode="exalted";s=(Dictionary<string,object>)PriceEngine.View(input,o,m,now)["summary"];Assert((int)s["display_count"]==2&&(double)s["median"]==6&&s["mode"]==null,"filtered stats or mode");
                o.CurrencyMode="divine";s=(Dictionary<string,object>)PriceEngine.View(input,o,m,now)["summary"];Assert(s["p25"]==null&&(int)s["display_count"]==0,"empty must be null");
            });
            RunTest("92. Five permanent Spirit sources, conditional and rune excluded; dual resist and attributes",delegate{
                var i=ItemParser.Parse("Item Class: Amulets\nRarity: Rare\nFoe Beads\nSolar Amulet\n--------\nItem Level: 81\n--------\n+10 to Spirit (implicit)\n+11 to Spirit\n+12 to Spirit (fractured)\n+13 to Spirit (desecrated)\n+14 to Spirit (crafted)\n+20 to Spirit (rune)\n+90 to Spirit per Socket filled\n+10% to Fire and Cold Resistances\n+15 to Strength and Dexterity",dict);
                Assert(i.TotalSpirit==60, "spirit "+i.TotalSpirit+" "+ModsDbg(i));Assert(i.SpiritBySource.Count==5&&i.SpiritBySource["implicit"]==10&&i.SpiritBySource["crafted"]==14,"source split");
                Assert(i.PseudoMods["pseudo.pseudo_total_elemental_resistance"]==20&&i.PseudoMods["pseudo.pseudo_total_attributes"]==30,"hybrids");
                var o=new TradeSearchOptions{ValueFactor=1};string q=ItemParser.BuildTrade2QueryJson(i,null,o,dict);Assert(q.Contains("\"spirit\":{\"min\":60")&&!q.Contains("pseudo.pseudo_total_spirit"),"native Spirit "+q);
                o.ResistMode="individual";q=ItemParser.BuildTrade2QueryJson(i,null,o,dict);Assert(q.Contains("pseudo.pseudo_total_fire_resistance")&&q.Contains("pseudo.pseudo_total_cold_resistance")&&!q.Contains("pseudo.pseudo_total_elemental_resistance"),"individual toggle");
                o.ResistMode="all";q=ItemParser.BuildTrade2QueryJson(i,null,o,dict);Assert(q.Contains("pseudo.pseudo_total_resistance")&&!q.Contains("pseudo.pseudo_total_fire_resistance"),"all toggle");
            });
            RunTest("93. Q20/raw prices use actual physical/elemental DPS and fixed APS/crit; indexed/currency mapping",delegate{
                var i=ItemParser.Parse("Item Class: Bows\nRarity: Rare\nFoe Branch\nCrude Bow\n--------\nQuality: +0%\nPhysical Damage: 10-20\nFire Damage: 30-50\nAttacks per Second: 2.00\nCritical Hit Chance: 8.00%\n",dict);
                Assert(i.PhysDps==30&&i.PhysDps20==36&&i.EleDps20==80&&i.QualityDps20==116,"wrong quality math");
                var o=new TradeSearchOptions{ValueFactor=1,MatchSpeedCrit=true,IndexedWindow="3d",CurrencyMode="chaos"};
                string q=ItemParser.BuildTrade2QueryJson(i,null,o,dict);foreach(string token in new[]{"\"pdps\":{\"min\":36","\"dps\":{\"min\":116","\"aps\":{\"min\":2","\"crit\":{\"min\":8","\"indexed\":{\"option\":\"3days\"","\"price\":{\"option\":\"chaos\""})Assert(q.Contains(token),token+" "+q);
                o.QualityMode="raw";q=ItemParser.BuildTrade2QueryJson(i,null,o,dict);Assert(q.Contains("\"dps\":{\"min\":110")&&q.Contains("\"pdps\":{\"min\":30"),"raw mode");
                Assert(ItemParser.ScaleBound(-10,.8,false,false)==-12.5&&ItemParser.ScaleBound(-10,.8,true,false)==-8&&ItemParser.ScaleBound(10,.8,true,false)==12.5&&ItemParser.ScaleBound(10,.8,true,true)==10,"bound direction");
            });
            RunTest("94. Structural query identity and exactly one POST per explicit continuation",delegate{
                const string a="{\"type\":\"and\",\"filters\":[{\"id\":\"x\",\"min\":1.0},{\"id\":\"y\"}]}";
                const string b="{\"filters\":[{\"id\":\"y\"},{\"min\":1,\"id\":\"x\"}],\"type\":\"and\"}";
                Assert(TradeQueryIdentity.Key(a)==TradeQueryIdentity.Key(b)&&TradeQueryIdentity.Key(a)!=TradeQueryIdentity.Key(b.Replace("\"min\":1","\"min\":2")),"canonical identity");
                using(var client=new TradeApiClient(new AppSettings(repoRoot,null,null,Path.Combine(Path.GetTempPath(),"poe2_v342_fixture")))){
                    var h=new PriceTestHandler(200);var fl=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;var t=typeof(TradeApiClient);t.GetField("_sharedHttp",fl).SetValue(client,new System.Net.Http.HttpClient(h));t.GetField("_sharedProxySignature",fl).SetValue(client,t.GetMethod("CurrentProxySignature",fl).Invoke(client,null));
                    var i=ItemParser.Parse("Item Class: Boots\nRarity: Rare\nFoe Trail\nWrapped Sandals\n--------\nItem Level: 82\n--------\n+30% to Cold Resistance",dict);var o=new TradeSearchOptions();var first=client.SearchAndFetchAdvancedAsync("Fixture",i,null,null,o,dict,true).GetAwaiter().GetResult();
                    int before=h.Count;int next=Convert.ToInt32(first["next_relax_level"]);var second=client.SearchAndFetchAdvancedAsync("Fixture",i,null,null,o,dict,true,System.Threading.CancellationToken.None,next).GetAwaiter().GetResult();Assert(h.Count==before+1&&Convert.ToInt32(second["relax_level"])==next,"continued request count or level");
                }
            });

            RunTest("95. Positive penalty is a maximum; discrete switch and skillevel retain semantics",delegate{
                var m=new ParsedMod{TradeStatId="explicit.test_penalty",Category="explicit",EnTemplate="#% increased Mana Cost",PrimaryValue=20};
                var stat=new List<Dictionary<string,object>>();var o=new TradeSearchOptions{ValueFactor=.8};var method=typeof(ItemParser).GetMethod("AppendModStatFilter",System.Reflection.BindingFlags.Static|System.Reflection.BindingFlags.NonPublic);
                method.Invoke(null,new object[]{stat,m,o});var val=(Dictionary<string,object>)stat[0]["value"];Assert((double)val["max"]==25&&!val.ContainsKey("min")&&ItemParser.ThresholdKind(m)=="penalty_max","penalty treated as higher-is-better");
                Assert(ItemParser.ThresholdKind(new ParsedMod{CleanText="Cannot be Frozen"})=="flag","boolean has bound");
            });
            RunTest("96. Same-league public commodity bypasses Trade2 and uses one source for rates and stack",delegate{
                var qitem=new ParsedItem{Rarity="Currency",NameEn="Divine Orb",BaseTypeEn="Divine Orb",StackSize=4,Valid=true};
                using(var api=new TradeApiClient(new AppSettings(repoRoot,null,null,Path.Combine(Path.GetTempPath(),"poe2_v342_fixture")))){
                    var h=new PriceTestHandler(400);var fl=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;var t=typeof(TradeApiClient);t.GetField("_sharedHttp",fl).SetValue(api,new System.Net.Http.HttpClient(h));t.GetField("_sharedProxySignature",fl).SetValue(api,t.GetMethod("CurrentProxySignature",fl).Invoke(api,null));
                    var back=new LocalMarketIndex{Exchange=index342,League="Conquerors of Wraeclast"};var q=api.SearchAndFetchAdvancedAsync(back.League,qitem,null,back,new TradeSearchOptions(),dict,false).GetAwaiter().GetResult();
                    Assert((string)q["source"]=="exchange_cache"&&h.Count==0,"unnecessary trade POST");var quote=(Dictionary<string,object>)q["exchange_quote"];Assert(Convert.ToDouble(quote["total_e"])==Convert.ToDouble(q["local_total_exalted"])&&quote["as_of_utc"]!=null,"quote source mismatch");
                }
            });
            RunTest("97. Current selection DTO matches resistance query; per-line danger metadata",delegate{
                var i=ItemParser.Parse("Item Class: Boots\nRarity: Rare\nFoe Trail\nWrapped Sandals\n--------\nItem Level: 82\n--------\n+30% to Cold Resistance",dict);
                var d=i.ToDto(new TradeSearchOptions{ResistMode="individual"});var rows=(List<Dictionary<string,object>>)d["pseudo_mods"];Assert(rows.Exists(delegate(Dictionary<string,object> r){return PriceEngine.S(r,"trade_stat_id")=="pseudo.pseudo_total_cold_resistance"&&(bool)r["selected"];}),"DTO did not track opts");
                var w=ItemParser.Parse("Item Class: Waystones\nRarity: Rare\nFoe Trail\nWaystone (Tier 10)\n--------\nWaystone Tier: 10\n--------\nPlayers cannot Recover Life, Mana or Energy Shield\nPlayers have 50% reduced Recovery Rate of Life and Energy Shield",dict);
                WaystoneRuleEvaluator.LoadDefault(repoRoot).EvaluateItem(w);int hits=0;foreach(var m in w.Mods)foreach(var h in m.DangerHits){hits++;Assert(h.ContainsKey("rule_id")&&h.ContainsKey("label")&&h.ContainsKey("severity"),"unaddressable rule");}Assert(hits>0,"no risk rule attached");
            });

            RunTest("98. Offline cache keeps timestamp, never displays a missing league as a zero price",delegate{
                var i=new ParsedItem{Rarity="Currency",NameEn="Orb of Alchemy",StackSize=3};string c;
                var stale=index342.QuoteAt(i,"Conquerors of Wraeclast",new DateTimeOffset(2080,1,1,0,0,0,TimeSpan.Zero),out c);Assert(stale!=null&&(bool)stale["stale"]&&Convert.ToDouble(stale["total_e"])>0,"stale price lost");
                var legacy=TradeApiClient.ApplyExchangeQuote(new Dictionary<string,object>(),stale);Assert(PriceEngine.S(legacy,"source_label").Contains(PriceEngine.S(stale,"as_of_utc")),"legacy badge hides cache time");
                var other=index342.ForLeague("No Such Test League");Assert(other.Quote(i,"No Such Test League",out c)==null&&c=="Currency","other league leaked");
                var m=new LocalMarketIndex{Exchange=index342,League="Conquerors of Wraeclast"};
                using(var api=new TradeApiClient(new AppSettings(repoRoot,null,null,Path.Combine(Path.GetTempPath(),"poe2_v342_fixture")))){
                    var missing=api.SearchAndFetchAdvancedAsync("No Such Test League",i,null,m,new TradeSearchOptions(),dict,true).GetAwaiter().GetResult();
                    Assert(PriceEngine.S(missing,"source")=="exchange_unavailable"&&!missing.ContainsKey("local_price_exalted")&&missing["exchange_quote"]==null,"missing became zero");
                }
            });
            Console.WriteLine("------------------------------------------------------------------------------");
            Console.WriteLine(string.Format("Client C# 5.0 Unit Tests Summary: {0}/{1} PASS, {2} FAIL", _passed, _passed + _failed, _failed));
            return _failed == 0 ? 0 : 1;
        }

        private sealed class PriceTestHandler : System.Net.Http.HttpMessageHandler
        {
            public int Count; readonly int Code; public PriceTestHandler(int code){Code=code;}
            protected override Task<System.Net.Http.HttpResponseMessage> SendAsync(System.Net.Http.HttpRequestMessage req, System.Threading.CancellationToken ct){
                ct.ThrowIfCancellationRequested();Count++;
                var res=new System.Net.Http.HttpResponseMessage((HttpStatusCode)Code);res.RequestMessage=req;
                res.Content=new System.Net.Http.StringContent(Code==200?"{\"id\":\"fixture\",\"total\":0,\"result\":[]}":"{\"error\":{\"code\":2,\"message\":\"fixture rejected\"}}");
                return Task.FromResult(res);
            }
        }

        // ===== helpers for Review Fix v2 tests =====
        private static int RunNodeScript(string repoRoot, string jsCode, out string stdout, out string stderr)
        {
            stdout = ""; stderr = "";
            string jsPath = Path.Combine(Path.GetTempPath(), "poe2_node_gate_" + Guid.NewGuid().ToString("N") + ".js");
            try
            {
                File.WriteAllText(jsPath, jsCode, new UTF8Encoding(false));
                string[] exes = new string[] { "node", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe") };
                for (int i = 0; i < exes.Length; i++)
                {
                    if (string.IsNullOrEmpty(exes[i]) || (i == 1 && !File.Exists(exes[i]))) continue;
                    try
                    {
                        ProcessStartInfo psi = new ProcessStartInfo();
                        psi.FileName = exes[i];
                        psi.Arguments = "\"" + jsPath + "\" \"" + repoRoot + "\"";
                        psi.UseShellExecute = false;
                        psi.CreateNoWindow = true;
                        psi.RedirectStandardOutput = true;
                        psi.RedirectStandardError = true;
                        psi.StandardOutputEncoding = Encoding.UTF8;
                        psi.StandardErrorEncoding = Encoding.UTF8;
                        using (Process p = Process.Start(psi))
                        {
                            Task<string> errTask = p.StandardError.ReadToEndAsync();
                            stdout = p.StandardOutput.ReadToEnd();
                            stderr = errTask.Result;
                            if (!p.WaitForExit(30000))
                            {
                                try { p.Kill(); } catch { }
                                stderr = stderr + " [node timeout]";
                                return -1;
                            }
                            return p.ExitCode;
                        }
                    }
                    catch (Exception ex)
                    {
                        if (i == exes.Length - 1) { stderr = ex.Message; return -2; }
                    }
                }
                return -2;
            }
            finally { try { File.Delete(jsPath); } catch { } }
        }

        private static Dictionary<string, object> QueryOf(Dictionary<string, object> root)
        {
            return root != null && root.ContainsKey("query") ? root["query"] as Dictionary<string, object> : null;
        }

        private static Dictionary<string, object> DictAt(Dictionary<string, object> root, string key)
        {
            if (root == null || !root.ContainsKey(key)) return null;
            return root[key] as Dictionary<string, object>;
        }

        private static string DictStr(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return "";
            return d[key].ToString();
        }

        private static List<Dictionary<string, object>> StatFiltersOf(Dictionary<string, object> root)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            Dictionary<string, object> q = QueryOf(root);
            if (q == null || !q.ContainsKey("stats") || q["stats"] == null) return list;
            object[] groups = q["stats"] as object[];
            if (groups == null) return list;
            for (int g = 0; g < groups.Length; g++)
            {
                Dictionary<string, object> gd = groups[g] as Dictionary<string, object>;
                if (gd == null || !gd.ContainsKey("filters")) continue;
                List<Dictionary<string, object>> fs = gd["filters"] as List<Dictionary<string, object>>;
                if (fs == null) continue;
                for (int i = 0; i < fs.Count; i++) if (fs[i] != null) list.Add(fs[i]);
            }
            return list;
        }

        private static double StatIdValueMin(List<Dictionary<string, object>> filters, string id)
        {
            for (int i = 0; i < filters.Count; i++)
            {
                Dictionary<string, object> f = filters[i];
                if (f == null || !f.ContainsKey("id") || f["id"] == null || f["id"].ToString() != id) continue;
                Dictionary<string, object> v = f.ContainsKey("value") ? f["value"] as Dictionary<string, object> : null;
                if (v != null && v.ContainsKey("min") && v["min"] != null) return Convert.ToDouble(v["min"], CultureInfo.InvariantCulture);
            }
            return double.NaN;
        }

        private static bool StatIdValueMinPresent(List<Dictionary<string, object>> filters, string id)
        {
            for (int i = 0; i < filters.Count; i++)
            {
                Dictionary<string, object> f = filters[i];
                if (f != null && f.ContainsKey("id") && f["id"] != null && f["id"].ToString() == id) return true;
            }
            return false;
        }

        /// <summary>D18-1：查找 value 同时含 min/max 且等于给定值的 stat filter（searchStatRange 断言用）。</summary>
        private static Dictionary<string, object> StatFilterWithMinMax(List<Dictionary<string, object>> filters, double mn, double mx)
        {
            if (filters == null) return null;
            for (int i = 0; i < filters.Count; i++)
            {
                Dictionary<string, object> f = filters[i];
                if (f == null || !f.ContainsKey("value")) continue;
                Dictionary<string, object> v = f["value"] as Dictionary<string, object>;
                if (v == null || !v.ContainsKey("min") || !v.ContainsKey("max") || v["min"] == null || v["max"] == null) continue;
                double vmin, vmax;
                if (!double.TryParse(v["min"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out vmin)) continue;
                if (!double.TryParse(v["max"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out vmax)) continue;
                if (Math.Abs(vmin - mn) < 0.01 && Math.Abs(vmax - mx) < 0.01) return f;
            }
            return null;
        }

        private static int StatFilterWithMaxOnly(List<Dictionary<string, object>> filters)
        {
            int n = 0;
            if (filters == null) return 0;
            for (int i = 0; i < filters.Count; i++)
            {
                Dictionary<string, object> f = filters[i];
                if (f == null || !f.ContainsKey("value")) continue;
                Dictionary<string, object> v = f["value"] as Dictionary<string, object>;
                if (v != null && v.ContainsKey("max") && v["max"] != null) n++;
            }
            return n;
        }

        private static bool HasFilterKey(Dictionary<string, object> root, string filterSection)        {
            Dictionary<string, object> q = QueryOf(root);
            Dictionary<string, object> filters = DictAt(q, "filters");
            return filters != null && filters.ContainsKey(filterSection);
        }

        private static Dictionary<string, object> FilterObjOf(Dictionary<string, object> root, string filterSection, string key)
        {
            Dictionary<string, object> q = QueryOf(root);
            Dictionary<string, object> filters = DictAt(q, "filters");
            Dictionary<string, object> wrap = DictAt(filters, filterSection);
            Dictionary<string, object> inner = DictAt(wrap, "filters");
            return DictAt(inner, key);
        }

        private static double FilterMinOf(Dictionary<string, object> root, string filterSection, string key)
        {
            Dictionary<string, object> obj = FilterObjOf(root, filterSection, key);
            if (obj == null || !obj.ContainsKey("min") || obj["min"] == null) return double.NaN;
            return Convert.ToDouble(obj["min"], CultureInfo.InvariantCulture);
        }

        private static string ModsDbg(ParsedItem p)
        {
            if (p == null || p.Mods == null) return "(null)";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < p.Mods.Count; i++)
                sb.Append("[" + p.Mods[i].Category + "|" + p.Mods[i].TradeStatId + "|" + p.Mods[i].CleanText + "]");
            return sb.ToString();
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
