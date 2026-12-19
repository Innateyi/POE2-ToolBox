/**
 * 以真實（trusted）滑鼠事件拖曳一個元素並量測拖曳期間的影格表現。
 * 合成的 PointerEvent 無法通過 @dnd-kit/dom 的 `setPointerCapture`，所以走 Playwright mouse（CDP Input）。
 * 預設結束時按 Escape 取消拖曳，不放下、不寫入資料；`commit: true` 才會放開滑鼠。
 */
import { writeFile } from 'node:fs/promises';
import type { CDPSession, Page } from '@playwright/test';

interface CpuProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
}

interface CpuProfile {
  nodes: CpuProfileNode[];
  samples: number[];
  timeDeltas: number[];
}

function summarizeProfile(profile: CpuProfile, top = 25): ProfileHotspot[] {
  const nodeById = new Map(profile.nodes.map((node) => [node.id, node]));
  const selfUs = new Map<string, { fn: string; source: string; us: number }>();
  profile.samples.forEach((id, index) => {
    const node = nodeById.get(id);
    if (!node) return;
    const { functionName, url, lineNumber } = node.callFrame;
    const source = url ? `${url.split('/').slice(-1)[0]}:${lineNumber + 1}` : '';
    const fn = functionName || (url ? '(anonymous)' : `(${functionName || 'native'})`);
    const key = `${fn}@${source}`;
    const entry = selfUs.get(key) ?? { fn, source, us: 0 };
    entry.us += profile.timeDeltas[index] ?? 0;
    selfUs.set(key, entry);
  });
  return [...selfUs.values()]
    .filter((entry) => !['(idle)', '(program)', '(garbage collector)'].includes(entry.fn))
    .sort((a, b) => b.us - a.us)
    .slice(0, top)
    .map((entry) => ({
      fn: entry.fn,
      source: entry.source,
      selfMs: Math.round(entry.us / 100) / 10,
    }));
}

export interface DragPerfOptions {
  readonly from: string;
  readonly to: string;
  readonly steps: number;
  readonly commit: boolean;
  /** 指定時以 CDP Profiler 錄製拖曳期間的 CPU profile 並寫到此路徑 */
  readonly profilePath?: string;
  /** 逐格記錄拖曳佔位元素（data-dnd-placeholder）的位置，用來檢查排序動畫是否平滑 */
  readonly tracePlaceholder?: boolean;
  /** 到達終點後停留的毫秒數（例如等待懸停展開資料夾） */
  readonly holdMs?: number;
  /** 指定時在停留結束、放開或取消之前截圖到此路徑 */
  readonly screenshotPath?: string;
  /** 終點改為 to 元素左上角加上此位移（px），而非元素中心；用來指到卡片邊緣、間隙或縮排區 */
  readonly toAt?: { x: number; y: number };
}

/** 資料夾插入線有變化的影格：pointerY 為當下滑鼠位置，top／bottom 為顯示插入線的資料夾卡片邊界 */
export interface IndicatorFrame {
  readonly t: number;
  readonly pointerY: number | null;
  readonly group: string | null;
  readonly position: string | null;
  readonly top: number | null;
  readonly bottom: number | null;
  readonly indent: string | null;
}

/** 佔位元素位置有變化的影格：top 含進行中的 translate 動畫，group 為所在書籤清單的資料夾 id */
export interface PlaceholderFrame {
  readonly t: number;
  readonly top: number;
  readonly group: string | null;
  readonly animations: number;
  /** 正在播放位移動畫的資料夾卡片數（跨資料夾時卡片應平滑位移而不是瞬間跳位） */
  readonly cardAnimations: number;
}

export interface ProfileHotspot {
  readonly fn: string;
  readonly source: string;
  readonly selfMs: number;
}

export interface DragPerfResult {
  readonly frames: number;
  readonly durationMs: number;
  readonly avgFrameMs: number;
  readonly p95FrameMs: number;
  readonly maxFrameMs: number;
  readonly framesOver20ms: number;
  readonly longAnimationFrames: number;
  readonly longAnimationFrameMaxMs: number;
  readonly longAnimationFrameBlockingMs: number;
  readonly dragActivated: boolean;
  /** 超過 20ms 的影格：t 為距量測開始的毫秒數 */
  readonly slowFrames: Array<{ t: number; ms: number }>;
  /** 按下滑鼠到拖曳元素真正進入 data-dnd-dragging 的毫秒數 */
  readonly activationDelayMs: number | null;
  /** 長影格（>50ms）明細：t 為距量測開始的毫秒數，scripts 為耗時最多的前幾段程式 */
  readonly longFrames: LongFrameDetail[];
  /** 有錄製 profile 時：自身耗時最多的函式（含擴充 content script） */
  readonly hotspots?: ProfileHotspot[];
  readonly profile?: string;
  readonly placeholderTrace?: PlaceholderFrame[];
  readonly indicatorTrace?: IndicatorFrame[];
  readonly ended: 'canceled' | 'dropped';
  /** 實際按下與放開的座標（檢查起點、終點是否落在預期位置） */
  readonly points: { start: { x: number; y: number }; end: { x: number; y: number } };
}

interface LongFrameScript {
  readonly fn: string;
  readonly source: string;
  readonly invoker: string;
  readonly ms: number;
  readonly forcedLayoutMs: number;
}

interface LongFrameDetail {
  readonly t: number;
  readonly ms: number;
  readonly renderMs: number;
  readonly scripts: LongFrameScript[];
}

interface PageProbeResult {
  readonly pointerDownAt: number | null;
  readonly dragActivatedAt: number | null;
  readonly longFrames: LongFrameDetail[];
  readonly deltas: number[];
  readonly stamps: number[];
  readonly loafs: Array<{ duration: number; blockingDuration: number }>;
  readonly dragActivated: boolean;
  readonly placeholderTrace: PlaceholderFrame[];
  readonly indicatorTrace: IndicatorFrame[];
}

async function centerOf(page: Page, selector: string, scroll: boolean) {
  const target = page.locator(selector).first();
  if ((await target.count()) === 0) throw new Error(`頁面上找不到「${selector}」`);
  return target.evaluate(async (el, shouldScroll) => {
    if (shouldScroll) {
      let visible: Element | null = el;
      while (visible && visible.getBoundingClientRect().width === 0) {
        visible = visible.parentElement ?? ((visible.getRootNode() as ShadowRoot).host || null);
      }
      (visible ?? el).scrollIntoView({ block: 'center' });
      // content-visibility: auto 的卡片要到下一次渲染才排版，位置會再變動；等兩個影格再量
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    const rect = el.getBoundingClientRect();
    // 懸停才出現的元素（例如資料夾拖曳把手）尚未顯示時沒有尺寸：改量最近一個有尺寸的祖先，
    // 先懸停在那裡讓它出現
    let box: Element | null = el;
    while (box && box.getBoundingClientRect().width === 0) {
      box = box.parentElement ?? ((box.getRootNode() as ShadowRoot).host || null);
    }
    const hover = (box ?? el).getBoundingClientRect();
    return {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      left: rect.x,
      top: rect.y,
      hoverX: hover.x + hover.width / 2,
      hoverY: hover.y + hover.height / 2,
    };
  }, scroll);
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

const round = (value: number) => Math.round(value * 10) / 10;

export async function measureDrag(page: Page, options: DragPerfOptions): Promise<DragPerfResult> {
  // 只捲動起點；終點若捲動會讓起點座標失效
  await centerOf(page, options.from, true);
  const target = await centerOf(page, options.to, false);
  const end = options.toAt
    ? { x: target.left + options.toAt.x, y: target.top + options.toAt.y }
    : target;
  // 懸停會改變列內按鈕排列（例如資料夾把手隨動作列出現而位移）：先移到起點，再以懸停後的位置為準
  const hoverPoint = await centerOf(page, options.from, false);
  await page.mouse.move(hoverPoint.hoverX, hoverPoint.hoverY);
  await page.waitForTimeout(50);
  const start = await centerOf(page, options.from, false);

  await page.evaluate((tracePlaceholder) => {
    const probe = {
      placeholderTrace: [] as PlaceholderFrame[],
      indicatorTrace: [] as IndicatorFrame[],
      pointerY: null as number | null,
      deltas: [] as number[],
      stamps: [] as number[],
      origin: performance.now(),
      loafs: [] as Array<{ duration: number; blockingDuration: number }>,
      longFrames: [] as LongFrameDetail[],
      pointerDownAt: null as number | null,
      dragActivatedAt: null as number | null,
      dragActivated: false,
      running: true,
      observer: null as PerformanceObserver | null,
    };
    // 側欄在 open shadow DOM 內，預先收集 shadow root 以偵測 dnd-kit 是否真的進入拖曳
    const roots: ParentNode[] = [document];
    for (const el of document.querySelectorAll('body > *')) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
    }
    let last = performance.now();
    const tick = (now: number) => {
      if (!probe.running) return;
      probe.deltas.push(now - last);
      probe.stamps.push(now - probe.origin);
      last = now;
      if (!probe.dragActivated && roots.some((r) => r.querySelector('[data-dnd-dragging]'))) {
        probe.dragActivated = true;
        probe.dragActivatedAt = now - probe.origin;
      }
      if (tracePlaceholder) {
        let indicator: Element | null = null;
        for (const r of roots) {
          indicator = r.querySelector(
            '.group-container.drop-indicator-before, .group-container.drop-indicator-after, .group-container.drop-indicator-inside',
          );
          if (indicator) break;
        }
        const indicatorRect = indicator?.getBoundingClientRect();
        const frame: IndicatorFrame = {
          t: Math.round(now - probe.origin),
          pointerY: probe.pointerY === null ? null : Math.round(probe.pointerY),
          group: indicator?.getAttribute('data-group-id') ?? null,
          position: indicator
            ? (['before', 'after', 'inside'].find((pos) =>
                indicator!.classList.contains(`drop-indicator-${pos}`),
              ) ?? null)
            : null,
          top: indicatorRect ? Math.round(indicatorRect.top) : null,
          bottom: indicatorRect ? Math.round(indicatorRect.bottom) : null,
          indent:
            (indicator as HTMLElement | null)?.style.getPropertyValue('--drop-indicator-indent') ||
            null,
        };
        const lastIndicator = probe.indicatorTrace.at(-1);
        if (
          !lastIndicator ||
          lastIndicator.group !== frame.group ||
          lastIndicator.position !== frame.position ||
          lastIndicator.top !== frame.top ||
          lastIndicator.indent !== frame.indent
        ) {
          probe.indicatorTrace.push(frame);
        }
        let placeholder: Element | null = null;
        for (const r of roots) {
          placeholder = r.querySelector('[data-dnd-placeholder]');
          if (placeholder) break;
        }
        if (placeholder) {
          const top = Math.round(placeholder.getBoundingClientRect().top);
          const group =
            placeholder.closest('[data-group-id]')?.getAttribute('data-group-id') ?? null;
          // 側欄在 shadow DOM 內，document.getAnimations() 不含 shadow tree 裡的動畫
          const cardAnimations = roots
            .flatMap((r) =>
              'getAnimations' in r ? (r as Document | ShadowRoot).getAnimations() : [],
            )
            .filter(
              (animation) =>
                animation.effect instanceof KeyframeEffect &&
                animation.effect.target instanceof Element &&
                animation.effect.target.matches('.group-container'),
            ).length;
          const previous = probe.placeholderTrace.at(-1);
          if (
            !previous ||
            previous.top !== top ||
            previous.group !== group ||
            previous.cardAnimations !== cardAnimations
          ) {
            probe.placeholderTrace.push({
              t: Math.round(now - probe.origin),
              top,
              group,
              animations: placeholder.getAnimations().length,
              cardAnimations,
            });
          }
        }
      }
      requestAnimationFrame(tick);
    };
    window.addEventListener(
      'pointermove',
      (event) => {
        probe.pointerY = event.clientY;
      },
      { capture: true },
    );
    window.addEventListener(
      'pointerdown',
      () => {
        probe.pointerDownAt ??= performance.now() - probe.origin;
      },
      { capture: true, once: true },
    );
    requestAnimationFrame((now) => {
      last = now;
      requestAnimationFrame(tick);
    });
    try {
      probe.observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const loaf = entry as PerformanceEntry & {
            blockingDuration?: number;
            renderStart?: number;
            scripts?: Array<{
              duration: number;
              forcedStyleAndLayoutDuration?: number;
              sourceFunctionName?: string;
              sourceURL?: string;
              invoker?: string;
            }>;
          };
          probe.loafs.push({
            duration: loaf.duration,
            blockingDuration: loaf.blockingDuration ?? 0,
          });
          const renderStart = loaf.renderStart ?? 0;
          probe.longFrames.push({
            t: Math.round(loaf.startTime - probe.origin),
            ms: Math.round(loaf.duration),
            renderMs: renderStart ? Math.round(loaf.startTime + loaf.duration - renderStart) : 0,
            scripts: (loaf.scripts ?? [])
              .slice()
              .sort((a, b) => b.duration - a.duration)
              .slice(0, 5)
              .map((script) => ({
                fn: script.sourceFunctionName ?? '',
                source: (script.sourceURL ?? '').split('/').slice(-2).join('/'),
                invoker: (script.invoker ?? '').slice(0, 80),
                ms: Math.round(script.duration),
                forcedLayoutMs: Math.round(script.forcedStyleAndLayoutDuration ?? 0),
              })),
          });
        }
      });
      probe.observer.observe({ type: 'long-animation-frame', buffered: false });
    } catch {
      probe.observer = null;
    }
    (window as unknown as { __poexdDragProbe: typeof probe }).__poexdDragProbe = probe;
  }, Boolean(options.tracePlaceholder));

  let cdp: CDPSession | undefined;
  if (options.profilePath) {
    cdp = await page.context().newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }

  const startedAt = Date.now();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= options.steps; i += 1) {
    const t = i / options.steps;
    await page.mouse.move(start.x + (end.x - start.x) * t, start.y + (end.y - start.y) * t);
    await page.waitForTimeout(16);
  }
  if (options.holdMs) await page.waitForTimeout(options.holdMs);
  if (options.screenshotPath) await page.screenshot({ path: options.screenshotPath });
  if (options.commit) {
    await page.mouse.up();
  } else {
    await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  await page.waitForTimeout(400);
  const durationMs = Date.now() - startedAt;

  let hotspots: ProfileHotspot[] | undefined;
  if (cdp && options.profilePath) {
    const { profile } = (await cdp.send('Profiler.stop')) as { profile: CpuProfile };
    await cdp.detach();
    await writeFile(options.profilePath, JSON.stringify(profile));
    hotspots = summarizeProfile(profile);
  }

  const probe = await page.evaluate((): PageProbeResult => {
    const holder = window as unknown as {
      __poexdDragProbe?: PageProbeResult & {
        running: boolean;
        observer: PerformanceObserver | null;
      };
    };
    const current = holder.__poexdDragProbe;
    if (!current) {
      return {
        deltas: [],
        stamps: [],
        loafs: [],
        longFrames: [],
        pointerDownAt: null,
        dragActivatedAt: null,
        dragActivated: false,
        placeholderTrace: [],
        indicatorTrace: [],
      };
    }
    current.running = false;
    current.observer?.disconnect();
    delete holder.__poexdDragProbe;
    return {
      deltas: current.deltas,
      stamps: current.stamps,
      loafs: current.loafs,
      longFrames: current.longFrames,
      pointerDownAt: current.pointerDownAt,
      dragActivatedAt: current.dragActivatedAt,
      dragActivated: current.dragActivated,
      placeholderTrace: current.placeholderTrace,
      indicatorTrace: current.indicatorTrace,
    };
  });

  const sorted = [...probe.deltas].sort((a, b) => a - b);
  const total = probe.deltas.reduce((sum, d) => sum + d, 0);
  return {
    frames: probe.deltas.length,
    durationMs,
    avgFrameMs: round(probe.deltas.length ? total / probe.deltas.length : 0),
    p95FrameMs: round(percentile(sorted, 0.95)),
    maxFrameMs: round(sorted.at(-1) ?? 0),
    framesOver20ms: probe.deltas.filter((d) => d > 20).length,
    longAnimationFrames: probe.loafs.length,
    longAnimationFrameMaxMs: round(Math.max(0, ...probe.loafs.map((l) => l.duration))),
    longAnimationFrameBlockingMs: round(
      probe.loafs.reduce((sum, l) => sum + l.blockingDuration, 0),
    ),
    dragActivated: probe.dragActivated,
    slowFrames: probe.deltas.flatMap((d, i) =>
      d > 20 ? [{ t: Math.round(probe.stamps[i]), ms: round(d) }] : [],
    ),
    activationDelayMs:
      probe.pointerDownAt !== null && probe.dragActivatedAt !== null
        ? Math.round(probe.dragActivatedAt - probe.pointerDownAt)
        : null,
    longFrames: probe.longFrames,
    hotspots,
    profile: options.profilePath,
    placeholderTrace: options.tracePlaceholder ? probe.placeholderTrace : undefined,
    indicatorTrace: options.tracePlaceholder ? probe.indicatorTrace : undefined,
    ended: options.commit ? 'dropped' : 'canceled',
    points: {
      start: { x: Math.round(start.x), y: Math.round(start.y) },
      end: { x: Math.round(end.x), y: Math.round(end.y) },
    },
  };
}
