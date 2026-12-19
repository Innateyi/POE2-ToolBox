using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Poe2AllInOne
{
    /// <summary>
    /// 仓库格 (X,Y) 高亮定位层：WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE 纯点击穿透 GDI+ 发光框，
    /// 绝不挡鼠标拿取装备。按 POE2 客户区矩形 + 归一化仓库网格比例（StashGridLeft/Top/Right/Bottom）计算
    /// 12×12 普通仓库页 / 24×24 四倍大仓库页格子坐标，经 UpdateLayeredWindow 输出 32bpp 预乘 ARGB。
    /// </summary>
    internal sealed class StashHighlightForm : Form
    {
        private readonly AppSettings _settings;
        private readonly System.Windows.Forms.Timer _pulseTimer;
        private DateTime _shownUtc = DateTime.MinValue;
        private int _fadeSeconds = 6;
        private string _label = "";
        private int _cellCol = 0;
        private int _cellRow = 0;
        private bool _big24 = false;
        private int _gridCols = 12;
        private float _phase = 0f;
        private IntPtr _poeHwnd = IntPtr.Zero;   // P0-16：缓存 POE2 窗口句柄，60ms 脉冲定时器不再枚举进程
        private int _labelBlockH = 0;

        /// <summary>P0-16：缓存 HWND 取 POE2 客户区屏幕矩形；句柄失效才重新查找一次。</summary>
        public bool TryGetCachedClientRect(out Rectangle clientRect)
        {
            clientRect = Rectangle.Empty;
            NativeMethods.RECT cr;
            if (_poeHwnd != IntPtr.Zero && NativeMethods.IsWindow(_poeHwnd) && NativeMethods.TryGetClientScreenRectForWindow(_poeHwnd, out cr))
            {
                clientRect = Rectangle.FromLTRB(cr.Left, cr.Top, cr.Right, cr.Bottom);
                return true;
            }
            _poeHwnd = NativeMethods.FindPoe2MainWindow();
            if (_poeHwnd != IntPtr.Zero && NativeMethods.TryGetClientScreenRectForWindow(_poeHwnd, out cr))
            {
                clientRect = Rectangle.FromLTRB(cr.Left, cr.Top, cr.Right, cr.Bottom);
                return true;
            }
            return false;
        }

        public StashHighlightForm(AppSettings settings)
        {
            _settings = settings;
            this.FormBorderStyle = FormBorderStyle.None;
            this.ShowInTaskbar = false;
            this.TopMost = true;
            this.StartPosition = FormStartPosition.Manual;
            this.BackColor = Color.Black;
            this.Size = new Size(40, 40);
            this.Visible = false;

            _pulseTimer = new System.Windows.Forms.Timer();
            _pulseTimer.Interval = 60;
            _pulseTimer.Tick += delegate(object s, EventArgs e)
            {
                if (!this.Visible) { _pulseTimer.Stop(); return; }
                double elapsed = (DateTime.UtcNow - _shownUtc).TotalSeconds;
                if (elapsed >= _fadeSeconds)
                {
                    _pulseTimer.Stop();
                    this.Hide();
                    return;
                }
                _phase += 0.28f;
                float alpha = 0.72f + 0.28f * (float)Math.Sin(_phase);
                if (elapsed > _fadeSeconds - 0.8) alpha *= (float)Math.Max(0.0, (_fadeSeconds - elapsed) / 0.8);
                RenderLayered(alpha);
            };
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_TRANSPARENT | NativeMethods.WS_EX_LAYERED | NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_TOPMOST;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            long ex = NativeMethods.GetWindowLongPtr(this.Handle, NativeMethods.GWL_EXSTYLE).ToInt64();
            ex |= (long)(NativeMethods.WS_EX_TRANSPARENT | NativeMethods.WS_EX_LAYERED | NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_TOPMOST);
            NativeMethods.SetWindowLongPtr(this.Handle, NativeMethods.GWL_EXSTYLE, new IntPtr(ex));
        }

        /// <summary>计算指定仓库页格子 (col 0-based, row 0-based) 的屏幕坐标矩形。</summary>
        public static bool TryComputeGridCellRect(AppSettings settings, Rectangle clientRect, int col, int row, bool big24, out Rectangle cellRect)
        {
            cellRect = Rectangle.Empty;
            if (settings == null) return false;
            int n = big24 ? 24 : 12;
            if (col < 0 || col >= n || row < 0 || row >= n) return false;
            double left = settings.StashGridLeft, top = settings.StashGridTop, right = settings.StashGridRight, bottom = settings.StashGridBottom;
            if (right - left < 0.08) right = Math.Min(1.0, left + 0.08);
            if (bottom - top < 0.08) bottom = Math.Min(1.0, top + 0.08);
            double gx = clientRect.Left + clientRect.Width * left;
            double gy = clientRect.Top + clientRect.Height * top;
            double gw = clientRect.Width * (right - left);
            double gh = clientRect.Height * (bottom - top);
            double cw = gw / n;
            double ch = gh / n;
            int px = (int)Math.Round(gx + col * cw);
            int py = (int)Math.Round(gy + row * ch);
            int pw = Math.Max(4, (int)Math.Round(cw));
            int ph = Math.Max(4, (int)Math.Round(ch));
            cellRect = new Rectangle(px, py, pw, ph);
            return true;
        }

        /// <summary>显示仓库格高亮（x,y 默认按游戏内 1 基坐标；autoDetect24 时按 24×24 大仓库页）。</summary>
        public bool ShowCell(int x, int y, bool big24, string label)
        {
            Rectangle client;
            if (!TryGetCachedClientRect(out client))
            {
                return false;
            }
            int col = x >= 1 ? x - 1 : 0;
            int row = y >= 1 ? y - 1 : 0;
            // 若 12 页坐标超出普通页范围则自动按 24×24 大仓库页计算
            if (!big24 && (col >= 12 || row >= 12)) big24 = true;
            int n = big24 ? 24 : 12;
            if (col >= n || row >= n)
            {
                col = Math.Max(0, Math.Min(n - 1, col));
                row = Math.Max(0, Math.Min(n - 1, row));
            }
            Rectangle cell;
            if (!TryComputeGridCellRect(_settings, client, col, row, big24, out cell))
            {
                return false;
            }
            _cellCol = col;
            _cellRow = row;
            _big24 = big24;
            _gridCols = n;
            _label = label != null ? label : "";
            _fadeSeconds = 6;
            _shownUtc = DateTime.UtcNow;
            _phase = 0f;

            // P1-10：24×24 小格提示气泡容器宽度按文本动态测量（最低 180px），长仓库页名不再被 150px 固定宽度裁切
            int pad = Math.Max(10, Math.Min(cell.Width, cell.Height) / 2);
            _labelBlockH = _label.Length > 0 ? 28 : 0;
            int baseW = cell.Width + pad * 2;
            int lw = Math.Max(baseW, 24);
            if (_label.Length > 0)
            {
                string bubText = _label + " (" + (col + 1) + "," + (row + 1) + ") " + (big24 ? "24×24" : "12×12");
                using (Font bf = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold))
                {
                    int tw = TextRenderer.MeasureText(bubText, bf).Width + 24;
                    lw = Math.Max(baseW, Math.Max(180, tw));
                }
            }
            int lh = cell.Height + pad * 2 + _labelBlockH;
            int extraX = (lw - baseW) / 2;
            int lx = cell.Left - pad - extraX;
            int ly = cell.Top - pad - _labelBlockH;
            this.Bounds = new Rectangle(lx, ly, Math.Max(24, lw), Math.Max(24, lh));
            if (!this.IsHandleCreated)
            {
                IntPtr h = this.Handle;
                if (h == IntPtr.Zero) return false;
            }
            this.TopMost = true;
            if (!this.Visible) this.Show();
            RenderLayered(1.0f);
            _pulseTimer.Start();
            return true;
        }

        private void RenderLayered(float alpha)
        {
            int w = Math.Max(8, this.Width);
            int h = Math.Max(8, this.Height);
            Rectangle cellInForm;
            Rectangle client;
            if (TryGetCachedClientRect(out client))
            {
                Rectangle cell;
                if (TryComputeGridCellRect(_settings, client, _cellCol, _cellRow, _big24, out cell))
                {
                    cellInForm = new Rectangle(cell.Left - this.Left, cell.Top - this.Top, cell.Width, cell.Height);
                }
                else
                {
                    cellInForm = new Rectangle(10, 10, w - 20, h - 20);
                }
            }
            else
            {
                cellInForm = new Rectangle(10, 10, w - 20, h - 20);
            }
            cellInForm.Width = Math.Max(4, cellInForm.Width);
            cellInForm.Height = Math.Max(4, cellInForm.Height);
            int a = Math.Max(0, Math.Min(255, (int)Math.Round(255 * alpha)));

            using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppPArgb))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.Clear(Color.Transparent);
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    // 外层暖金光晕（多层由淡到浓营造发光）
                    for (int i = 4; i >= 1; i--)
                    {
                        int grow = i * 3;
                        Rectangle gr = Rectangle.Inflate(cellInForm, grow, grow);
                        int glowA = (int)(a * (0.10 + 0.05 * (4 - i)));
                        using (Pen gp = new Pen(Color.FromArgb(Math.Min(255, glowA), 255, 196, 64), 4f + i * 2))
                        {
                            g.DrawRectangle(gp, gr.X, gr.Y, gr.Width, gr.Height);
                        }
                    }
                    // 内部半透明暗色填充（突出高亮格但保证穿透不遮字）
                    using (SolidBrush fill = new SolidBrush(Color.FromArgb(Math.Min(255, (int)(90 * alpha)), 255, 210, 90)))
                    {
                        g.FillRectangle(fill, cellInForm);
                    }
                    using (Pen border = new Pen(Color.FromArgb(a, 255, 232, 130), 3f))
                    {
                        g.DrawRectangle(border, cellInForm.X, cellInForm.Y, cellInForm.Width, cellInForm.Height);
                    }
                    // 四角定位角标
                    using (Pen corner = new Pen(Color.FromArgb(a, 255, 255, 255), 4f))
                    {
                        int cl = Math.Max(6, Math.Min(16, cellInForm.Width / 3));
                        g.DrawLine(corner, cellInForm.Left, cellInForm.Top, cellInForm.Left + cl, cellInForm.Top);
                        g.DrawLine(corner, cellInForm.Left, cellInForm.Top, cellInForm.Left, cellInForm.Top + cl);
                        g.DrawLine(corner, cellInForm.Right, cellInForm.Top, cellInForm.Right - cl, cellInForm.Top);
                        g.DrawLine(corner, cellInForm.Right, cellInForm.Top, cellInForm.Right, cellInForm.Top + cl);
                        g.DrawLine(corner, cellInForm.Left, cellInForm.Bottom, cellInForm.Left + cl, cellInForm.Bottom);
                        g.DrawLine(corner, cellInForm.Left, cellInForm.Bottom, cellInForm.Left, cellInForm.Bottom - cl);
                        g.DrawLine(corner, cellInForm.Right, cellInForm.Bottom, cellInForm.Right - cl, cellInForm.Bottom);
                        g.DrawLine(corner, cellInForm.Right, cellInForm.Bottom, cellInForm.Right, cellInForm.Bottom - cl);
                    }
                    if (!string.IsNullOrEmpty(_label))
                    {
                        string text = _label + " (" + (_cellCol + 1) + "," + (_cellRow + 1) + ") " + (_big24 ? "24×24" : "12×12");
                        using (Font f = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold))
                        using (SolidBrush tb = new SolidBrush(Color.FromArgb(Math.Min(255, (int)(225 * alpha)), 16, 12, 6)))
                        using (SolidBrush tf = new SolidBrush(Color.FromArgb(a, 255, 240, 190)))
                        using (StringFormat sf = new StringFormat())
                        {
                            sf.Alignment = StringAlignment.Center;
                            sf.LineAlignment = StringAlignment.Center;
                            SizeF sz = g.MeasureString(text, f);
                            // P1-10：气泡最小宽度与容器一致取 180px，居中悬浮在格子上方
                            float bw = Math.Max(180f, sz.Width + 16f);
                            float bh = Math.Max(22f, sz.Height + 6f);
                            if (bw > w - 4f) bw = Math.Max(40f, w - 4f);
                            float bx = cellInForm.Left + (cellInForm.Width - bw) / 2f;
                            float by = cellInForm.Top - bh - 4f;
                            if (by < 2f) by = 2f;
                            if (bx < 2f) bx = 2f;
                            if (bx + bw > w - 2f) bx = Math.Max(2f, w - 2f - bw);
                            g.FillRectangle(tb, bx, by, bw, bh);
                            g.DrawString(text, f, tf, new RectangleF(bx, by, bw, bh), sf);
                        }
                    }
                }
                ApplyBitmapToLayeredWindow(bmp);
            }
        }

        private void ApplyBitmapToLayeredWindow(Bitmap bmp)
        {
            IntPtr screenDc = NativeMethods.GetDC(IntPtr.Zero);
            IntPtr memDc = NativeMethods.CreateCompatibleDC(screenDc);
            IntPtr hBitmap = IntPtr.Zero;
            IntPtr oldBitmap = IntPtr.Zero;
            try
            {
                NativeMethods.BITMAPINFOHEADER bi = new NativeMethods.BITMAPINFOHEADER();
                bi.biSize = (uint)Marshal.SizeOf(typeof(NativeMethods.BITMAPINFOHEADER));
                bi.biWidth = bmp.Width;
                bi.biHeight = -bmp.Height; // top-down
                bi.biPlanes = 1;
                bi.biBitCount = 32;
                bi.biCompression = 0; // BI_RGB
                IntPtr bits;
                hBitmap = NativeMethods.CreateDIBSection(memDc, ref bi, 0, out bits, IntPtr.Zero, 0);
                if (hBitmap == IntPtr.Zero) return;
                BitmapData data = bmp.LockBits(new Rectangle(0, 0, bmp.Width, bmp.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
                try
                {
                    int rowBytes = bmp.Width * 4;
                    for (int y = 0; y < bmp.Height; y++)
                    {
                        IntPtr dst = new IntPtr(bits.ToInt64() + (long)y * rowBytes);
                        IntPtr src = new IntPtr(data.Scan0.ToInt64() + (long)y * data.Stride);
                        CopyMemory(dst, src, (uint)rowBytes);
                    }
                }
                finally
                {
                    bmp.UnlockBits(data);
                }
                oldBitmap = NativeMethods.SelectObject(memDc, hBitmap);

                NativeMethods.POINT dstPos = new NativeMethods.POINT();
                dstPos.X = this.Left;
                dstPos.Y = this.Top;
                NativeMethods.SIZE size = new NativeMethods.SIZE();
                size.cx = bmp.Width;
                size.cy = bmp.Height;
                NativeMethods.POINT srcPos = new NativeMethods.POINT();
                srcPos.X = 0;
                srcPos.Y = 0;
                NativeMethods.BLENDFUNCTION bf = new NativeMethods.BLENDFUNCTION();
                bf.BlendOp = NativeMethods.AC_SRC_OVER;
                bf.BlendFlags = 0;
                bf.SourceConstantAlpha = 255;
                bf.AlphaFormat = NativeMethods.AC_SRC_ALPHA;
                NativeMethods.UpdateLayeredWindow(this.Handle, screenDc, ref dstPos, ref size, memDc, ref srcPos, 0, ref bf, NativeMethods.ULW_ALPHA);
            }
            finally
            {
                if (oldBitmap != IntPtr.Zero) NativeMethods.SelectObject(memDc, oldBitmap);
                if (hBitmap != IntPtr.Zero) NativeMethods.DeleteObject(hBitmap);
                if (memDc != IntPtr.Zero) NativeMethods.DeleteDC(memDc);
                if (screenDc != IntPtr.Zero) NativeMethods.ReleaseDC(IntPtr.Zero, screenDc);
            }
        }

        [DllImport("kernel32.dll", EntryPoint = "RtlMoveMemory")]
        private static extern void CopyMemory(IntPtr dest, IntPtr src, uint length);

        public void HideNow()
        {
            _pulseTimer.Stop();
            if (this.Visible) this.Hide();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { _pulseTimer.Stop(); _pulseTimer.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }

    /// <summary>仓库网格校准模式：临时允许拖动/缩放网格外框并保存归一化比例 StashGridLeft/Top/Right/Bottom 到 config.json。</summary>
    internal sealed class StashCalibrationForm : Form
    {
        private readonly AppSettings _settings;
        private readonly Rectangle _clientRect;
        private readonly Rectangle _desiredClient;
        private readonly int _cellSize;
        private bool _clientRectApplied;
        public bool Saved { get; private set; }
        public int CellSize { get { return _cellSize; } }

        public StashCalibrationForm(AppSettings settings) : this(settings, 12)
        {
        }

        public StashCalibrationForm(AppSettings settings, int cellSize)
        {
            _settings = settings;
            _cellSize = cellSize == 24 ? 24 : 12;
            Saved = false;
            NativeMethods.RECT cr;
            if (NativeMethods.TryGetPoe2ClientScreenRect(out cr))
            {
                _clientRect = Rectangle.FromLTRB(cr.Left, cr.Top, cr.Right, cr.Bottom);
            }
            else
            {
                _clientRect = Screen.PrimaryScreen.WorkingArea;
            }
            double left = Math.Max(0.0, Math.Min(0.95, settings.StashGridLeft));
            double top = Math.Max(0.0, Math.Min(0.95, settings.StashGridTop));
            double right = Math.Max(left + 0.05, Math.Min(1.0, settings.StashGridRight));
            double bottom = Math.Max(top + 0.05, Math.Min(1.0, settings.StashGridBottom));
            int x = _clientRect.Left + (int)Math.Round(_clientRect.Width * left);
            int y = _clientRect.Top + (int)Math.Round(_clientRect.Height * top);
            int w = Math.Max(120, (int)Math.Round(_clientRect.Width * (right - left)));
            int h = Math.Max(120, (int)Math.Round(_clientRect.Height * (bottom - top)));
            _desiredClient = new Rectangle(x, y, w, h);
            this.FormBorderStyle = FormBorderStyle.SizableToolWindow;
            this.Text = "仓库网格校准（" + _cellSize + "×" + _cellSize + "）：拖动/缩放客户区边框对齐仓库格子后按 Enter 保存，Esc 取消";
            this.StartPosition = FormStartPosition.Manual;
            // P1-10：保存的是「客户区」矩形，必须先反推外框 Bounds（扣除边框与标题栏），否则每次确认都会下移/缩小 ~30px
            Size approxNonClient = new Size(SystemInformation.BorderSize.Width * 2, SystemInformation.CaptionHeight + SystemInformation.BorderSize.Height);
            this.Bounds = OuterBoundsFromClient(_desiredClient, approxNonClient.Width, approxNonClient.Height);
            this.TopMost = true;
            this.ShowInTaskbar = false;
            this.BackColor = Color.FromArgb(22, 30, 48);
            this.Opacity = 0.55;
            this.KeyPreview = true;
            this.DoubleBuffered = true;
        }

        /// <summary>期望的客户区屏幕矩形（由保存的归一化比例换算）。</summary>
        public Rectangle DesiredClientRect { get { return _desiredClient; } }

        /// <summary>P1-10：客户区矩形 → 外框 Bounds（扣除边框宽度与标题栏高度；左右边框按总宽平分，标题栏全部计入上边）。</summary>
        public static Rectangle OuterBoundsFromClient(Rectangle client, int nonClientW, int nonClientH)
        {
            if (nonClientW < 0) nonClientW = 0;
            if (nonClientH < 0) nonClientH = 0;
            int bx = nonClientW / 2;
            return new Rectangle(client.Left - bx, client.Top - nonClientH, client.Width + nonClientW, client.Height + nonClientH);
        }

        /// <summary>P1-10：用真实非客户区尺寸（Width - ClientSize.Width / Height - ClientSize.Height）+ PointToScreen 做像素级校正，使客户区与保存矩形零漂移。</summary>
        public void ApplyClientRectExact()
        {
            Size nonClient = new Size(Math.Max(0, this.Width - this.ClientSize.Width), Math.Max(0, this.Height - this.ClientSize.Height));
            this.Bounds = OuterBoundsFromClient(_desiredClient, nonClient.Width, nonClient.Height);
            Point tl = this.PointToScreen(Point.Empty);
            int dx = _desiredClient.Left - tl.X;
            int dy = _desiredClient.Top - tl.Y;
            if (dx != 0 || dy != 0) this.Location = new Point(this.Location.X + dx, this.Location.Y + dy);
            if (this.ClientSize != _desiredClient.Size) this.ClientSize = _desiredClient.Size;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            if (!_clientRectApplied)
            {
                try { ApplyClientRectExact(); _clientRectApplied = true; } catch { }
            }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            // P2-5：移除 _clientRectApplied 拦截 —— 跨 DPI 显示器时 Handle 创建阶段的 DPI 与 Load 阶段可能不同，
            // 幂等再校准一次 ApplyClientRectExact()，防止高亮框偏移
            try { ApplyClientRectExact(); _clientRectApplied = true; } catch { }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            int n = _cellSize == 24 ? 24 : 12;
            int cw = this.ClientSize.Width, ch = this.ClientSize.Height;
            using (Pen p = new Pen(Color.FromArgb(n == 24 ? 95 : 150, 120, 220, 255), 1f))
            {
                for (int i = 1; i < n; i++)
                {
                    int px = i * cw / n;
                    int py = i * ch / n;
                    g.DrawLine(p, px, 0, px, ch);
                    g.DrawLine(p, 0, py, cw, py);
                }
            }
            using (Pen b = new Pen(Color.FromArgb(230, 255, 210, 90), 2f))
            {
                g.DrawRectangle(b, 1, 1, cw - 3, ch - 3);
            }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Enter)
            {
                SaveCurrent();
                this.DialogResult = DialogResult.OK;
                this.Close();
            }
            else if (e.KeyCode == Keys.Escape)
            {
                this.DialogResult = DialogResult.Cancel;
                this.Close();
            }
        }

        /// <summary>P0-16：纯函数——把「客户区左上角屏幕坐标 + 客户区尺寸」归一化为 POE2 客户区比例（彻底消除标题栏 ~1 行偏移；便于单测）。</summary>
        public static void NormalizeClientArea(Rectangle clientRect, Point clientTopLeftOnScreen, Size clientSize, out double left, out double top, out double right, out double bottom)
        {
            left = 0; top = 0; right = 0; bottom = 0;
            if (clientRect.Width <= 0 || clientRect.Height <= 0) return;
            left = (double)(clientTopLeftOnScreen.X - clientRect.Left) / clientRect.Width;
            top = (double)(clientTopLeftOnScreen.Y - clientRect.Top) / clientRect.Height;
            right = (double)(clientTopLeftOnScreen.X + clientSize.Width - clientRect.Left) / clientRect.Width;
            bottom = (double)(clientTopLeftOnScreen.Y + clientSize.Height - clientRect.Top) / clientRect.Height;
        }

        public void SaveCurrent()
        {
            if (_clientRect.Width <= 0 || _clientRect.Height <= 0) return;
            // P0-16：使用 PointToScreen(Point.Empty) + ClientSize —— 以客户区（不含标题栏/边框）为基准归一化
            Point tl = this.PointToScreen(Point.Empty);
            Size cs = this.ClientSize;
            double left, top, right, bottom;
            NormalizeClientArea(_clientRect, tl, cs, out left, out top, out right, out bottom);
            left = Math.Max(0.0, Math.Min(0.9, left));
            top = Math.Max(0.0, Math.Min(0.9, top));
            right = Math.Max(left + 0.08, Math.Min(1.0, right));
            bottom = Math.Max(top + 0.08, Math.Min(1.0, bottom));
            _settings.StashGridLeft = Math.Round(left, 4);
            _settings.StashGridTop = Math.Round(top, 4);
            _settings.StashGridRight = Math.Round(right, 4);
            _settings.StashGridBottom = Math.Round(bottom, 4);
            _settings.Save();
            Saved = true;
        }
    }
}