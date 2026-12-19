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

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["direction"] = Direction ?? "incoming";
            d["player"] = PlayerName ?? "";
            d["item"] = ItemName ?? "";
            d["price"] = PriceText ?? "";
            d["league"] = League ?? "";
            d["stash"] = StashInfo ?? "";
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

        private static readonly Regex ReZoneEn = new Regex(@":\s*You have entered\s+(?<zone>.+?)\.\s*$", RegexOptions.Compiled);
        private static readonly Regex ReZoneTw = new Regex(@":\s*你已進入\s*(?<zone>.+?)[。.]?\s*$", RegexOptions.Compiled);
        private static readonly Regex ReZoneCn = new Regex(@":\s*你已进入\s*(?<zone>.+?)[。.]?\s*$", RegexOptions.Compiled);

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

        public static ZoneChangeEvent TryParseZoneChange(string line)
        {
            if (string.IsNullOrEmpty(line)) return null;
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
        private bool _disposed;

        public event Action<TradeWhisperEvent> WhisperReceived;
        public event Action<ZoneChangeEvent> ZoneChanged;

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
            _timer = new Timer(OnTick, null, 700, 700);
        }

        public void Stop()
        {
            if (_timer != null)
            {
                _timer.Dispose();
                _timer = null;
            }
        }

        private void OnTick(object state)
        {
            if (_disposed || string.IsNullOrEmpty(_logPath) || !File.Exists(_logPath)) return;
            try
            {
                using (FileStream fs = new FileStream(_logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    if (fs.Length < _offset) _offset = 0; // Log rotated/truncated
                    if (fs.Length == _offset) return;
                    fs.Seek(_offset, SeekOrigin.Begin);
                    using (StreamReader sr = new StreamReader(fs, Encoding.UTF8, true, 4096, true))
                    {
                        string line;
                        while ((line = sr.ReadLine()) != null)
                        {
                            TradeWhisperEvent w = ClientLogParser.TryParseTradeWhisper(line);
                            if (w != null && WhisperReceived != null)
                            {
                                WhisperReceived(w);
                            }
                            ZoneChangeEvent z = ClientLogParser.TryParseZoneChange(line);
                            if (z != null && ZoneChanged != null)
                            {
                                ZoneChanged(z);
                            }
                        }
                    }
                    _offset = fs.Position;
                }
            }
            catch
            {
            }
        }

        public void Dispose()
        {
            _disposed = true;
            Stop();
        }
    }
}
