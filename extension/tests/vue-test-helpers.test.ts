// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  defineComponent,
  h,
  inject,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type InjectionKey,
} from 'vue';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  cleanupTrackedVueResources,
  flushPromises,
  getTrackedVueResourceCount,
  mountVue,
  runInScope,
  selectRekaOption,
  withSetup,
} from './helpers/vue-test';

describe('Vue test helpers', () => {
  it('tracks mountVue components and drains mounted apps and DOM nodes on cleanup', () => {
    const unmountSpy = vi.fn();
    const Child = defineComponent({
      props: { label: { type: String, required: true } },
      setup(props) {
        onUnmounted(unmountSpy);
        return () => h('div', { 'data-test': 'mounted-label' }, props.label);
      },
    });

    const { container } = mountVue(Child, { props: { label: 'Hello' } });
    expect(container.querySelector('[data-test="mounted-label"]')?.textContent).toBe('Hello');
    expect(getTrackedVueResourceCount()).toBe(1);
    expect(unmountSpy).not.toHaveBeenCalled();

    cleanupTrackedVueResources();
    expect(unmountSpy).toHaveBeenCalledTimes(1);
    expect(getTrackedVueResourceCount()).toBe(0);
    expect(document.body.querySelector('[data-test="mounted-label"]')).toBeNull();
  });

  it('cleans up created DOM nodes and rethrows when a mounted component throws during setup', () => {
    const Broken = defineComponent({
      setup() {
        throw new Error('boom-in-mount');
      },
      render: () => null,
    });

    const initialBodyChildren = document.body.children.length;
    expect(() => mountVue(Broken)).toThrow('boom-in-mount');
    expect(getTrackedVueResourceCount()).toBe(0);
    expect(document.body.children.length).toBe(initialBodyChildren);
  });

  it('supports withSetup with typed InjectionKey provides, lifecycle hooks, and error propagation', () => {
    const tokenKey: InjectionKey<string> = Symbol('token');
    const mounted = vi.fn();
    const unmounted = vi.fn();

    const { result, unmount } = withSetup(
      () => {
        const value = inject(tokenKey);
        onMounted(mounted);
        onUnmounted(unmounted);
        return { value };
      },
      { provide: [[tokenKey, 'injected-ok']] },
    );

    expect(result.value).toBe('injected-ok');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();

    unmount();
    expect(unmounted).toHaveBeenCalledTimes(1);
    expect(getTrackedVueResourceCount()).toBe(0);

    expect(() =>
      withSetup(() => {
        throw new Error('boom-in-composable');
      }),
    ).toThrow('boom-in-composable');
    expect(getTrackedVueResourceCount()).toBe(0);
  });

  it('disposes watchers registered inside runInScope automatically', async () => {
    const source = ref(0);
    const seen: number[] = [];

    const { stop } = runInScope(() => {
      watch(source, (v) => seen.push(v), { flush: 'sync' });
    });

    source.value = 1;
    expect(seen).toEqual([1]);

    stop();
    source.value = 2;
    expect(seen).toEqual([1]);
  });

  it('flushes promises deterministically under both real and fake timers', async () => {
    let resolved = false;
    Promise.resolve()
      .then(() => Promise.resolve())
      .then(() => {
        resolved = true;
      });
    await flushPromises();
    expect(resolved).toBe(true);

    vi.useFakeTimers();
    try {
      let fakeResolved = false;
      Promise.resolve()
        .then(() => Promise.resolve())
        .then(() => {
          fakeResolved = true;
        });
      await flushPromises();
      expect(fakeResolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('selects options from a Reka UI Select portal inside shadowPortal', async () => {
    const selected = ref('a');
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            Select,
            {
              modelValue: selected.value,
              'onUpdate:modelValue': (v: unknown) => {
                selected.value = String(v);
              },
            },
            () => [
              h(SelectTrigger, null, () => h(SelectValue)),
              h(SelectContent, null, () => [
                h(SelectItem, { value: 'a' }, () => 'Alpha'),
                h(SelectItem, { value: 'b' }, () => 'Beta'),
              ]),
            ],
          );
      },
    });

    const { container, portalRoot } = mountVue(Host, { shadowPortal: true });
    await flushPromises();

    const trigger = container.querySelector<HTMLElement>('[data-slot="select-trigger"]')!;
    expect(trigger).not.toBeNull();
    await selectRekaOption(trigger, 'b', { portalRoot: portalRoot! });

    expect(selected.value).toBe('b');
  });
});
