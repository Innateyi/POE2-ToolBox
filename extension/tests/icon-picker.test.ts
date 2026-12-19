// @vitest-environment happy-dom
import { createApp, h, nextTick, shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import IconPickerClassGroups from '@/components/sidebar/icon-picker/IconPickerClassGroups.vue';
import IconPickerImageGrid from '@/components/sidebar/icon-picker/IconPickerImageGrid.vue';
import IconPickerTabs from '@/components/sidebar/icon-picker/IconPickerTabs.vue';

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function mount(render: () => ReturnType<typeof h>): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = createApp({ render });
  app.mount(el);
  cleanup = () => {
    app.unmount();
    el.remove();
  };
  return el;
}

describe('shared icon picker parts', () => {
  it('switches underline tabs through v-model and marks the active tab', async () => {
    const active = shallowRef('a');
    const root = mount(() =>
      h(IconPickerTabs, {
        tabs: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        modelValue: active.value,
        'onUpdate:modelValue': (value: string) => {
          active.value = value;
        },
      }),
    );
    const tabB = root.querySelector<HTMLButtonElement>('[data-tab="b"]')!;
    expect(tabB.getAttribute('aria-selected')).toBe('false');
    tabB.click();
    await nextTick();
    expect(active.value).toBe('b');
    expect(tabB.getAttribute('aria-selected')).toBe('true');
    expect(tabB.className).toContain('border-primary');
    expect(root.querySelector('[data-tab="a"]')!.className).toContain('border-transparent');
  });

  it('renders full-size image cells, highlights the selected icon and emits select', () => {
    const onSelect = vi.fn();
    const root = mount(() =>
      h(IconPickerImageGrid, {
        items: [
          { id: 'x', url: 'x.webp', label: 'X' },
          { id: 'y', url: 'y.webp', label: 'Y' },
        ],
        selectedId: 'y',
        onSelect,
      }),
    );
    const cells = root.querySelectorAll<HTMLButtonElement>('[data-icon-id]');
    expect(cells).toHaveLength(2);
    expect(cells[1].className).toContain('ring-primary');
    expect(cells[0].querySelector('img')!.className).toContain('size-full');
    cells[0].click();
    expect(onSelect).toHaveBeenCalledWith('x');
  });

  it('renders each base class with its ascendancies in its own section and emits select', () => {
    const onSelect = vi.fn();
    const root = mount(() =>
      h(IconPickerClassGroups, {
        groups: [
          {
            id: 'poe2:class:Duelist',
            label: '決鬥者',
            items: [
              { id: 'poe2:class:Duelist', url: 'duelist.webp', label: '決鬥者' },
              { id: 'poe2:asc:Master at Arms', url: 'master.webp', label: '萬兵之主' },
              { id: 'poe2:asc:Knight', url: 'knight.webp', label: '斷罪驍騎' },
            ],
          },
          {
            id: 'poe2:class:Shadow',
            label: '暗影刺客',
            items: [
              { id: 'poe2:class:Shadow', url: 'shadow.webp', label: '暗影刺客' },
              { id: 'poe2:asc:Assassin', url: 'assassin.webp', label: '刺客' },
              { id: 'poe2:asc:Infiltrator', url: 'infiltrator.webp', label: '潛伏者' },
            ],
          },
        ],
        selectedId: 'poe2:asc:Knight',
        onSelect,
      }),
    );

    const sections = root.querySelectorAll<HTMLElement>('[data-class-group]');
    expect(sections).toHaveLength(2);
    expect(sections[0].dataset.classGroup).toBe('poe2:class:Duelist');
    expect(sections[1].dataset.classGroup).toBe('poe2:class:Shadow');

    const duelistButtons = sections[0].querySelectorAll<HTMLButtonElement>('[data-icon-id]');
    expect(Array.from(duelistButtons, (btn) => btn.dataset.iconId)).toEqual([
      'poe2:class:Duelist',
      'poe2:asc:Master at Arms',
      'poe2:asc:Knight',
    ]);
    expect(duelistButtons[2].className).toContain('ring-primary');

    const shadowButtons = sections[1].querySelectorAll<HTMLButtonElement>('[data-icon-id]');
    expect(Array.from(shadowButtons, (btn) => btn.dataset.iconId)).toEqual([
      'poe2:class:Shadow',
      'poe2:asc:Assassin',
      'poe2:asc:Infiltrator',
    ]);

    shadowButtons[2].click();
    expect(onSelect).toHaveBeenCalledWith('poe2:asc:Infiltrator');
  });
});
