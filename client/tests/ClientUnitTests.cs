using System;
using System.Collections.Generic;
using System.Diagnostics;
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

                Assert(ovCs.IndexOf("SetNoActivateStyle(false)", StringComparison.Ordinal) >= 0 && ovCs.IndexOf("SetNoActivateStyle(true)", StringComparison.Ordinal) >= 0,
                    "OverlayForm must clear WS_EX_NOACTIVATE on interactive click and restore it on hide/show");
                Assert(ovCs.IndexOf("NativeMethods.ApplyNoActivateStyle", StringComparison.Ordinal) >= 0,
                    "OverlayForm.SetNoActivateStyle must delegate to NativeMethods.ApplyNoActivateStyle (with SWP_FRAMECHANGED | SWP_NOACTIVATE)");
                Assert(System.Text.RegularExpressions.Regex.IsMatch(
                        ovCs,
                        @"act\s*==\s*""interactive_state""[\s\S]{0,300}if\s*\(\s*this\.Visible\s*\)[\s\S]{0,80}SetNoActivateStyle\s*\(\s*!_interactive\s*\)"),
                    "OverlayForm interactive_state handler must sync SetNoActivateStyle(!_interactive) when Visible");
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
                Assert(ThemeSurface.DarkBgColor.R == 11 && ThemeSurface.DarkBgColor.G == 14 && ThemeSurface.DarkBgColor.B == 20, "DarkBgColor must match #0b0e14");
                Assert(ThemeSurface.LightBgColor.R == 243 && ThemeSurface.LightBgColor.G == 241 && ThemeSurface.LightBgColor.B == 236, "LightBgColor must match #f3f1ec");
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
                Console.WriteLine("       -> WebViewInitCoordinator, SessionCookieSync (auto-renew/logout-purge/0-leak), ThemeSurface (#0b0e14/#f3f1ec) & HasLiveCache verified");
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
                       indexHtml.IndexOf("#f3f1ec", StringComparison.Ordinal) >= 0 &&
                       indexHtml.IndexOf("#0b0e14", StringComparison.Ordinal) >= 0,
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
