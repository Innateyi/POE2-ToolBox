using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace Poe2AllInOne
{
    /// <summary>托盘菜单每次打开时的只读快照（状态头 / 查价开关 / 当前热键绑定）。</summary>
    internal sealed class TrayMenuModel
    {
        public bool GameRunning { get; set; }
        public bool LoggedIn { get; set; }
        public bool OverlayEnabled { get; set; }
        public string OverlayHotkey { get; set; }
        public string Theme { get; set; }

        public TrayMenuModel()
        {
            OverlayEnabled = true;
            OverlayHotkey = "Alt+E";
            Theme = "dark";
        }
    }

    /// <summary>
    /// 自绘现代圆角托盘右键菜单（见 docs/decisions.md D5 / D6）：
    /// - 彻底替代原生系统右键菜单 / HMENU；单例常驻、隐藏复用，GDI+ 绘制，不加载 WebView2。
    /// - 无边框、透明圆角（8px Region）、TopMost、ShowInTaskbar=false、WS_EX_TOOLWINDOW。
    /// - 屏幕边缘防溢出：默认向上弹出，光标贴近任务栏时贴合工作区下沿（任务栏上方）。
    /// - 失焦（OnDeactivate）自动隐藏；淡入仅动画 Form.Opacity（约 130ms），不做尺寸/位置动画。
    /// - 菜单项：只读状态头 / 打开主面板 / 一键同步物价与过滤 / 分割线 / 悬浮查价（Toggle）/ 分割线 / 退出（悬停暗红）。
    /// </summary>
    internal sealed class TrayMenuForm : Form
    {
        public const int PreferredWidth = 196;
        public const int Radius = 8;
        private const int PadX = 6;
        private const int HeaderHeight = 54;
        private const int ItemHeight = 32;
        private const int SepHeight = 9;

        private sealed class TrayPalette
        {
            public Color Bg;
            public Color Border;
            public Color Sep;
            public Color Text;
            public Color Muted;
            public Color Accent;
            public Color Hover;
            public Color DangerHover;
            public Color DangerText;
            public Color ToggleOff;
            public Color ToggleKnob;
            public Color DotOn;
        }

        private TrayMenuModel _model = new TrayMenuModel();
        private TrayPalette _palette;
        private readonly List<Rectangle> _hitRects = new List<Rectangle>();
        private readonly List<string> _hitIds = new List<string>();
        private int _hoverIndex = -1;
        private int _contentHeight = 220;
        private double _dpiScale = 1.0;

        private readonly Font _fontTitle;
        private readonly Font _fontItem;
        private readonly Font _fontSub;
        private readonly Timer _fadeTimer;
        private double _fade = 1.0;

        /// <summary>点击菜单项：id ∈ open | sync | overlay_toggle | exit。</summary>
        public event Action<string> ItemClicked;
        /// <summary>菜单隐藏（失焦 / 点击项 / ESC）后触发，供托盘做「再次右键不立即重开」去抖。</summary>
        public event Action Hidden;

        public TrayMenuForm()
        {
            this.FormBorderStyle = FormBorderStyle.None;
            this.ShowInTaskbar = false;
            this.TopMost = true;
            this.StartPosition = FormStartPosition.Manual;
            this.KeyPreview = true;
            this.DoubleBuffered = true;
            this.AutoScaleMode = AutoScaleMode.None;
            this.Text = "POE2 托盘菜单";
            this.BackColor = Color.FromArgb(26, 28, 33);
            this.SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);

            _fontTitle = new Font("Microsoft YaHei UI", 9.75f, FontStyle.Bold);
            _fontItem = new Font("Microsoft YaHei UI", 9.75f, FontStyle.Regular);
            _fontSub = new Font("Microsoft YaHei UI", 8.25f, FontStyle.Regular);

            _fadeTimer = new Timer();
            _fadeTimer.Interval = 16;
            _fadeTimer.Tick += OnFadeTick;
            _palette = ResolvePalette("dark");
        }

        protected override bool ShowWithoutActivation
        {
            get { return false; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_TOOLWINDOW;
                return cp;
            }
        }

        private static TrayPalette ResolvePalette(string theme)
        {
            bool light = string.Equals(theme, "light", StringComparison.OrdinalIgnoreCase);
            TrayPalette p = new TrayPalette();
            if (light)
            {
                p.Bg = Color.FromArgb(251, 248, 242);
                p.Border = Color.FromArgb(226, 216, 198);
                p.Sep = Color.FromArgb(234, 225, 208);
                p.Text = Color.FromArgb(31, 35, 40);
                p.Muted = Color.FromArgb(95, 102, 114);
                p.Accent = Color.FromArgb(161, 98, 7);
                p.Hover = Color.FromArgb(241, 234, 220);
                p.DangerHover = Color.FromArgb(248, 222, 222);
                p.DangerText = Color.FromArgb(185, 28, 28);
                p.ToggleOff = Color.FromArgb(201, 192, 174);
                p.ToggleKnob = Color.White;
                p.DotOn = Color.FromArgb(22, 163, 74);
            }
            else
            {
                p.Bg = Color.FromArgb(26, 28, 33);
                p.Border = Color.FromArgb(46, 50, 58);
                p.Sep = Color.FromArgb(42, 46, 54);
                p.Text = Color.FromArgb(232, 234, 237);
                p.Muted = Color.FromArgb(154, 163, 175);
                p.Accent = Color.FromArgb(234, 179, 8);
                p.Hover = Color.FromArgb(36, 40, 48);
                p.DangerHover = Color.FromArgb(58, 31, 31);
                p.DangerText = Color.FromArgb(248, 113, 113);
                p.ToggleOff = Color.FromArgb(58, 63, 74);
                p.ToggleKnob = Color.White;
                p.DotOn = Color.FromArgb(34, 197, 94);
            }
            return p;
        }

        private int S(int dip)
        {
            return (int)Math.Round(dip * _dpiScale);
        }

        /// <summary>
        /// 计算弹出坐标（纯函数，便于单测）：
        /// 默认锚点上方弹出；光标贴近工作区下沿（任务栏）时贴合任务栏上方；四边夹紧到工作区内，防止溢出屏幕。
        /// </summary>
        public static Point ComputePopupLocation(Rectangle workArea, Point anchor, Size popupSize)
        {
            int margin = 8;
            int x = anchor.X - popupSize.Width / 2;
            int y = anchor.Y - popupSize.Height - margin;
            if (anchor.Y >= workArea.Bottom - margin) y = workArea.Bottom - popupSize.Height - margin;

            int minX = workArea.Left + margin;
            int maxX = workArea.Right - popupSize.Width - margin;
            if (maxX < minX) maxX = minX;
            if (x < minX) x = minX;
            if (x > maxX) x = maxX;

            int minY = workArea.Top + margin;
            int maxY = workArea.Bottom - popupSize.Height - margin;
            if (maxY < minY) maxY = minY;
            if (y < minY) y = minY;
            if (y > maxY) y = maxY;
            return new Point(x, y);
        }

        /// <summary>按当前模型与 DPI 计算菜单尺寸（不显示）。</summary>
        public Size MeasureMenuSize(TrayMenuModel model)
        {
            _dpiScale = ResolveDpiScale();
            int width = S(PreferredWidth);
            BuildLayout(width);
            return new Size(width, _contentHeight);
        }

        /// <summary>
        /// v3.2.2：优先按锚点所在显示器取 DPI（混合 DPI 多屏时托盘在副屏右键不会沿用主屏/旧 DPI 尺寸），
        /// 无锚点时退回窗口自身 DeviceDpi。
        /// </summary>
        private double ResolveDpiScale(Point? anchor = null)
        {
            int dpi = 96;
            try
            {
                if (anchor.HasValue) dpi = DpiHelper.GetDpiForPoint(anchor.Value);
                else dpi = this.DeviceDpi;
            }
            catch { dpi = 96; }
            if (dpi < 96) dpi = 96;
            return dpi / 96.0;
        }

        private void BuildLayout(int width)
        {
            _hitRects.Clear();
            _hitIds.Clear();
            int y = S(PadX);
            y += S(HeaderHeight);
            y += S(SepHeight);
            AddItem("open", ref y, width);
            AddItem("sync", ref y, width);
            y += S(SepHeight);
            AddItem("overlay_toggle", ref y, width);
            y += S(SepHeight);
            AddItem("exit", ref y, width);
            y += S(PadX);
            _contentHeight = y;
        }

        private void AddItem(string id, ref int y, int width)
        {
            int h = S(ItemHeight);
            _hitRects.Add(new Rectangle(S(PadX), y, width - S(PadX) * 2, h));
            _hitIds.Add(id);
            y += h;
        }

        /// <summary>打开（或复用）托盘菜单并定位到锚点附近。</summary>
        public void ShowMenu(TrayMenuModel model, Point anchor)
        {
            if (this.IsDisposed) return;
            _model = model ?? new TrayMenuModel();
            _palette = ResolvePalette(_model.Theme);
            _dpiScale = ResolveDpiScale(anchor);
            _hoverIndex = -1;

            Rectangle wa = Screen.FromPoint(anchor).WorkingArea;
            int width = S(PreferredWidth);
            BuildLayout(width);
            Size size = new Size(width, _contentHeight);
            Point loc = ComputePopupLocation(wa, anchor, size);

            this.Bounds = new Rectangle(loc, size);
            ApplyRoundedRegion();
            if (!this.Visible) this.Show();
            this.Activate();
            try { NativeMethods.SetForegroundWindow(this.Handle); } catch { }
            StartFadeIn();
            this.Invalidate();
        }

        public void HideMenu()
        {
            _fadeTimer.Stop();
            _fade = 1.0;
            try { this.Opacity = 1.0; } catch { }
            if (this.Visible) this.Hide();
        }

        private void ApplyRoundedRegion()
        {
            using (GraphicsPath path = BuildRoundedPath(new Rectangle(0, 0, this.Width, this.Height), S(Radius)))
            {
                Region old = this.Region;
                this.Region = new Region(path);
                if (old != null) old.Dispose();
            }
        }

        private static GraphicsPath BuildRoundedPath(Rectangle rect, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = radius * 2;
            if (d <= 0 || rect.Width <= d || rect.Height <= d)
            {
                path.AddRectangle(rect);
                return path;
            }
            path.AddArc(rect.Left, rect.Top, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Top, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.Left, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void StartFadeIn()
        {
            _fade = 0.0;
            try { this.Opacity = 0.02; } catch { }
            _fadeTimer.Stop();
            _fadeTimer.Start();
        }

        private void OnFadeTick(object sender, EventArgs e)
        {
            _fade += 0.14;
            if (_fade >= 1.0)
            {
                _fade = 1.0;
                _fadeTimer.Stop();
            }
            try { this.Opacity = _fade; } catch { }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            int width = this.Width;
            int height = this.Height;

            using (SolidBrush bg = new SolidBrush(_palette.Bg))
            {
                g.FillRectangle(bg, 0, 0, width, height);
            }

            // 1px 低对比描边（圆角 8px）
            using (GraphicsPath border = BuildRoundedPath(new Rectangle(0, 0, width - 1, height - 1), S(Radius)))
            using (Pen pen = new Pen(_palette.Border, 1f))
            {
                g.DrawPath(pen, border);
            }

            // 只读状态头
            int y = S(PadX);
            Rectangle header = new Rectangle(S(PadX) + S(6), y + S(4), width - S(PadX) * 2 - S(12), S(HeaderHeight) - S(6));
            TextRenderer.DrawText(g, "POE2 全能助手", _fontTitle, new Point(header.Left, header.Top), _palette.Text,
                TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
            int dotSize = S(6);
            int dotX = header.Left;
            int dotY = header.Top + S(26) + S(4);
            using (SolidBrush dot = new SolidBrush(_model.GameRunning ? _palette.DotOn : _palette.Muted))
            {
                g.FillEllipse(dot, dotX, dotY, dotSize, dotSize);
            }
            string status = (_model.GameRunning ? "游戏运行中" : "游戏未运行") + " · " + (_model.LoggedIn ? "官网已登录" : "官网未登录");
            TextRenderer.DrawText(g, status, _fontSub, new Point(dotX + dotSize + S(5), header.Top + S(24)), _palette.Muted,
                TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);

            y += S(HeaderHeight);
            DrawSeparator(g, y, width);
            y += S(SepHeight);

            for (int i = 0; i < _hitIds.Count; i++)
            {
                string id = _hitIds[i];
                Rectangle rect = _hitRects[i];
                bool hover = (i == _hoverIndex);
                bool danger = (id == "exit");
                if (hover)
                {
                    using (GraphicsPath hp = BuildRoundedPath(rect, S(6)))
                    using (SolidBrush hb = new SolidBrush(danger ? _palette.DangerHover : _palette.Hover))
                    {
                        g.FillPath(hb, hp);
                    }
                }
                Color fg = danger && hover ? _palette.DangerText : _palette.Text;
                Color iconColor = danger && hover ? _palette.DangerText : (hover ? _palette.Accent : _palette.Muted);
                int iconSize = S(15);
                RectangleF iconRect = new RectangleF(rect.Left + S(10), rect.Top + (rect.Height - iconSize) / 2f, iconSize, iconSize);
                string kind = id == "open" ? "home" : (id == "sync" ? "sync" : (id == "overlay_toggle" ? "search" : "power"));
                DrawGlyph(g, kind, iconRect, iconColor);

                string label;
                if (id == "open") label = "打开主面板";
                else if (id == "sync") label = "一键同步物价与过滤";
                else if (id == "overlay_toggle")
                {
                    string hk = (_model.OverlayHotkey ?? "").Trim();
                    label = hk.Length > 0 ? ("悬浮查价 (" + hk + ")") : "悬浮查价";
                }
                else label = "退出";

                int textLeft = rect.Left + S(34);
                int textRight = rect.Right - S(10);
                if (id == "overlay_toggle")
                {
                    int toggleW = S(26);
                    int toggleH = S(14);
                    Rectangle toggleRect = new Rectangle(rect.Right - S(10) - toggleW, rect.Top + (rect.Height - toggleH) / 2, toggleW, toggleH);
                    DrawToggle(g, toggleRect, _model.OverlayEnabled);
                    textRight = toggleRect.Left - S(6);
                }
                Rectangle textRect = new Rectangle(textLeft, rect.Top, Math.Max(0, textRight - textLeft), rect.Height);
                TextRenderer.DrawText(g, label, _fontItem, textRect, fg,
                    TextFormatFlags.NoPrefix | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPadding);
            }
        }

        private void DrawSeparator(Graphics g, int y, int width)
        {
            int inset = S(PadX) + S(4);
            int h = Math.Max(1, S(1));
            using (SolidBrush b = new SolidBrush(_palette.Sep))
            {
                g.FillRectangle(b, inset, y, Math.Max(0, width - inset * 2), h);
            }
        }

        private void DrawToggle(Graphics g, Rectangle rect, bool on)
        {
            Color track = on ? _palette.Accent : _palette.ToggleOff;
            using (GraphicsPath pill = BuildRoundedPath(rect, rect.Height / 2))
            using (SolidBrush tb = new SolidBrush(track))
            {
                g.FillPath(tb, pill);
            }
            int knob = rect.Height - S(4);
            int kx = on ? rect.Right - knob - S(2) : rect.Left + S(2);
            int ky = rect.Top + S(2);
            using (SolidBrush kb = new SolidBrush(_palette.ToggleKnob))
            {
                g.FillEllipse(kb, kx, ky, knob, knob);
            }
        }

        private static void DrawGlyph(Graphics g, string kind, RectangleF r, Color color)
        {
            using (Pen pen = new Pen(color, Math.Max(1.2f, r.Width * 0.095f)))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                pen.LineJoin = LineJoin.Round;
                float s = r.Width;
                float cx = r.X + s / 2f;
                float cy = r.Y + s / 2f;
                if (kind == "home")
                {
                    PointF[] roof = new PointF[]
                    {
                        new PointF(cx, r.Y + s * 0.08f),
                        new PointF(r.X + s * 0.08f, r.Y + s * 0.46f),
                        new PointF(r.X + s * 0.92f, r.Y + s * 0.46f)
                    };
                    g.DrawLines(pen, roof);
                    g.DrawLines(pen, new PointF[]
                    {
                        new PointF(r.X + s * 0.24f, r.Y + s * 0.46f),
                        new PointF(r.X + s * 0.24f, r.Y + s * 0.90f),
                        new PointF(r.X + s * 0.76f, r.Y + s * 0.90f),
                        new PointF(r.X + s * 0.76f, r.Y + s * 0.46f)
                    });
                }
                else if (kind == "sync")
                {
                    g.DrawArc(pen, r.X + s * 0.10f, r.Y + s * 0.12f, s * 0.80f, s * 0.80f, -50f, 250f);
                    PointF tip = new PointF(r.X + s * 0.90f, r.Y + s * 0.30f);
                    g.DrawLine(pen, tip.X, tip.Y, tip.X - s * 0.26f, tip.Y - s * 0.03f);
                    g.DrawLine(pen, tip.X, tip.Y, tip.X - s * 0.03f, tip.Y + s * 0.26f);
                }
                else if (kind == "search")
                {
                    g.DrawEllipse(pen, r.X + s * 0.10f, r.Y + s * 0.08f, s * 0.58f, s * 0.58f);
                    g.DrawLine(pen, r.X + s * 0.62f, r.Y + s * 0.60f, r.X + s * 0.92f, r.Y + s * 0.90f);
                }
                else
                {
                    g.DrawArc(pen, r.X + s * 0.12f, r.Y + s * 0.18f, s * 0.76f, s * 0.76f, -55f, 290f);
                    g.DrawLine(pen, cx, r.Y + s * 0.06f, cx, r.Y + s * 0.48f);
                }
            }
        }

        private int HitTest(Point p)
        {
            for (int i = 0; i < _hitRects.Count; i++)
            {
                if (_hitRects[i].Contains(p)) return i;
            }
            return -1;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            int idx = HitTest(e.Location);
            if (idx != _hoverIndex)
            {
                _hoverIndex = idx;
                this.Invalidate();
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (_hoverIndex != -1)
            {
                _hoverIndex = -1;
                this.Invalidate();
            }
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            if (e.Button != MouseButtons.Left) return;
            int idx = HitTest(e.Location);
            if (idx < 0) return;
            string id = _hitIds[idx];
            HideMenu();
            Action<string> handler = ItemClicked;
            if (handler != null)
            {
                try { handler(id); } catch { }
            }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Escape)
            {
                HideMenu();
                e.Handled = true;
                return;
            }
            base.OnKeyDown(e);
        }

        protected override void OnDeactivate(EventArgs e)
        {
            base.OnDeactivate(e);
            if (this.Visible) HideMenu();
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (!this.Visible)
            {
                _fadeTimer.Stop();
                _fade = 1.0;
                Action h = Hidden;
                if (h != null) { try { h(); } catch { } }
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try
                {
                    _fadeTimer.Stop();
                    _fadeTimer.Dispose();
                }
                catch { }
                try { _fontTitle.Dispose(); } catch { }
                try { _fontItem.Dispose(); } catch { }
                try { _fontSub.Dispose(); } catch { }
                try { if (this.Region != null) this.Region.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}
