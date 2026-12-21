using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

namespace Poe2AllInOne
{
    internal sealed class CliRunResult
    {
        public int ExitCode;
        public List<string> NdjsonLines;
        public string LastEventJson;
        public string StderrText;
        public string FullCommandLine;
    }

    internal sealed class CliBridge : IDisposable
    {
        private readonly AppSettings _settings;
        private readonly ChildProcessJob _job;

        public CliBridge(AppSettings settings)
        {
            _settings = settings;
            _job = new ChildProcessJob();
        }

        public string PythonExePath
        {
            get { return Path.Combine(_settings.RepoRoot, "runtime", "python", "poe_python.exe"); }
        }

        public string CliScriptPath
        {
            get { return Path.Combine(_settings.RepoRoot, "core", "cli.py"); }
        }

        public Task<CliRunResult> RunAsync(
            List<string> subCommandArgs,
            Action<string> onNdjsonLine,
            bool includeSandboxAndProxy)
        {
            return Task.Run(delegate()
            {
                return RunSync(subCommandArgs, onNdjsonLine, includeSandboxAndProxy);
            });
        }

        public List<string> BuildCliArgs(List<string> subCommandArgs, bool includeSandboxAndProxy)
        {
            List<string> args = new List<string>();
            // -B prevents Python from writing __pycache__/*.pyc into the read-only install directory
            args.Add("-B");
            args.Add(CliScriptPath);
            if (subCommandArgs != null)
            {
                for (int i = 0; i < subCommandArgs.Count; i++)
                {
                    args.Add(subCommandArgs[i]);
                }
            }
            if (includeSandboxAndProxy)
            {
                if (_settings.IsSandbox)
                {
                    if (!string.IsNullOrEmpty(_settings.DataDir) && !HasArg(args, "--data-dir"))
                    {
                        args.Add("--data-dir");
                        args.Add(_settings.DataDir);
                    }
                    if (!HasArg(args, "--cache-root"))
                    {
                        args.Add("--cache-root");
                        args.Add(_settings.CacheRoot);
                    }
                    if (!string.IsNullOrEmpty(_settings.BackupsDir) && !HasArg(args, "--backup-root"))
                    {
                        args.Add("--backup-root");
                        args.Add(_settings.BackupsDir);
                    }
                    if (!HasArg(args, "--config-path"))
                    {
                        args.Add("--config-path");
                        args.Add(_settings.ConfigPath);
                    }
                    if (!HasArg(args, "--filter-dir"))
                    {
                        args.Add("--filter-dir");
                        args.Add(Path.Combine(_settings.CacheRoot, "filters"));
                    }
                    // v3.2.3 沙箱门禁：显式关闭系统字体写入与词典真实输出（不再依赖路径参数隐式推断）
                    if (!HasArg(args, "--no-system-font"))
                    {
                        args.Add("--no-system-font");
                    }
                    if (!HasArg(args, "--sandbox-output"))
                    {
                        args.Add("--sandbox-output");
                    }
                }
                else
                {
                    // 非沙箱分支：仅在数据目录/配置路径与默认安装布局不同时才追加，避免误导 CLI 沙箱判定
                    string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    string defaultDataDir = Path.GetFullPath(Path.Combine(localApp, "POE2-ToolBox"));
                    string defaultConfigPath = Path.Combine(defaultDataDir, "config.json");
                    if (!string.IsNullOrEmpty(_settings.DataDir) && !IsSamePath(_settings.DataDir, defaultDataDir) && !HasArg(args, "--data-dir"))
                    {
                        args.Add("--data-dir");
                        args.Add(_settings.DataDir);
                    }
                    if (!string.IsNullOrEmpty(_settings.ConfigPath) && !IsSamePath(_settings.ConfigPath, defaultConfigPath) && !HasArg(args, "--config-path"))
                    {
                        args.Add("--config-path");
                        args.Add(_settings.ConfigPath);
                    }
                }
                if (!HasArg(args, "--proxy") && !HasArg(args, "--no-proxy"))
                {
                    List<string> pArgs = _settings.GetPythonCliProxyArgs();
                    for (int i = 0; i < pArgs.Count; i++)
                    {
                        args.Add(pArgs[i]);
                    }
                }
            }
            if (!HasArg(args, "--json"))
            {
                args.Add("--json");
            }
            return args;
        }

        // Windows 环境变量名大小写不敏感，但 .NET Framework 的 EnvironmentVariables 字典区分大小写；
        // 当宿主环境同时存在 HTTP_PROXY / http_proxy 等混合大小写变量时，直接索引赋值会抛 ArgumentException。
        private static void RemoveEnvCaseInsensitive(ProcessStartInfo psi, string key)
        {
            List<string> keys = new List<string>();
            foreach (string existing in psi.EnvironmentVariables.Keys)
            {
                if (string.Equals(existing, key, StringComparison.OrdinalIgnoreCase)) keys.Add(existing);
            }
            for (int i = 0; i < keys.Count; i++) psi.EnvironmentVariables.Remove(keys[i]);
        }

        private static void SetEnvCaseInsensitive(ProcessStartInfo psi, string key, string value)
        {
            RemoveEnvCaseInsensitive(psi, key);
            psi.EnvironmentVariables[key] = value;
        }

        public CliRunResult RunSync(
            List<string> subCommandArgs,
            Action<string> onNdjsonLine,
            bool includeSandboxAndProxy)
        {
            List<string> args = BuildCliArgs(subCommandArgs, includeSandboxAndProxy);

            string argLine = JoinArgs(args);
            CliRunResult result = new CliRunResult();
            result.NdjsonLines = new List<string>();
            result.FullCommandLine = "\"" + PythonExePath + "\" " + argLine;

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = PythonExePath;
            psi.Arguments = argLine;
            psi.WorkingDirectory = _settings.RepoRoot;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["PYTHONUTF8"] = "1";
            psi.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";
            psi.EnvironmentVariables["PYTHONDONTWRITEBYTECODE"] = "1";

            string mode = (_settings.ProxyMode ?? "system").Trim().ToLowerInvariant();
            if (mode == "direct")
            {
                SetEnvCaseInsensitive(psi, "POE2_FORCE_DIRECT", "1");
                RemoveEnvCaseInsensitive(psi, "HTTP_PROXY");
                RemoveEnvCaseInsensitive(psi, "HTTPS_PROXY");
                RemoveEnvCaseInsensitive(psi, "POE2_EXPLICIT_PROXY");
            }
            else if (mode == "custom" && !string.IsNullOrEmpty(_settings.CustomProxy))
            {
                SetEnvCaseInsensitive(psi, "HTTP_PROXY", _settings.CustomProxy.Trim());
                SetEnvCaseInsensitive(psi, "HTTPS_PROXY", _settings.CustomProxy.Trim());
                SetEnvCaseInsensitive(psi, "POE2_EXPLICIT_PROXY", "1");
                RemoveEnvCaseInsensitive(psi, "POE2_FORCE_DIRECT");
            }

            StringBuilder stderrSb = new StringBuilder();
            using (Process proc = new Process())
            {
                proc.StartInfo = psi;
                proc.Start();
                _job.AddProcess(proc);

                Task stderrTask = Task.Run(delegate()
                {
                    string s = proc.StandardError.ReadToEnd();
                    if (!string.IsNullOrEmpty(s)) stderrSb.Append(s);
                });

                string line;
                while ((line = proc.StandardOutput.ReadLine()) != null)
                {
                    string trimmed = line.Trim();
                    if (trimmed.Length == 0) continue;
                    result.NdjsonLines.Add(trimmed);
                    result.LastEventJson = trimmed;
                    if (onNdjsonLine != null)
                    {
                        try { onNdjsonLine(trimmed); } catch { }
                    }
                }

                proc.WaitForExit();
                stderrTask.Wait(3000);
                result.ExitCode = proc.ExitCode;
                result.StderrText = stderrSb.ToString();
            }
            return result;
        }

        private static bool IsSamePath(string a, string b)
        {
            if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return false;
            try
            {
                string fa = Path.GetFullPath(a).TrimEnd('\\', '/');
                string fb = Path.GetFullPath(b).TrimEnd('\\', '/');
                return string.Equals(fa, fb, StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
            }
        }

        private static bool HasArg(List<string> args, string flag)
        {
            for (int i = 0; i < args.Count; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string JoinArgs(List<string> args)
        {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < args.Count; i++)
            {
                if (i > 0) sb.Append(' ');
                sb.Append(QuoteArg(args[i]));
            }
            return sb.ToString();
        }

        private static string QuoteArg(string a)
        {
            if (a == null) return "\"\"";
            if (a.Length > 0 && a.IndexOf(' ') < 0 && a.IndexOf('"') < 0 && a.IndexOf('\t') < 0)
            {
                return a;
            }
            StringBuilder sb = new StringBuilder();
            sb.Append('"');
            int bs = 0;
            for (int i = 0; i < a.Length; i++)
            {
                char ch = a[i];
                if (ch == '\\')
                {
                    bs++;
                }
                else if (ch == '"')
                {
                    sb.Append('\\', bs * 2 + 1);
                    sb.Append('"');
                    bs = 0;
                }
                else
                {
                    if (bs > 0) { sb.Append('\\', bs); bs = 0; }
                    sb.Append(ch);
                }
            }
            if (bs > 0) sb.Append('\\', bs * 2);
            sb.Append('"');
            return sb.ToString();
        }

        public void Dispose()
        {
            if (_job != null) _job.Dispose();
        }
    }
}
