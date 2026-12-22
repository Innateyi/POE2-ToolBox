using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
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
        public const int DefaultFetchListings = 20; // v3.4 边界加固：默认首批最多拉取 20 条（2 批 ×10），第 2 批需等待冷却时立即收手，其余留给「下一页」按需 fetch_more
        public const int CacheTtlSeconds = 30;

        private readonly object _lock = new object();
        private readonly Dictionary<string, RateBucketRule> _rules = new Dictionary<string, RateBucketRule>(StringComparer.OrdinalIgnoreCase);
        private DateTime _blockedUntilUtc = DateTime.MinValue; // 全局阻塞（default/未知端点 的 Retry-After/429）
        private readonly Dictionary<string, DateTime> _bucketBlockedUntilUtc = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase); // 按端点独立阻塞：search / fetch
        private readonly Dictionary<string, CacheEntry> _lruCache = new Dictionary<string, CacheEntry>(StringComparer.Ordinal);
        private readonly LinkedList<string> _lruOrder = new LinkedList<string>();
        private const int MaxCacheEntries = 64;

        /// <summary>把 URL / 端点字符串归一到独立限流桶：fetch / search / default。</summary>
        public static string NormalizeEndpoint(string endpointOrUrl)
        {
            if (string.IsNullOrEmpty(endpointOrUrl)) return "default";
            string s = endpointOrUrl.Trim().ToLowerInvariant();
            if (s == "fetch" || s.IndexOf("/fetch", StringComparison.Ordinal) >= 0 || s.IndexOf("trade2/fetch", StringComparison.Ordinal) >= 0) return "fetch";
            if (s == "search" || s.IndexOf("/search", StringComparison.Ordinal) >= 0 || s.IndexOf("trade2/search", StringComparison.Ordinal) >= 0) return "search";
            return "default";
        }

        private void RaiseBucketBlocked(string endpoint, DateTime until)
        {
            if (endpoint == "default")
            {
                if (until > _blockedUntilUtc) _blockedUntilUtc = until;
                return;
            }
            DateTime cur;
            if (!_bucketBlockedUntilUtc.TryGetValue(endpoint, out cur) || until > cur)
            {
                _bucketBlockedUntilUtc[endpoint] = until;
            }
        }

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
            UpdateFromHeaders(headers, statusCode, "default");
        }

        /// <summary>按端点独立限流桶更新：/search 与 /fetch 的配额/惩罚互不阻塞。</summary>
        public void UpdateFromHeaders(IDictionary<string, string> headers, int statusCode, string endpointOrUrl)
        {
            if (headers == null) return;
            string endpoint = NormalizeEndpoint(endpointOrUrl);
            lock (_lock)
            {
                DateTime now = UtcNow();
                string retryAfter;
                bool appliedRetryAfter = false;
                if (TryGetHeader(headers, "Retry-After", out retryAfter))
                {
                    string raTrim = (retryAfter ?? "").Trim();
                    int sec;
                    DateTimeOffset raDate;
                    if (int.TryParse(raTrim, NumberStyles.Integer, CultureInfo.InvariantCulture, out sec) && sec > 0)
                    {
                        RaiseBucketBlocked(endpoint, now.AddSeconds(sec));
                        appliedRetryAfter = true;
                    }
                    else if (DateTimeOffset.TryParse(raTrim, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out raDate))
                    {
                        DateTime untilUtc = raDate.UtcDateTime;
                        if (untilUtc > now)
                        {
                            RaiseBucketBlocked(endpoint, untilUtc);
                            appliedRetryAfter = true;
                        }
                    }
                }
                if (statusCode == 429 && !appliedRetryAfter)
                {
                    RaiseBucketBlocked(endpoint, now.AddSeconds(5));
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
                        string bucketKey = endpoint + "|" + rn + ":" + period;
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
                            RaiseBucketBlocked(endpoint, now.AddSeconds(actPen));
                        }
                        else if (maxH > 0 && curH >= maxH)
                        {
                            // Proactive cooldown so we never trigger a 429 penalty!
                            double waitSec = Math.Max(1.0, Math.Min((double)period, 2.0));
                            RaiseBucketBlocked(endpoint, now.AddSeconds(waitSec));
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
                DateTime until = _blockedUntilUtc;
                foreach (KeyValuePair<string, DateTime> kv in _bucketBlockedUntilUtc)
                {
                    if (kv.Value > until) until = kv.Value;
                }
                return until > now ? until - now : TimeSpan.Zero;
            }
        }

        /// <summary>仅计算指定端点（search / fetch / default）自己的等待时间；/search 的桶不会阻塞紧随其后的 /fetch。</summary>
        public TimeSpan ComputeRequiredDelay(string endpointOrUrl)
        {
            string endpoint = NormalizeEndpoint(endpointOrUrl);
            lock (_lock)
            {
                DateTime now = UtcNow();
                DateTime until = _blockedUntilUtc;
                DateTime bent;
                if (endpoint != "default" && _bucketBlockedUntilUtc.TryGetValue(endpoint, out bent) && bent > until) until = bent;
                return until > now ? until - now : TimeSpan.Zero;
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

        /// <summary>从搜索返回的 result id 列表中截取 [offset, offset+count) 窗口（单次 /fetch 最多 10 个）。</summary>
        public static List<string> FetchBatchWindow(List<string> ids, int offset, int count)
        {
            List<string> res = new List<string>();
            if (ids == null || offset < 0 || count <= 0 || offset >= ids.Count) return res;
            int n = Math.Min(Math.Min(count, MaxFetchBatchSize), ids.Count - offset);
            for (int i = 0; i < n; i++) res.Add(ids[offset + i]);
            return res;
        }

        /// <summary>
        /// v3.4 边界加固：首批多批拉取时，第 2 批及以后（nextOffset &gt; 0）先检查 fetch 限流桶；
        /// 若仍需等待冷却（fetchDelay &gt; 0）则立即停止，不再硬等，保留已拿到的前一批结果，其余条数留给前端「下一页」按需拉取。
        /// </summary>
        public static bool ShouldStopBeforeNextFetchBatch(int nextOffset, TimeSpan fetchDelay)
        {
            return nextOffset > 0 && fetchDelay > TimeSpan.Zero;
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
        public bool DivineRateVerified=true,ChaosRateVerified=true;
        public double DivineExalted;
        public double ChaosExalted;
        public int SnapshotItemCount;
        public int SyntheticCoreCurrencyCount;
        public bool HasLiveCache;
        public ExchangeIndex Exchange;
        public readonly Dictionary<string, string> PriceByMetadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> PriceByEnName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> PriceByCnName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, string> _enByMetadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly List<Dictionary<string, string>> SnapshotEntries = new List<Dictionary<string, string>>();
        // 模块 4.3：7天/30天历史价格 sparkline（来源 cache/price_history.json，按 en_name 小写或 api_id 索引）
        public bool HasPriceHistory;
        public readonly Dictionary<string, Dictionary<string, object>> PriceHistory = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, Dictionary<string, object>> PriceHistoryByApiId = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);

        public static LocalMarketIndex Load(string repoRoot, string cacheRoot)
        {
            LocalMarketIndex idx = new LocalMarketIndex();
            idx.League = "Conquerors of Wraeclast";
            idx.DivineRateVerified=false;idx.ChaosRateVerified=false;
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
            idx.Exchange=new ExchangeIndex(repoRoot,cacheRoot,idx.League);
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

        private static readonly Regex RichBracketPriceRe = new Regex(@"\s*\[[^\]]*(?:<[^>]+>|[<~]?\s*\d+(?:\.\d+)?\s*(?:[DECdec]|神圣石?|崇高石?|混沌石?)|[◆◇])\][^\[]*$", RegexOptions.Compiled);
        private static readonly Regex RichMarkupTailRe = new Regex(@"\s*<[^>]+>\{.*$", RegexOptions.Compiled);
        private static readonly Regex LeadingDecoRe = new Regex(@"^[♥★☆◆◇\s]+", RegexOptions.Compiled);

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
                    if (cn.Length > 0)
                    {
                        string cnClean = CleanMarketName(cn);
                        if (cnClean.Length > 0) PriceByCnName[cnClean] = price;
                        cn = cnClean;
                    }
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
            if (league.Length > 0){if(League!=league){DivineRateVerified=false;ChaosRateVerified=false;}League = league;}
            string fetched = GetStr(meta, "fetched_at");
            if (fetched.Length > 0) FetchedAt = fetched;
            double d;
            string div = GetStr(meta, "divine_exalted");
            if (div.Length > 0 && double.TryParse(div, NumberStyles.Float, CultureInfo.InvariantCulture, out d) && d > 0){DivineExalted=d;DivineRateVerified=true;}
            string chaos = GetStr(meta, "chaos_exalted");
            if (chaos.Length > 0 && double.TryParse(chaos, NumberStyles.Float, CultureInfo.InvariantCulture, out d) && d > 0){ChaosExalted=d;ChaosRateVerified=true;}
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

            // 模块 4.3：加载 7天/30天 sparkline 历史价格
            try
            {
                string histPath = Path.Combine(bestDir, "price_history.json");
                if (File.Exists(histPath)) LoadPriceHistoryFile(histPath);
                string rootHist = Path.Combine(cacheRoot, "price_history.json");
                if (!HasPriceHistory && File.Exists(rootHist)) LoadPriceHistoryFile(rootHist);
            }
            catch
            {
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

        /// <summary>加载 price_history.json（poe.ninja sparkline 7天/30天点位 + change_pct_7d）。</summary>
        public void LoadPriceHistoryFile(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return;
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
            if (root == null) return;
            Dictionary<string, object> entries = root.ContainsKey("entries") ? root["entries"] as Dictionary<string, object> : null;
            if (entries == null && !root.ContainsKey("api_id")) entries = root;
            if (entries == null) return;
            int loaded = 0;
            foreach (KeyValuePair<string, object> kv in entries)
            {
                Dictionary<string, object> e = kv.Value as Dictionary<string, object>;
                if (e == null) continue;
                string en = GetStr(e, "en_name");
                string api = GetStr(e, "api_id");
                if (api.Length == 0) api = kv.Key;
                string normEn = en.Trim().ToLowerInvariant();
                if (normEn.Length > 0) PriceHistory[normEn] = e;
                if (api.Length > 0) PriceHistoryByApiId[api] = e;
                loaded++;
            }
            if (loaded > 0) HasPriceHistory = true;
        }

        public Dictionary<string, object> LookupPriceHistory(ParsedItem item)
        {
            if (item == null || !HasPriceHistory) return null;
            Dictionary<string, object> h = null;
            string[] keys = new string[] { item.NameEn, item.BaseTypeEn };
            for (int i = 0; i < keys.Length; i++)
            {
                string k = (keys[i] ?? "").Trim().ToLowerInvariant();
                if (k.Length > 0 && PriceHistory.TryGetValue(k, out h)) return h;
            }
            if (!string.IsNullOrEmpty(item.MetadataPath))
            {
                string[] parts = item.MetadataPath.Split('/');
                string api = parts.Length > 0 ? parts[parts.Length - 1] : "";
                if (api.Length > 0 && PriceHistoryByApiId.TryGetValue(api, out h)) return h;
            }
            return null;
        }

        private static string GetStr(Dictionary<string, object> m, string k)
        {
            if (m == null) return "";
            object v;
            if (m.TryGetValue(k, out v) && v != null) return v.ToString();
            return "";
        }

        /// <summary>本地秒价快路径适用品类：通货/暗金/碑牌/引路石/碎片/未切割宝石/普通底材（Normal）。</summary>
        public static bool IsLocalFastPathEligible(ParsedItem item)
        {
            if (item == null) return false;
            if (item.Rarity == "Currency" || item.Rarity == "Unique" || item.IsTablet) return true;
            if (item.Rarity == "Normal") return true;
            if (item.WaystoneTier > 0) return true;
            string cls = (item.ItemClassEn ?? "").ToLowerInvariant();
            if (cls.IndexOf("fragment") >= 0 || cls.IndexOf("waystone") >= 0 || cls.IndexOf("uncut") >= 0 || cls.IndexOf("gem") >= 0) return true;
            return false;
        }

        /// <summary>堆叠总价：单价(崇高基准) × 堆叠数量。</summary>
        public double ComputeStackTotalExalted(string unitPriceLabel, int stackSize)
        {
            double unit = ScanLedger.ParsePriceToExalted(unitPriceLabel, DivineExalted, ChaosExalted);
            int n = stackSize > 0 ? stackSize : 1;
            return Math.Round(unit * n, 2);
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
            string cnClean = CleanMarketName(item.NameCn);
            if (cnClean.Length > 0 && cnClean != item.NameCn && PriceByCnName.TryGetValue(cnClean, out priceText))
            {
                sourceLabel = "本地中文名行情缓存";
                return true;
            }
            cnClean = CleanMarketName(item.BaseTypeCn);
            if (cnClean.Length > 0 && cnClean != item.BaseTypeCn && PriceByCnName.TryGetValue(cnClean, out priceText))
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
        // P2-3：台账专用锁 —— 连扫热键线程/成交记账线程/UI 汇总并发访问，AddItem / Clear / ToSummaryDto / ExportCsv 全部加锁
        private readonly object _lock = new object();

        public LedgerEntry AddItem(ParsedItem item, string priceLabel, double divineExalted, double chaosExalted)
        {
            lock (_lock)
            {
                return AddItemLocked(item, priceLabel, divineExalted, chaosExalted);
            }
        }

        private LedgerEntry AddItemLocked(ParsedItem item, string priceLabel, double divineExalted, double chaosExalted)
        {
            string name = !string.IsNullOrEmpty(item.NameCn) ? item.NameCn : (!string.IsNullOrEmpty(item.BaseTypeCn) ? item.BaseTypeCn : item.BaseTypeEn);
            string en = !string.IsNullOrEmpty(item.NameEn) ? item.NameEn : item.BaseTypeEn;
            string key = (en ?? name ?? "unknown") + "|" + item.Rarity + "|" + item.ItemLevel;
            double unitE = ParsePriceToExalted(priceLabel, divineExalted, chaosExalted);
            int qty = item.StackSize > 0 ? item.StackSize : 1;

            LedgerEntry existing;
            if (_byKey.TryGetValue(key, out existing))
            {
                // P2-3：同底材/同名但成交单价不同（含 0E 无价与有价混记）→ 以「key|单价」另立条目，绝不后价覆盖前价或把无价项按有价计费
                bool bothUnpriced = (unitE <= 0 && existing.UnitExalted <= 0);
                bool samePositivePrice = (unitE > 0 && existing.UnitExalted > 0 && Math.Abs(existing.UnitExalted - unitE) < 0.005);
                if (bothUnpriced || samePositivePrice)
                {
                    existing.Count += qty;
                    existing.ScannedAt = DateTime.Now.ToString("HH:mm:ss");
                    if (unitE > 0) { existing.UnitExalted = unitE; existing.PriceLabel = priceLabel; }
                    return existing;
                }
                string priceKey = key + "|" + unitE.ToString("0.####", CultureInfo.InvariantCulture);
                LedgerEntry priced;
                if (_byKey.TryGetValue(priceKey, out priced))
                {
                    priced.Count += qty;
                    priced.ScannedAt = DateTime.Now.ToString("HH:mm:ss");
                    return priced;
                }
                LedgerEntry pe = new LedgerEntry();
                pe.Key = priceKey;
                pe.DisplayName = name;
                pe.EnName = en;
                pe.Rarity = item.Rarity;
                pe.Count = qty;
                pe.UnitExalted = unitE;
                pe.PriceLabel = priceLabel ?? "";
                pe.ScannedAt = DateTime.Now.ToString("HH:mm:ss");
                _entries.Add(pe);
                _byKey[priceKey] = pe;
                return pe;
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
            lock (_lock)
            {
                _entries.Clear();
                _byKey.Clear();
            }
        }

        public Dictionary<string, object> ToSummaryDto(double divineExalted)
        {
            lock (_lock)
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
        }

        public string ExportCsv()
        {
            lock (_lock)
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
        }

        /// <summary>把 `13.57D` / `13.57神圣` / `50崇高` / `8混沌` / `<1D` / `<1崇高` / `15 exalted` / `2 divine` / `30 chaos` / `5 alch` 统一换算为崇高石基准值。</summary>
        public static double ParsePriceToExalted(string label, double divE, double chaosE)
        {
            if (string.IsNullOrEmpty(label)) return 0;
            string s = label.Trim();
            if (s.Length >= 2 && s[0] == '[' && s[s.Length - 1] == ']') s = s.Substring(1, s.Length - 2).Trim();
            decimal dEx = (decimal)(divE > 0 ? divE : 250.0);
            decimal cEx = (decimal)(chaosE > 0 ? chaosE : 14.0);
            bool lessThanOne = false;
            // 允许 "<" 与 "~" 任意顺序出现：`<1D` / `~<1D` / `<~1D`
            for (int pass = 0; pass < 3; pass++)
            {
                s = s.Trim();
                if (s.StartsWith("<", StringComparison.Ordinal)) { lessThanOne = true; s = s.Substring(1); continue; }
                if (s.StartsWith("~", StringComparison.Ordinal)) { s = s.Substring(1); continue; }
                break;
            }
            s = s.Trim();
            // P1-5：英文密语价（"15 exalted orbs" / "2 divine orb" / "2 divines" / "30 chaos orbs" / "5 vaal" / "2 annul" / "10 alch" / "1 div" / "10 ex"）
            // 支持多词与复数词形，结合实时汇率（divE / chaosE）
            Match enWord = Regex.Match(s, @"^(\d+(?:\.\d+)?)\s*([A-Za-z][A-Za-z'\.\s]*)$");
            if (enWord.Success)
            {
                decimal ev;
                if (!decimal.TryParse(enWord.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out ev)) return 0;
                decimal wf;
                if (!TryResolveEnCurrencyFactor(enWord.Groups[2].Value, dEx, cEx, out wf)) return 0;
                decimal eres = ev * wf;
                if (lessThanOne) eres = eres * 0.5m;
                return (double)eres;
            }
            if (s.Length < 2) return 0;
            string unitKey = "";
            string numPart = "";
            string[] cnDiv = new string[] { "神圣石", "神圣" };
            string[] cnEx = new string[] { "崇高石", "崇高" };
            string[] cnCh = new string[] { "混沌石", "混沌" };
            bool matchedCn = false;
            for (int i = 0; i < cnDiv.Length; i++)
            {
                if (s.Length > cnDiv[i].Length && s.EndsWith(cnDiv[i], StringComparison.Ordinal)) { unitKey = "D"; numPart = s.Substring(0, s.Length - cnDiv[i].Length); matchedCn = true; break; }
            }
            if (!matchedCn)
            {
                for (int i = 0; i < cnEx.Length; i++)
                {
                    if (s.Length > cnEx[i].Length && s.EndsWith(cnEx[i], StringComparison.Ordinal)) { unitKey = "E"; numPart = s.Substring(0, s.Length - cnEx[i].Length); matchedCn = true; break; }
                }
            }
            if (!matchedCn)
            {
                for (int i = 0; i < cnCh.Length; i++)
                {
                    if (s.Length > cnCh[i].Length && s.EndsWith(cnCh[i], StringComparison.Ordinal)) { unitKey = "C"; numPart = s.Substring(0, s.Length - cnCh[i].Length); matchedCn = true; break; }
                }
            }
            if (!matchedCn)
            {
                unitKey = s.Substring(s.Length - 1).ToUpperInvariant();
                numPart = s.Substring(0, s.Length - 1);
            }
            decimal val;
            if (!decimal.TryParse(numPart.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out val)) return 0;
            decimal factor;
            if (unitKey == "D") factor = dEx;
            else if (unitKey == "C") factor = cEx;
            else if (unitKey == "E") factor = 1m;
            else return 0;
            decimal res = val * factor;
            if (lessThanOne) res = val * 0.5m * factor; // `<1X` 表示不足 1 单位，按半价折算
            return (double)res;
        }

        /// <summary>P1-5：英文通货单位 → 崇高石折算系数（多词 + 复数：exalted orbs / divines / chaos orbs / vaal / annul / alch ...）。</summary>
        private static bool TryResolveEnCurrencyFactor(string unitWords, decimal dEx, decimal cEx, out decimal factor)
        {
            factor = 0m;
            string u = (unitWords ?? "").Trim().ToLowerInvariant().Replace(".", "");
            // 去掉多余的空格与 orb(s) / prism(s) 词尾："exalted orbs" → "exalted"、"gemcutter's prism" → "gemcutter's"
            u = Regex.Replace(u, @"\borbs?\b", " ");
            u = Regex.Replace(u, @"\bprisms?\b", " ");
            u = Regex.Replace(u, @"\s+", " ").Trim();
            // P1-8：官方标准密语 `10 orb of alchemy` → 去 orb 后残留 `of alchemy`，需剥掉前导 of；
            // `gemcutter's` 规整掉撇号；`mirror of kalandra` 映射回 mirror
            u = Regex.Replace(u, @"^of\s+", "");
            u = u.Replace("'", "").Replace("’", "");
            if (u.Length == 0) return false;
            if (u == "mirror of kalandra" || u == "kalandras mirror") u = "mirror";
            if (u == "gemcutter prism" || u == "gemcutters prism") u = "gemcutters";
            // 常见复数归一
            if (u == "divines") u = "divine";
            else if (u == "exalts") u = "exalt";
            else if (u == "vaals") u = "vaal";
            else if (u == "annuls") u = "annul";
            else if (u == "alchs") u = "alch";
            else if (u == "regals") u = "regal";
            else if (u == "chances") u = "chance";
            else if (u == "mirrors") u = "mirror";
            else if (u == "gcps") u = "gcp";
            else if (u == "augs") u = "aug";
            if (u == "exalted" || u == "exalt" || u == "ex" || u == "e") { factor = 1m; return true; }
            if (u == "divine" || u == "div" || u == "d") { factor = dEx; return true; }
            if (u == "chaos" || u == "c") { factor = cEx; return true; }
            if (u == "alch" || u == "alchemy" || u == "orb of alchemy") { factor = cEx / 3m; return true; }
            if (u == "vaal" || u == "vaal orb") { factor = 0.5m; return true; }
            if (u == "annul" || u == "annulment") { factor = 1.0m; return true; }
            if (u == "regal") { factor = 0.35m; return true; }
            if (u == "chance") { factor = 0.1m; return true; }
            if (u == "transmute" || u == "transmutation") { factor = 0.05m; return true; }
            if (u == "aug" || u == "augmentation") { factor = 0.08m; return true; }
            if (u == "gcp" || u == "gemcutter" || u == "gemcutters") { factor = 1.0m; return true; }
            if (u == "mirror") { factor = dEx * 1000m; return true; }
            return false;
        }
    }

    internal sealed class TradePageGate
    {
        readonly object sync=new object(); readonly CancellationTokenSource source=new CancellationTokenSource();
        readonly CancellationToken token; bool active,retired;int cursor;
        public TradePageGate():this(0){} public TradePageGate(int offset){cursor=offset;token=source.Token;}
        public CancellationToken Token {get{return token;}}
        public bool TryBegin(int offset){lock(sync){if(retired||active||offset!=cursor)return false;active=true;return true;}}
        public bool Finish(int offset,int next){lock(sync){if(!active||offset!=cursor)return false;active=false;if(retired)return false;cursor=Math.Max(offset,next);return true;}}
        public void Cancel(){lock(sync){if(retired)return;retired=true;}source.Cancel();source.Dispose();}
    }

    internal static class TradeQueryIdentity
    {
        // JSON objects are unordered; arrays only commute under an 'and' stat group.
        public static string Key(string json){var s=new JavaScriptSerializer();return Canon(s.DeserializeObject(json),s,false);}
        static string Canon(object v,JavaScriptSerializer s,bool unordered){
            var obj=v as Dictionary<string,object>;
            if(obj!=null){var keys=new List<string>(obj.Keys);keys.Sort(StringComparer.Ordinal);var parts=new List<string>();object kind;
                bool and=obj.TryGetValue("type",out kind)&&Convert.ToString(kind)=="and";
                foreach(string k in keys)parts.Add(s.Serialize(k)+":"+Canon(obj[k],s,and&&k=="filters"));return "{"+string.Join(",",parts.ToArray())+"}";}
            var arr=v as System.Collections.IEnumerable;
            if(arr!=null&&!(v is string)){var parts=new List<string>();foreach(object e in arr)parts.Add(Canon(e,s,false));if(unordered)parts.Sort(StringComparer.Ordinal);return "["+string.Join(",",parts.ToArray())+"]";}
            if(v is decimal || v is double || v is int || v is long)return Convert.ToDecimal(v,CultureInfo.InvariantCulture).ToString("G29",CultureInfo.InvariantCulture);
            return s.Serialize(v);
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

        private static bool IsTruthyFee(object feeObj)
        {
            if (feeObj == null) return false;
            if (feeObj is bool) return (bool)feeObj;
            if (feeObj is int) return (int)feeObj > 0;
            if (feeObj is long) return (long)feeObj > 0;
            if (feeObj is double) return (double)feeObj > 0;
            if (feeObj is decimal) return (decimal)feeObj > 0;
            if (feeObj is string)
            {
                string fs = ((string)feeObj).Trim();
                if (fs.Length == 0 || fs == "0" || string.Equals(fs, "false", StringComparison.OrdinalIgnoreCase)) return false;
                return true;
            }
            return true;
        }

        public static Dictionary<string, object> ParseListingRow(Dictionary<string, object> entry, TrilingualDict dict = null, string statusOption = null)
        {
            if (entry == null) return null;
            Dictionary<string, object> lst = entry.ContainsKey("listing") ? entry["listing"] as Dictionary<string, object> : null;
            if (lst == null) return null;
            Dictionary<string, object> pr = lst.ContainsKey("price") ? lst["price"] as Dictionary<string, object> : null;
            Dictionary<string, object> acc = lst.ContainsKey("account") ? lst["account"] as Dictionary<string, object> : null;
            // 即刻交易/一口价判定：securable 查询结果，或挂单自带 hideout_token / fee 等一口价字段。
            // 即刻挂单不依赖卖家在线，绝不能仅凭 account.online == null 误标为离线。
            string hideoutToken = "";
            if (lst.ContainsKey("hideout_token") && lst["hideout_token"] != null) hideoutToken = lst["hideout_token"].ToString();
            else if (entry.ContainsKey("hideout_token") && entry["hideout_token"] != null) hideoutToken = entry["hideout_token"].ToString();
            bool hasFee = (lst.ContainsKey("fee") && IsTruthyFee(lst["fee"])) || (entry.ContainsKey("fee") && IsTruthyFee(entry["fee"]));
            bool querySecurable = string.Equals(statusOption, "securable", StringComparison.OrdinalIgnoreCase);
            bool isInstant = !string.IsNullOrEmpty(hideoutToken) || hasFee || querySecurable;
            object onlineRaw = acc != null && acc.ContainsKey("online") ? acc["online"] : null;
            Dictionary<string, object> onlineDict = onlineRaw as Dictionary<string, object>;
            bool isOnline = false;
            if (onlineDict != null) isOnline = true;
            else if (onlineRaw is bool) isOnline = (bool)onlineRaw;
            else if (onlineRaw != null)
            {
                string os = onlineRaw.ToString().Trim();
                if (os.Length > 0 && !string.Equals(os, "false", StringComparison.OrdinalIgnoreCase) && os != "0") isOnline = true;
            }
            bool isAfk = false;
            string accountStatus = isInstant ? "instant" : "offline";
            if (isOnline)
            {
                accountStatus = "online";
                if (onlineDict != null && onlineDict.ContainsKey("status") && onlineDict["status"] != null)
                {
                    string st = onlineDict["status"].ToString();
                    isAfk = string.Equals(st, "afk", StringComparison.OrdinalIgnoreCase);
                    if (isAfk) accountStatus = "afk";
                    else if (st.IndexOf("dnd", StringComparison.OrdinalIgnoreCase) >= 0 || st.IndexOf("do not disturb", StringComparison.OrdinalIgnoreCase) >= 0) accountStatus = "dnd";
                    else if (!string.IsNullOrEmpty(st)) accountStatus = st.ToLowerInvariant();
                }
            }
            Dictionary<string, object> row = new Dictionary<string, object>();
            // v3.4 边界加固：保留挂单 id，供前端翻页追加时按 listing id 去重（避免重复批次/重试导致同一条挂单重复展示）
            row["id"] = entry.ContainsKey("id") && entry["id"] != null ? entry["id"] : "";
            row["amount"] = pr != null && pr.ContainsKey("amount") ? pr["amount"] : "";
            row["currency"] = pr != null && pr.ContainsKey("currency") ? pr["currency"] : "";
            row["indexed"] = lst.ContainsKey("indexed") ? lst["indexed"] : "";
            row["whisper"] = lst.ContainsKey("whisper") ? lst["whisper"] : "";
            row["account"] = acc != null && acc.ContainsKey("name") ? acc["name"] : "";
            row["online"] = isOnline;
            row["afk"] = isAfk;
            row["instant"] = isInstant; // 支持即刻交易（藏身处直购），无需卖家在线/密语
            row["hideout"] = hideoutToken;
            row["has_fee"] = hasFee;
            row["trade_mode"] = isInstant ? "instant" : "whisper";
            row["account_status"] = accountStatus; // 即刻 / 在线 / 暂离 / 勿扰 / 离线 区分（P1-8）
            // 挂单属性预览（参考 PoE Overlay 2）：把 /fetch 返回的 item 精简为 props + mods 供悬浮窗展开查看
            Dictionary<string, object> itemSrc = entry.ContainsKey("item") ? entry["item"] as Dictionary<string, object> : null;
            Dictionary<string, object> itemDto = ParseListingItem(itemSrc, dict);
            if (itemDto != null) row["item"] = itemDto;
            return row;
        }

        internal static string ExtractQueryStatusOption(Dictionary<string, object> queryObj, string fallback)
        {
            try
            {
                Dictionary<string, object> q = queryObj != null && queryObj.ContainsKey("query") ? queryObj["query"] as Dictionary<string, object> : null;
                Dictionary<string, object> st = q != null && q.ContainsKey("status") ? q["status"] as Dictionary<string, object> : null;
                if (st != null && st.ContainsKey("option") && st["option"] != null)
                {
                    string opt = st["option"].ToString();
                    if (!string.IsNullOrEmpty(opt)) return opt;
                }
            }
            catch { }
            return fallback;
        }

        internal static string ExtractStatusOptionFromJson(string queryJson, string fallback)
        {
            if (string.IsNullOrEmpty(queryJson)) return fallback;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> obj = ser.Deserialize<Dictionary<string, object>>(queryJson);
                return ExtractQueryStatusOption(obj, fallback);
            }
            catch { return fallback; }
        }

        internal static string StripTradeMarkup(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            if (s.IndexOf('[') < 0) return s.Trim();
            StringBuilder sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '[')
                {
                    int end = s.IndexOf(']', i + 1);
                    if (end > i)
                    {
                        string inner = s.Substring(i + 1, end - i - 1);
                        int bar = inner.LastIndexOf('|');
                        sb.Append(bar >= 0 ? inner.Substring(bar + 1) : inner);
                        i = end;
                        continue;
                    }
                }
                sb.Append(c);
            }
            return sb.ToString().Trim();
        }

        /// <summary>从 Trade2 错误响应体 {"error":{"code":2,"message":"Invalid filter: waystone_tier"}} 中提取可读原因。</summary>
        internal static string ExtractTradeApiError(string body)
        {
            if (string.IsNullOrEmpty(body)) return "";
            try
            {
                int mi = body.IndexOf("\"message\"", StringComparison.OrdinalIgnoreCase);
                if (mi >= 0)
                {
                    int colon = body.IndexOf(':', mi);
                    int q1 = colon >= 0 ? body.IndexOf('"', colon + 1) : -1;
                    if (q1 >= 0)
                    {
                        int q2 = body.IndexOf('"', q1 + 1);
                        if (q2 > q1)
                        {
                            string msg = body.Substring(q1 + 1, q2 - q1 - 1);
                            if (msg.Length > 160) msg = msg.Substring(0, 160);
                            return msg;
                        }
                    }
                }
            }
            catch { }
            string trimmed = body.Trim();
            if (trimmed.Length > 160) trimmed = trimmed.Substring(0, 160);
            return trimmed;
        }

        private static string TradeItemStr(Dictionary<string, object> m, string k)
        {
            if (m == null || !m.ContainsKey(k) || m[k] == null) return "";
            return m[k].ToString();
        }

        private static bool TradeItemBool(Dictionary<string, object> m, string k)
        {
            if (m == null || !m.ContainsKey(k) || m[k] == null) return false;
            object o = m[k];
            if (o is bool) return (bool)o;
            bool b;
            return bool.TryParse(o.ToString(), out b) && b;
        }

        private static List<object> TradeItemArray(object o)
        {
            List<object> list = new List<object>();
            if (o == null || o is string) return list;
            System.Collections.IEnumerable en = o as System.Collections.IEnumerable;
            if (en == null) return list;
            foreach (object x in en) list.Add(x);
            return list;
        }

        /// <summary>把 Trade2 /fetch 的 item 对象精简为挂单预览 DTO（name/type/rarity/ilvl/corrupted/props/mods）。</summary>
        public static Dictionary<string, object> ParseListingItem(Dictionary<string, object> it, TrilingualDict dict)
        {
            if (it == null) return null;
            Dictionary<string, object> d = new Dictionary<string, object>();
            string name = StripTradeMarkup(TradeItemStr(it, "name"));
            string type = StripTradeMarkup(TradeItemStr(it, "typeLine"));
            if (type.Length == 0) type = StripTradeMarkup(TradeItemStr(it, "baseType"));
            d["name"] = name;
            d["type"] = type;
            // 需求 5：挂单展开详情的物品名/底材名统一走本地三语词典中文化（无映射时回退英文原名）
            string nameCn = "";
            string typeCn = "";
            if (dict != null)
            {
                if (name.Length > 0)
                {
                    UniqueEntry ue;
                    if (dict.UniqueByKey.TryGetValue(name, out ue) && ue != null && !string.IsNullOrEmpty(ue.ZhCn)) nameCn = ue.ZhCn;
                    else
                    {
                        GemEntry ge;
                        if (dict.GemByKey.TryGetValue(name, out ge) && ge != null && !string.IsNullOrEmpty(ge.ZhCn)) nameCn = ge.ZhCn;
                    }
                }
                if (type.Length > 0)
                {
                    List<BaseItemEntry> bl;
                    if (dict.BaseByKey.TryGetValue(type, out bl) && bl != null)
                    {
                        for (int bi = 0; bi < bl.Count; bi++)
                        {
                            if (bl[bi] != null && !string.IsNullOrEmpty(bl[bi].ZhCn)) { typeCn = bl[bi].ZhCn; break; }
                        }
                    }
                    if (typeCn.Length == 0)
                    {
                        GemEntry ge2;
                        if (dict.GemByKey.TryGetValue(type, out ge2) && ge2 != null && !string.IsNullOrEmpty(ge2.ZhCn)) typeCn = ge2.ZhCn;
                    }
                }
            }
            d["name_cn"] = nameCn;
            d["type_cn"] = typeCn;
            d["rarity"] = TradeItemStr(it, "rarity");
            int ilvl = 0;
            if (it.ContainsKey("ilvl") && it["ilvl"] != null) { try { ilvl = Convert.ToInt32(it["ilvl"], CultureInfo.InvariantCulture); } catch { ilvl = 0; } }
            d["ilvl"] = ilvl;
            d["corrupted"] = TradeItemBool(it, "corrupted");
            d["mirrored"] = TradeItemBool(it, "mirrored");
            bool identified = true;
            if (it.ContainsKey("identified") && it["identified"] != null) { try { identified = Convert.ToBoolean(it["identified"]); } catch { identified = true; } }
            d["unidentified"] = !identified;

            List<Dictionary<string, object>> props = new List<Dictionary<string, object>>();
            List<object> propArr = TradeItemArray(it.ContainsKey("properties") ? it["properties"] : null);
            for (int i = 0; i < propArr.Count && props.Count < 12; i++)
            {
                Dictionary<string, object> pm = propArr[i] as Dictionary<string, object>;
                if (pm == null) continue;
                string pn = StripTradeMarkup(TradeItemStr(pm, "name"));
                if (pn.Length == 0) continue;
                string pv = "";
                List<object> vals = TradeItemArray(pm.ContainsKey("values") ? pm["values"] : null);
                if (vals.Count > 0)
                {
                    List<string> parts = new List<string>();
                    for (int vi = 0; vi < vals.Count; vi++)
                    {
                        string piece = "";
                        if (vals[vi] is string) piece = StripTradeMarkup((string)vals[vi]);
                        else
                        {
                            List<object> pair = TradeItemArray(vals[vi]);
                            if (pair.Count > 0 && pair[0] != null) piece = StripTradeMarkup(pair[0].ToString());
                        }
                        if (piece.Length > 0) parts.Add(piece);
                    }
                    pv = string.Join(" / ", parts.ToArray());
                }
                // 需求 5：Limited to / Limited to 1 → 仅限 1 件
                string pnLower = pn.ToLowerInvariant();
                if (pnLower == "limited to" || pnLower.StartsWith("limited to ", StringComparison.Ordinal)
                    || pnLower == "仅限" || pnLower.StartsWith("仅限", StringComparison.Ordinal))
                {
                    string limNum = Regex.Replace(pv, @"[^0-9]", "");
                    if (limNum.Length == 0)
                    {
                        Match mm = Regex.Match(pn, @"(\d+)");
                        if (mm.Success) limNum = mm.Groups[1].Value;
                    }
                    if (limNum.Length > 0)
                    {
                        Dictionary<string, object> lpd = new Dictionary<string, object>();
                        lpd["n"] = "仅限";
                        lpd["v"] = limNum + " 件";
                        props.Add(lpd);
                        continue;
                    }
                }
                if (pv.Length == 0) continue;
                Dictionary<string, object> pd = new Dictionary<string, object>();
                pd["n"] = pn;
                pd["v"] = pv;
                props.Add(pd);
            }
            d["props"] = props;

            List<Dictionary<string, object>> mods = new List<Dictionary<string, object>>();
            string[] modKeys = new string[] { "implicitMods", "runeMods", "enchantMods", "explicitMods", "craftedMods", "desecratedMods", "fracturedMods" };
            for (int k = 0; k < modKeys.Length && mods.Count < 12; k++)
            {
                List<object> arr = TradeItemArray(it.ContainsKey(modKeys[k]) ? it[modKeys[k]] : null);
                for (int i = 0; i < arr.Count && mods.Count < 12; i++)
                {
                    string en = "";
                    string hash = "";
                    string kind = modKeys[k];
                    if (kind == "implicitMods") kind = "implicit";
                    else if (kind == "enchantMods") kind = "enchant";
                    else if (kind == "explicitMods") kind = "explicit";
                    else if (kind == "craftedMods") kind = "crafted";
                    else if (kind == "desecratedMods") kind = "desecrated";
                    else if (kind == "fracturedMods") kind = "fractured";
                    else if (kind == "runeMods") kind = "rune";
                    Dictionary<string, object> mm = arr[i] as Dictionary<string, object>;
                    if (mm != null)
                    {
                        en = StripTradeMarkup(TradeItemStr(mm, "description"));
                        hash = TradeItemStr(mm, "hash");
                    }
                    else if (arr[i] != null)
                    {
                        en = StripTradeMarkup(arr[i].ToString());
                    }
                    if (en.Length == 0) continue;
                    Dictionary<string, object> md = new Dictionary<string, object>();
                    md["en"] = en;
                    md["kind"] = kind;
                    string cn = TranslateTradeMod(dict, hash, en, kind);
                    if (cn.Length > 0) md["cn"] = cn;
                    mods.Add(md);
                }
            }
            d["mods"] = mods;
            return d;
        }

        private static readonly Regex ReTradeModNum = new Regex(@"[+\-]?\d+(?:\.\d+)?", RegexOptions.Compiled);

        private static string NormTradeTemplate(string s)
        {
            string n = ReTradeModNum.Replace(s ?? "", "#");
            n = n.Replace("+#", "#").Replace("# -", "#-").Replace(" -#", " #");
            return Regex.Replace(n, @"\s+", " ").Trim().ToLowerInvariant();
        }

        /// <summary>用三语词典把 Trade2 英文词缀描述翻成简中模板（优先按 hash 查表，无 hash 时按规范化文本回退匹配）。</summary>
        internal static string TranslateTradeMod(TrilingualDict dict, string hash, string enDesc)
        {
            return TranslateTradeMod(dict, hash, enDesc, "explicit");
        }

        internal static string TranslateTradeMod(TrilingualDict dict, string hash, string enDesc, string kind)
        {
            if (dict == null || string.IsNullOrEmpty(enDesc)) return "";
            Match reduced=Regex.Match(enDesc,@"^([0-9]+)% reduced (Effect of Small Passive Skills in Radius|Light Radius|Presence Area of Effect)$",RegexOptions.IgnoreCase);
            if(reduced.Success) {
                string kindName=reduced.Groups[2].Value.ToLowerInvariant();
                return (kindName=="light radius"?"照亮范围":kindName=="presence area of effect"?"存在范围":"范围内的小天赋效果")+"降低 "+reduced.Groups[1].Value+"%";
            }
            TradeStatEntry st = null;
            bool matchedByHash = false;
            if (!string.IsNullOrEmpty(hash))
            {
                string id = hash.StartsWith("stat.", StringComparison.OrdinalIgnoreCase) ? hash.Substring(5) : hash;
                if (dict.StatById.TryGetValue(id, out st) && st != null && !string.IsNullOrEmpty(st.ZhCn) && NormTradeTemplate(st.En) == NormTradeTemplate(enDesc))
                {
                    matchedByHash = true;
                }
                else
                {
                    st = null;
                }
            }
            List<double> matchedNums = null;
            if (st == null)
            {
                st = dict.FindBestStatMatch(enDesc, string.IsNullOrEmpty(kind) ? "explicit" : kind, null, out matchedNums);
                if (st == null) st=ItemParser.LegacyStat(enDesc);
                if (st == null || string.IsNullOrEmpty(st.ZhCn)) return "";
            }
            string tpl = TrilingualDict.CleanDisplayText(st.ZhCn);
            if (string.IsNullOrEmpty(tpl)) return "";
            int ph = 0;
            for (int i = 0; i < tpl.Length; i++) if (tpl[i] == '#') ph++;
            if (ph == 0) return tpl;
            if (matchedByHash)
            {
                MatchCollection nums = ReTradeModNum.Matches(enDesc);
                if (nums.Count != ph) return "";
                StringBuilder sb = new StringBuilder(tpl.Length + 16);
                int ni = 0;
                for (int i = 0; i < tpl.Length; i++)
                {
                    if (tpl[i] == '#') sb.Append(nums[ni++].Value);
                    else sb.Append(tpl[i]);
                }
                return sb.ToString();
            }
            if (matchedNums == null || matchedNums.Count != ph)
            {
                MatchCollection nums2 = ReTradeModNum.Matches(enDesc);
                if (nums2.Count != ph) return "";
                StringBuilder sb2 = new StringBuilder(tpl.Length + 16);
                int ni2 = 0;
                for (int i = 0; i < tpl.Length; i++)
                {
                    if (tpl[i] == '#') sb2.Append(nums2[ni2++].Value);
                    else sb2.Append(tpl[i]);
                }
                return sb2.ToString();
            }
            StringBuilder sb3 = new StringBuilder(tpl.Length + 16);
            int ni3 = 0;
            for (int i = 0; i < tpl.Length; i++)
            {
                if (tpl[i] == '#') sb3.Append(ItemParser.FormatStatNumber(matchedNums[ni3++]));
                else sb3.Append(tpl[i]);
            }
            return sb3.ToString();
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

        /// <summary>
        /// v3.4 边界加固：「官网」按钮复用 search_id 判定 —— 仅当筛选条件确实未改动（queryDirty=false）、
        /// 前端回传的 search_id 与上下文一致、原始剪贴板与联赛一致时才复用，否则重新 POST 一次 Search。
        /// （放在 TradeApiClient 而非 TrayAppContext，便于单元测试直接覆盖。）
        /// </summary>
        public static bool CanReuseTradeSearch(string reuseId, bool queryDirty, string rawClipboard, string league, string ctxSearchId, string ctxRawClipboard, string ctxLeague)
        {
            if (queryDirty) return false;
            if (string.IsNullOrEmpty(reuseId) || string.IsNullOrEmpty(ctxSearchId)) return false;
            if (!string.Equals(reuseId, ctxSearchId, StringComparison.Ordinal)) return false;
            if (!string.Equals(rawClipboard ?? "", ctxRawClipboard ?? "", StringComparison.Ordinal)) return false;
            if (!string.IsNullOrEmpty(league) && !string.IsNullOrEmpty(ctxLeague)
                && !string.Equals(league, ctxLeague, StringComparison.OrdinalIgnoreCase)) return false;
            return true;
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
            List<Dictionary<string, object>> modOverrides,
            TradeSearchOptions opts = null,
            TrilingualDict dict = null)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            // P1-1：Alt+Q 切到新版查询引擎 —— 与主流程一致地按大类 category / 伪词缀 / securable 精准搜索
            TradeSearchOptions qOpts = opts ?? new TradeSearchOptions();
            string queryJson = ItemParser.BuildTrade2QueryJson(item, modOverrides, qOpts, dict);
            res["query_json"] = queryJson;
            res["league"] = league;
            res["base_url"] = BuildSearchUrl(league, null);
            res["ok"] = false;
            res["query_id"] = "";
            res["search_url"] = "";
            ApplyProxyInfo(res);
            try
            {
                TimeSpan delay = RateLimiter.ComputeRequiredDelay("search");
                // v3.4：官网查询接口冷却 >5 秒时直接降级为基础搜索页（不阻塞「点击官网」按钮 / Alt+Q）
                if (delay > TimeSpan.FromSeconds(5))
                {
                    int waitSec = (int)Math.Ceiling(delay.TotalSeconds);
                    res["warning"] = "官网查询接口限流冷却中（约 " + waitSec + " 秒），已降级为基础搜索页。";
                    return res;
                }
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

        private sealed class FetchBatchOutcome
        {
            public bool Ok = true;
            public bool Skipped = false;
            public int HttpCode = 0;
            public string Warn = "";
            public List<Dictionary<string, object>> Listings = new List<Dictionary<string, object>>();
        }

        /// <summary>拉取单批（≤10 个 id）挂单详情：统一走 fetch 独立限流桶，冷却 >5s 时跳过避免 429 惩罚。</summary>
        private async Task<FetchBatchOutcome> FetchListingsBatchAsync(
            HttpClient http,
            string searchId,
            List<string> batch,
            TrilingualDict dict,
            string statusOption,
            CancellationToken ct)
        {
            FetchBatchOutcome o = new FetchBatchOutcome();
            if (http == null || batch == null || batch.Count == 0 || string.IsNullOrEmpty(searchId))
            {
                o.Skipped = true;
                return o;
            }
            TimeSpan d2 = RateLimiter.ComputeRequiredDelay("fetch");
            if (d2 > TimeSpan.FromSeconds(5))
            {
                o.Ok = false;
                o.Skipped = true;
                o.Warn = "挂单详情接口限流冷却中（约 " + (int)Math.Ceiling(d2.TotalSeconds) + " 秒），当前列表不完整。";
                return o;
            }
            if (d2 > TimeSpan.Zero) await Task.Delay(d2, ct);
            string fetchUrl = "https://www.pathofexile.com/api/trade2/fetch/" + string.Join(",", batch.ToArray()) + "?query=" + Uri.EscapeDataString(searchId) + "&realm=poe2";
            using (HttpResponseMessage fResp = await http.GetAsync(fetchUrl, ct))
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
                            Dictionary<string, object> row = ParseListingRow(resArr[i] as Dictionary<string, object>, dict, statusOption);
                            if (row != null) o.Listings.Add(row);
                        }
                    }
                }
                else
                {
                    o.Ok = false;
                    o.HttpCode = (int)fResp.StatusCode;
                    o.Warn = o.HttpCode == 429
                        ? "挂单详情接口触发限流 (HTTP 429)，请稍后重试。"
                        : ("挂单详情接口返回 HTTP " + o.HttpCode + "，当前列表不完整。");
                }
            }
            return o;
        }

        /// <summary>翻页按需拉取下一批（10 条）挂单：使用上次搜索保存的 result_ids 与 search_id，遵守 fetch 限流桶。</summary>
        public async Task<Dictionary<string, object>> FetchMoreListingsAsync(
            string searchId,
            List<string> ids,
            int offset,
            int count,
            TrilingualDict dict,
            string statusOption,
            CancellationToken ct)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            res["ok"] = false;
            res["listings"] = new List<Dictionary<string, object>>();
            res["next_offset"] = offset;
            res["done"] = true;
            if (string.IsNullOrEmpty(searchId) || ids == null || offset < 0 || offset >= ids.Count)
            {
                return res;
            }
            int take = Math.Min(Math.Max(1, count), TradeRateLimiter.MaxFetchBatchSize);
            List<string> batch = TradeRateLimiter.FetchBatchWindow(ids, offset, take);
            if (batch.Count == 0) return res;
            try
            {
                ct.ThrowIfCancellationRequested();
                HttpClient http = GetSharedHttpClient();
                FetchBatchOutcome fo = await FetchListingsBatchAsync(http, searchId, batch, dict, statusOption ?? "securable", ct);
                res["ok"] = fo.Ok;
                res["listings"] = fo.Listings;
                res["next_offset"] = fo.Ok ? (offset + batch.Count) : offset;
                res["done"] = !fo.Ok || (offset + batch.Count) >= ids.Count;
                if (!fo.Ok && !string.IsNullOrEmpty(fo.Warn)) res["warning"] = fo.Warn;
            }
            catch (OperationCanceledException)
            {
                res["cancelled"] = true;
                res["warning"] = "翻页请求已取消。";
            }
            catch (Exception ex)
            {
                res["warning"] = "翻页拉取失败：" + ex.Message;
            }
            return res;
        }

        public Task<Dictionary<string, object>> SearchAndFetchAsync(
            string league,
            ParsedItem item,
            List<Dictionary<string, object>> modOverrides,
            LocalMarketIndex localIndex)
        {
            return SearchAndFetchAsync(league, item, modOverrides, localIndex, false);
        }

        /// <summary>
        /// 查价主流程。forceLiveAfterLocal = true 时即使命中本地秒价也继续请求官网挂单（本地秒价 + 实时挂单双显）；
        /// 默认 false 保留纯本地快路径短路（离线/沙盒零请求）。
        /// </summary>
        public async Task<Dictionary<string, object>> SearchAndFetchAsync(
            string league,
            ParsedItem item,
            List<Dictionary<string, object>> modOverrides,
            LocalMarketIndex localIndex,
            bool forceLiveAfterLocal)
        {
            Dictionary<string, object> result = new Dictionary<string, object>();
            string queryJson = ItemParser.BuildTrade2QueryJson(item, modOverrides);
            result["query_json"] = queryJson;
            result["league"] = league;
            result["trade_url"] = BuildSearchUrl(league, null);
            ApplyProxyInfo(result);

            // Layer 1: Local fast-path for stackable/currency/fragments/uniques/normal bases when no custom mod overrides
            string localPrice = "";
            string localSrc = "";
            bool localHit = false;
            if (modOverrides == null && localIndex != null && LocalMarketIndex.IsLocalFastPathEligible(item))
            {
                localHit = localIndex.TryLookupLocalPrice(item, out localPrice, out localSrc);
            }
            if (localHit)
            {
                int stackN = item.StackSize > 0 ? item.StackSize : 1;
                result["local_price"] = localPrice;
                result["local_price_source"] = localSrc;
                result["local_price_exalted"] = Math.Round(ScanLedger.ParsePriceToExalted(localPrice, localIndex.DivineExalted, localIndex.ChaosExalted), 2);
                result["local_total_exalted"] = localIndex.ComputeStackTotalExalted(localPrice, stackN);
                result["stack_size"] = stackN;
                Dictionary<string, object> histLocal = localIndex.LookupPriceHistory(item);
                if (histLocal != null) result["price_history"] = histLocal;
                result["currency_rates"] = BuildCurrencyRatesDto(localIndex);
                if (!forceLiveAfterLocal)
                {
                    result["source"] = "local_fast_path";
                    result["source_label"] = localSrc;
                    result["listings"] = new object[0];
                    result["ok"] = true;
                    return result;
                }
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
            TimeSpan delay = RateLimiter.ComputeRequiredDelay("search");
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
                // D18-6：旧入口与 SearchAndFetchAdvancedAsync 同步 —— HTTP 400（过滤器/词缀 id 不被接受）不直接降级，
                // 继续走 L1~L3 阶梯放宽（L2 放宽阈值+移除装备筛选+丢 1 条词缀，L3 仅保留大类与稀有度）再判定。
                string curQueryJson = queryJson;
                string relaxReasonOld = "";
                string apiErrorOld = "";
                bool anySearchOkOld = false;
                string effectiveStatusOld = ExtractStatusOptionFromJson(queryJson, "securable");
                result["status_option"] = effectiveStatusOld;
                var seenLegacy=new HashSet<string>(StringComparer.Ordinal){TradeQueryIdentity.Key(queryJson)};
                for (int attempt = 0; attempt < 3; attempt++)
                {
                    if (attempt > 0)
                    {
                        string reasonOld;
                        Dictionary<string, object> relaxedOld = ItemParser.BuildRelaxedTrade2Query(item, modOverrides, null, null, attempt, out reasonOld);
                        if (relaxedOld == null) continue;
                        JavaScriptSerializer serR = new JavaScriptSerializer();
                        serR.MaxJsonLength = 16 * 1024 * 1024;
                        string nextJson = serR.Serialize(relaxedOld);
                        if (!seenLegacy.Add(TradeQueryIdentity.Key(nextJson))) continue;
                        curQueryJson = nextJson;
                        relaxReasonOld = string.IsNullOrEmpty(relaxReasonOld) ? reasonOld : (relaxReasonOld + "；" + reasonOld);
                        effectiveStatusOld = ExtractQueryStatusOption(relaxedOld, effectiveStatusOld);
                        result["status_option"] = effectiveStatusOld;
                        result["query_json"] = curQueryJson;
                        result["relax_level"] = attempt;
                    }
                    TimeSpan delaySearch = RateLimiter.ComputeRequiredDelay("search");
                    if (delaySearch > TimeSpan.Zero) await Task.Delay(delaySearch);
                    holder = new ListDictionaryHolder();
                    searchId = "";
                    total = 0;
                    using (StringContent content = new StringContent(curQueryJson, Encoding.UTF8, "application/json"))
                    using (HttpResponseMessage resp = await http.PostAsync(searchUrl, content))
                    {
                        UpdateLimiterFromResponse(resp);
                        if (!resp.IsSuccessStatusCode)
                        {
                            int httpCode = (int)resp.StatusCode;
                            string errBody = "";
                            try { errBody = await resp.Content.ReadAsStringAsync(); } catch { }
                            string shortErr = ExtractTradeApiError(errBody);
                            if (httpCode == 400)
                            {
                                apiErrorOld = shortErr.Length > 0 ? shortErr : "HTTP 400";
                                result["query_error"] = apiErrorOld; result["http_status"]=400; result["warning"]="查询条件被官网拒绝："+apiErrorOld;
                                break;
                            }
                            if (attempt == 0)
                            {
                                return BuildDegradedResult(result, item, localIndex, "官网接口返回 HTTP " + httpCode + "，已降级为本地估价；可按 Alt+Q 在浏览器精确查看。");
                            }
                            result["warning"] = "官网接口返回 HTTP " + httpCode + "，仅显示本地估价。";
                            break;
                        }
                        string body = await resp.Content.ReadAsStringAsync();
                        JavaScriptSerializer ser = new JavaScriptSerializer();
                        ser.MaxJsonLength = 16 * 1024 * 1024;
                        Dictionary<string, object> sObj = ser.Deserialize<Dictionary<string, object>>(body);
                        anySearchOkOld = true;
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
                    if (total > 0) break;
                }
                if (!anySearchOkOld)
                {
                    string errTextOld = string.IsNullOrEmpty(apiErrorOld) ? "HTTP 错误" : apiErrorOld;
                    return BuildDegradedResult(result, item, localIndex, "官网接口拒绝了查询（" + errTextOld + "），已降级为本地估价；可按 Alt+Q 在浏览器精确查看。");
                }
                if (!string.IsNullOrEmpty(relaxReasonOld)) result["relax_reason"] = relaxReasonOld;

                // Strict max 10 IDs per /fetch
                List<string> batch = TradeRateLimiter.ClampFetchBatch(holder.Ids);
                List<Dictionary<string, object>> listings = new List<Dictionary<string, object>>();
                bool fetchHttpOk = true;
                bool fetchAttempted = batch.Count > 0 && !string.IsNullOrEmpty(searchId);
                if (fetchAttempted)
                {
                    TimeSpan d2 = RateLimiter.ComputeRequiredDelay("fetch");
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
                                    Dictionary<string, object> row = ParseListingRow(resArr[i] as Dictionary<string, object>, null, effectiveStatusOld);
                                    if (row != null) listings.Add(row);
                                }
                            }
                        }
                        else
                        {
                            fetchHttpOk = false;
                        }
                    }
                }

                result["source"] = "trade2_live";
                result["source_label"] = "官网 Trade2 实时挂单";
                result["listings"] = listings;
                if (!result.ContainsKey("price_history") && localIndex != null)
                {
                    Dictionary<string, object> histLive = localIndex.LookupPriceHistory(item);
                    if (histLive != null) result["price_history"] = histLive;
                }
                if (localIndex != null) result["currency_rates"] = BuildCurrencyRatesDto(localIndex);
                if (fetchAttempted && !fetchHttpOk) result["warning"] = "挂单详情接口返回异常，当前列表不完整。";
                result["ok"] = true;
                result["logged_in"] = HasSessionCookie;
                // P1-3：仅当 /search 与 /fetch 均成功、无 HTTP 错误/降级告警且 fetch 非空时才写 30 秒缓存（绝不缓存 429/500/空 fetch）
                if (fetchHttpOk && listings.Count > 0 && !result.ContainsKey("warning"))
                {
                    JavaScriptSerializer serOut = new JavaScriptSerializer();
                    serOut.MaxJsonLength = 16 * 1024 * 1024;
                    RateLimiter.PutCache(cacheKey, serOut.Serialize(result));
                }
                return result;
            }
            catch (Exception ex)
            {
                return BuildDegradedResult(result, item, localIndex, "无法连接官网（" + ex.Message + "），已降级为本地估价；可按 Alt+Q 在浏览器打开。");
            }
        }

        /// <summary>
        /// 高级查价主流程（Alt+E / 浮窗重查）：
        /// - 使用 TradeSearchOptions（默认仅秒买 securable、按大类查询、DPS/三防、伪词缀预选、85% 下限、小整数保持原值）
        /// - 本地秒价（若命中）与官网实时挂单双显（forceLiveAfterLocal=true）
        /// - 0 命中自动阶梯放宽最多两次（BuildRelaxedTrade2Query），结果附带 relax_reason 供浮窗黄色提示条展示
        /// </summary>
        public Task<Dictionary<string, object>> SearchAndFetchAdvancedAsync(
            string league,
            ParsedItem item,
            List<Dictionary<string, object>> modOverrides,
            LocalMarketIndex localIndex,
            TradeSearchOptions opts,
            TrilingualDict dict,
            bool forceLiveAfterLocal)
        {
            return SearchAndFetchAdvancedAsync(league, item, modOverrides, localIndex, opts, dict, forceLiveAfterLocal, CancellationToken.None);
        }

        /// <summary>P1-4：支持 CancellationToken 的可取消重载（悬浮窗切换/关闭/重查时取消旧请求）。</summary>
        public async Task<Dictionary<string, object>> SearchAndFetchAdvancedAsync(
            string league,
            ParsedItem item,
            List<Dictionary<string, object>> modOverrides,
            LocalMarketIndex localIndex,
            TradeSearchOptions opts,
            TrilingualDict dict,
            bool forceLiveAfterLocal,
            CancellationToken ct, int startRelaxLevel=0)
        {
            if (opts == null) opts = new TradeSearchOptions();
            Dictionary<string, object> result = new Dictionary<string, object>();
            string queryJson = ItemParser.BuildTrade2QueryJson(item, modOverrides, opts, dict);
            result["query_json"] = queryJson;
            result["league"] = league;
            result["trade_url"] = BuildSearchUrl(league, null);
            result["status_option"] = opts.StatusOption ?? "securable";
            ApplyProxyInfo(result);

            if(localIndex!=null&&localIndex.Exchange!=null&&startRelaxLevel==0){
                var exchange=localIndex.Exchange.ForLeague(league);string category;var ex=exchange.Quote(item,league,out category);
                if(ex==null&&category!=null){
                    await exchange.RefreshIfStale(category,_settings).ConfigureAwait(false);ct.ThrowIfCancellationRequested();ex=exchange.Quote(item,league,out category);
                    if(ex==null){result["source"]="exchange_unavailable";result["source_label"]="该赛季暂无可核验的交易所行情";result["exchange_quote"]=null;result["listings"]=new object[0];result["warning"]="当前联赛没有有效缓存或报价，未用其他赛季价格代替。";result["ok"]=true;return result;}
                }
                if(ex!=null) {
                    ct.ThrowIfCancellationRequested();
                    // The first frame already contains the cached price. Push the refreshed quote in the live frame.
                    if((bool)ex["stale"]) {
                        await exchange.RefreshIfStale(category,_settings).ConfigureAwait(false);
                        ct.ThrowIfCancellationRequested();
                        ex=exchange.Quote(item,league,out category)??ex;
                    }
                    return ApplyExchangeQuote(result,ex);
                }
            }

            string localPrice = "";
            string localSrc = "";
            bool localHit = false;
            if (modOverrides == null && localIndex != null && (string.IsNullOrEmpty(localIndex.League)||localIndex.League==league))
            {
                localHit = localIndex.TryLookupLocalPrice(item, out localPrice, out localSrc);
            }
            if (localHit)
            {
                int stackN = item.StackSize > 0 ? item.StackSize : 1;
                result["local_price"] = localPrice;
                result["local_price_source"] = localSrc;
                result["local_price_exalted"] = Math.Round(ScanLedger.ParsePriceToExalted(localPrice, localIndex.DivineExalted, localIndex.ChaosExalted), 2);
                result["local_total_exalted"] = localIndex.ComputeStackTotalExalted(localPrice, stackN);
                result["stack_size"] = stackN;
                Dictionary<string, object> histLocal = localIndex.LookupPriceHistory(item);
                if (histLocal != null) result["price_history"] = histLocal;
                result["currency_rates"] = BuildCurrencyRatesDto(localIndex);
                if (!forceLiveAfterLocal && LocalMarketIndex.IsLocalFastPathEligible(item))
                {
                    result["source"] = "local_fast_path";
                    result["source_label"] = localSrc;
                    result["listings"] = new object[0];
                    result["ok"] = true;
                    return result;
                }
            }

            string curQueryJson = queryJson;
            string relaxReason = "";
            string relaxWarning = "";
            string effectiveStatus = ExtractStatusOptionFromJson(queryJson, opts.StatusOption ?? "securable");
            result["status_option"] = effectiveStatus;
            // P1-4：30 秒 LRU 缓存（adv 前缀避免与旧 SearchAndFetchAsync 串味；查询条件完全相同直接秒回）
            string cacheKey = "adv|" + startRelaxLevel + "|" + opts.HideSuspects + "|" + league + "|" + TradeQueryIdentity.Key(queryJson);
            string cachedAdv = RateLimiter.TryGetCached(cacheKey);
            if (!string.IsNullOrEmpty(cachedAdv))
            {
                JavaScriptSerializer serCachedAdv = new JavaScriptSerializer();
                serCachedAdv.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> parsedAdv = serCachedAdv.Deserialize<Dictionary<string, object>>(cachedAdv);
                if (parsedAdv != null)
                {
                    parsedAdv["cached"] = true;
                    return parsedAdv;
                }
            }
            try
            {
                ct.ThrowIfCancellationRequested();
                HttpClient http = GetSharedHttpClient();
                string searchUrl = "https://www.pathofexile.com/api/trade2/search/poe2/" + Uri.EscapeDataString(league ?? "");
                string searchId = "";
                int total = 0;
                List<string> ids = new List<string>();
                bool anyHttpError = false;
                bool anySearchOk = false;
                string apiErrorMsg = "";
                // 严格梯度放宽：attempt 0 为原始查询，attempt 1..RelaxMaxLevel 依次对应
                // 状态 → 80% → 60% → 清空下限 → 去装备筛选 → 仅减 1 条非核心词缀 → 最终兜底（仅保留大类/稀有度）
                int maxRelaxLevel = ItemParser.RelaxMaxLevel;
                startRelaxLevel=Math.Max(0,Math.Min(maxRelaxLevel,startRelaxLevel));
                int searchRequests=0, budget=startRelaxLevel==0?3:1;
                var seenQueries=new HashSet<string>(StringComparer.Ordinal){TradeQueryIdentity.Key(queryJson)};
                for (int attempt = 0; attempt <= maxRelaxLevel; attempt++)
                {
                    ct.ThrowIfCancellationRequested();
                    if (attempt > 0)
                    {
                        // P1-3：发请求前生成该级放宽查询；若该级查询与上一级完全相同（例如状态已是 available）→ 跳过，绝不发重复请求
                        string reason;
                        string relaxWarn;
                        Dictionary<string, object> relaxInfo;
                        Dictionary<string, object> relaxed = ItemParser.BuildRelaxedTrade2QueryEx(item, modOverrides, opts, dict, attempt, out reason, out relaxWarn, out relaxInfo);
                        if (relaxed == null) continue;
                        JavaScriptSerializer serR = new JavaScriptSerializer();
                        serR.MaxJsonLength = 16 * 1024 * 1024;
                        string nextJson = serR.Serialize(relaxed);
                        if (!seenQueries.Add(TradeQueryIdentity.Key(nextJson))) continue;
                        if(attempt<startRelaxLevel) continue;
                        if(searchRequests>=budget){result["next_relax_level"]=attempt;break;}
                        curQueryJson = nextJson;
                        relaxReason = string.IsNullOrEmpty(relaxReason) ? reason : (relaxReason + "；" + reason);
                        if (!string.IsNullOrEmpty(relaxWarn))
                        {
                            relaxWarning = string.IsNullOrEmpty(relaxWarning) ? relaxWarn : (relaxWarning + "；" + relaxWarn);
                            result["relax_warning"] = relaxWarning;
                            result["relax_core_dropped"] = true;
                        }
                        if (relaxInfo != null) result["relax_info"] = relaxInfo;
                        effectiveStatus = ExtractQueryStatusOption(relaxed, effectiveStatus);
                        result["status_option"] = effectiveStatus;
                        result["query_json"] = curQueryJson;
                        result["relax_level"] = attempt;
                    }
                    if(attempt<startRelaxLevel)continue;
                    searchRequests++;
                    TimeSpan delay = RateLimiter.ComputeRequiredDelay("search");
                    if (delay > TimeSpan.FromSeconds(5))
                    {
                        int waitSec = (int)Math.Ceiling(delay.TotalSeconds);
                        apiErrorMsg = "触发官网限流冷却，需等待约 " + waitSec + " 秒";
                        anyHttpError = true;
                        break;
                    }
                    if (delay > TimeSpan.Zero) await Task.Delay(delay, ct);
                    ids = new List<string>();
                    searchId = "";
                    total = 0;
                    using (StringContent content = new StringContent(curQueryJson, Encoding.UTF8, "application/json"))
                    using (HttpResponseMessage resp = await http.PostAsync(searchUrl, content, ct))
                    {
                        UpdateLimiterFromResponse(resp);
                        if (!resp.IsSuccessStatusCode)
                        {
                            anyHttpError = true;
                            int httpCode = (int)resp.StatusCode;
                            string errBody = "";
                            try { errBody = await resp.Content.ReadAsStringAsync(); } catch { }
                            string shortErr = ExtractTradeApiError(errBody);
                            if (httpCode == 400)
                            {
                                // 400 = 查询条件不被接口接受（例如过滤器改名/词缀 id 已下线）。
                                // 请求格式/复杂度错误不能通过重复试探修复。向前端保留原始错误；当前搜索立即停止。
                                apiErrorMsg = shortErr.Length > 0 ? shortErr : "HTTP 400";
                                result["query_error"]=apiErrorMsg;result["http_status"]=400;
                                result["warning"]="查询条件被官网拒绝，已停止自动放宽："+apiErrorMsg;
                                break;
                            }
                            if (httpCode == 429)
                            {
                                TimeSpan cd = RateLimiter.ComputeRequiredDelay("search");
                                int cdSec = (int)Math.Ceiling(cd.TotalSeconds);
                                apiErrorMsg = "触发官网请求限流 (HTTP 429" + (cdSec > 0 ? "，请等待约 " + cdSec + " 秒" : "") + ")";
                            }
                            else if (httpCode == 403)
                            {
                                apiErrorMsg = "官网拒绝访问 (HTTP 403，请检查代理或登录状态)";
                            }
                            else
                            {
                                apiErrorMsg = "HTTP " + httpCode + (shortErr.Length > 0 ? "：" + shortErr : "");
                            }
                            if (attempt == 0 && !localHit)
                            {
                                return BuildDegradedResult(result, item, localIndex, "官网接口返回 " + apiErrorMsg + "，已降级为本地估价；可按 Alt+Q 在浏览器精确查看。");
                            }
                            result["warning"] = "官网接口返回 " + apiErrorMsg + "，仅显示本地估价。";
                            break;
                        }
                        string body = await resp.Content.ReadAsStringAsync();
                        JavaScriptSerializer serS = new JavaScriptSerializer();
                        serS.MaxJsonLength = 16 * 1024 * 1024;
                        Dictionary<string, object> sObj = serS.Deserialize<Dictionary<string, object>>(body);
                        anySearchOk = true;
                        searchId = sObj != null && sObj.ContainsKey("id") && sObj["id"] != null ? sObj["id"].ToString() : "";
                        total = sObj != null && sObj.ContainsKey("total") ? Convert.ToInt32(sObj["total"]) : 0;
                        if (!string.IsNullOrEmpty(searchId)) result["trade_url"] = BuildSearchUrl(league, searchId);
                        result["total"] = total;
                        System.Collections.ArrayList rawIds = sObj != null && sObj.ContainsKey("result") ? sObj["result"] as System.Collections.ArrayList : null;
                        if (rawIds != null)
                        {
                            for (int i = 0; i < rawIds.Count; i++)
                            {
                                if (rawIds[i] != null) ids.Add(rawIds[i].ToString());
                            }
                        }
                    }
                    if (total > 0) break;
                }
                if (!anySearchOk)
                {
                    string errText = string.IsNullOrEmpty(apiErrorMsg) ? "HTTP 错误" : apiErrorMsg;
                    if (!localHit) return BuildDegradedResult(result, item, localIndex, "官网实时查价不可用（" + errText + "），已降级为本地估价；可按 Alt+Q 在浏览器精确查看。");
                    if (!result.ContainsKey("warning") || string.IsNullOrEmpty(result["warning"] as string))
                    {
                        result["warning"] = "官网实时查价不可用（" + errText + "），仅显示本地估价。";
                    }
                    result["source"] = "local_fast_path";
                    result["source_label"] = localSrc;
                    result["listings"] = new object[0];
                    result["ok"] = true;
                    if (localIndex != null) result["currency_rates"] = BuildCurrencyRatesDto(localIndex);
                    return result;
                }
                if (!string.IsNullOrEmpty(relaxReason)) result["relax_reason"] = relaxReason;
                if (!string.IsNullOrEmpty(relaxWarning)) result["relax_warning"] = relaxWarning;

                // v3.4 边界加固：默认首批最多拉取 20 条（2 批 ×10，严格走 fetch 限流桶）；第 2 批开始前先查 fetch 桶，
                // 若需要等待冷却则立即停止（不硬等），只返回已拿到的前 10 条，其余 result id 留给前端「下一页」按需 fetch_more。
                List<string> fetchIds = new List<string>();
                int maxIds = Math.Min(ids.Count, 100);
                for (int i = 0; i < maxIds; i++) fetchIds.Add(ids[i]);
                int wantCount = Math.Min(fetchIds.Count, TradeRateLimiter.DefaultFetchListings);
                List<Dictionary<string, object>> listings = new List<Dictionary<string, object>>();
                bool fetchHttpOk = true;
                int fetchHttpCode = 0;
                string fetchWarnDetail = "";
                bool fetchAttempted = wantCount > 0 && !string.IsNullOrEmpty(searchId);
                int fetchedIds = 0;
                if (fetchAttempted)
                {
                    for (int off = 0; off < wantCount; off += TradeRateLimiter.MaxFetchBatchSize)
                    {
                        if (TradeRateLimiter.ShouldStopBeforeNextFetchBatch(off, RateLimiter.ComputeRequiredDelay("fetch")))
                        {
                            // 第 2 批需要等待冷却：不再硬等，已拿到的挂单原样返回，has_more 保持 true 供「下一页」继续拉取
                            break;
                        }
                        int take = Math.Min(TradeRateLimiter.MaxFetchBatchSize, wantCount - off);
                        List<string> batch = TradeRateLimiter.FetchBatchWindow(fetchIds, off, take);
                        if (batch.Count == 0) break;
                        FetchBatchOutcome fo = await FetchListingsBatchAsync(http, searchId, batch, dict, effectiveStatus, ct);
                        if (fo.Listings.Count > 0) listings.AddRange(fo.Listings);
                        if (!fo.Ok)
                        {
                            fetchHttpOk = false;
                            fetchHttpCode = fo.HttpCode;
                            fetchWarnDetail = fo.Warn;
                            break;
                        }
                        if (fo.Skipped) break;
                        fetchedIds = off + batch.Count;
                    }
                }
                result["source"] = "trade2_live";
                result["source_label"] = listings.Count > 0 ? "官网 Trade2 实时挂单" : (localHit ? "本地估价（官网实时挂单为空）" : "官网 Trade2 实时挂单");
                result["listings"] = listings;
                result["_raw_listings"]=listings; var view=PriceEngine.View(listings,opts,localIndex,DateTimeOffset.UtcNow,league);result["listings"]=view["listings"];result["summary"]=view["summary"];
                result["fetched_ids"] = fetchedIds;
                result["available_ids"] = fetchIds.Count;
                result["has_more"] = fetchedIds < fetchIds.Count;
                result["result_ids"] = fetchIds;
                result["search_id"] = searchId;
                if (!result.ContainsKey("price_history") && localIndex != null)
                {
                    Dictionary<string, object> histLive = localIndex.LookupPriceHistory(item);
                    if (histLive != null) result["price_history"] = histLive;
                }
                if (localIndex != null) result["currency_rates"] = BuildCurrencyRatesDto(localIndex);
                if (fetchAttempted && !fetchHttpOk) result["warning"] = !string.IsNullOrEmpty(fetchWarnDetail) ? fetchWarnDetail : "挂单详情接口返回异常，当前列表不完整。";
                result["logged_in"] = HasSessionCookie;
                result["ok"] = true;
                // P1-3：仅当 /search 与 /fetch 均成功、无 HTTP 错误/降级告警且 fetch 非空时才写 30 秒缓存（绝不缓存 429/500/空 fetch）
                if (!anyHttpError && fetchHttpOk && listings.Count > 0 && !result.ContainsKey("warning"))
                {
                    try
                    {
                        JavaScriptSerializer serOut = new JavaScriptSerializer();
                        serOut.MaxJsonLength = 16 * 1024 * 1024;
                        RateLimiter.PutCache(cacheKey, serOut.Serialize(result));
                    }
                    catch
                    {
                    }
                }
                return result;
            }
            catch (OperationCanceledException)
            {
                if (ct.IsCancellationRequested)
                {
                    // 已取消的旧请求：静默返回 cancelled 标记，绝不当成网络错误，绝不弹窗
                    Dictionary<string, object> cancelled = new Dictionary<string, object>();
                    cancelled["ok"] = false;
                    cancelled["cancelled"] = true;
                    cancelled["source"] = "cancelled";
                    cancelled["listings"] = new object[0];
                    return cancelled;
                }
                // HttpClient 12 秒超时也会抛出 TaskCanceledException(OperationCanceledException)，此时 ct 未取消，必须明确提示超时而非静默卡死
                string timeoutMsg = "请求官网超时（12 秒），已降级为本地估价；请检查网络/代理或按 Alt+Q 在浏览器查看。";
                if (!localHit)
                {
                    return BuildDegradedResult(result, item, localIndex, timeoutMsg);
                }
                result["source"] = "local_fast_path";
                result["source_label"] = localSrc;
                result["listings"] = new object[0];
                result["warning"] = timeoutMsg;
                result["ok"] = true;
                if (localIndex != null) result["currency_rates"] = BuildCurrencyRatesDto(localIndex);
                return result;
            }
            catch (Exception ex)
            {
                if (!localHit)
                {
                    return BuildDegradedResult(result, item, localIndex, "无法连接官网（" + ex.Message + "），已降级为本地估价；可按 Alt+Q 在浏览器打开。");
                }
                result["source"] = "local_fast_path";
                result["source_label"] = localSrc;
                result["listings"] = new object[0];
                result["warning"] = "无法连接官网（" + ex.Message + "），已降级为本地估价。";
                result["ok"] = true;
                return result;
            }
        }

        private sealed class ListDictionaryHolder
        {
            public readonly List<string> Ids = new List<string>();
        }

        public static Dictionary<string,object> ApplyExchangeQuote(Dictionary<string,object> result,Dictionary<string,object> ex){
            result["source"]="exchange_cache";result["source_label"]=(bool)ex["stale"]?"poe.ninja 缓存 · "+ex["as_of_utc"]:"poe.ninja 交易所行情";result["exchange_quote"]=ex;
            result["local_price"]=Convert.ToDouble(ex["unit_e"]).ToString("0.######",CultureInfo.InvariantCulture)+" E";result["local_price_exalted"]=ex["unit_e"];result["local_total_exalted"]=ex["total_e"];result["stack_size"]=ex["stack_size"];
            result["currency_rates"]=new Dictionary<string,object>{{"divine",ex["divine_exalted"]},{"chaos",ex["chaos_exalted"]},{"exalted",1},{"divine_exalted",ex["divine_exalted"]},{"chaos_exalted",ex["chaos_exalted"]}};
            result["local_price_source"]=result["source_label"];result["listings"]=new object[0];result["ok"]=true;return result;
        }
        public Dictionary<string, object> ApplyProxyInfo(Dictionary<string, object> payload)
        {
            string w = GetCurrentProxyWarning();
            if (!string.IsNullOrEmpty(w)) payload["proxy_warning"] = w;
            return payload;
        }

        /// <summary>P1-6：浮窗通货换算器/动态直方图所需的实时汇率表（崇高基准）—— 从 LocalMarketIndex 的实时快照读取，
        /// 不再写死 0.25/1.0 假值（读不到时回退到旧默认值）。</summary>
        public static Dictionary<string, object> BuildCurrencyRatesDto(LocalMarketIndex idx)
        {
            Dictionary<string, object> rates = new Dictionary<string, object>();
            double divE = idx != null && idx.DivineExalted > 0 ? idx.DivineExalted : 250.0;
            double chaosE = idx != null && idx.ChaosExalted > 0 ? idx.ChaosExalted : 14.0;
            rates["divine"] = Math.Round(divE, 2);
            rates["exalted"] = 1.0;
            rates["chaos"] = Math.Round(chaosE, 4);
            rates["alch"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Orb of Alchemy", "Alchemy Orb", "点金石", "點金石" }, chaosE / 3.0, divE, chaosE), 4);
            rates["vaal"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Vaal Orb", "瓦尔宝珠", "瓦爾寶珠" }, 0.5, divE, chaosE), 4);
            rates["regal"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Regal Orb", "富豪石" }, 0.35, divE, chaosE), 4);
            rates["annul"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Orb of Annulment", "Annulment Orb", "剥离石", "剝離石", "湮灭石" }, 1.0, divE, chaosE), 4);
            rates["chance"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Orb of Chance", "Chance Orb", "机会石", "機會石" }, 0.1, divE, chaosE), 4);
            rates["transmute"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Orb of Transmutation", "Transmutation Orb", "蜕变石", "蛻變石" }, 0.05, divE, chaosE), 4);
            rates["aug"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Orb of Augmentation", "Augmentation Orb", "增幅石" }, 0.08, divE, chaosE), 4);
            rates["gcp"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Gemcutter's Prism", "Gemcutters Prism", "宝石匠的棱镜", "寶石匠的稜鏡" }, 1.0, divE, chaosE), 4);
            rates["mirror"] = Math.Round(CurrencyRateFromIndex(idx, new string[] { "Mirror of Kalandra", "卡兰德魔镜", "卡蘭德魔鏡" }, divE * 1000.0, divE, chaosE), 2);
            rates["league"] = idx != null ? (idx.League ?? "") : "";
            rates["divine_exalted"] = Math.Round(divE, 2);
            rates["chaos_exalted"] = Math.Round(chaosE, 4);
            return rates;
        }

        private static double CurrencyRateFromIndex(LocalMarketIndex idx, string[] names, double fallback, double divE, double chaosE)
        {
            if (idx == null) return fallback;
            for (int i = 0; i < names.Length; i++)
            {
                string price;
                if (idx.PriceByEnName.TryGetValue(names[i], out price)
                    || idx.PriceByCnName.TryGetValue(names[i], out price)
                    || idx.PriceByCnName.TryGetValue(LocalMarketIndex.CleanMarketName(names[i]), out price))
                {
                    double ex = ScanLedger.ParsePriceToExalted(price, divE, chaosE);
                    if (ex > 0) return ex;
                }
            }
            return fallback;
        }

        private void UpdateLimiterFromResponse(HttpResponseMessage resp)
        {
            UpdateLimiterFromResponse(resp, null);
        }

        private void UpdateLimiterFromResponse(HttpResponseMessage resp, string endpointOrUrl)
        {
            Dictionary<string, string> hdrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (KeyValuePair<string, IEnumerable<string>> kv in resp.Headers)
            {
                hdrs[kv.Key] = string.Join(",", new List<string>(kv.Value).ToArray());
            }
            string ep = endpointOrUrl;
            if (string.IsNullOrEmpty(ep) && resp.RequestMessage != null && resp.RequestMessage.RequestUri != null)
            {
                ep = resp.RequestMessage.RequestUri.AbsoluteUri;
            }
            RateLimiter.UpdateFromHeaders(hdrs, (int)resp.StatusCode, ep);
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

    /// <summary>P0-10：刷图收益统计聚合（单一数据源 = ScanLedger 汇总；成交已在记账时写入 ledger，绝不二次叠加）。</summary>
    public static class FarmStatsMath
    {
        public static Dictionary<string, object> BuildFarmStatsDto(
            Dictionary<string, object> ledgerSummary,
            int tradeCount,
            List<Dictionary<string, object>> completedTrades,
            int elapsedSec,
            double divineExalted)
        {
            Dictionary<string, object> fs = new Dictionary<string, object>();
            int totalItems = 0;
            double ledgerEx = 0;
            if (ledgerSummary != null)
            {
                object ti;
                if (ledgerSummary.TryGetValue("total_items", out ti) && ti != null) { try { totalItems = Convert.ToInt32(ti, CultureInfo.InvariantCulture); } catch { } }
                object te;
                if (ledgerSummary.TryGetValue("total_exalted", out te) && te != null) { try { ledgerEx = Convert.ToDouble(te, CultureInfo.InvariantCulture); } catch { } }
            }
            if (elapsedSec < 0) elapsedSec = 0;
            double totalEx = ledgerEx;
            double hours = elapsedSec >= 30 ? (elapsedSec / 3600.0) : 0.0;
            double dRate = divineExalted > 0 ? divineExalted : 250.0;
            fs["elapsed_sec"] = elapsedSec;
            fs["total_items"] = totalItems;
            fs["total_exalted"] = Math.Round(totalEx, 2);
            fs["trade_count"] = tradeCount;
            fs["divine_per_hour"] = hours > 0 ? Math.Round(totalEx / dRate / hours, 2) : 0;
            fs["exalted_per_hour"] = hours > 0 ? Math.Round(totalEx / hours, 1) : 0;
            List<Dictionary<string, object>> recent = new List<Dictionary<string, object>>();
            if (completedTrades != null)
            {
                for (int i = completedTrades.Count - 1; i >= 0 && recent.Count < 12; i--) recent.Add(completedTrades[i]);
            }
            fs["recent_trades"] = recent;
            return fs;
        }
    }

    /// <summary>P1-5：密语队列匹配辅助（无玩家名系统成交：优先 Status == "arrived" 买家 → 当前选中项 → 首项）。</summary>
    public static class WhisperQueueOps
    {
        public static int FindIndexForUnnamedTrade(IList<string> statuses, IList<string> ids, string activeId)
        {
            if (statuses == null || statuses.Count == 0) return -1;
            for (int i = 0; i < statuses.Count; i++)
            {
                if (string.Equals(statuses[i] ?? "", "arrived", StringComparison.OrdinalIgnoreCase)) return i;
            }
            if (!string.IsNullOrEmpty(activeId) && ids != null)
            {
                for (int i = 0; i < ids.Count; i++)
                {
                    if (string.Equals(ids[i] ?? "", activeId, StringComparison.Ordinal)) return i;
                }
            }
            return 0;
        }
    }
}

