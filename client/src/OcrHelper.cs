using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Text;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace Poe2AllInOne
{
    internal sealed class OcrStatusInfo
    {
        public List<string> AvailableLanguages;
        public bool HasZhHans;
        public bool HasEn;
        public bool HasZhHant;
        public bool Usable;
        public string InstallHintEn;
        public string InstallHintZhHant;
        public string Error;
    }

    internal static class OcrHelper
    {
        public const string HintEnCmd = "Add-WindowsCapability -Online -Name Language.OCR~~~en-US~0.0.1.0";
        public const string HintZhHantCmd = "Add-WindowsCapability -Online -Name Language.OCR~~~zh-Hant-TW~0.0.1.0";

        public static OcrStatusInfo ProbeStatus()
        {
            OcrStatusInfo info = new OcrStatusInfo();
            info.AvailableLanguages = new List<string>();
            info.InstallHintEn = HintEnCmd;
            info.InstallHintZhHant = HintZhHantCmd;
            try
            {
                IReadOnlyList<Language> langs = OcrEngine.AvailableRecognizerLanguages;
                for (int i = 0; i < langs.Count; i++)
                {
                    string tag = langs[i].LanguageTag ?? "";
                    info.AvailableLanguages.Add(tag);
                    if (tag.StartsWith("zh-Hans", StringComparison.OrdinalIgnoreCase)) info.HasZhHans = true;
                    if (tag.StartsWith("en", StringComparison.OrdinalIgnoreCase)) info.HasEn = true;
                    if (tag.StartsWith("zh-Hant", StringComparison.OrdinalIgnoreCase)) info.HasZhHant = true;
                }
                if (info.HasZhHans)
                {
                    OcrEngine test = OcrEngine.TryCreateFromLanguage(new Language("zh-Hans-CN"));
                    info.Usable = (test != null);
                }
                else if (info.AvailableLanguages.Count > 0)
                {
                    OcrEngine test = OcrEngine.TryCreateFromLanguage(new Language(info.AvailableLanguages[0]));
                    info.Usable = (test != null);
                }
            }
            catch (Exception ex)
            {
                info.Error = ex.Message;
                info.Usable = false;
            }
            return info;
        }

        public static Dictionary<string, object> ProbeStatusDto()
        {
            OcrStatusInfo s = ProbeStatus();
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["available_languages"] = s.AvailableLanguages;
            d["has_zh_hans"] = s.HasZhHans;
            d["has_en"] = s.HasEn;
            d["has_zh_hant"] = s.HasZhHant;
            d["usable"] = s.Usable;
            d["install_hint_en"] = s.InstallHintEn;
            d["install_hint_zh_hant"] = s.InstallHintZhHant;
            d["note"] = "需管理员 PowerShell 手动执行安装命令，本助手不自动提权。";
            d["error"] = s.Error ?? "";
            return d;
        }

        public static async Task<string> RecognizeBitmapAsync(Bitmap bmp, string preferredLangTag)
        {
            if (bmp == null) return "";
            OcrEngine engine = null;
            if (!string.IsNullOrEmpty(preferredLangTag))
            {
                engine = OcrEngine.TryCreateFromLanguage(new Language(preferredLangTag));
            }
            if (engine == null)
            {
                engine = OcrEngine.TryCreateFromLanguage(new Language("zh-Hans-CN"));
            }
            if (engine == null)
            {
                IReadOnlyList<Language> langs = OcrEngine.AvailableRecognizerLanguages;
                if (langs.Count > 0) engine = OcrEngine.TryCreateFromLanguage(langs[0]);
            }
            if (engine == null) return "";

            using (Bitmap bgra = new Bitmap(bmp.Width, bmp.Height, PixelFormat.Format32bppPArgb))
            {
                using (Graphics g = Graphics.FromImage(bgra))
                {
                    g.DrawImage(bmp, 0, 0, bmp.Width, bmp.Height);
                }
                Rectangle rect = new Rectangle(0, 0, bgra.Width, bgra.Height);
                BitmapData data = bgra.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
                try
                {
                    int bytesLen = Math.Abs(data.Stride) * bgra.Height;
                    byte[] raw = new byte[bytesLen];
                    System.Runtime.InteropServices.Marshal.Copy(data.Scan0, raw, 0, bytesLen);
                    IBuffer buf;
                    using (DataWriter writer = new DataWriter())
                    {
                        writer.WriteBytes(raw);
                        buf = writer.DetachBuffer();
                    }
                    using (SoftwareBitmap swBmp = SoftwareBitmap.CreateCopyFromBuffer(
                        buf,
                        BitmapPixelFormat.Bgra8,
                        bgra.Width,
                        bgra.Height,
                        BitmapAlphaMode.Premultiplied))
                    {
                        IAsyncOperation<OcrResult> op = engine.RecognizeAsync(swBmp);
                        TaskCompletionSource<OcrResult> tcs = new TaskCompletionSource<OcrResult>();
                        op.Completed = delegate(IAsyncOperation<OcrResult> asyncInfo, AsyncStatus status)
                        {
                            if (status == AsyncStatus.Completed) tcs.TrySetResult(asyncInfo.GetResults());
                            else tcs.TrySetResult(null);
                        };
                        OcrResult res = await tcs.Task;
                        if (res == null || res.Lines == null) return "";
                        StringBuilder sb = new StringBuilder();
                        for (int i = 0; i < res.Lines.Count; i++)
                        {
                            if (i > 0) sb.Append('\n');
                            sb.Append(res.Lines[i].Text);
                        }
                        return sb.ToString();
                    }
                }
                finally
                {
                    bgra.UnlockBits(data);
                }
            }
        }
    }
}
