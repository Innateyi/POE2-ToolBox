using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace Poe2AllInOne
{
    internal sealed class AppSettings
    {
        public string RepoRoot;
        public string DataDir;
        public string CacheRoot;
        public string ConfigPath;
        public string BackupsDir;
        public string ReportsDir;
        public bool IsSandbox;
        public bool LegacyConfigFound;

        public string GameDir;
        public string FilterDir;
        public string FontVariant;
        public bool PricePatchCurrency;
        public bool PricePatchUniques;
        public bool PricePatchTablets;
        public bool PricePatchIslandRumours;
        public int UniqueMinListingCount;
        public string UniqueLowConfidenceMode;
        public bool FilterAutoSync;
        public string FilterPalette;      // "neversink" (default 经典优化版) | "vivid" 鲜艳高亮 | "velvet" 经典丝绒
        public string ExtensionSites;     // csv: "trade2,poe_ninja,pobbin,poe2scout"

        public string ProxyMode;     // "system" | "custom" | "direct"
        public string CustomProxy;   // e.g. "http://127.0.0.1:7890" or "socks5://127.0.0.1:10808"
        public string Theme;         // "system" | "light" | "dark"
        public double OverlayOpacity;
        public double OverlayScale;
        public int OverlayIdleDisposeSec;
        // 托盘「悬浮查价」总开关：关闭后注销查价类热键并隐藏查价悬浮窗（密语等其它功能不受影响）
        public bool OverlayEnabled;
        // v3.2.2：悬浮查价窗顶部筛选开关（范围搜索/腐化筛选/大类/锁底材/物等/品质/插槽等）持久化，
        // 避免悬浮窗销毁重开或再次按热键时被 BuildOptsDto(new TradeSearchOptions()) 重置为默认值
        public Dictionary<string, object> OverlayTradeOpts;
        // 「仅游戏中显示」的进程名前缀白名单（逗号分隔，默认 PathOfExile）
        public string GameProcessNames;
        // 模块 3：悬浮窗独立深色主题 + 位置/尺寸记忆
        public string OverlayTheme;          // "dark" (default) | "light"
        public string OverlayPositionMode;   // "remember" (default) | "cursor"
        public int OverlayX;                 // 未保存时等于 int.MinValue（支持副屏负坐标）
        public int OverlayY;
        public bool OverlayPosSaved;         // P0-15：位置是否已保存（int.MinValue 哨兵 + 布尔双保险）
        public int OverlayWidth;             // 96-DPI 逻辑像素（DIP），显示时仅乘一次 dpiFactor
        public int OverlayHeight;
        // 模块 4.2：独立密语队列窗坐标/尺寸 + 仓库高亮校准
        public int WhisperBarX;
        public int WhisperBarY;
        public int WhisperBarWidth;
        public int WhisperBarHeight;
        public string StashCellSize;         // "12" | "24"
        public double StashGridLeft;         // 归一化比例 0..1（相对 POE2 客户区）
        public double StashGridTop;
        public double StashGridRight;
        public double StashGridBottom;
        // 模块 4.2：交易密语提示音
        public int WhisperSoundVolume;       // 0..100
        public bool WhisperSoundMuted;
        // 模块 3 / 4.4：物价后缀风格（默认 abbr: D/C/E）、剧情奖励勾选进度、单指令聊天命令
        public string PriceUnitStyle;        // "abbr" (default D/C/E) | "cn"
        public string ActRewardProgress;     // csv of completed reward ids
        public string DndCommand;
        public string RemainingCommand;
        public string KickCommand;
        public bool ClipboardSampleCapture;
        public bool AutoStart;
        public bool StashWheelEnabled;
        public string ThankYouMessage;
        public string HotkeyPreset;  // "poe_overlay" | "ee2"
        public Dictionary<string, string> Hotkeys;
        public string LastKnownLeague;
        public bool FirstRunCompleted;

        private Dictionary<string, object> _rawMap;

        public AppSettings(string repoRoot, string cacheRootOverride, string configPathOverride)
            : this(repoRoot, cacheRootOverride, configPathOverride, null)
        {
        }

        public AppSettings(string repoRoot, string cacheRootOverride, string configPathOverride, string dataDirOverride)
        {
            RepoRoot = repoRoot;
            string envDataDir = (Environment.GetEnvironmentVariable("POE2_DATA_DIR") ?? "").Trim();
            IsSandbox = !string.IsNullOrEmpty(cacheRootOverride) || !string.IsNullOrEmpty(configPathOverride) || !string.IsNullOrEmpty(dataDirOverride) || !string.IsNullOrEmpty(envDataDir);
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string defaultDataDir = Path.Combine(localApp, "POE2-ToolBox");
            if (!string.IsNullOrEmpty(dataDirOverride)) DataDir = Path.GetFullPath(dataDirOverride);
            else if (!string.IsNullOrEmpty(cacheRootOverride)) DataDir = Path.GetFullPath(cacheRootOverride);
            else if (!string.IsNullOrEmpty(envDataDir)) DataDir = Path.GetFullPath(envDataDir);
            else DataDir = defaultDataDir;

            CacheRoot = !string.IsNullOrEmpty(cacheRootOverride) ? Path.GetFullPath(cacheRootOverride) : Path.Combine(DataDir, "cache");
            BackupsDir = Path.Combine(DataDir, "backups");
            ReportsDir = Path.Combine(DataDir, "reports");

            if (!string.IsNullOrEmpty(configPathOverride))
            {
                ConfigPath = Path.GetFullPath(configPathOverride);
            }
            else
            {
                ConfigPath = Path.Combine(DataDir, "config.json");
            }
            if (!IsSandbox)
            {
                try
                {
                    string legacy = Path.Combine(RepoRoot, "config.json");
                    LegacyConfigFound = File.Exists(legacy) && !File.Exists(ConfigPath) && !string.Equals(Path.GetFullPath(legacy), Path.GetFullPath(ConfigPath), StringComparison.OrdinalIgnoreCase);
                }
                catch { LegacyConfigFound = false; }
            }
            ApplyDefaults();
            Load();
        }

        public void ReloadFromDisk()
        {
            ApplyDefaults();
            Load();
        }

        private void ApplyDefaults()
        {
            GameDir = "";
            FilterDir = "";
            FontVariant = "sarasa";
            PricePatchCurrency = true;
            PricePatchUniques = true;
            PricePatchTablets = true;
            PricePatchIslandRumours = true;
            UniqueMinListingCount = 3;
            UniqueLowConfidenceMode = "tilde";
            FilterAutoSync = true;
            FilterPalette = "neversink";
            ExtensionSites = "trade2,poe_ninja,pobbin,poe2scout";
            ProxyMode = "system";
            CustomProxy = "";
            Theme = "system";
            OverlayOpacity = 0.94;
            OverlayScale = 1.0;
            OverlayIdleDisposeSec = 30;
            OverlayEnabled = true;
            OverlayTradeOpts = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
            GameProcessNames = "PathOfExile";
            OverlayTheme = "dark";
            OverlayPositionMode = "remember";
            // P2-3：坐标未设置哨兵统一为 int.MinValue（允许精确 -1 负坐标合法）
            OverlayX = int.MinValue;
            OverlayY = int.MinValue;
            OverlayPosSaved = false;
            OverlayWidth = 520;
            OverlayHeight = 680;
            WhisperBarX = int.MinValue;
            WhisperBarY = int.MinValue;
            WhisperBarWidth = 430;
            WhisperBarHeight = 320;
            StashCellSize = "12";
            // P0-16：POE2 真实左侧方形仓库区域比例（12×12 / 24×24）
            StashGridLeft = 0.015;
            StashGridTop = 0.145;
            StashGridRight = 0.345;
            StashGridBottom = 0.785;
            WhisperSoundVolume = 80;
            WhisperSoundMuted = false;
            PriceUnitStyle = "abbr";
            ActRewardProgress = "";
            DndCommand = "/dnd";
            RemainingCommand = "/remaining";
            KickCommand = "/leave";
            ClipboardSampleCapture = false;
            AutoStart = false;
            StashWheelEnabled = true;   // 模块 4.4：Ctrl+滚轮切仓默认开启
            ThankYouMessage = "t4t, gl!";
            HotkeyPreset = "poe_overlay";
            LastKnownLeague = "Conquerors of Wraeclast";
            FirstRunCompleted = false;
            Hotkeys = BuildDefaultHotkeys("poe_overlay");
            _rawMap = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        }

        public static Dictionary<string, string> BuildDefaultHotkeys(string preset)
        {
            Dictionary<string, string> hk = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.Equals(preset, "ee2", StringComparison.OrdinalIgnoreCase))
            {
                hk["price_check"] = "Ctrl+D";
                hk["trade_search"] = "Ctrl+Alt+D";
                hk["wiki_lookup"] = "Alt+W";
                hk["hideout"] = "F5";
                hk["toggle_main"] = "F7";
                hk["cheat_sheet"] = "Alt+C";
                hk["leave_party"] = "";
                hk["thank_trade"] = "";
                hk["ledger_add"] = "Alt+Shift+E";
                hk["dnd"] = "";
                hk["remaining"] = "";
                hk["kick"] = "";
                hk["next_whisper"] = "Alt+X";
            }
            else
            {
                hk["price_check"] = "Alt+E";
                hk["trade_search"] = "Alt+Q";
                hk["wiki_lookup"] = "Alt+W";
                hk["hideout"] = "F5";
                hk["toggle_main"] = "F7";
                hk["cheat_sheet"] = "Alt+C";
                hk["leave_party"] = "";
                hk["thank_trade"] = "";
                hk["ledger_add"] = "Alt+Shift+E";
                hk["dnd"] = "";
                hk["remaining"] = "";
                hk["kick"] = "";
                hk["next_whisper"] = "Alt+X";
            }
            return hk;
        }

        public void Load()
        {
            if (!File.Exists(ConfigPath)) return;
            try
            {
                string json = File.ReadAllText(ConfigPath, Encoding.UTF8);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 32 * 1024 * 1024;
                Dictionary<string, object> map = ser.Deserialize<Dictionary<string, object>>(json);
                if (map == null) return;
                _rawMap = new Dictionary<string, object>(map, StringComparer.OrdinalIgnoreCase);

                GameDir = GetStr(map, "game_dir", GameDir);
                FilterDir = GetStr(map, "filter_dir", FilterDir);
                FontVariant = GetStr(map, "font_variant", FontVariant);
                PricePatchCurrency = GetBool(map, "price_patch_currency", PricePatchCurrency);
                PricePatchUniques = GetBool(map, "price_patch_uniques", PricePatchUniques);
                PricePatchTablets = GetBool(map, "price_patch_tablets", PricePatchTablets);
                PricePatchIslandRumours = GetBool(map, "price_patch_island_rumours", PricePatchIslandRumours);
                UniqueMinListingCount = GetInt(map, "unique_min_listing_count", UniqueMinListingCount);
                UniqueLowConfidenceMode = GetStr(map, "unique_low_confidence_mode", UniqueLowConfidenceMode);
                FilterAutoSync = GetBool(map, "filter_auto_sync", FilterAutoSync);
                FilterPalette = GetStr(map, "filter_palette", FilterPalette);
                if (FilterPalette != "neversink" && FilterPalette != "vivid" && FilterPalette != "velvet") FilterPalette = "neversink";
                ExtensionSites = GetStr(map, "extension_sites", ExtensionSites);
                ProxyMode = GetStr(map, "proxy_mode", ProxyMode);
                CustomProxy = GetStr(map, "custom_proxy", CustomProxy);
                Theme = GetStr(map, "theme", Theme);
                OverlayOpacity = GetDouble(map, "overlay_opacity", OverlayOpacity);
                OverlayScale = GetDouble(map, "overlay_scale", OverlayScale);
                OverlayIdleDisposeSec = GetInt(map, "overlay_idle_dispose_sec", OverlayIdleDisposeSec);
                OverlayEnabled = GetBool(map, "overlay_enabled", OverlayEnabled);
                OverlayTradeOpts = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                object otoObj;
                if (map.TryGetValue("overlay_trade_opts", out otoObj) && otoObj is Dictionary<string, object>)
                {
                    foreach (KeyValuePair<string, object> kv in (Dictionary<string, object>)otoObj)
                    {
                        if (kv.Key != null) OverlayTradeOpts[kv.Key] = kv.Value;
                    }
                }
                GameProcessNames = GetStr(map, "game_process_names", GameProcessNames);
                if (string.IsNullOrEmpty(GameProcessNames) || GameProcessNames.Trim().Length == 0) GameProcessNames = "PathOfExile";
                OverlayTheme = GetStr(map, "overlay_theme", OverlayTheme);
                if (string.IsNullOrEmpty(OverlayTheme)) OverlayTheme = "dark";
                OverlayPositionMode = GetStr(map, "overlay_position_mode", OverlayPositionMode);
                if (string.IsNullOrEmpty(OverlayPositionMode)) OverlayPositionMode = "remember";
                OverlayX = GetInt(map, "overlay_x", OverlayX);
                OverlayY = GetInt(map, "overlay_y", OverlayY);
                // P2-3：哨兵统一 int.MinValue；仅 <= -32000（旧 -99999 脏值）归一为未保存，-1 是合法副屏负坐标
                if (OverlayX <= -32000) OverlayX = int.MinValue;
                if (OverlayY <= -32000) OverlayY = int.MinValue;
                // P2-1：Load() 必须读回持久化键 overlay_pos_saved（原实现只写不读，GetBool 默认 true 再与坐标哨兵相与）
                OverlayPosSaved = GetBool(map, "overlay_pos_saved", true) && OverlayX != int.MinValue && OverlayY != int.MinValue;
                OverlayWidth = GetInt(map, "overlay_width", OverlayWidth);
                OverlayHeight = GetInt(map, "overlay_height", OverlayHeight);
                if (OverlayWidth < 320) OverlayWidth = 520;
                if (OverlayHeight < 240) OverlayHeight = 680;
                // P2-3：WhisperBarX/Y 同样使用 int.MinValue 哨兵，保留真实 -1 负坐标
                WhisperBarX = GetInt(map, "whisper_bar_x", WhisperBarX);
                WhisperBarY = GetInt(map, "whisper_bar_y", WhisperBarY);
                if (WhisperBarX <= -32000) WhisperBarX = int.MinValue;
                if (WhisperBarY <= -32000) WhisperBarY = int.MinValue;
                WhisperBarWidth = GetInt(map, "whisper_bar_width", WhisperBarWidth);
                WhisperBarHeight = GetInt(map, "whisper_bar_height", WhisperBarHeight);
                if (WhisperBarWidth < 280) WhisperBarWidth = 430;
                if (WhisperBarHeight < 180) WhisperBarHeight = 320;
                StashCellSize = GetStr(map, "stash_cell_size", StashCellSize);
                if (StashCellSize != "12" && StashCellSize != "24") StashCellSize = "12";
                StashGridLeft = GetDouble(map, "stash_grid_left", StashGridLeft);
                StashGridTop = GetDouble(map, "stash_grid_top", StashGridTop);
                StashGridRight = GetDouble(map, "stash_grid_right", StashGridRight);
                StashGridBottom = GetDouble(map, "stash_grid_bottom", StashGridBottom);
                WhisperSoundVolume = ClampInt(GetInt(map, "whisper_sound_volume", WhisperSoundVolume), 0, 100);
                WhisperSoundMuted = GetBool(map, "whisper_sound_muted", WhisperSoundMuted);
                PriceUnitStyle = GetStr(map, "price_unit_style", PriceUnitStyle);
                if (PriceUnitStyle != "abbr" && PriceUnitStyle != "cn") PriceUnitStyle = "abbr";
                ActRewardProgress = GetStr(map, "act_reward_progress", ActRewardProgress);
                DndCommand = GetStr(map, "dnd_command", DndCommand);
                RemainingCommand = GetStr(map, "remaining_command", RemainingCommand);
                KickCommand = GetStr(map, "kick_command", KickCommand);
                ClipboardSampleCapture = GetBool(map, "clipboard_sample_capture", ClipboardSampleCapture);
                AutoStart = GetBool(map, "auto_start", AutoStart);
                StashWheelEnabled = GetBool(map, "stash_wheel_enabled", StashWheelEnabled);
                ThankYouMessage = GetStr(map, "thank_you_message", ThankYouMessage);
                HotkeyPreset = GetStr(map, "hotkey_preset", HotkeyPreset);
                LastKnownLeague = GetStr(map, "last_known_league", LastKnownLeague);
                FirstRunCompleted = GetBool(map, "first_run_completed", FirstRunCompleted);

                object hkObj;
                if (map.TryGetValue("hotkeys", out hkObj) && hkObj is Dictionary<string, object>)
                {
                    Dictionary<string, object> hkMap = (Dictionary<string, object>)hkObj;
                    foreach (KeyValuePair<string, object> kv in hkMap)
                    {
                        Hotkeys[kv.Key] = kv.Value != null ? kv.Value.ToString() : "";
                    }
                }
            }
            catch
            {
            }
        }

        public void Save()
        {
            try
            {
                string dir = Path.GetDirectoryName(ConfigPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                Dictionary<string, object> outMap = new Dictionary<string, object>(_rawMap, StringComparer.OrdinalIgnoreCase);
                if (!string.IsNullOrEmpty(GameDir)) outMap["game_dir"] = GameDir;
                else outMap.Remove("game_dir");
                if (!string.IsNullOrEmpty(FilterDir)) outMap["filter_dir"] = FilterDir;
                else outMap.Remove("filter_dir");
                outMap["font_variant"] = FontVariant;
                outMap["price_patch_currency"] = PricePatchCurrency;
                outMap["price_patch_uniques"] = PricePatchUniques;
                outMap["price_patch_tablets"] = PricePatchTablets;
                outMap["price_patch_island_rumours"] = PricePatchIslandRumours;
                outMap["unique_min_listing_count"] = UniqueMinListingCount;
                outMap["unique_low_confidence_mode"] = UniqueLowConfidenceMode;
                outMap["filter_auto_sync"] = FilterAutoSync;
                outMap["filter_palette"] = FilterPalette;
                outMap["extension_sites"] = ExtensionSites;
                outMap["proxy_mode"] = ProxyMode;
                outMap["custom_proxy"] = CustomProxy;
                outMap["theme"] = Theme;
                outMap["overlay_opacity"] = OverlayOpacity;
                outMap["overlay_scale"] = OverlayScale;
                outMap["overlay_idle_dispose_sec"] = OverlayIdleDisposeSec;
                outMap["overlay_enabled"] = OverlayEnabled;
                if (OverlayTradeOpts != null && OverlayTradeOpts.Count > 0) outMap["overlay_trade_opts"] = OverlayTradeOpts;
                else outMap.Remove("overlay_trade_opts");
                outMap["game_process_names"] = GameProcessNames;
                outMap["overlay_theme"] = OverlayTheme;
                outMap["overlay_position_mode"] = OverlayPositionMode;
                outMap["overlay_x"] = OverlayX;
                outMap["overlay_y"] = OverlayY;
                outMap["overlay_pos_saved"] = OverlayPosSaved;
                outMap["overlay_width"] = OverlayWidth;
                outMap["overlay_height"] = OverlayHeight;
                outMap["whisper_bar_x"] = WhisperBarX;
                outMap["whisper_bar_y"] = WhisperBarY;
                outMap["whisper_bar_width"] = WhisperBarWidth;
                outMap["whisper_bar_height"] = WhisperBarHeight;
                outMap["stash_cell_size"] = StashCellSize;
                outMap["stash_grid_left"] = StashGridLeft;
                outMap["stash_grid_top"] = StashGridTop;
                outMap["stash_grid_right"] = StashGridRight;
                outMap["stash_grid_bottom"] = StashGridBottom;
                outMap["whisper_sound_volume"] = WhisperSoundVolume;
                outMap["whisper_sound_muted"] = WhisperSoundMuted;
                outMap.Remove("filter_sound_volume_scale");
                outMap["price_unit_style"] = PriceUnitStyle;
                outMap["act_reward_progress"] = ActRewardProgress;
                outMap["dnd_command"] = DndCommand;
                outMap["remaining_command"] = RemainingCommand;
                outMap["kick_command"] = KickCommand;
                outMap["clipboard_sample_capture"] = ClipboardSampleCapture;
                outMap["auto_start"] = AutoStart;
                outMap["stash_wheel_enabled"] = StashWheelEnabled;
                outMap["thank_you_message"] = ThankYouMessage;
                outMap["hotkey_preset"] = HotkeyPreset;
                outMap["hotkeys"] = Hotkeys;
                outMap["last_known_league"] = LastKnownLeague;
                outMap["first_run_completed"] = FirstRunCompleted;

                JavaScriptSerializer ser = new JavaScriptSerializer();
                string json = ser.Serialize(outMap);
                string tmp = ConfigPath + ".tmp";
                File.WriteAllText(tmp, json, new UTF8Encoding(false));
                if (File.Exists(ConfigPath))
                {
                    File.Replace(tmp, ConfigPath, null);
                }
                else
                {
                    File.Move(tmp, ConfigPath);
                }
                _rawMap = outMap;
            }
            catch
            {
            }
        }

        public Dictionary<string, object> ToClientDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["game_dir"] = GameDir;
            d["filter_dir"] = FilterDir;
            d["font_variant"] = FontVariant;
            d["price_patch_currency"] = PricePatchCurrency;
            d["price_patch_uniques"] = PricePatchUniques;
            d["price_patch_tablets"] = PricePatchTablets;
            d["price_patch_island_rumours"] = PricePatchIslandRumours;
            d["unique_min_listing_count"] = UniqueMinListingCount;
            d["unique_low_confidence_mode"] = UniqueLowConfidenceMode;
            d["filter_auto_sync"] = FilterAutoSync;
            d["filter_palette"] = FilterPalette;
            d["extension_sites"] = ExtensionSites;
            d["crash_log"] = Path.Combine(DataDir, "logs", "crash.log");
            d["proxy_mode"] = ProxyMode;
            d["custom_proxy"] = CustomProxy;
            d["theme"] = Theme;
            d["resolved_theme"] = ResolveEffectiveTheme();
            d["overlay_opacity"] = OverlayOpacity;
            d["overlay_scale"] = OverlayScale;
            d["overlay_idle_dispose_sec"] = OverlayIdleDisposeSec;
            d["overlay_enabled"] = OverlayEnabled;
            d["game_process_names"] = GameProcessNames;
            d["overlay_theme"] = OverlayTheme;
            d["overlay_position_mode"] = OverlayPositionMode;
            d["overlay_x"] = OverlayX;
            d["overlay_y"] = OverlayY;
            d["overlay_pos_saved"] = OverlayPosSaved;
            d["overlay_width"] = OverlayWidth;
            d["overlay_height"] = OverlayHeight;
            d["whisper_bar_x"] = WhisperBarX;
            d["whisper_bar_y"] = WhisperBarY;
            d["whisper_bar_width"] = WhisperBarWidth;
            d["whisper_bar_height"] = WhisperBarHeight;
            d["stash_cell_size"] = StashCellSize;
            d["stash_grid_left"] = StashGridLeft;
            d["stash_grid_top"] = StashGridTop;
            d["stash_grid_right"] = StashGridRight;
            d["stash_grid_bottom"] = StashGridBottom;
            d["whisper_sound_volume"] = WhisperSoundVolume;
            d["whisper_sound_muted"] = WhisperSoundMuted;
            d["price_unit_style"] = PriceUnitStyle;
            d["act_reward_progress"] = ActRewardProgress;
            d["dnd_command"] = DndCommand;
            d["remaining_command"] = RemainingCommand;
            d["kick_command"] = KickCommand;
            d["clipboard_sample_capture"] = ClipboardSampleCapture;
            d["auto_start"] = AutoStart;
            d["stash_wheel_enabled"] = StashWheelEnabled;
            d["thank_you_message"] = ThankYouMessage;
            d["hotkey_preset"] = HotkeyPreset;
            d["hotkeys"] = Hotkeys;
            d["last_known_league"] = LastKnownLeague;
            d["first_run_completed"] = FirstRunCompleted;
            d["webview2_proxy_args"] = GetWebView2ProxyArguments();
            string proxyWarning;
            ProxyUtil.ResolveDotNetHttpProxy(ProxyMode, CustomProxy, out proxyWarning);
            d["proxy_warning"] = proxyWarning;
            d["data_dir"] = DataDir;
            d["cache_root"] = CacheRoot;
            d["config_path"] = ConfigPath;
            d["legacy_config_found"] = LegacyConfigFound;
            d["dpi_awareness"] = DpiHelper.Mode;
            d["hotkey_toggle_main_global"] = true;
            return d;
        }

        public string ResolveOverlayTheme()
        {
            if (string.Equals(OverlayTheme, "light", StringComparison.OrdinalIgnoreCase)) return "light";
            return "dark";
        }

        /// <summary>把窗口坐标夹紧到指定工作区内（多显示器/分辨率变化时防止跑出屏幕）。</summary>
        public static void ClampToWorkingArea(ref int x, ref int y, int w, int h, int waLeft, int waTop, int waRight, int waBottom)
        {
            int maxX = waRight - w;
            if (maxX < waLeft) maxX = waLeft;
            int maxY = waBottom - h;
            if (maxY < waTop) maxY = waTop;
            if (x < waLeft) x = waLeft;
            if (x > maxX) x = maxX;
            if (y < waTop) y = waTop;
            if (y > maxY) y = maxY;
        }

        public static int ClampInt(int v, int lo, int hi)
        {
            if (v < lo) return lo;
            if (v > hi) return hi;
            return v;
        }

        public static double ClampDouble(double v, double lo, double hi)
        {
            if (double.IsNaN(v)) return lo;
            if (v < lo) return lo;
            if (v > hi) return hi;
            return v;
        }

        public string ResolveEffectiveTheme()
        {
            if (string.Equals(Theme, "light", StringComparison.OrdinalIgnoreCase)) return "light";
            if (string.Equals(Theme, "dark", StringComparison.OrdinalIgnoreCase)) return "dark";
            return IsSystemLightTheme() ? "light" : "dark";
        }

        public static bool IsSystemLightTheme()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    if (key != null)
                    {
                        object v = key.GetValue("AppsUseLightTheme");
                        if (v is int) return ((int)v) != 0;
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        public string GetWebView2ProxyArguments()
        {
            string mode = (ProxyMode ?? "system").Trim().ToLowerInvariant();
            if (mode == "direct")
            {
                return "--no-proxy-server";
            }
            if (mode == "custom" && !string.IsNullOrEmpty(CustomProxy))
            {
                return "--proxy-server=\"" + CustomProxy.Trim().Replace("\"", "") + "\"";
            }
            return "";
        }

        public List<string> GetPythonCliProxyArgs()
        {
            List<string> args = new List<string>();
            string mode = (ProxyMode ?? "system").Trim().ToLowerInvariant();
            if (mode == "direct")
            {
                args.Add("--no-proxy");
            }
            else if (mode == "custom" && !string.IsNullOrEmpty(CustomProxy))
            {
                args.Add("--proxy");
                args.Add(CustomProxy.Trim());
            }
            return args;
        }

        public string GetWebView2UserDataFolder()
        {
            string dir = Path.Combine(DataDir, "webview2_profile");
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            return dir;
        }

        public void SetAutoStartRegistry(bool enable, string exePath)
        {
            if (IsSandbox) return;
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue("POE2AllInOneHelper", "\"" + exePath + "\" --minimized");
                    }
                    else
                    {
                        key.DeleteValue("POE2AllInOneHelper", false);
                    }
                }
            }
            catch
            {
            }
        }

        public static List<Dictionary<string, string>> DetectInstalledBrowsers()
        {
            List<Dictionary<string, string>> list = new List<Dictionary<string, string>>();
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pfx86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[][] defs = new string[][]
            {
                new string[] { "edge", "Microsoft Edge", "edge://extensions/",
                    Path.Combine(pfx86, @"Microsoft\Edge\Application\msedge.exe"),
                    Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe") },
                new string[] { "chrome", "Google Chrome", "chrome://extensions/",
                    Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                    Path.Combine(pfx86, @"Google\Chrome\Application\chrome.exe"),
                    Path.Combine(local, @"Google\Chrome\Application\chrome.exe") },
                new string[] { "brave", "Brave Browser", "brave://extensions/",
                    Path.Combine(pf, @"BraveSoftware\Brave-Browser\Application\brave.exe"),
                    Path.Combine(local, @"BraveSoftware\Brave-Browser\Application\brave.exe") },
            };

            for (int i = 0; i < defs.Length; i++)
            {
                string[] d = defs[i];
                string found = "";
                for (int j = 3; j < d.Length; j++)
                {
                    if (File.Exists(d[j]))
                    {
                        found = d[j];
                        break;
                    }
                }
                if (!string.IsNullOrEmpty(found))
                {
                    Dictionary<string, string> b = new Dictionary<string, string>();
                    b["id"] = d[0];
                    b["name"] = d[1];
                    b["extensions_url"] = d[2];
                    b["exe_path"] = found;
                    list.Add(b);
                }
            }
            return list;
        }

        private static string GetStr(Dictionary<string, object> m, string k, string def)
        {
            object v;
            if (m.TryGetValue(k, out v) && v != null) return v.ToString();
            return def;
        }

        private static bool GetBool(Dictionary<string, object> m, string k, bool def)
        {
            object v;
            if (m.TryGetValue(k, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                bool b;
                if (bool.TryParse(v.ToString(), out b)) return b;
            }
            return def;
        }

        private static int GetInt(Dictionary<string, object> m, string k, int def)
        {
            object v;
            if (m.TryGetValue(k, out v) && v != null)
            {
                int n;
                if (int.TryParse(v.ToString(), out n)) return n;
            }
            return def;
        }

        private static double GetDouble(Dictionary<string, object> m, string k, double def)
        {
            object v;
            if (m.TryGetValue(k, out v) && v != null)
            {
                double d;
                if (double.TryParse(v.ToString(), System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out d)) return d;
            }
            return def;
        }
    }
}
