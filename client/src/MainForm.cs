using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Poe2AllInOne
{
    internal sealed class MainForm : Form
    {
        private readonly AppSettings _settings;
        private readonly CliBridge _cli;
        private readonly Func<TrilingualDict> _getDict;
        private readonly Func<LocalMarketIndex> _getMarket;
        private readonly TradeApiClient _tradeClient;
        private readonly ScanLedger _ledger;
        private readonly HotkeyManager _hotkeys;
        private readonly OverlayForm _overlay;

        private WebView2 _webView;
        private bool _webReady;
        private bool _allowRealClose;
        private uint _webViewBrowserPid;
        private readonly List<Dictionary<string, object>> _priceHistory = new List<Dictionary<string, object>>();

        public event Action ProxySettingsChanged;

        public uint WebViewBrowserPid
        {
            get { return _webViewBrowserPid; }
        }

        public bool IsWebViewAlive
        {
            get { return _webView != null; }
        }

        public MainForm(
            AppSettings settings,
            CliBridge cli,
            Func<TrilingualDict> getDict,
            Func<LocalMarketIndex> getMarket,
            TradeApiClient tradeClient,
            ScanLedger ledger,
            HotkeyManager hotkeys,
            OverlayForm overlay)
        {
            _settings = settings;
            _cli = cli;
            _getDict = getDict;
            _getMarket = getMarket;
            _tradeClient = tradeClient;
            _ledger = ledger;
            _hotkeys = hotkeys;
            _overlay = overlay;

            this.Text = "POE2 全能助手 v2";
            this.Size = new Size(1220, 790);
            this.MinimumSize = new Size(980, 660);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.BackColor = _settings.ResolveEffectiveTheme() == "dark" ? Color.FromArgb(18, 22, 30) : Color.FromArgb(245, 247, 251);
        }

        public void AllowExit()
        {
            _allowRealClose = true;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyTitleBarTheme();
        }

        private void ApplyTitleBarTheme()
        {
            try
            {
                int dark = _settings.ResolveEffectiveTheme() == "dark" ? 1 : 0;
                NativeMethods.DwmSetWindowAttribute(this.Handle, NativeMethods.DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
            }
            catch { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_allowRealClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                HideToTrayAndDisposeWebView();
                return;
            }
            DisposeWebViewNow();
            base.OnFormClosing(e);
        }

        public async Task ShowAndEnsureWebViewAsync()
        {
            ApplyTitleBarTheme();
            if (!this.Visible) this.Show();
            if (this.WindowState == FormWindowState.Minimized) this.WindowState = FormWindowState.Normal;
            this.Activate();
            NativeMethods.SetForegroundWindow(this.Handle);
            await EnsureWebViewAsync();
        }

        public void HideToTrayAndDisposeWebView()
        {
            this.Hide();
            DisposeWebViewNow();
            NativeMethods.TrimWorkingSet();
        }

        public async Task HotRebuildWebViewAsync()
        {
            bool wasVisible = this.Visible;
            DisposeWebViewNow();
            if (wasVisible)
            {
                await EnsureWebViewAsync();
            }
        }

        public void DisposeWebViewNow()
        {
            _webReady = false;
            if (_webView != null)
            {
                try
                {
                    this.Controls.Remove(_webView);
                    _webView.Dispose();
                }
                catch { }
                _webView = null;
            }
        }

        public async Task EnsureWebViewAsync()
        {
            if (_webView != null && _webReady) return;
            DisposeWebViewNow();

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            this.Controls.Add(_webView);

            CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
            string pArgs = _settings.GetWebView2ProxyArguments();
            if (!string.IsNullOrEmpty(pArgs)) opts.AdditionalBrowserArguments = pArgs;

            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _settings.GetWebView2UserDataFolder(), opts);
            await _webView.EnsureCoreWebView2Async(env);
            _webViewBrowserPid = _webView.CoreWebView2.BrowserProcessId;

            string webDir = Path.Combine(_settings.RepoRoot, "client", "web");
            string sfxDir = Path.Combine(_settings.RepoRoot, "assets", "filter", "AA音效");
            _webView.CoreWebView2.SetVirtualHostNameToFolderMapping("app.poe2helper.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
            if (Directory.Exists(sfxDir))
            {
                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping("sfx.poe2helper.local", sfxDir, CoreWebView2HostResourceAccessKind.Allow);
            }
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
            _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;

            TaskCompletionSource<bool> tcs = new TaskCompletionSource<bool>();
            _webView.CoreWebView2.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
            {
                _webReady = args.IsSuccess;
                tcs.TrySetResult(args.IsSuccess);
            };
            _webView.CoreWebView2.Navigate("https://app.poe2helper.local/index.html");
            await Task.WhenAny(tcs.Task, Task.Delay(8000));
        }

        public void PostToUi(Dictionary<string, object> payload)
        {
            if (!_webReady || _webView == null || _webView.CoreWebView2 == null) return;
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 32 * 1024 * 1024;
                string json = ser.Serialize(payload);
                if (this.InvokeRequired)
                {
                    this.BeginInvoke(new Action(delegate()
                    {
                        if (_webReady && _webView != null && _webView.CoreWebView2 != null)
                        {
                            _webView.CoreWebView2.PostWebMessageAsJson(json);
                        }
                    }));
                }
                else
                {
                    _webView.CoreWebView2.PostWebMessageAsJson(json);
                }
            }
            catch { }
        }

        public void RecordPriceHistory(ParsedItem item, Dictionary<string, object> tradeResult)
        {
            Dictionary<string, object> entry = new Dictionary<string, object>();
            entry["time"] = DateTime.Now.ToString("HH:mm:ss");
            entry["item"] = item.ToDto();
            entry["trade"] = tradeResult;
            _priceHistory.Insert(0, entry);
            if (_priceHistory.Count > 50) _priceHistory.RemoveAt(_priceHistory.Count - 1);

            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "price_history_update";
            msg["history"] = _priceHistory;
            PostToUi(msg);
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> req = ser.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (req == null) return;
                string cmd = req.ContainsKey("cmd") && req["cmd"] != null ? req["cmd"].ToString() : "";
                string reqId = req.ContainsKey("req_id") && req["req_id"] != null ? req["req_id"].ToString() : "";
                await HandleCommandAsync(cmd, reqId, req);
            }
            catch (Exception ex)
            {
                Dictionary<string, object> err = new Dictionary<string, object>();
                err["type"] = "toast";
                err["level"] = "error";
                err["msg"] = "桥接处理异常：" + ex.Message;
                PostToUi(err);
            }
        }

        private async Task HandleCommandAsync(string cmd, string reqId, Dictionary<string, object> req)
        {
            if (cmd == "init")
            {
                Dictionary<string, object> data = new Dictionary<string, object>();
                data["settings"] = _settings.ToClientDto();
                data["ocr"] = OcrHelper.ProbeStatusDto();
                data["browsers"] = AppSettings.DetectInstalledBrowsers();
                data["extension_dir"] = Path.Combine(_settings.RepoRoot, "extension", "dist");
                data["extension_exists"] = File.Exists(Path.Combine(_settings.RepoRoot, "extension", "dist", "manifest.json"));
                data["hotkey_conflicts"] = _hotkeys.CurrentConflicts;
                data["window_mode"] = NativeMethods.DetectPoe2WindowMode();
                data["price_history"] = _priceHistory;
                data["ledger"] = _ledger.ToSummaryDto(_getMarket().DivineExalted);
                SendReply(reqId, true, data);
                return;
            }

            if (cmd == "run_cli")
            {
                List<string> cliArgs = new List<string>();
                System.Collections.ArrayList arr = req.ContainsKey("args") ? req["args"] as System.Collections.ArrayList : null;
                if (arr != null)
                {
                    for (int i = 0; i < arr.Count; i++)
                    {
                        if (arr[i] != null) cliArgs.Add(arr[i].ToString());
                    }
                }
                CliRunResult r = await _cli.RunAsync(cliArgs, delegate(string ndjsonLine)
                {
                    Dictionary<string, object> ev = new Dictionary<string, object>();
                    ev["type"] = "cli_event";
                    ev["req_id"] = reqId;
                    ev["raw"] = ndjsonLine;
                    PostToUi(ev);
                }, true);

                Dictionary<string, object> reply = new Dictionary<string, object>();
                reply["exit_code"] = r.ExitCode;
                reply["last_event"] = r.LastEventJson ?? "";
                reply["stderr"] = r.StderrText ?? "";
                SendReply(reqId, r.ExitCode == 0, reply);
                return;
            }

            if (cmd == "save_settings")
            {
                Dictionary<string, object> patch = req.ContainsKey("patch") ? req["patch"] as Dictionary<string, object> : null;
                bool proxyChanged = false;
                bool hotkeysChanged = false;
                if (patch != null)
                {
                    string oldMode = _settings.ProxyMode;
                    string oldCustom = _settings.CustomProxy;
                    ApplySettingsPatch(patch, out hotkeysChanged);
                    _settings.Save();
                    if (oldMode != _settings.ProxyMode || oldCustom != _settings.CustomProxy) proxyChanged = true;
                }
                ApplyTitleBarTheme();
                Dictionary<string, string> conflicts = _hotkeys.CurrentConflicts;
                if (hotkeysChanged)
                {
                    conflicts = _hotkeys.ProbeConflicts(_settings.Hotkeys);
                    _hotkeys.ReloadHotkeys();
                }
                Dictionary<string, object> outData = new Dictionary<string, object>();
                outData["settings"] = _settings.ToClientDto();
                outData["hotkey_conflicts"] = conflicts;
                outData["proxy_rebuilt"] = proxyChanged;
                SendReply(reqId, true, outData);
                if (proxyChanged)
                {
                    if (ProxySettingsChanged != null) ProxySettingsChanged();
                    await HotRebuildWebViewAsync();
                }
                return;
            }

            if (cmd == "apply_hotkey_preset")
            {
                string preset = req.ContainsKey("preset") && req["preset"] != null ? req["preset"].ToString() : "poe_overlay";
                _settings.HotkeyPreset = preset;
                _settings.Hotkeys = AppSettings.BuildDefaultHotkeys(preset);
                _settings.Save();
                Dictionary<string, string> conflicts = _hotkeys.ProbeConflicts(_settings.Hotkeys);
                _hotkeys.ReloadHotkeys();
                Dictionary<string, object> outData = new Dictionary<string, object>();
                outData["settings"] = _settings.ToClientDto();
                outData["hotkey_conflicts"] = conflicts;
                SendReply(reqId, true, outData);
                return;
            }

            if (cmd == "list_sfx")
            {
                SendReply(reqId, true, BuildSfxManifestDto());
                return;
            }

            if (cmd == "replace_sfx_file")
            {
                string fname = req.ContainsKey("filename") && req["filename"] != null ? req["filename"].ToString() : "";
                string b64 = req.ContainsKey("base64_mp3") && req["base64_mp3"] != null ? req["base64_mp3"].ToString() : "";
                if (string.IsNullOrEmpty(fname) || fname.Contains("..") || fname.Contains("/") || fname.Contains("\\") || !fname.EndsWith(".mp3", StringComparison.OrdinalIgnoreCase))
                {
                    SendReply(reqId, false, MakeError("非法音频文件名"));
                    return;
                }
                if (string.IsNullOrEmpty(b64))
                {
                    SendReply(reqId, false, MakeError("音频内容为空"));
                    return;
                }
                byte[] mp3Bytes = Convert.FromBase64String(b64);
                string targetFilterDir = ResolveActiveFilterDir();
                string sfxDir = Path.Combine(targetFilterDir, "AA音效");
                Directory.CreateDirectory(sfxDir);
                string dst = Path.Combine(sfxDir, fname);
                File.WriteAllBytes(dst, mp3Bytes);
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["filename"] = fname;
                r["target_path"] = dst;
                r["size"] = mp3Bytes.Length;
                SendReply(reqId, true, r);
                return;
            }

            if (cmd == "parse_and_price")
            {
                string clip = req.ContainsKey("clipboard_text") && req["clipboard_text"] != null ? req["clipboard_text"].ToString() : "";
                List<Dictionary<string, object>> overrides = null;
                System.Collections.ArrayList ovArr = req.ContainsKey("mod_overrides") ? req["mod_overrides"] as System.Collections.ArrayList : null;
                if (ovArr != null)
                {
                    overrides = new List<Dictionary<string, object>>();
                    for (int i = 0; i < ovArr.Count; i++)
                    {
                        Dictionary<string, object> m = ovArr[i] as Dictionary<string, object>;
                        if (m != null) overrides.Add(m);
                    }
                }
                TrilingualDict dict = _getDict();
                ParsedItem item = ItemParser.Parse(clip, dict);
                if (!item.Valid)
                {
                    SendReply(reqId, false, MakeError("剪贴板文本不是有效的 POE2 物品描述"));
                    return;
                }
                LocalMarketIndex market = _getMarket();
                string league = !string.IsNullOrEmpty(_settings.LastKnownLeague) ? _settings.LastKnownLeague : market.League;
                Dictionary<string, object> tradeRes = await _tradeClient.SearchAndFetchAsync(league, item, overrides, market);
                RecordPriceHistory(item, tradeRes);
                Dictionary<string, object> outData = new Dictionary<string, object>();
                outData["item"] = item.ToDto();
                outData["trade"] = tradeRes;
                SendReply(reqId, true, outData);
                return;
            }

            if (cmd == "ledger_add")
            {
                string clip = req.ContainsKey("clipboard_text") && req["clipboard_text"] != null ? req["clipboard_text"].ToString() : "";
                ParsedItem item = ItemParser.Parse(clip, _getDict());
                if (!item.Valid)
                {
                    SendReply(reqId, false, MakeError("无效物品文本"));
                    return;
                }
                LocalMarketIndex mkt = _getMarket();
                string lp; string ls;
                mkt.TryLookupLocalPrice(item, out lp, out ls);
                _ledger.AddItem(item, lp, mkt.DivineExalted, mkt.ChaosExalted);
                SendReply(reqId, true, _ledger.ToSummaryDto(mkt.DivineExalted));
                return;
            }

            if (cmd == "ledger_clear")
            {
                _ledger.Clear();
                SendReply(reqId, true, _ledger.ToSummaryDto(_getMarket().DivineExalted));
                return;
            }

            if (cmd == "ledger_export_csv")
            {
                string csv = _ledger.ExportCsv();
                string outFile = Path.Combine(_settings.CacheRoot, "ledger_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".csv");
                Directory.CreateDirectory(_settings.CacheRoot);
                File.WriteAllText(outFile, csv, new UTF8Encoding(true));
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["path"] = outFile;
                d["csv"] = csv;
                SendReply(reqId, true, d);
                return;
            }

            if (cmd == "open_browser_extensions")
            {
                string exe = req.ContainsKey("exe_path") && req["exe_path"] != null ? req["exe_path"].ToString() : "";
                string url = req.ContainsKey("url") && req["url"] != null ? req["url"].ToString() : "chrome://extensions/";
                string extDir = Path.Combine(_settings.RepoRoot, "extension", "dist");
                try { Clipboard.SetText(extDir); } catch { }
                try
                {
                    if (!string.IsNullOrEmpty(exe) && File.Exists(exe))
                    {
                        Process.Start(exe, url);
                    }
                    else
                    {
                        Process.Start(url);
                    }
                    Dictionary<string, object> d = new Dictionary<string, object>();
                    d["copied_path"] = extDir;
                    SendReply(reqId, true, d);
                }
                catch (Exception ex)
                {
                    SendReply(reqId, false, MakeError("无法打开浏览器：" + ex.Message));
                }
                return;
            }

            if (cmd == "open_official_login")
            {
                OpenOfficialLoginWindow();
                SendReply(reqId, true, new Dictionary<string, object>());
                return;
            }

            if (cmd == "open_url")
            {
                string url = req.ContainsKey("url") && req["url"] != null ? req["url"].ToString() : "";
                if (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    try { Process.Start(url); } catch { }
                }
                SendReply(reqId, true, new Dictionary<string, object>());
                return;
            }

            if (cmd == "copy_text")
            {
                string txt = req.ContainsKey("text") && req["text"] != null ? req["text"].ToString() : "";
                try { Clipboard.SetText(txt); } catch { }
                SendReply(reqId, true, new Dictionary<string, object>());
                return;
            }

            if (cmd == "export_diagnostics")
            {
                string zipPath = await ExportDiagnosticsZipAsync();
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["path"] = zipPath;
                SendReply(reqId, true, d);
                return;
            }

            if (cmd == "show_cheat_sheet")
            {
                TrilingualDict dict = _getDict();
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["mappins_rewards"] = dict.MappinsRewards;
                payload["world_areas"] = dict.WorldAreas;
                await _overlay.ShowOverlayPayloadAsync("cheat_sheet", payload, null);
                SendReply(reqId, true, new Dictionary<string, object>());
                return;
            }

            SendReply(reqId, false, MakeError("未知命令：" + cmd));
        }

        private void ApplySettingsPatch(Dictionary<string, object> p, out bool hotkeysChanged)
        {
            hotkeysChanged = false;
            if (p.ContainsKey("font_variant") && p["font_variant"] != null) _settings.FontVariant = p["font_variant"].ToString();
            if (p.ContainsKey("price_patch_currency")) _settings.PricePatchCurrency = Convert.ToBoolean(p["price_patch_currency"]);
            if (p.ContainsKey("price_patch_uniques")) _settings.PricePatchUniques = Convert.ToBoolean(p["price_patch_uniques"]);
            if (p.ContainsKey("price_patch_tablets")) _settings.PricePatchTablets = Convert.ToBoolean(p["price_patch_tablets"]);
            if (p.ContainsKey("price_patch_island_rumours")) _settings.PricePatchIslandRumours = Convert.ToBoolean(p["price_patch_island_rumours"]);
            if (p.ContainsKey("unique_min_listing_count")) _settings.UniqueMinListingCount = Convert.ToInt32(p["unique_min_listing_count"]);
            if (p.ContainsKey("unique_low_confidence_mode") && p["unique_low_confidence_mode"] != null) _settings.UniqueLowConfidenceMode = p["unique_low_confidence_mode"].ToString();
            if (p.ContainsKey("filter_auto_sync")) _settings.FilterAutoSync = Convert.ToBoolean(p["filter_auto_sync"]);
            if (p.ContainsKey("proxy_mode") && p["proxy_mode"] != null) _settings.ProxyMode = p["proxy_mode"].ToString();
            if (p.ContainsKey("custom_proxy") && p["custom_proxy"] != null) _settings.CustomProxy = p["custom_proxy"].ToString().Trim();
            if (p.ContainsKey("theme") && p["theme"] != null) _settings.Theme = p["theme"].ToString();
            if (p.ContainsKey("overlay_opacity")) _settings.OverlayOpacity = Convert.ToDouble(p["overlay_opacity"]);
            if (p.ContainsKey("overlay_scale")) _settings.OverlayScale = Convert.ToDouble(p["overlay_scale"]);
            if (p.ContainsKey("clipboard_sample_capture")) _settings.ClipboardSampleCapture = Convert.ToBoolean(p["clipboard_sample_capture"]);
            if (p.ContainsKey("stash_wheel_enabled")) { _settings.StashWheelEnabled = Convert.ToBoolean(p["stash_wheel_enabled"]); hotkeysChanged = true; }
            if (p.ContainsKey("thank_you_message") && p["thank_you_message"] != null) _settings.ThankYouMessage = p["thank_you_message"].ToString();
            if (p.ContainsKey("first_run_completed")) _settings.FirstRunCompleted = Convert.ToBoolean(p["first_run_completed"]);
            if (p.ContainsKey("auto_start"))
            {
                _settings.AutoStart = Convert.ToBoolean(p["auto_start"]);
                _settings.SetAutoStartRegistry(_settings.AutoStart, Application.ExecutablePath);
            }
            if (p.ContainsKey("hotkeys") && p["hotkeys"] is Dictionary<string, object>)
            {
                Dictionary<string, object> hm = (Dictionary<string, object>)p["hotkeys"];
                foreach (KeyValuePair<string, object> kv in hm)
                {
                    _settings.Hotkeys[kv.Key] = kv.Value != null ? kv.Value.ToString().Trim() : "";
                }
                hotkeysChanged = true;
            }
        }

        private string ResolveActiveFilterDir()
        {
            if (_settings.IsSandbox) return Path.Combine(_settings.CacheRoot, "filters");
            if (!string.IsNullOrEmpty(_settings.FilterDir)) return _settings.FilterDir;
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "My Games", "Path of Exile 2");
        }

        private Dictionary<string, object> BuildSfxManifestDto()
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
            string mPath = Path.Combine(_settings.RepoRoot, "assets", "filter", "sound_manifest.json");
            string targetSfxDir = Path.Combine(ResolveActiveFilterDir(), "AA音效");
            if (File.Exists(mPath))
            {
                JavaScriptSerializer ser = new JavaScriptSerializer();
                ser.MaxJsonLength = 16 * 1024 * 1024;
                Dictionary<string, object> root = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(mPath, Encoding.UTF8));
                Dictionary<string, object> entries = root != null && root.ContainsKey("entries") ? root["entries"] as Dictionary<string, object> : null;
                HashSet<string> retired = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                System.Collections.ArrayList retArr = root != null && root.ContainsKey("retired_official_sha256s") ? root["retired_official_sha256s"] as System.Collections.ArrayList : null;
                if (retArr != null)
                {
                    for (int i = 0; i < retArr.Count; i++) if (retArr[i] != null) retired.Add(retArr[i].ToString());
                }
                if (entries != null)
                {
                    foreach (KeyValuePair<string, object> kv in entries)
                    {
                        Dictionary<string, object> m = kv.Value as Dictionary<string, object>;
                        if (m == null) continue;
                        string offSha = m.ContainsKey("sha256") && m["sha256"] != null ? m["sha256"].ToString() : "";
                        bool isCustom = false;
                        string dstFile = Path.Combine(targetSfxDir, kv.Key);
                        if (File.Exists(dstFile) && !string.IsNullOrEmpty(offSha))
                        {
                            string curSha = Sha256File(dstFile);
                            if (!string.Equals(curSha, offSha, StringComparison.OrdinalIgnoreCase) && !retired.Contains(curSha))
                            {
                                isCustom = true;
                            }
                        }
                        Dictionary<string, object> row = new Dictionary<string, object>();
                        row["filename"] = kv.Key;
                        row["source_pack"] = m.ContainsKey("source_pack") ? m["source_pack"] : "";
                        row["calibrated_vol"] = m.ContainsKey("calibrated_vol") ? m["calibrated_vol"] : 100;
                        row["duration_sec"] = m.ContainsKey("duration_sec") ? m["duration_sec"] : 0;
                        row["is_custom"] = isCustom;
                        row["preview_url"] = "https://sfx.poe2helper.local/" + Uri.EscapeDataString(kv.Key);
                        items.Add(row);
                    }
                }
            }
            res["count"] = items.Count;
            res["items"] = items;
            return res;
        }

        private void OpenOfficialLoginWindow()
        {
            Form loginForm = new Form();
            loginForm.Text = "官方市集网页登录（Cookie 仅存本机 WebView2 Profile，绝不触碰密码）";
            loginForm.Size = new Size(1060, 760);
            loginForm.StartPosition = FormStartPosition.CenterParent;
            WebView2 wv = new WebView2();
            wv.Dock = DockStyle.Fill;
            loginForm.Controls.Add(wv);
            loginForm.Shown += async delegate(object s, EventArgs ev)
            {
                try
                {
                    CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions();
                    string pArgs = _settings.GetWebView2ProxyArguments();
                    if (!string.IsNullOrEmpty(pArgs)) opts.AdditionalBrowserArguments = pArgs;
                    CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, _settings.GetWebView2UserDataFolder(), opts);
                    await wv.EnsureCoreWebView2Async(env);
                    wv.CoreWebView2.Navigate("https://www.pathofexile.com/trade2/search/poe2");
                }
                catch { }
            };
            loginForm.FormClosed += delegate(object s, FormClosedEventArgs ev) { try { wv.Dispose(); } catch { } };
            loginForm.Show(this);
        }

        private async Task<string> ExportDiagnosticsZipAsync()
        {
            string outDir = Path.Combine(_settings.CacheRoot, "diagnostics");
            Directory.CreateDirectory(outDir);
            string zipPath = Path.Combine(outDir, "poe2_helper_diag_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".zip");
            CliRunResult sc = await _cli.RunAsync(new List<string> { "--self-check" }, null, true);

            using (FileStream fs = new FileStream(zipPath, FileMode.Create))
            using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Create))
            {
                WriteZipText(zip, "self_check_ndjson.txt", string.Join("\n", sc.NdjsonLines.ToArray()));
                // Desensitized config (strip custom proxy auth if present)
                Dictionary<string, object> safeCfg = _settings.ToClientDto();
                string cp = _settings.CustomProxy ?? "";
                if (cp.Contains("@")) safeCfg["custom_proxy"] = "[REDACTED_AUTH_PROXY]";
                JavaScriptSerializer ser = new JavaScriptSerializer();
                WriteZipText(zip, "config_redacted.json", ser.Serialize(safeCfg));
                WriteZipText(zip, "ocr_status.json", ser.Serialize(OcrHelper.ProbeStatusDto()));
                WriteZipText(zip, "runtime_info.txt",
                    "OS=" + Environment.OSVersion + "\n" +
                    "WorkingSetMB=" + (Process.GetCurrentProcess().WorkingSet64 / (1024.0 * 1024.0)).ToString("F2") + "\n" +
                    "WindowMode=" + NativeMethods.DetectPoe2WindowMode());
            }
            return zipPath;
        }

        private static void WriteZipText(ZipArchive zip, string name, string text)
        {
            ZipArchiveEntry e = zip.CreateEntry(name);
            using (StreamWriter sw = new StreamWriter(e.Open(), new UTF8Encoding(false)))
            {
                sw.Write(text ?? "");
            }
        }

        private static string Sha256File(string path)
        {
            using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create())
            using (FileStream fs = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private void SendReply(string reqId, bool ok, object data)
        {
            Dictionary<string, object> msg = new Dictionary<string, object>();
            msg["type"] = "reply";
            msg["req_id"] = reqId;
            msg["ok"] = ok;
            msg["data"] = data;
            PostToUi(msg);
        }

        private static Dictionary<string, object> MakeError(string msg)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["error"] = msg;
            return d;
        }
    }
}
