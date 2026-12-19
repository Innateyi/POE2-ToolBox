import {
  createApp,
  defineComponent,
  effectScope,
  h,
  nextTick,
  type App,
  type Component,
  type EffectScope,
  type InjectionKey,
  type VNodeChild,
} from 'vue';
import { ConfigProvider } from 'reka-ui';
import { vi } from 'vitest';
import {
  cleanupTrackedVueResources,
  getTrackedVueResourceCount,
  trackCleanup,
  type CleanupFn,
} from './vue-cleanup-registry';

export { cleanupTrackedVueResources, getTrackedVueResourceCount, trackCleanup, type CleanupFn };

const realSetImmediate =
  typeof globalThis.setImmediate === 'function' ? globalThis.setImmediate.bind(globalThis) : null;
const realSetTimeout = globalThis.setTimeout.bind(globalThis);

export type ProvideEntry = readonly [InjectionKey<unknown> | string | symbol, unknown];
export type ProvideOption = Record<string | symbol, unknown> | Iterable<ProvideEntry>;

/**
 * Track an existing Vue `App` instance (and optional DOM nodes to remove) for guaranteed
 * unmount/cleanup in `afterEach`, even if a test throws mid-execution.
 */
export function trackMountedApp(app: App, ...nodes: Array<Node | null | undefined>): CleanupFn {
  return trackCleanup(() => {
    try {
      if ((app as App & { _container?: unknown })._container) {
        app.unmount();
      }
    } finally {
      for (const node of nodes) {
        if (node && node.parentNode) {
          node.parentNode.removeChild(node);
        }
      }
    }
  });
}

function applyProvides(app: App, provide?: ProvideOption): void {
  if (!provide) return;
  if (Symbol.iterator in Object(provide)) {
    for (const [key, value] of provide as Iterable<ProvideEntry>) {
      app.provide(key as InjectionKey<unknown>, value);
    }
    return;
  }
  const record = provide as Record<string | symbol, unknown>;
  for (const key of Reflect.ownKeys(record)) {
    app.provide(key as string | symbol, record[key]);
  }
}

export interface MountVueOptions {
  props?: Record<string, unknown>;
  slots?: Record<string, (...args: unknown[]) => VNodeChild>;
  provide?: ProvideOption;
  /**
   * When true, creates a ShadowRoot host with separate `#poexd-app-root` and `#poexd-portal-root`
   * wrapped in Reka UI `<ConfigProvider :teleport-to="portalRoot" :scroll-body="false">`.
   */
  shadowPortal?: boolean;
  /** Optional host element id when `shadowPortal` is true (e.g. `poexd-sidebar-container`). */
  shadowHostId?: string;
}

export interface MountedVueResult {
  app: App;
  container: HTMLElement;
  host: HTMLElement;
  shadowRoot: ShadowRoot | null;
  portalRoot: HTMLElement | null;
  unmount: CleanupFn;
}

/**
 * Mount a Vue component into a managed DOM container with guaranteed `afterEach` unmount and
 * DOM removal (including if `app.mount()` throws). Supports optional ShadowRoot + Reka
 * `ConfigProvider` portal isolation.
 */
export function mountVue(component: Component, options: MountVueOptions = {}): MountedVueResult {
  const createdNodes: HTMLElement[] = [];
  let host: HTMLElement;
  let container: HTMLElement;
  let shadowRoot: ShadowRoot | null = null;
  let portalRoot: HTMLElement | null = null;

  if (options.shadowPortal) {
    host = document.createElement('div');
    if (options.shadowHostId) host.id = options.shadowHostId;
    document.body.appendChild(host);
    createdNodes.push(host);

    shadowRoot = host.attachShadow({ mode: 'open' });
    const uiContainer = document.createElement('div');
    shadowRoot.appendChild(uiContainer);

    container = document.createElement('div');
    container.id = 'poexd-app-root';
    uiContainer.appendChild(container);

    portalRoot = document.createElement('div');
    portalRoot.id = 'poexd-portal-root';
    uiContainer.appendChild(portalRoot);
  } else {
    container = document.createElement('div');
    document.body.appendChild(container);
    createdNodes.push(container);
    host = container;
  }

  const renderChild = () => h(component, options.props ?? null, options.slots);
  const Root = portalRoot
    ? defineComponent({
        name: 'VueTestHost',
        setup() {
          const target = portalRoot!;
          return () =>
            h(ConfigProvider, { teleportTo: target, scrollBody: false }, () => [renderChild()]);
        },
      })
    : defineComponent({
        name: 'VueTestHost',
        setup() {
          return renderChild;
        },
      });

  const app = createApp(Root);
  applyProvides(app, options.provide);
  const unmount = trackMountedApp(app, ...createdNodes);

  let mountError: unknown;
  let hasMountError = false;
  app.config.errorHandler = (err) => {
    if (!hasMountError) {
      hasMountError = true;
      mountError = err;
    }
  };

  try {
    app.mount(container);
  } catch (error) {
    unmount();
    throw error;
  }

  if (hasMountError) {
    unmount();
    throw mountError;
  }

  return { app, container, host, shadowRoot, portalRoot, unmount };
}

export interface WithSetupOptions {
  provide?: ProvideOption;
}

export interface WithSetupResult<T> {
  result: T;
  app: App;
  unmount: CleanupFn;
}

/**
 * Execute a composable inside a mounted host component `setup()` so lifecycle hooks
 * (`onMounted`, `onUnmounted`) and `inject()` behave identically to production.
 * Automatically unmounts in `afterEach` (and cleans up immediately if `composable()` throws).
 */
export function withSetup<T>(
  composable: () => T,
  options: WithSetupOptions = {},
): WithSetupResult<T> {
  let result!: T;
  let captured = false;
  let setupError: unknown;
  let hasSetupError = false;

  const Host = defineComponent({
    name: 'WithSetupHost',
    setup() {
      try {
        result = composable();
        captured = true;
      } catch (error) {
        hasSetupError = true;
        setupError = error;
      }
      return () => null;
    },
  });

  const app = createApp(Host);
  applyProvides(app, options.provide);
  const unmount = trackMountedApp(app);

  try {
    app.mount(document.createElement('div'));
  } catch (error) {
    unmount();
    throw error;
  }

  if (hasSetupError) {
    unmount();
    throw setupError;
  }

  if (!captured) {
    unmount();
    throw new Error('withSetup failed to execute composable inside setup()');
  }

  return { result, app, unmount };
}

export interface RunInScopeResult<T> {
  result: T;
  scope: EffectScope;
  stop: CleanupFn;
}

/**
 * Execute a composable or reactive setup inside a Vue `effectScope()` that is automatically
 * stopped in `afterEach`, preventing watchers on global refs from leaking across tests.
 */
export function runInScope<T>(fn: () => T): RunInScopeResult<T> {
  const scope = effectScope();
  const stop = trackCleanup(() => scope.stop());
  try {
    const result = scope.run(fn) as T;
    return { result, scope, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/**
 * Deterministically flush pending microtasks, Vue reactive updates, and a macrotask turn
 * (without arbitrary `setTimeout(50)` sleeps). Safe under both real and fake Vitest timers.
 */
export async function flushPromises(cycles = 2): Promise<void> {
  const isFake = vi.isFakeTimers();
  for (let i = 0; i < cycles; i += 1) {
    await nextTick();
    await Promise.resolve();
    if (!isFake) {
      await new Promise<void>((resolve) => {
        if (realSetImmediate) {
          realSetImmediate(resolve);
        } else {
          realSetTimeout(resolve, 0);
        }
      });
    }
    await nextTick();
  }
}

export interface SelectRekaOptionConfig {
  /** Root element containing teleported `[data-slot="select-item"]` nodes (defaults to `document.body`). */
  portalRoot?: ParentNode;
  /** Optional text matcher fallback when matching by label instead of `data-value`. */
  matchText?: string;
}

/**
 * Pick an already-open Reka UI `<SelectItem>` from the portal root without duplicating
 * the 6-event happy-dom workaround across suites.
 */
export async function pickRekaSelectItem(
  value: string,
  config: SelectRekaOptionConfig = {},
): Promise<HTMLElement> {
  const root = config.portalRoot ?? document.body;
  const item = await vi.waitFor(() => {
    const candidates = Array.from(root.querySelectorAll<HTMLElement>('[data-slot="select-item"]'));
    const found = candidates.find(
      (candidate) =>
        candidate.getAttribute('data-value') === value ||
        (config.matchText !== undefined && candidate.textContent?.includes(config.matchText)),
    );
    if (!found) {
      throw new Error(`Reka select item "${value}" not found in portal`);
    }
    return found;
  });

  const EventCtor = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
  item.focus?.();
  item.dispatchEvent(new EventCtor('pointerdown', { bubbles: true, cancelable: true }));
  item.dispatchEvent(new EventCtor('pointerup', { bubbles: true, cancelable: true }));
  item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  item.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  await flushPromises();
  return item;
}

/**
 * Open a Reka UI `<SelectTrigger>` and select the matching `<SelectItem>` from its portal.
 */
export async function selectRekaOption(
  trigger: HTMLElement,
  value: string,
  config: SelectRekaOptionConfig = {},
): Promise<HTMLElement> {
  trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  trigger.click();
  await flushPromises();
  return pickRekaSelectItem(value, config);
}
