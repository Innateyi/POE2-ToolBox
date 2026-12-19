using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    internal sealed class RateBucketRule
    {
        public string Name;
        public int MaxHits;
        public int PeriodSeconds;
        public int PenaltySeconds;
        public int CurrentHits;
        public int ActivePenaltySeconds;
    }

    internal sealed class TradeRateLimiter
    {
        public const int MaxFetchBatchSize = 10;
        public const int CacheTtlSeconds = 30;

        private readonly object _lock = new object();
        private readonly Dictionary<string, RateBucketRule> _rules = new Dictionary<string, RateBucketRule>(StringComparer.OrdinalIgnoreCase);
        private DateTime _blockedUntilUtc = DateTime.MinValue;
        private readonly Dictionary<string, CacheEntry> _lruCache = new Dictionary<string, CacheEntry>(StringComparer.Ordinal);
        private readonly LinkedList<string> _lruOrder = new LinkedList<string>();
        private const int MaxCacheEntries = 64;

        private sealed class CacheEntry
        {
            public string Value;
            public DateTime ExpiresUtc;
            public LinkedListNode<string> Node;
        }

        public DateTime NowUtcOverride { get; set; } // Optional test clock hook (DateTime.MinValue = use DateTime.UtcNow)

        private DateTime UtcNow()
        {
            return NowUtcOverride != DateTime.MinValue ? NowUtcOverride : DateTime.UtcNow;
        }

        public void UpdateFromHeaders(IDictionary<string, string> headers, int statusCode)
        {
            if (headers == null) return;
            lock (_lock)
            {
                DateTime now = UtcNow();
                string retryAfter;
                if (TryGetHeader(headers, "Retry-After", out retryAfter))
                {
                    int sec;
                    if (int.TryParse(retryAfter.Trim(), out sec) && sec > 0)
                    {
                        DateTime until = now.AddSeconds(sec);
                        if (until > _blockedUntilUtc) _blockedUntilUtc = until;
                    }
                }
                else if (statusCode == 429)
                {
                    DateTime until = now.AddSeconds(5);
                    if (until > _blockedUntilUtc) _blockedUntilUtc = until;
                }

                string rulesHeader;
                if (!TryGetHeader(headers, "X-Rate-Limit-Rules", out rulesHeader)) return;
                string[] ruleNames = rulesHeader.Split(',');
                for (int i = 0; i < ruleNames.Length; i++)
                {
                    string rn = ruleNames[i].Trim();
                    if (rn.Length == 0) continue;
                    string limitSpec;
                    string stateSpec;
                    if (!TryGetHeader(headers, "X-Rate-Limit-" + rn, out limitSpec)) continue;
                    TryGetHeader(headers, "X-Rate-Limit-" + rn + "-State", out stateSpec);

                    string[] limParts = limitSpec.Split(',');
                    string[] stParts = string.IsNullOrEmpty(stateSpec) ? new string[0] : stateSpec.Split(',');

                    for (int j = 0; j < limParts.Length; j++)
                    {
                        string[] lp = limParts[j].Trim().Split(':');
                        if (lp.Length < 3) continue;
                        int maxH, period, penalty;
                        if (!int.TryParse(lp[0], out maxH) || !int.TryParse(lp[1], out period) || !int.TryParse(lp[2], out penalty)) continue;

                        int curH = 0, actPen = 0;
                        if (j < stParts.Length)
                        {
                            string[] sp = stParts[j].Trim().Split(':');
                            if (sp.Length >= 3)
                            {
                                int.TryParse(sp[0], out curH);
                                int.TryParse(sp[2], out actPen);
                            }
                        }
                        string bucketKey = rn + ":" + period;
                        RateBucketRule rule = new RateBucketRule();
                        rule.Name = bucketKey;
                        rule.MaxHits = maxH;
                        rule.PeriodSeconds = period;
                        rule.PenaltySeconds = penalty;
                        rule.CurrentHits = curH;
                        rule.ActivePenaltySeconds = actPen;
                        _rules[bucketKey] = rule;

                        if (actPen > 0)
                        {
                            DateTime until = now.AddSeconds(actPen);
                            if (until > _blockedUntilUtc) _blockedUntilUtc = until;
                        }
                        else if (maxH > 0 && curH >= maxH)
                        {
                            // Proactive cooldown so we never trigger a 429 penalty!
                            double waitSec = Math.Max(1.0, Math.Min((double)period, 2.0));
                            DateTime until = now.AddSeconds(waitSec);
                            if (until > _blockedUntilUtc) _blockedUntilUtc = until;
                        }
                    }
                }
            }
        }

        public TimeSpan ComputeRequiredDelay()
        {
            lock (_lock)
            {
                DateTime now = UtcNow();
                if (_blockedUntilUtc > now)
                {
                    return _blockedUntilUtc - now;
                }
                return TimeSpan.Zero;
            }
        }

        public string TryGetCached(string key)
        {
            if (string.IsNullOrEmpty(key)) return null;
            lock (_lock)
            {
                CacheEntry entry;
                if (!_lruCache.TryGetValue(key, out entry)) return null;
                if (entry.ExpiresUtc <= UtcNow())
                {
                    _lruOrder.Remove(entry.Node);
                    _lruCache.Remove(key);
                    return null;
                }
                _lruOrder.Remove(entry.Node);
                _lruOrder.AddFirst(entry.Node);
                return entry.Value;
            }
        }

        public void PutCache(string key, string value)
        {
            if (string.IsNullOrEmpty(key) || value == null) return;
            lock (_lock)
            {
                CacheEntry existing;
                if (_lruCache.TryGetValue(key, out existing))
                {
                    existing.Value = value;
                    existing.ExpiresUtc = UtcNow().AddSeconds(CacheTtlSeconds);
                    _lruOrder.Remove(existing.Node);
                    _lruOrder.AddFirst(existing.Node);
                    return;
                }
                if (_lruCache.Count >= MaxCacheEntries && _lruOrder.Last != null)
                {
                    string oldest = _lruOrder.Last.Value;
                    _lruOrder.RemoveLast();
                    _lruCache.Remove(oldest);
                }
                CacheEntry entry = new CacheEntry();
                entry.Value = value;
                entry.ExpiresUtc = UtcNow().AddSeconds(CacheTtlSeconds);
                entry.Node = _lruOrder.AddFirst(key);
                _lruCache[key] = entry;
            }
        }

        public static List<string> ClampFetchBatch(List<string> ids)
        {
            List<string> res = new List<string>();
            if (ids == null) return res;
            int n = Math.Min(ids.Count, MaxFetchBatchSize);
            for (int i = 0; i < n; i++) res.Add(ids[i]);
            return res;
        }

        private static bool TryGetHeader(IDictionary<string, string> headers, string name, out string value)
        {
            if (headers.TryGetValue(name, out value)) return true;
            foreach (KeyValuePair<string, string> kv in headers)
            {
                if (string.Equals(kv.Key, name, StringComparison.OrdinalIgnoreCase))
                {
                    value = kv.Value;
                    return true;
                }
            }
            value = "";
            return false;
        }
    }

    internal sealed class LocalMarketIndex
    {
        public string League;
        public string FetchedAt;
        public double DivineExalted;
        public double ChaosExalted;
        public int SnapshotItemCount;
        public int SyntheticCoreCurrencyCount;
        public bool HasLiveCache;
        public readonly Dictionary<string, string> PriceByMetadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> PriceByEnName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> PriceByCnName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, string> _enByMetadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly List<Dictionary<string, string>> SnapshotEntries = new List<Dictionary<string, string>>();

        public static LocalMarketIndex Load(string repoRoot, string cacheRoot)
        {
            LocalMarketIndex idx = new LocalMarketIndex();
            idx.League = "Conquerors of Wraeclast";
            idx.DivineExalted = 250.0;
            idx.ChaosExalted = 14.0;

            // 1. Built-in price_snapshot.json: {"meta": {...}, "items": [{metadata_path,en,cn,price}, ...]}
            string snapPath = Path.Combine(repoRoot, "assets", "filter", "price_snapshot.json");
            if (File.Exists(snapPath))
            {
                try
                {
                    idx.LoadSnapshotFile(snapPath);
                }
                catch
                {
                }
            }

            // 2. Overlay freshest live cache/price_cache/<league>/ (prices.csv + optional unique/tablet csv + cache_meta.json)
            try
            {
                idx.OverlayPriceCache(cacheRoot);
            }
            catch
            {
            }
            // 3. Synthesize the three exchange-base currencies from meta rates (not listed inside items[]):
            //    1 Divine = DivineExalted E, 1 Exalted = 1E, 1 Chaos = 1C (ChaosExalted E each)
            idx.SyntheticCoreCurrencyCount = 0;
            if (idx.DivineExalted > 0)
            {
                idx.PriceByMetadata["Metadata/Items/Currency/CurrencyModValues"] = "1D";
                idx.PriceByEnName["Divine Orb"] = "1D";
                idx.PriceByCnName["神圣石"] = "1D";
                idx.UpsertSnapshotEntry("Metadata/Items/Currency/CurrencyModValues", "Divine Orb", "神圣石", "1D", "currency");
                idx.SyntheticCoreCurrencyCount++;
            }
            if (idx.DivineExalted > 0)
            {
                idx.PriceByMetadata["Metadata/Items/Currency/CurrencyAddModToRare"] = "1E";
                idx.PriceByEnName["Exalted Orb"] = "1E";
                idx.PriceByCnName["崇高石"] = "1E";
                idx.UpsertSnapshotEntry("Metadata/Items/Currency/CurrencyAddModToRare", "Exalted Orb", "崇高石", "1E", "currency");
                idx.SyntheticCoreCurrencyCount++;
            }
            if (idx.ChaosExalted > 0)
            {
                idx.PriceByMetadata["Metadata/Items/Currency/CurrencyRerollRare"] = "1C";
                idx.PriceByEnName["Chaos Orb"] = "1C";
                idx.PriceByCnName["混沌石"] = "1C";
                idx.UpsertSnapshotEntry("Metadata/Items/Currency/CurrencyRerollRare", "Chaos Orb", "混沌石", "1C", "currency");
                idx.SyntheticCoreCurrencyCount++;
            }
            return idx;
        }

        private readonly Dictionary<string, int> _entryIndexByKey = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        private static string InferCategory(string metadataPath, string hint)
        {
            if (!string.IsNullOrEmpty(hint)) return hint;
            string mp = (metadataPath ?? "").ToLowerInvariant();
            if (mp.IndexOf("currency", StringComparison.Ordinal) >= 0 || mp.IndexOf("essence", StringComparison.Ordinal) >= 0 || mp.IndexOf("omen", StringComparison.Ordinal) >= 0 || mp.IndexOf("catalyst", StringComparison.Ordinal) >= 0) return "currency";
            if (mp.IndexOf("waystone", StringComparison.Ordinal) >= 0 || mp.IndexOf("tablet", StringComparison.Ordinal) >= 0 || mp.IndexOf("toweraugment", StringComparison.Ordinal) >= 0) return "tablet";
            if (mp.IndexOf("unique", StringComparison.Ordinal) >= 0) return "unique";
            return "other";
        }

        private static readonly Regex RichBracketPriceRe = new Regex(@"\s*\[[^\]]*(?:<[^>]+>|~?\d+(?:\.\d+)?[DECdec])\][^\[]*$", RegexOptions.Compiled);
        private static readonly Regex RichMarkupTailRe = new Regex(@"\s*<[^>]+>\{.*$", RegexOptions.Compiled);
        private static readonly Regex LeadingDecoRe = new Regex(@"^[♥★☆\s]+", RegexOptions.Compiled);

        internal static string CleanMarketName(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            string s = TrilingualDict.StripToolboxAnnotations(raw);
            // Strip any residual PoE2 rich-text price suffix like "时空之肌 [<fire>{<gradient:rare>{~1440D}}]" or "乌尔尼多催化剂 [6.06E]"
            for (int pass = 0; pass < 4; pass++)
            {
                string next = RichBracketPriceRe.Replace(s, "").Trim();
                next = RichMarkupTailRe.Replace(next, "").Trim();
                if (next == s) break;
                s = next;
            }
            s = LeadingDecoRe.Replace(s, "").Trim();
            return s;
        }

        private void UpsertSnapshotEntry(string metaPath, string en, string cn, string price, string categoryHint)
        {
            cn = CleanMarketName(cn);
            string key = !string.IsNullOrEmpty(metaPath) ? ("m:" + metaPath) : (!string.IsNullOrEmpty(en) ? ("e:" + en) : ("c:" + cn));
            if (key.Length <= 2) return;
            string cat = InferCategory(metaPath, categoryHint);
            int idx;
            if (_entryIndexByKey.TryGetValue(key, out idx) && idx >= 0 && idx < SnapshotEntries.Count)
            {
                Dictionary<string, string> existing = SnapshotEntries[idx];
                if (!string.IsNullOrEmpty(price)) existing["price"] = price;
                if (!string.IsNullOrEmpty(en) && string.IsNullOrEmpty(existing["en"])) existing["en"] = en;
                if (!string.IsNullOrEmpty(cn) && string.IsNullOrEmpty(existing["cn"])) existing["cn"] = cn;
                if (!string.IsNullOrEmpty(categoryHint)) existing["category"] = cat;
                return;
            }
            Dictionary<string, string> entry = new Dictionary<string, string>();
            entry["metadata_path"] = metaPath ?? "";
            entry["en"] = en ?? "";
            entry["cn"] = cn ?? "";
            entry["price"] = price ?? "";
            entry["category"] = cat;
            _entryIndexByKey[key] = SnapshotEntries.Count;
            SnapshotEntries.Add(entry);
        }

        private void LoadSnapshotFile(string snapPath)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 32 * 1024 * 1024;
            Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(snapPath, Encoding.UTF8));
            if (root == null) return;

            Dictionary<string, object> meta = root.ContainsKey("meta") ? root["meta"] as Dictionary<string, object> : null;
            ApplyMetaMap(meta);
            if (meta == null) ApplyMetaMap(root); // legacy flat format

            object itemsObj = root.ContainsKey("items") ? root["items"] : null;
            System.Collections.ArrayList arr = itemsObj as System.Collections.ArrayList;
            if (arr != null)
            {
                int loaded = 0;
                for (int i = 0; i < arr.Count; i++)
                {
                    Dictionary<string, object> im = arr[i] as Dictionary<string, object>;
                    if (im == null) continue;
                    string metaPath = GetStr(im, "metadata_path");
                    string en = GetStr(im, "en");
                    if (en.Length == 0) en = GetStr(im, "en_name");
                    string cn = GetStr(im, "cn");
                    string price = GetStr(im, "price");
                    if (price.Length == 0) continue;
                    if (metaPath.Length > 0) PriceByMetadata[metaPath] = price;
                    if (en.Length > 0) PriceByEnName[en] = price;
                    if (metaPath.Length > 0 && en.Length > 0) _enByMetadata[metaPath] = en;
                    if (cn.Length > 0) PriceByCnName[cn] = price;
                    string cat = GetStr(im, "category");
                    UpsertSnapshotEntry(metaPath, en, cn, price, cat);
                    loaded++;
                }
                SnapshotItemCount = loaded;
                return;
            }

            // Backward compatible legacy dict format: {"items": {"metadata/path": {"price": "..", "en_name": ".."}}}
            Dictionary<string, object> dict = itemsObj as Dictionary<string, object>;
            if (dict != null)
            {
                int loaded = 0;
                foreach (KeyValuePair<string, object> kv in dict)
                {
                    string price = "";
                    string en = "";
                    string cn = "";
                    Dictionary<string, object> im = kv.Value as Dictionary<string, object>;
                    if (im != null)
                    {
                        price = GetStr(im, "price");
                        en = GetStr(im, "en");
                        if (en.Length == 0) en = GetStr(im, "en_name");
                        cn = GetStr(im, "cn");
                    }
                    else if (kv.Value != null)
                    {
                        price = kv.Value.ToString();
                    }
                    if (price.Length == 0) continue;
                    PriceByMetadata[kv.Key] = price;
                    if (en.Length > 0) { PriceByEnName[en] = price; _enByMetadata[kv.Key] = en; }
                    if (cn.Length > 0) PriceByCnName[cn] = price;
                    loaded++;
                }
                SnapshotItemCount = loaded;
            }
        }

        private void ApplyMetaMap(Dictionary<string, object> meta)
        {
            if (meta == null) return;
            string league = GetStr(meta, "league");
            if (league.Length > 0) League = league;
            string fetched = GetStr(meta, "fetched_at");
            if (fetched.Length > 0) FetchedAt = fetched;
            double d;
            string div = GetStr(meta, "divine_exalted");
            if (div.Length > 0 && double.TryParse(div, NumberStyles.Float, CultureInfo.InvariantCulture, out d) && d > 0) DivineExalted = d;
            string chaos = GetStr(meta, "chaos_exalted");
            if (chaos.Length > 0 && double.TryParse(chaos, NumberStyles.Float, CultureInfo.InvariantCulture, out d) && d > 0) ChaosExalted = d;
        }

        private void OverlayPriceCache(string cacheRoot)
        {
            if (string.IsNullOrEmpty(cacheRoot)) return;
            string pcRoot = Path.Combine(cacheRoot, "price_cache");
            if (!Directory.Exists(pcRoot)) return;
            string[] dirs = Directory.GetDirectories(pcRoot);
            // Pick the league directory holding the most recently updated prices.csv
            string bestDir = null;
            DateTime bestTime = DateTime.MinValue;
            for (int i = 0; i < dirs.Length; i++)
            {
                string csv = Path.Combine(dirs[i], "prices.csv");
                if (File.Exists(csv))
                {
                    DateTime wt = File.GetLastWriteTimeUtc(csv);
                    if (wt > bestTime) { bestTime = wt; bestDir = dirs[i]; }
                }
            }
            if (bestDir == null) return;
            HasLiveCache = true;

            // cache_meta.json overlays league/fetched_at/exchange rates
            string metaPath = Path.Combine(bestDir, "cache_meta.json");
            if (File.Exists(metaPath))
            {
                try
                {
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    Dictionary<string, object> m = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(metaPath, Encoding.UTF8));
                    ApplyMetaMap(m);
                }
                catch
                {
                }
            }

            string[] csvFiles = Directory.GetFiles(bestDir, "*.csv");
            for (int i = 0; i < csvFiles.Length; i++)
            {
                try
                {
                    OverlayCsvFile(csvFiles[i]);
                }
                catch
                {
                }
            }
        }

        private void OverlayCsvFile(string csvPath)
        {
            string[] lines = File.ReadAllLines(csvPath, Encoding.UTF8);
            if (lines.Length < 2) return;
            string[] header = SplitCsvLine(lines[0]);
            int iMeta = -1, iPrice = -1, iEn = -1, iName = -1;
            for (int c = 0; c < header.Length; c++)
            {
                string h = header[c].Trim().TrimStart('\uFEFF').ToLowerInvariant();
                if (h == "metadata_path" || h == "metadata") iMeta = c;
                else if (h == "price") iPrice = c;
                // NOTE: never treat `new_name` as English — in prices.csv it is the Chinese display name with `[<color>{price}]` markup!
                else if (h == "en" || h == "en_name" || h == "english") iEn = c;
                else if (h == "name" || h == "old_name" || h == "cn") iName = c;
            }
            if (iPrice < 0) return;
            string fname = Path.GetFileName(csvPath).ToLowerInvariant();
            string fileCatHint = "";
            if (fname.IndexOf("unique", StringComparison.Ordinal) >= 0) fileCatHint = "unique";
            else if (fname.IndexOf("tablet", StringComparison.Ordinal) >= 0) fileCatHint = "tablet";
            for (int i = 1; i < lines.Length; i++)
            {
                string[] cols = SplitCsvLine(lines[i]);
                if (cols.Length <= iPrice) continue;
                string price = cols[iPrice].Trim();
                if (price.Length == 0) continue;
                string mp = "";
                string en = "";
                string nm = "";
                if (iMeta >= 0 && iMeta < cols.Length)
                {
                    mp = cols[iMeta].Trim();
                    if (mp.Length > 0)
                    {
                        PriceByMetadata[mp] = price;
                        string mappedEn;
                        if (_enByMetadata.TryGetValue(mp, out mappedEn))
                        {
                            PriceByEnName[mappedEn] = price;
                            en = mappedEn;
                        }
                    }
                }
                if (iEn >= 0 && iEn < cols.Length)
                {
                    string rawEn = cols[iEn].Trim();
                    if (rawEn.Length > 0)
                    {
                        PriceByEnName[rawEn] = price;
                        en = rawEn;
                    }
                }
                if (iName >= 0 && iName < cols.Length)
                {
                    nm = CleanMarketName(cols[iName].Trim());
                    if (nm.Length > 0) PriceByCnName[nm] = price;
                }
                UpsertSnapshotEntry(mp, en, nm, price, fileCatHint);
            }
        }

        private static string GetStr(Dictionary<string, object> m, string k)
        {
            if (m == null) return "";
            object v;
            if (m.TryGetValue(k, out v) && v != null) return v.ToString();
            return "";
        }

        public bool TryLookupLocalPrice(ParsedItem item, out string priceText, out string sourceLabel)
        {
            priceText = "";
            sourceLabel = "";
            if (item == null) return false;
            if (!string.IsNullOrEmpty(item.MetadataPath) && PriceByMetadata.TryGetValue(item.MetadataPath, out priceText))
            {
                sourceLabel = "本地行情缓存 (poe.ninja / snapshot，零官网请求)";
                return true;
            }
            if (!string.IsNullOrEmpty(item.NameEn) && PriceByEnName.TryGetValue(item.NameEn, out priceText))
            {
                sourceLabel = "本地暗金行情缓存";
                return true;
            }
            if (!string.IsNullOrEmpty(item.BaseTypeEn) && PriceByEnName.TryGetValue(item.BaseTypeEn, out priceText))
            {
                sourceLabel = "本地底材/通货行情缓存";
                return true;
            }
            if (!string.IsNullOrEmpty(item.NameCn) && PriceByCnName.TryGetValue(item.NameCn, out priceText))
            {
                sourceLabel = "本地中文名行情缓存";
                return true;
            }
            if (!string.IsNullOrEmpty(item.BaseTypeCn) && PriceByCnName.TryGetValue(item.BaseTypeCn, out priceText))
            {
                sourceLabel = "本地中文底材行情缓存";
                return true;
            }
            return false;
        }

        /// <summary>V5 找货工作台：按关键词 / 价格上限在本地快照翻查（使用叠加后的有效价格，零网络请求）。</summary>
        public List<Dictionary<string, object>> SearchMarketEntries(string query, double maxExalted, int limit)
        {
            string q = (query ?? "").Trim().ToLowerInvariant();
            bool hasBudget = maxExalted > 0;
            List<KeyValuePair<double, Dictionary<string, object>>> scored = new List<KeyValuePair<double, Dictionary<string, object>>>();
            for (int i = 0; i < SnapshotEntries.Count; i++)
            {
                Dictionary<string, string> e = SnapshotEntries[i];
                string mp = e.ContainsKey("metadata_path") ? e["metadata_path"] : "";
                string en = e.ContainsKey("en") ? e["en"] : "";
                string cn = e.ContainsKey("cn") ? e["cn"] : "";
                string price = e.ContainsKey("price") ? e["price"] : "";
                if (!string.IsNullOrEmpty(mp) && PriceByMetadata.ContainsKey(mp)) price = PriceByMetadata[mp];
                else if (!string.IsNullOrEmpty(en) && PriceByEnName.ContainsKey(en)) price = PriceByEnName[en];
                if (price.Length == 0) continue;
                if (q.Length > 0)
                {
                    bool hit = (en.ToLowerInvariant().IndexOf(q) >= 0) || (cn.IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0) || (mp.ToLowerInvariant().IndexOf(q) >= 0);
                    if (!hit) continue;
                }
                double ex = ScanLedger.ParsePriceToExalted(price, DivineExalted, ChaosExalted);
                if (hasBudget && ex > maxExalted) continue;
                Dictionary<string, object> dto = new Dictionary<string, object>();
                dto["metadata_path"] = mp;
                dto["en"] = en;
                dto["cn"] = cn;
                dto["price"] = price;
                dto["category"] = e.ContainsKey("category") ? e["category"] : InferCategory(mp, "");
                dto["exalted"] = Math.Round(ex, 2);
                dto["divine"] = DivineExalted > 0 ? Math.Round(ex / DivineExalted, 3) : 0.0;
                scored.Add(new KeyValuePair<double, Dictionary<string, object>>(ex, dto));
            }
            scored.Sort(delegate(KeyValuePair<double, Dictionary<string, object>> a, KeyValuePair<double, Dictionary<string, object>> b) { return a.Key.CompareTo(b.Key); });
            List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
            for (int i = 0; i < scored.Count && i < limit; i++) result.Add(scored[i].Value);
            return result;
        }

        private static string[] SplitCsvLine(string line)
        {
            List<string> cols = new List<string>();
            StringBuilder cur = new StringBuilder();
            bool inQ = false;
            for (int i = 0; i < line.Length; i++)
            {
                char ch = line[i];
                if (ch == '"') inQ = !inQ;
                else if (ch == ',' && !inQ) { cols.Add(cur.ToString()); cur.Length = 0; }
                else cur.Append(ch);
            }
            cols.Add(cur.ToString());
            return cols.ToArray();
        }
    }

    internal sealed class LedgerEntry
    {
        public string Key;
        public string DisplayName;
        public string EnName;
        public string Rarity;
        public int Count;
        public double UnitExalted;
        public string PriceLabel;
        public string ScannedAt;
    }

    internal sealed class ScanLedger
    {
        private readonly List<LedgerEntry> _entries = new List<LedgerEntry>();
        private readonly Dictionary<string, LedgerEntry> _byKey = new Dictionary<string, LedgerEntry>(StringComparer.OrdinalIgnoreCase);

        public LedgerEntry AddItem(ParsedItem item, string priceLabel, double divineExalted, double chaosExalted)
        {
            string name = !string.IsNullOrEmpty(item.NameCn) ? item.NameCn : (!string.IsNullOrEmpty(item.BaseTypeCn) ? item.BaseTypeCn : item.BaseTypeEn);
            string en = !string.IsNullOrEmpty(item.NameEn) ? item.NameEn : item.BaseTypeEn;
            string key = (en ?? name ?? "unknown") + "|" + item.Rarity + "|" + item.ItemLevel;
            double unitE = ParsePriceToExalted(priceLabel, divineExalted, chaosExalted);
            int qty = item.StackSize > 0 ? item.StackSize : 1;

            LedgerEntry existing;
            if (_byKey.TryGetValue(key, out existing))
            {
                existing.Count += qty;
                existing.ScannedAt = DateTime.Now.ToString("HH:mm:ss");
                if (unitE > 0) { existing.UnitExalted = unitE; existing.PriceLabel = priceLabel; }
                return existing;
            }
            LedgerEntry e = new LedgerEntry();
            e.Key = key;
            e.DisplayName = name;
            e.EnName = en;
            e.Rarity = item.Rarity;
            e.Count = qty;
            e.UnitExalted = unitE;
            e.PriceLabel = priceLabel ?? "";
            e.ScannedAt = DateTime.Now.ToString("HH:mm:ss");
            _entries.Add(e);
            _byKey[key] = e;
            return e;
        }

        public void Clear()
        {
            _entries.Clear();
            _byKey.Clear();
        }

        public Dictionary<string, object> ToSummaryDto(double divineExalted)
        {
            double totalE = 0;
            List<Dictionary<string, object>> rows = new List<Dictionary<string, object>>();
            for (int i = 0; i < _entries.Count; i++)
            {
                LedgerEntry e = _entries[i];
                double subE = e.UnitExalted * e.Count;
                totalE += subE;
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["key"] = e.Key;
                r["name"] = e.DisplayName;
                r["en_name"] = e.EnName;
                r["rarity"] = e.Rarity;
                r["count"] = e.Count;
                r["price_label"] = e.PriceLabel;
                r["unit_exalted"] = Math.Round(e.UnitExalted, 2);
                r["subtotal_exalted"] = Math.Round(subE, 2);
                r["scanned_at"] = e.ScannedAt;
                rows.Add(r);
            }
            Dictionary<string, object> dto = new Dictionary<string, object>();
            dto["entries"] = rows;
            dto["total_items"] = rows.Count;
            dto["total_exalted"] = Math.Round(totalE, 1);
            dto["total_divine"] = divineExalted > 0 ? Math.Round(totalE / divineExalted, 2) : 0;
            return dto;
        }

        public string ExportCsv()
        {
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("Name,EnName,Rarity,Count,PriceLabel,UnitExalted,SubtotalExalted,ScannedAt");
            for (int i = 0; i < _entries.Count; i++)
            {
                LedgerEntry e = _entries[i];
                sb.AppendLine(string.Format(CultureInfo.InvariantCulture, "\"{0}\",\"{1}\",{2},{3},\"{4}\",{5:F2},{6:F2},{7}",
                    (e.DisplayName ?? "").Replace("\"", "\"\""),
                    (e.EnName ?? "").Replace("\"", "\"\""),
                    e.Rarity, e.Count, e.PriceLabel, e.UnitExalted, e.UnitExalted * e.Count, e.ScannedAt));
            }
            return sb.ToString();
        }

        public static double ParsePriceToExalted(string label, double divE, double chaosE)
        {
            if (string.IsNullOrEmpty(label)) return 0;
            string s = label.Trim().TrimStart('~');
            if (s.StartsWith("<1", StringComparison.Ordinal))
            {
                char uLess = s.Length >= 3 ? char.ToUpperInvariant(s[s.Length - 1]) : 'E';
                if (uLess == 'D') return 0.5 * (divE > 0 ? divE : 250.0);
                if (uLess == 'C') return 0.5 * (chaosE > 0 ? chaosE : 14.0);
                return 0.5;
            }
            if (s.Length < 2) return 0;
            char unit = char.ToUpperInvariant(s[s.Length - 1]);
            double val;
            if (!double.TryParse(s.Substring(0, s.Length - 1), NumberStyles.Float, CultureInfo.InvariantCulture, out val)) return 0;
            if (unit == 'D') return val * (divE > 0 ? divE : 250.0);
            if (unit == 'C') return val * (chaosE > 0 ? chaosE : 14.0);
            if (unit == 'E') return val;
            return 0;
        }
    }

    internal sealed class TradeApiClient : IDisposable
    {
        public readonly TradeRateLimiter RateLimiter = new TradeRateLimiter();
        private readonly AppSettings _settings;
        private readonly object _httpLock = new object();
        private readonly CookieContainer _cookieJar = new CookieContainer();
        private HttpClient _sharedHttp;
        private string _sharedProxySignature;
        private string _lastProxyWarning = "";
        private bool _cookiePurgePending;

        public TradeApiClient(AppSettings settings)
        {
            _settings = settings;
        }

        public bool IsCookiePurgePending
        {
            get { lock (_httpLock) { return _cookiePurgePending; } }
        }

        public void MarkCookiePurgePending()
        {
            lock (_httpLock) { _cookiePurgePending = true; }
        }

        public void ClearCookiePurgePending()
        {
            lock (_httpLock) { _cookiePurgePending = false; }
        }

        public string LastProxyWarning
        {
            get { lock (_httpLock) { return _lastProxyWarning; } }
        }

        /// <summary>Computes the live proxy warning from current AppSettings without waiting for the first HTTP request.</summary>
        public string GetCurrentProxyWarning()
        {
            string warn;
            ProxyUtil.ResolveDotNetHttpProxy(_settings.ProxyMode, _settings.CustomProxy, out warn);
            lock (_httpLock)
            {
                _lastProxyWarning = warn ?? "";
                return _lastProxyWarning;
            }
        }

        public void Dispose()
        {
            HttpClient old = null;
            lock (_httpLock)
            {
                old = _sharedHttp;
                _sharedHttp = null;
                _sharedProxySignature = null;
            }
            if (old != null)
            {
                try { old.Dispose(); } catch { }
            }
        }

        public static Dictionary<string, object> ParseListingRow(Dictionary<string, object> entry)
        {
            if (entry == null) return null;
            Dictionary<string, object> lst = entry.ContainsKey("listing") ? entry["listing"] as Dictionary<string, object> : null;
            if (lst == null) return null;
            Dictionary<string, object> pr = lst.ContainsKey("price") ? lst["price"] as Dictionary<string, object> : null;
            Dictionary<string, object> acc = lst.ContainsKey("account") ? lst["account"] as Dictionary<string, object> : null;
            object onlineRaw = acc != null && acc.ContainsKey("online") ? acc["online"] : null;
            bool isOnline = onlineRaw != null;
            bool isAfk = false;
            Dictionary<string, object> onlineDict = onlineRaw as Dictionary<string, object>;
            if (onlineDict != null && onlineDict.ContainsKey("status") && onlineDict["status"] != null)
            {
                isAfk = string.Equals(onlineDict["status"].ToString(), "afk", StringComparison.OrdinalIgnoreCase);
            }
            Dictionary<string, object> row = new Dictionary<string, object>();
            row["amount"] = pr != null && pr.ContainsKey("amount") ? pr["amount"] : "";
            row["currency"] = pr != null && pr.ContainsKey("currency") ? pr["currency"] : "";
            row["indexed"] = lst.ContainsKey("indexed") ? lst["indexed"] : "";
            row["whisper"] = lst.ContainsKey("whisper") ? lst["whisper"] : "";
            row["account"] = acc != null && acc.ContainsKey("name") ? acc["name"] : "";
            row["online"] = isOnline;
            row["afk"] = isAfk;
            return row;
        }

        public bool HasSessionCookie
        {
            get
            {
                lock (_httpLock)
                {
                    try
                    {
                        CookieCollection cc = _cookieJar.GetCookies(new Uri("https://www.pathofexile.com"));
                        foreach (Cookie c in cc)
                        {
                            if (string.Equals(c.Name, "POESESSID", StringComparison.Ordinal) && !string.IsNullOrEmpty(c.Value) && c.Value != "deleted") return true;
                        }
                    }
                    catch
                    {
                    }
                    return false;
                }
            }
        }

        /// <summary>In-memory only: inject the official session cookie captured from the WebView2 login window. Never persisted.</summary>
        public void SetSessionCookie(string name, string value)
        {
            if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(value)) return;
            lock (_httpLock)
            {
                try
                {
                    _cookieJar.SetCookies(new Uri("https://www.pathofexile.com"), name + "=" + value + "; path=/; domain=.pathofexile.com");
                }
                catch
                {
                }
            }
        }

        public void ClearSessionCookie()
        {
            lock (_httpLock)
            {
                try
                {
                    Cookie c = new Cookie("POESESSID", "deleted", "/", ".pathofexile.com");
                    c.Expires = DateTime.UtcNow.AddDays(-1);
                    _cookieJar.Add(c);
                    Cookie c2 = new Cookie("POESESSID", "deleted", "/", "pathofexile.com");
                    c2.Expires = DateTime.UtcNow.AddDays(-1);
                    _cookieJar.Add(c2);
                }
                catch
                {
                }
            }
        }

        public static string BuildSearchUrl(string league, string queryId)
        {
            string baseUrl = "https://www.pathofexile.com/trade2/search/poe2/" + Uri.EscapeDataString(league ?? "");
            if (!string.IsNullOrEmpty(queryId)) return baseUrl + "/" + Uri.EscapeDataString(queryId);
            return baseUrl;
        }

        public void RebuildHttpClient()
        {
            HttpClient old = null;
            lock (_httpLock)
            {
                old = _sharedHttp;
                _sharedHttp = null;
                _sharedProxySignature = null;
            }
            if (old != null)
            {
                // Grace-delay disposal so any in-flight PostAsync/GetAsync (12s timeout) finishes cleanly without ObjectDisposedException.
                Task.Run(async delegate
                {
                    try { await Task.Delay(15000); } catch { }
                    try { old.Dispose(); } catch { }
                });
            }
        }

        private string CurrentProxySignature()
        {
            return ((_settings.ProxyMode ?? "system").Trim().ToLowerInvariant()) + "|" + (_settings.CustomProxy ?? "").Trim();
        }

        private HttpClient GetSharedHttpClient()
        {
            lock (_httpLock)
            {
                string sig = CurrentProxySignature();
                if (_sharedHttp != null && string.Equals(sig, _sharedProxySignature, StringComparison.Ordinal)) return _sharedHttp;
                if (_sharedHttp != null)
                {
                    HttpClient retiring = _sharedHttp;
                    _sharedHttp = null;
                    Task.Run(async delegate
                    {
                        try { await Task.Delay(15000); } catch { }
                        try { retiring.Dispose(); } catch { }
                    });
                }

                HttpClientHandler handler = new HttpClientHandler();
                handler.UseCookies = true;
                handler.CookieContainer = _cookieJar;
                handler.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;

                string mode = (_settings.ProxyMode ?? "system").Trim().ToLowerInvariant();
                string warning;
                string proxyUri = ProxyUtil.ResolveDotNetHttpProxy(mode, _settings.CustomProxy, out warning);
                _lastProxyWarning = warning ?? "";
                if (mode == "direct")
                {
                    handler.UseProxy = false;
                }
                else if (!string.IsNullOrEmpty(proxyUri))
                {
                    handler.UseProxy = true;
                    handler.Proxy = ProxyUtil.CreateWebProxy(proxyUri); // guaranteed http(s):// with optional NetworkCredential
                }
                else if (mode == "custom" && ProxyUtil.IsSocksProxy(_settings.CustomProxy))
                {
                    // .NET Framework WebProxy cannot speak SOCKS5: never pass it in (prevents UriFormatException / crash).
                    handler.UseProxy = false;
                }
                else
                {
                    handler.UseProxy = true; // system proxy
                }

                HttpClient client = new HttpClient(handler);
                client.Timeout = TimeSpan.FromSeconds(12);
                client.DefaultRequestHeaders.Add("User-Agent", "POE2-AllInOne-Helper/2.0");
                client.DefaultRequestHeaders.Add("Accept", "application/json");
                _sharedHttp = client;
                _sharedProxySignature = sig;
                return client;
            }
        }

        /// <summary>Alt+Q precise trade search: POST the Trade2 query to obtain a queryId, then open /search/poe2/&lt;league&gt;/&lt;queryId&gt;.</summary>
        public async Task<Dictionary<string, object>> SearchQueryOnlyAsync(
            string league,
            ParsedItem item,
            List<Dictionary<string, object>> modOverrides)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            string queryJson = ItemParser.BuildTrade2QueryJson(item, modOverrides);
            res["query_json"] = queryJson;
            res["league"] = league;
            res["base_url"] = BuildSearchUrl(league, null);
            res["ok"] = false;
            res["query_id"] = "";
            res["search_url"] = "";
            ApplyProxyInfo(res);
            try
            {
                TimeSpan delay = RateLimiter.ComputeRequiredDelay();
                if (delay > TimeSpan.Zero) await Task.Delay(delay);

                HttpClient http = GetSharedHttpClient();
                string searchUrl = "https://www.pathofexile.com/api/trade2/search/poe2/" + Uri.EscapeDataString(league ?? "");
                using (StringContent content = new StringContent(queryJson, Encoding.UTF8, "application/json"))
                using (HttpResponseMessage resp = await http.PostAsync(searchUrl, content))
                {
                    UpdateLimiterFromResponse(resp);
                    res["http_status"] = (int)resp.StatusCode;
                    if (!resp.IsSuccessStatusCode)
                    {
                        res["warning"] = "官网接口返回 HTTP " + ((int)resp.StatusCode) + "，已降级为基础搜索页。";
                        return res;
                    }
                    string body = await resp.Content.ReadAsStringAsync();
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    ser.MaxJsonLength = 16 * 1024 * 1024;
                    Dictionary<string, object> sObj = ser.Deserialize<Dictionary<string, object>>(body);
                    string qid = sObj != null && sObj.ContainsKey("id") && sObj["id"] != null ? sObj["id"].ToString() : "";
                    if (string.IsNullOrEmpty(qid))
                    {
                        res["warning"] = "官网未返回查询编号，已降级为基础搜索页。";
                        return res;
                    }
                    res["query_id"] = qid;
                    res["search_url"] = BuildSearchUrl(league, qid);
                    res["ok"] = true;
                    return res;
                }
            }
            catch (Exception ex)
            {
                res["warning"] = "无法连接官网（" + ex.Message + "），已降级为基础搜索页。";
                return res;
            }
        }

        public async Task<Dictionary<string, object>> SearchAndFetchAsync(
            string league,
            ParsedItem item,
            List<Dictionary<string, object>> modOverrides,
            LocalMarketIndex localIndex)
        {
            Dictionary<string, object> result = new Dictionary<string, object>();
            string queryJson = ItemParser.BuildTrade2QueryJson(item, modOverrides);
            result["query_json"] = queryJson;
            result["league"] = league;
            result["trade_url"] = BuildSearchUrl(league, null);
            ApplyProxyInfo(result);

            // Layer 1: Local fast-path for stackable/currency/fragments/uniques when no custom mod overrides
            string localPrice;
            string localSrc;
            if (modOverrides == null && localIndex != null &&
                (item.Rarity == "Currency" || item.Rarity == "Unique" || item.IsTablet) &&
                localIndex.TryLookupLocalPrice(item, out localPrice, out localSrc))
            {
                result["source"] = "local_fast_path";
                result["source_label"] = localSrc;
                result["local_price"] = localPrice;
                result["listings"] = new object[0];
                result["ok"] = true;
                return result;
            }

            // Layer 2: Check 30s LRU cache
            string cacheKey = league + "|" + queryJson;
            string cached = RateLimiter.TryGetCached(cacheKey);
            if (!string.IsNullOrEmpty(cached))
            {
                JavaScriptSerializer serCached = new JavaScriptSerializer();
                Dictionary<string, object> parsed = serCached.Deserialize<Dictionary<string, object>>(cached);
                if (parsed != null)
                {
                    parsed["cached"] = true;
                    return parsed;
                }
            }

            // Respect sliding-window token bucket backoff before sending request
            TimeSpan delay = RateLimiter.ComputeRequiredDelay();
            if (delay > TimeSpan.Zero)
            {
                await Task.Delay(delay);
            }

            try
            {
                HttpClient http = GetSharedHttpClient();
                string searchUrl = "https://www.pathofexile.com/api/trade2/search/poe2/" + Uri.EscapeDataString(league ?? "");
                string searchId = "";
                int total = 0;
                ListDictionaryHolder holder = new ListDictionaryHolder();
                using (StringContent content = new StringContent(queryJson, Encoding.UTF8, "application/json"))
                using (HttpResponseMessage resp = await http.PostAsync(searchUrl, content))
                {
                    UpdateLimiterFromResponse(resp);
                    if (!resp.IsSuccessStatusCode)
                    {
                        return BuildDegradedResult(result, item, localIndex, "官网接口返回 HTTP " + ((int)resp.StatusCode) + "，已降级为本地估价；可按 Alt+Q 在浏览器精确查看。");
                    }
                    string body = await resp.Content.ReadAsStringAsync();
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    ser.MaxJsonLength = 16 * 1024 * 1024;
                    Dictionary<string, object> sObj = ser.Deserialize<Dictionary<string, object>>(body);
                    searchId = sObj != null && sObj.ContainsKey("id") && sObj["id"] != null ? sObj["id"].ToString() : "";
                    total = sObj != null && sObj.ContainsKey("total") ? Convert.ToInt32(sObj["total"]) : 0;
                    if (!string.IsNullOrEmpty(searchId))
                    {
                        result["trade_url"] = BuildSearchUrl(league, searchId);
                    }
                    result["total"] = total;
                    System.Collections.ArrayList rawIds = sObj != null && sObj.ContainsKey("result") ? sObj["result"] as System.Collections.ArrayList : null;
                    if (rawIds != null)
                    {
                        for (int i = 0; i < rawIds.Count; i++)
                        {
                            if (rawIds[i] != null) holder.Ids.Add(rawIds[i].ToString());
                        }
                    }
                }

                // Strict max 10 IDs per /fetch
                List<string> batch = TradeRateLimiter.ClampFetchBatch(holder.Ids);
                List<Dictionary<string, object>> listings = new List<Dictionary<string, object>>();
                if (batch.Count > 0 && !string.IsNullOrEmpty(searchId))
                {
                    TimeSpan d2 = RateLimiter.ComputeRequiredDelay();
                    if (d2 > TimeSpan.Zero) await Task.Delay(d2);

                    string fetchUrl = "https://www.pathofexile.com/api/trade2/fetch/" + string.Join(",", batch.ToArray()) + "?query=" + Uri.EscapeDataString(searchId) + "&realm=poe2";
                    using (HttpResponseMessage fResp = await http.GetAsync(fetchUrl))
                    {
                        UpdateLimiterFromResponse(fResp);
                        if (fResp.IsSuccessStatusCode)
                        {
                            string fBody = await fResp.Content.ReadAsStringAsync();
                            JavaScriptSerializer serF = new JavaScriptSerializer();
                            serF.MaxJsonLength = 16 * 1024 * 1024;
                            Dictionary<string, object> fObj = serF.Deserialize<Dictionary<string, object>>(fBody);
                            System.Collections.ArrayList resArr = fObj != null && fObj.ContainsKey("result") ? fObj["result"] as System.Collections.ArrayList : null;
                            if (resArr != null)
                            {
                                for (int i = 0; i < resArr.Count; i++)
                                {
                                    Dictionary<string, object> row = ParseListingRow(resArr[i] as Dictionary<string, object>);
                                    if (row != null) listings.Add(row);
                                }
                            }
                        }
                    }
                }

                result["source"] = "trade2_live";
                result["source_label"] = "官网 Trade2 实时挂单";
                result["listings"] = listings;
                result["ok"] = true;
                result["logged_in"] = HasSessionCookie;
                JavaScriptSerializer serOut = new JavaScriptSerializer();
                serOut.MaxJsonLength = 16 * 1024 * 1024;
                RateLimiter.PutCache(cacheKey, serOut.Serialize(result));
                return result;
            }
            catch (Exception ex)
            {
                return BuildDegradedResult(result, item, localIndex, "无法连接官网（" + ex.Message + "），已降级为本地估价；可按 Alt+Q 在浏览器打开。");
            }
        }

        private sealed class ListDictionaryHolder
        {
            public readonly List<string> Ids = new List<string>();
        }

        public Dictionary<string, object> ApplyProxyInfo(Dictionary<string, object> payload)
        {
            string w = GetCurrentProxyWarning();
            if (!string.IsNullOrEmpty(w)) payload["proxy_warning"] = w;
            return payload;
        }

        private void UpdateLimiterFromResponse(HttpResponseMessage resp)
        {
            Dictionary<string, string> hdrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (KeyValuePair<string, IEnumerable<string>> kv in resp.Headers)
            {
                hdrs[kv.Key] = string.Join(",", new List<string>(kv.Value).ToArray());
            }
            RateLimiter.UpdateFromHeaders(hdrs, (int)resp.StatusCode);
        }

        private static Dictionary<string, object> BuildDegradedResult(
            Dictionary<string, object> result,
            ParsedItem item,
            LocalMarketIndex localIndex,
            string warning)
        {
            string lp = "";
            string ls = "";
            if (localIndex != null) localIndex.TryLookupLocalPrice(item, out lp, out ls);
            result["source"] = "degraded_local";
            result["source_label"] = string.IsNullOrEmpty(ls) ? "离线本地估价降级" : ls;
            result["local_price"] = lp;
            result["listings"] = new object[0];
            result["warning"] = warning;
            result["ok"] = true;
            return result;
        }
    }
}

