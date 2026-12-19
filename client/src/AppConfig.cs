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
        public string FilterPalette;      // "vivid" (default) | "velvet"
        public string ExtensionSites;     // csv: "trade2,poe_ninja,pobbin,poe2scout"

        public string ProxyMode;     // "system" | "custom" | "direct"
        public string CustomProxy;   // e.g. "http://127.0.0.1:7890" or "socks5://127.0.0.1:10808"
        public string Theme;         // "system" | "light" | "dark"
        public double OverlayOpacity;
        public double OverlayScale;
        public int OverlayIdleDisposeSec;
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
            FilterPalette = "vivid";
            ExtensionSites = "trade2,poe_ninja,pobbin,poe2scout";
            ProxyMode = "system";
            CustomProxy = "";
            Theme = "system";
            OverlayOpacity = 0.94;
            OverlayScale = 1.0;
            OverlayIdleDisposeSec = 30;
            ClipboardSampleCapture = false;
            AutoStart = false;
            StashWheelEnabled = false;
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
                ExtensionSites = GetStr(map, "extension_sites", ExtensionSites);
                ProxyMode = GetStr(map, "proxy_mode", ProxyMode);
                CustomProxy = GetStr(map, "custom_proxy", CustomProxy);
                Theme = GetStr(map, "theme", Theme);
                OverlayOpacity = GetDouble(map, "overlay_opacity", OverlayOpacity);
                OverlayScale = GetDouble(map, "overlay_scale", OverlayScale);
                OverlayIdleDisposeSec = GetInt(map, "overlay_idle_dispose_sec", OverlayIdleDisposeSec);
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
