using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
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
        public readonly Dictionary<string, string> PriceByMetadata = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<string, string> PriceByEnName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        public static LocalMarketIndex Load(string repoRoot, string cacheRoot)
        {
            LocalMarketIndex idx = new LocalMarketIndex();
            idx.League = "Conquerors of Wraeclast";
            idx.DivineExalted = 250.0;
            idx.ChaosExalted = 14.0;

            // 1. Load built-in price_snapshot.json first as guaranteed offline baseline
            string snapPath = Path.Combine(repoRoot, "assets", "filter", "price_snapshot.json");
            if (File.Exists(snapPath))
            {
                try
                {
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    ser.MaxJsonLength = 16 * 1024 * 1024;
                    Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(snapPath, Encoding.UTF8));
                    if (root != null)
                    {
                        if (root.ContainsKey("league") && root["league"] != null) idx.League = root["league"].ToString();
                        if (root.ContainsKey("fetched_at") && root["fetched_at"] != null) idx.FetchedAt = root["fetched_at"].ToString();
                        if (root.ContainsKey("divine_exalted")) double.TryParse(root["divine_exalted"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out idx.DivineExalted);
                        if (root.ContainsKey("chaos_exalted")) double.TryParse(root["chaos_exalted"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out idx.ChaosExalted);
                        Dictionary<string, object> items = root.ContainsKey("items") ? root["items"] as Dictionary<string, object> : null;
                        if (items != null)
                        {
                            foreach (KeyValuePair<string, object> kv in items)
                            {
                                Dictionary<string, object> im = kv.Value as Dictionary<string, object>;
                                if (im == null) continue;
                                string pr = im.ContainsKey("price") && im["price"] != null ? im["price"].ToString() : "";
                                string en = im.ContainsKey("en_name") && im["en_name"] != null ? im["en_name"].ToString() : "";
                                if (!string.IsNullOrEmpty(pr))
                                {
                                    idx.PriceByMetadata[kv.Key] = pr;
                                    if (!string.IsNullOrEmpty(en)) idx.PriceByEnName[en] = pr;
                                }
                            }
                        }
                    }
                }
                catch
                {
                }
            }

            // 2. Overlay freshest live price_cache/<league>/prices.csv if available
            try
            {
                string pcRoot = Path.Combine(cacheRoot, "price_cache");
                if (Directory.Exists(pcRoot))
                {
                    string[] dirs = Directory.GetDirectories(pcRoot);
                    string bestCsv = null;
                    DateTime bestTime = DateTime.MinValue;
                    for (int i = 0; i < dirs.Length; i++)
                    {
                        string csv = Path.Combine(dirs[i], "prices.csv");
                        if (File.Exists(csv))
                        {
                            DateTime wt = File.GetLastWriteTimeUtc(csv);
                            if (wt > bestTime)
                            {
                                bestTime = wt;
                                bestCsv = csv;
                            }
                        }
                    }
                    if (!string.IsNullOrEmpty(bestCsv))
                    {
                        string[] lines = File.ReadAllLines(bestCsv, Encoding.UTF8);
                        for (int i = 1; i < lines.Length; i++)
                        {
                            string[] cols = SplitCsvLine(lines[i]);
                            if (cols.Length >= 3 && !string.IsNullOrEmpty(cols[0]) && !string.IsNullOrEmpty(cols[2]))
                            {
                                idx.PriceByMetadata[cols[0].Trim()] = cols[2].Trim();
                            }
                        }
                    }
                }
            }
            catch
            {
            }
            return idx;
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
            return false;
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
            if (s.StartsWith("<1")) return 0.5;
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

    internal sealed class TradeApiClient
    {
        public readonly TradeRateLimiter RateLimiter = new TradeRateLimiter();
        private readonly AppSettings _settings;

        public TradeApiClient(AppSettings settings)
        {
            _settings = settings;
        }

        private HttpClient BuildClient()
        {
            HttpClientHandler handler = new HttpClientHandler();
            string mode = (_settings.ProxyMode ?? "system").Trim().ToLowerInvariant();
            if (mode == "direct")
            {
                handler.UseProxy = false;
            }
            else if (mode == "custom" && !string.IsNullOrEmpty(_settings.CustomProxy))
            {
                handler.UseProxy = true;
                handler.Proxy = new WebProxy(_settings.CustomProxy.Trim());
            }
            else
            {
                handler.UseProxy = true;
            }
            HttpClient client = new HttpClient(handler);
            client.Timeout = TimeSpan.FromSeconds(12);
            client.DefaultRequestHeaders.Add("User-Agent", "POE2-AllInOne-Helper/2.0");
            client.DefaultRequestHeaders.Add("Accept", "application/json");
            return client;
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
            result["trade_url"] = "https://www.pathofexile.com/trade2/search/poe2/" + Uri.EscapeDataString(league);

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
                JavaScriptSerializer ser = new JavaScriptSerializer();
                Dictionary<string, object> parsed = ser.Deserialize<Dictionary<string, object>>(cached);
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
                using (HttpClient http = BuildClient())
                {
                    string searchUrl = "https://www.pathofexile.com/api/trade2/search/poe2/" + Uri.EscapeDataString(league);
                    StringContent content = new StringContent(queryJson, Encoding.UTF8, "application/json");
                    HttpResponseMessage resp = await http.PostAsync(searchUrl, content);
                    UpdateLimiterFromResponse(resp);

                    if (!resp.IsSuccessStatusCode)
                    {
                        return BuildDegradedResult(result, item, localIndex, "官网接口返回 HTTP " + ((int)resp.StatusCode) + "，已降级为本地估价；可按 Alt+Q 在浏览器精确查看。");
                    }

                    string body = await resp.Content.ReadAsStringAsync();
                    JavaScriptSerializer ser = new JavaScriptSerializer();
                    ser.MaxJsonLength = 16 * 1024 * 1024;
                    Dictionary<string, object> sObj = ser.Deserialize<Dictionary<string, object>>(body);
                    string searchId = sObj != null && sObj.ContainsKey("id") && sObj["id"] != null ? sObj["id"].ToString() : "";
                    int total = sObj != null && sObj.ContainsKey("total") ? Convert.ToInt32(sObj["total"]) : 0;
                    if (!string.IsNullOrEmpty(searchId))
                    {
                        result["trade_url"] = "https://www.pathofexile.com/trade2/search/poe2/" + Uri.EscapeDataString(league) + "/" + searchId;
                    }
                    result["total"] = total;

                    System.Collections.ArrayList rawIds = sObj != null && sObj.ContainsKey("result") ? sObj["result"] as System.Collections.ArrayList : null;
                    List<string> idList = new List<string>();
                    if (rawIds != null)
                    {
                        for (int i = 0; i < rawIds.Count; i++)
                        {
                            if (rawIds[i] != null) idList.Add(rawIds[i].ToString());
                        }
                    }

                    // Strict max 10 IDs per /fetch
                    List<string> batch = TradeRateLimiter.ClampFetchBatch(idList);
                    List<Dictionary<string, object>> listings = new List<Dictionary<string, object>>();
                    if (batch.Count > 0 && !string.IsNullOrEmpty(searchId))
                    {
                        TimeSpan d2 = RateLimiter.ComputeRequiredDelay();
                        if (d2 > TimeSpan.Zero) await Task.Delay(d2);

                        string fetchUrl = "https://www.pathofexile.com/api/trade2/fetch/" + string.Join(",", batch.ToArray()) + "?query=" + Uri.EscapeDataString(searchId) + "&realm=poe2";
                        HttpResponseMessage fResp = await http.GetAsync(fetchUrl);
                        UpdateLimiterFromResponse(fResp);
                        if (fResp.IsSuccessStatusCode)
                        {
                            string fBody = await fResp.Content.ReadAsStringAsync();
                            Dictionary<string, object> fObj = ser.Deserialize<Dictionary<string, object>>(fBody);
                            System.Collections.ArrayList resArr = fObj != null && fObj.ContainsKey("result") ? fObj["result"] as System.Collections.ArrayList : null;
                            if (resArr != null)
                            {
                                for (int i = 0; i < resArr.Count; i++)
                                {
                                    Dictionary<string, object> entry = resArr[i] as Dictionary<string, object>;
                                    if (entry == null) continue;
                                    Dictionary<string, object> lst = entry.ContainsKey("listing") ? entry["listing"] as Dictionary<string, object> : null;
                                    if (lst == null) continue;
                                    Dictionary<string, object> pr = lst.ContainsKey("price") ? lst["price"] as Dictionary<string, object> : null;
                                    Dictionary<string, object> acc = lst.ContainsKey("account") ? lst["account"] as Dictionary<string, object> : null;
                                    Dictionary<string, object> row = new Dictionary<string, object>();
                                    row["amount"] = pr != null && pr.ContainsKey("amount") ? pr["amount"] : "";
                                    row["currency"] = pr != null && pr.ContainsKey("currency") ? pr["currency"] : "";
                                    row["indexed"] = lst.ContainsKey("indexed") ? lst["indexed"] : "";
                                    row["whisper"] = lst.ContainsKey("whisper") ? lst["whisper"] : "";
                                    row["account"] = acc != null && acc.ContainsKey("name") ? acc["name"] : "";
                                    row["online"] = acc != null && acc.ContainsKey("online") && acc["online"] != null;
                                    listings.Add(row);
                                }
                            }
                        }
                    }

                    result["source"] = "trade2_live";
                    result["source_label"] = "官网 Trade2 实时挂单";
                    result["listings"] = listings;
                    result["ok"] = true;
                    RateLimiter.PutCache(cacheKey, ser.Serialize(result));
                    return result;
                }
            }
            catch (Exception ex)
            {
                return BuildDegradedResult(result, item, localIndex, "无法连接官网（" + ex.Message + "），已降级为本地估价；可按 Alt+Q 在浏览器打开。");
            }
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
