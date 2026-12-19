using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace Poe2AllInOne
{
    internal sealed class TradeWhisperEvent
    {
        public string Direction;   // "incoming" | "outgoing"
        public string PlayerName;
        public string ItemName;
        public string PriceText;
        public string League;
        public string StashInfo;
        public string RawLine;
        public string Timestamp;
        public string Message;     // 发信/普通密语正文
        // 仓库页与 (X, Y) 格位（来自 `(stash tab "卖"; position: left 3, top 5)` 或简繁中文格式）
        public string StashPage;
        public int StashX = -1;
        public int StashY = -1;
        public bool HasStashPosition;

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["direction"] = Direction ?? "incoming";
            d["player"] = PlayerName ?? "";
            d["item"] = ItemName ?? "";
            d["price"] = PriceText ?? "";
            d["league"] = League ?? "";
            d["stash"] = StashInfo ?? "";
            d["message"] = Message ?? "";
            d["stash_page"] = StashPage ?? "";
            d["stash_x"] = StashX;
            d["stash_y"] = StashY;
            d["has_stash_position"] = HasStashPosition;
            d["timestamp"] = Timestamp ?? DateTime.Now.ToString("HH:mm:ss");
            return d;
        }
    }

    internal sealed class ZoneChangeEvent
    {
        public string ZoneName;
        public bool IsHideoutOrTown;
        public DateTime EnteredUtc;
    }

    /// <summary>玩家进入/离开当前区域（用于密语队列「已到藏身处」状态）。</summary>
    internal sealed class PlayerAreaEvent
    {
        public string PlayerName;
        public bool Joined;
        public string RawLine;
        public string Timestamp;

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["player"] = PlayerName ?? "";
            d["joined"] = Joined;
            d["timestamp"] = Timestamp ?? DateTime.Now.ToString("HH:mm:ss");
            return d;
        }
    }

    /// <summary>商人页交易完成日志（成交记账）。</summary>
    internal sealed class TradeCompletedEvent
    {
        public string PlayerName;
        public string RawLine;
        public string Timestamp;
        // P1-5：商人页 / 通货交易所异步成交（无普通买家、不得误删密语队列）
        public bool IsMerchantAsync;

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["player"] = PlayerName ?? "";
            d["timestamp"] = Timestamp ?? DateTime.Now.ToString("HH:mm:ss");
            d["is_merchant_async"] = IsMerchantAsync;
            return d;
        }
    }

    internal static class ClientLogParser
    {
        // Covers EN official, zh-TW official, and zh-CN patch whisper templates
        private static readonly Regex ReWhisperEn = new Regex(
            @"@From\s+(?:<[^>]+>\s+)?(?<player>[^:\s]+):\s+Hi,\s+I\s+would\s+like\s+to\s+buy\s+your\s+(?<item>.+?)\s+listed\s+for\s+(?<price>.+?)\s+in\s+(?<league>[^(\r\n]+)(?:\((?<stash>[^)]+)\))?",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex ReWhisperTw = new Regex(
            @"@來自\s+(?:<[^>]+>\s+)?(?<player>[^:\s]+):\s+你好，我想購買\s*(?<item>.+?)\s*標價\s*(?<price>.+?)\s*在\s*(?<league>[^(\r\n]+)(?:\((?<stash>[^)]+)\))?",
            RegexOptions.Compiled);

        private static readonly Regex ReWhisperCn = new Regex(
            @"@来自\s+(?:<[^>]+>\s+)?(?<player>[^:\s]+):\s+你好，我想购买\s*(?<item>.+?)\s*标价\s*(?<price>.+?)\s*在\s*(?<league>[^(\r\n]+)(?:\((?<stash>[^)]+)\))?",
            RegexOptions.Compiled);

        private static readonly Regex ReGenericWhisper = new Regex(
            @"@(?:From|來自|来自)\s+(?:<[^>]+>\s+)?(?<player>[^:\s]+):\s+(?<msg>.+)$",
            RegexOptions.Compiled);

        // 发信：@To / @发给 / @發給 <玩家>: <消息>
        private static readonly Regex ReOutgoingWhisper = new Regex(
            @"@(?:To|发给|發給)\s+(?:<[^>]+>\s+)?(?<player>[^:\s]+):\s+(?<msg>.+)$",
            RegexOptions.Compiled);

        // 收信通用（非交易）：@From / @来自 / @來自 <玩家>: <消息>
        private static readonly Regex ReIncomingAny = new Regex(
            @"@(?:From|來自|来自)\s+(?:<[^>]+>\s+)?(?<player>[^:\s]+):\s+(?<msg>.+)$",
            RegexOptions.Compiled);

        // 仓库页名 + (X, Y)：EN `stash tab "Sell"; position: left 4, top 3` / `(stash "Sell"; left 4, top 3)`
        private static readonly Regex ReStashPage = new Regex(
            @"(?:stash\s+tab|stash\s+page|stash|仓库页|倉庫頁|仓库|倉庫)\s*[:：]?\s*[""“「『']?(?<page>[^""”」』';；,，)]+)",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex ReStashPos = new Regex(
            @"(?:position\s*:\s*)?(?:left|左)\s*[:：]?\s*(?<x>\d+)\s*[,，;；]?\s*(?:top|上|顶|頂)\s*[:：]?\s*(?<y>\d+)",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex ReStashPosAlt = new Regex(
            @"(?:position|位置)\s*[:：]\s*(?<x>\d+)\s*[,，;；]?\s*(?<y>\d+)",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex ReZoneEn = new Regex(@":\s*You have entered\s+(?<zone>.+?)\.\s*$", RegexOptions.Compiled);
        private static readonly Regex ReZoneTw = new Regex(@":\s*你已進入\s*(?<zone>.+?)[。.]?\s*$", RegexOptions.Compiled);
        private static readonly Regex ReZoneCn = new Regex(@":\s*你已进入\s*(?<zone>.+?)[。.]?\s*$", RegexOptions.Compiled);

        // 玩家进入/离开区域
        private static readonly Regex RePlayerArea = new Regex(
            @":\s*(?<player>[^:]+?)\s*(?:(?<joined>has joined the area)|(?<left>has left the area)|(?<joined>(?:已)?加入了?(?:該|该)?(?:區域|区域))|(?<left>(?:已)?(?:離開|离开)了?(?:該|该)?(?:區域|区域)))",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        // 普通玩家成交（带玩家名）：EN "Trade completed with X" / "You have traded with X"
        // P1-5：普通无玩家名的 `: Trade accepted.` 单独走 ReTradeAcceptedPlain（非商人页异步成交）
        private static readonly Regex ReTradeCompletedEn = new Regex(
            @":\s*(?:Trade\s+completed(?:\s+with\s+(?<player>.+?))?|You\s+have\s+traded\s+with\s+(?<player>.+?))[\.!]?\s*$",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static readonly Regex ReTradeCompletedCn = new Regex(
            @":\s*(?:你)?(?:已)?(?:與|与)\s*(?<player>.+?)\s*(?:的)?交易(?:已)?完成[。.!]?\s*$",
            RegexOptions.Compiled);

        // P1-4（Round 4）：仅匹配明确含商人页 / 通货交易所语义的异步成交日志（`: 交易完成。` 等无主语普通成交已移回 ReTradeAcceptedPlain）
        private static readonly Regex ReTradeCompletedMerchant = new Regex(
            @":\s*(?:Currency\s+Exchange\s*(?:trade\s+)?(?:completed|accepted)[\.!]?|Purchase\s+completed(?:\s+with\s+(?<player>.+?))?[\.!]?|(?:通货交易所|通貨交易所|商人).*(?:完成|成交)[。.!]?|(?:兌換|兑换)(?:已)?完成[。.!]?)\s*$",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        // P1-4：普通无主语系统成交 `: Trade accepted.` / 中文 `: 交易完成。` `: 交易已接受。`
        // （优先匹配 Status == "arrived" 买家，再退当前选中项；IsMerchantAsync = false）
        private static readonly Regex ReTradeAcceptedPlain = new Regex(
            @":\s*(?:Trade\s+accepted\b.*|交易(?:已)?(?:完成|接受)[。.!]?)\s*$",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        public static void ExtractStashInfo(TradeWhisperEvent ev, string stashRaw)
        {
            if (ev == null) return;
            ev.StashInfo = stashRaw ?? "";
            if (string.IsNullOrEmpty(ev.StashInfo)) return;
            Match pm = ReStashPos.Match(ev.StashInfo);
            if (!pm.Success) pm = ReStashPosAlt.Match(ev.StashInfo);
            if (pm.Success)
            {
                int x, y;
                if (int.TryParse(pm.Groups["x"].Value, out x) && int.TryParse(pm.Groups["y"].Value, out y))
                {
                    ev.StashX = x;
                    ev.StashY = y;
                    ev.HasStashPosition = true;
                }
            }
            Match gm = ReStashPage.Match(ev.StashInfo);
            if (gm.Success)
            {
                ev.StashPage = gm.Groups["page"].Value.Trim();
            }
        }

        public static TradeWhisperEvent TryParseTradeWhisper(string line)
        {
            if (string.IsNullOrEmpty(line)) return null;
            Regex[] patterns = new Regex[] { ReWhisperEn, ReWhisperTw, ReWhisperCn };
            for (int i = 0; i < patterns.Length; i++)
            {
                Match m = patterns[i].Match(line);
                if (m.Success)
                {
                    TradeWhisperEvent ev = new TradeWhisperEvent();
                    ev.Direction = "incoming";
                    ev.PlayerName = m.Groups["player"].Value.Trim();
                    ev.ItemName = m.Groups["item"].Value.Trim();
                    ev.PriceText = m.Groups["price"].Value.Trim();
                    ev.League = m.Groups["league"].Value.Trim();
                    ev.StashInfo = m.Groups["stash"].Success ? m.Groups["stash"].Value.Trim() : "";
                    ev.RawLine = line;
                    ev.Timestamp = DateTime.Now.ToString("HH:mm:ss");
                    ExtractStashInfo(ev, ev.StashInfo);
                    return ev;
                }
            }
            // Fallback: catch any whisper mentioning "buy" / "购买" / "購買" / "stash" / "仓库"
            Match gm = ReGenericWhisper.Match(line);
            if (gm.Success)
            {
                string msg = gm.Groups["msg"].Value;
                if (msg.IndexOf("buy", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    msg.IndexOf("购买", StringComparison.Ordinal) >= 0 ||
                    msg.IndexOf("購買", StringComparison.Ordinal) >= 0)
                {
                    TradeWhisperEvent ev = new TradeWhisperEvent();
                    ev.Direction = "incoming";
                    ev.PlayerName = gm.Groups["player"].Value.Trim();
                    ev.ItemName = msg.Trim();
                    ev.PriceText = "";
                    ev.RawLine = line;
                    ev.Timestamp = DateTime.Now.ToString("HH:mm:ss");
                    return ev;
                }
            }
            return null;
        }

        /// <summary>解析发信 `/w`/`@To`/`@发给`/`@發給`，返回 direction = "outgoing" 事件。</summary>
        public static TradeWhisperEvent TryParseOutgoingWhisper(string line)
        {
            if (string.IsNullOrEmpty(line)) return null;
            Match m = ReOutgoingWhisper.Match(line);
            if (!m.Success) return null;
            TradeWhisperEvent ev = new TradeWhisperEvent();
            ev.Direction = "outgoing";
            ev.PlayerName = m.Groups["player"].Value.Trim();
            ev.Message = m.Groups["msg"].Value.Trim();
            ev.ItemName = "";
            ev.PriceText = "";
            ev.RawLine = line;
            ev.Timestamp = DateTime.Now.ToString("HH:mm:ss");
            return ev;
        }

        /// <summary>任意收信（交易或普通）：交易模板优先走 TryParseTradeWhisper，其余返回 direction = "incoming" 的普通密语。</summary>
        public static TradeWhisperEvent TryParseIncomingWhisper(string line)
        {
            TradeWhisperEvent trade = TryParseTradeWhisper(line);
            if (trade != null) return trade;
            if (string.IsNullOrEmpty(line)) return null;
            Match m = ReIncomingAny.Match(line);
            if (!m.Success) return null;
            TradeWhisperEvent ev = new TradeWhisperEvent();
            ev.Direction = "incoming";
            ev.PlayerName = m.Groups["player"].Value.Trim();
            ev.Message = m.Groups["msg"].Value.Trim();
            ev.RawLine = line;
            ev.Timestamp = DateTime.Now.ToString("HH:mm:ss");
            return ev;
        }

        /// <summary>P1-6：判断是否为聊天密语行（@From/@To 等），聊天正文绝不能伪造系统事件（Trade accepted / joined area）。</summary>
        public static bool IsChatWhisperLine(string line)
        {
            if (string.IsNullOrEmpty(line)) return false;
            int idx = line.IndexOf("] ", StringComparison.Ordinal);
            string body = idx >= 0 ? line.Substring(idx + 2) : line;
            body = body.TrimStart();
            if (body.Length == 0) return false;
            // P1-5：扩展拦截全部聊天频道前缀 —— 密语 `@`（@From/@To/@来自/任意 @）以及世界 `#`、交易 `$`、队伍 `%`、公会 `&`
            // 公屏聊天正文绝不能伪造系统成交 / 进图事件
            char c0 = body[0];
            if (c0 == '#' || c0 == '$' || c0 == '%' || c0 == '&') return true;
            return c0 == '@';
        }

        /// <summary>P1-4：判断是否为真实系统日志行（而非公屏/密语/本地聊天伪造）。</summary>
        public static bool IsSystemLogLine(string line)
        {
            if (string.IsNullOrEmpty(line)) return false;
            if (IsChatWhisperLine(line)) return false;
            // 取 "] " 之后正文（无时间戳头的单元测试短行则取整行）并 TrimStart
            int idx = line.IndexOf("] ", StringComparison.Ordinal);
            string body = idx >= 0 ? line.Substring(idx + 2) : line;
            body = body.TrimStart();
            if (body.Length == 0) return false;
            // 真实 Client.txt 系统行格式为 `... ] : ...`（正文以 ':' 开头）；
            // 本地聊天行 `... ] PlayerName: You have entered ...` 或无前缀聊天 `PlayerName: Trade accepted.`
            // 正文以玩家名开头而非 ':'，一律拒绝，彻底堵死伪造进图/成交/进出区域事件。
            // 无时间戳头的单元测试短行（如 `: Trade accepted.`）同样以 ':' 开头，保持兼容。
            return body[0] == ':';
        }

        public static PlayerAreaEvent TryParsePlayerArea(string line)
        {
            if (string.IsNullOrEmpty(line)) return null;
            if (!IsSystemLogLine(line)) return null; // P1-4：聊天/非系统行不触发「已进入区域」
            // 只处理带玩家进出区域语义的句子，避免误匹配普通聊天
            if (line.IndexOf("has joined the area", StringComparison.OrdinalIgnoreCase) < 0 &&
                line.IndexOf("has left the area", StringComparison.OrdinalIgnoreCase) < 0 &&
                line.IndexOf("加入了", StringComparison.Ordinal) < 0 &&
                line.IndexOf("加入了該區域", StringComparison.Ordinal) < 0 &&
                line.IndexOf("加入了该区域", StringComparison.Ordinal) < 0 &&
                line.IndexOf("加入了區域", StringComparison.Ordinal) < 0 &&
                line.IndexOf("离开了", StringComparison.Ordinal) < 0 &&
                line.IndexOf("離開了", StringComparison.Ordinal) < 0)
            {
                return null;
            }
            Match m = RePlayerArea.Match(line);
            if (!m.Success) return null;
            PlayerAreaEvent ev = new PlayerAreaEvent();
            ev.PlayerName = m.Groups["player"].Value.Trim();
            ev.Joined = m.Groups["joined"].Success && !string.IsNullOrEmpty(m.Groups["joined"].Value);
            ev.RawLine = line;
            ev.Timestamp = DateTime.Now.ToString("HH:mm:ss");
            return ev;
        }

        public static TradeCompletedEvent TryParseTradeCompleted(string line)
        {
            if (string.IsNullOrEmpty(line)) return null;
            if (!IsSystemLogLine(line)) return null; // P1-4：公屏/密语/本地聊天行不触发成交
            // P1-5：带玩家名的普通成交优先；其次商人页 / 通货交易所异步成交；最后普通 `: Trade accepted.` / `: 交易完成。`
            Match m = ReTradeCompletedCn.Match(line);
            bool merchantAsync = false;
            if (!m.Success) m = ReTradeCompletedEn.Match(line);
            if (!m.Success)
            {
                m = ReTradeCompletedMerchant.Match(line);
                if (m.Success) merchantAsync = true;
            }
            if (!m.Success) m = ReTradeAcceptedPlain.Match(line);
            if (!m.Success) return null;
            TradeCompletedEvent ev = new TradeCompletedEvent();
            ev.PlayerName = m.Groups["player"].Success ? m.Groups["player"].Value.Trim() : "";
            ev.IsMerchantAsync = merchantAsync;
            ev.RawLine = line;
            ev.Timestamp = DateTime.Now.ToString("HH:mm:ss");
            return ev;
        }

        public static ZoneChangeEvent TryParseZoneChange(string line)
        {
            if (string.IsNullOrEmpty(line)) return null;
            if (!IsSystemLogLine(line)) return null; // P1-4：公屏/密语/本地聊天（如 `#Troll: You have entered ...`）绝不触发进图重置计时
            Regex[] patterns = new Regex[] { ReZoneEn, ReZoneTw, ReZoneCn };
            for (int i = 0; i < patterns.Length; i++)
            {
                Match m = patterns[i].Match(line);
                if (m.Success)
                {
                    string z = m.Groups["zone"].Value.Trim();
                    ZoneChangeEvent ev = new ZoneChangeEvent();
                    ev.ZoneName = z;
                    ev.EnteredUtc = DateTime.UtcNow;
                    string zl = z.ToLowerInvariant();
                    ev.IsHideoutOrTown = zl.Contains("hideout") || zl.Contains("藏身处") || zl.Contains("藏身處") ||
                                         zl.Contains("encampment") || zl.Contains("refuge") || zl.Contains("营地") || zl.Contains("營地");
                    return ev;
                }
            }
            return null;
        }
    }

    internal sealed class ClientLogMonitor : IDisposable
    {
        private string _logPath;
        private long _offset;
        private Timer _timer;
        private volatile bool _disposed;
        private int _tickBusy;

        public event Action<TradeWhisperEvent> WhisperReceived;
        public event Action<ZoneChangeEvent> ZoneChanged;
        public event Action<PlayerAreaEvent> PlayerAreaChanged;
        public event Action<TradeCompletedEvent> TradeCompleted;

        /// <summary>便于单测：读取/设置当前读取偏移（完整行边界）。</summary>
        public long Offset { get { return _offset; } set { _offset = value; } }

        /// <summary>便于单测：指定日志文件并立即从指定偏移重新开始（不依赖游戏目录）。</summary>
        public void StartAtFile(string path, long startOffset, bool startTimer)
        {
            Stop();
            if (string.IsNullOrEmpty(path)) return;
            _logPath = path;
            _offset = startOffset;
            if (startTimer) _timer = new Timer(OnTick, null, 250, 250);
        }

        public void Start(string gameDir)
        {
            Stop();
            if (string.IsNullOrEmpty(gameDir)) return;
            string p = Path.Combine(gameDir, "logs", "Client.txt");
            if (!File.Exists(p)) return;
            _logPath = p;
            try
            {
                FileInfo fi = new FileInfo(_logPath);
                _offset = fi.Length; // Start tailing incrementally from EOF; read-only, never locks file
            }
            catch
            {
                _offset = 0;
            }
            _timer = new Timer(OnTick, null, 250, 250);
        }

        public void Stop()
        {
            if (_timer != null)
            {
                _timer.Dispose();
                _timer = null;
            }
        }

        /// <summary>逐行处理 Client.txt 增量（公开供单测直接喂日志行）。</summary>
        public void ProcessLine(string line)
        {
            if (string.IsNullOrEmpty(line)) return;
            TradeWhisperEvent w = ClientLogParser.TryParseTradeWhisper(line);
            if (w == null) w = ClientLogParser.TryParseOutgoingWhisper(line);
            if (w == null) w = ClientLogParser.TryParseIncomingWhisper(line);
            if (w != null && WhisperReceived != null)
            {
                WhisperReceived(w);
            }
            PlayerAreaEvent pa = ClientLogParser.TryParsePlayerArea(line);
            if (pa != null && PlayerAreaChanged != null)
            {
                PlayerAreaChanged(pa);
            }
            TradeCompletedEvent tc = ClientLogParser.TryParseTradeCompleted(line);
            if (tc != null && TradeCompleted != null)
            {
                TradeCompleted(tc);
            }
            ZoneChangeEvent z = ClientLogParser.TryParseZoneChange(line);
            if (z != null && ZoneChanged != null)
            {
                ZoneChanged(z);
            }
        }

        /// <summary>便于单测：立即执行一次增量读取（同步）。</summary>
        public void TickOnce()
        {
            OnTick(null);
        }

        private void OnTick(object state)
        {
            if (_disposed || string.IsNullOrEmpty(_logPath)) return;
            // P0-12：Timer 回调可重入（上次 tick 尚未结束），用 Interlocked 重入锁保证同一时刻只有一个读取者
            if (Interlocked.CompareExchange(ref _tickBusy, 1, 0) != 0) return;
            try
            {
                if (!File.Exists(_logPath)) return;
                using (FileStream fs = new FileStream(_logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    long len = fs.Length;
                    if (len < _offset) _offset = 0; // Log rotated/truncated
                    if (len == _offset) return;
                    fs.Seek(_offset, SeekOrigin.Begin);
                    int toRead = (int)Math.Min(len - _offset, 8L * 1024L * 1024L);
                    byte[] buf = new byte[toRead];
                    int read = 0;
                    while (read < toRead)
                    {
                        int n = fs.Read(buf, read, toRead - read);
                        if (n <= 0) break;
                        read += n;
                    }
                    if (read <= 0) return;
                    // 仅推进到最后一个完整 \n 行边界：未换行的尾部字节留待下次 tick，杜绝半行吞日志/日志撕裂
                    int lastNl = -1;
                    for (int i = read - 1; i >= 0; i--)
                    {
                        if (buf[i] == (byte)'\n') { lastNl = i; break; }
                    }
                    if (lastNl < 0)
                    {
                        // 长时间无换行的异常超长行（>512KB）才强制截断消费，避免永久卡死
                        if (read < 512 * 1024) return;
                        lastNl = read - 1;
                    }
                    int consume = lastNl + 1;
                    string text = Encoding.UTF8.GetString(buf, 0, consume);
                    _offset += consume;
                    string[] lines = text.Split('\n');
                    for (int i = 0; i < lines.Length; i++)
                    {
                        string line = lines[i].TrimEnd('\r');
                        if (line.Length > 0) ProcessLine(line);
                    }
                }
            }
            catch
            {
            }
            finally
            {
                Interlocked.Exchange(ref _tickBusy, 0);
            }
        }

        public void Dispose()
        {
            _disposed = true;
            Stop();
        }
    }
}