// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createApp,
  defineComponent,
  h,
  nextTick,
  provide,
  ref,
  shallowRef,
  type Component,
} from 'vue';
import { ConfigProvider } from 'reka-ui';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import ItemTypeSelectorPanel, {
  type TypeSelectorGroup,
} from '@/components/sidebar/ItemTypeSelectorPanel.vue';
import BookmarkFolderNode from '@/components/sidebar/BookmarkFolderNode.vue';
import { BOOKMARK_PANE_CONTEXT_KEY } from '@/components/sidebar/bookmark-tree';
import { createBookmarkWorkspace } from '@/components/sidebar/bookmark-workspace';
import { createFakeBookmarkWorkspaceHost } from '@/components/sidebar/bookmark-workspace/fake-host';
import type { Bookmark, BookmarkGroup } from '@/components/sidebar/bookmark-types';
import PobBuildImportDialog from '@/components/sidebar/pob-build/PobBuildImportDialog.vue';
import StatGroupTemplateToolbar from '@/components/sidebar/stat-group-templates/StatGroupTemplateToolbar.vue';
import ResultBoardMinCountStepper from '@/components/sidebar/result-board/ResultBoardMinCountStepper.vue';
import SimilarBudgetField from '@/components/similar-search/SimilarBudgetField.vue';
import SimilarDraftEditor from '@/components/similar-search/SimilarDraftEditor.vue';
import SimilarDraftStatRow from '@/components/similar-search/SimilarDraftStatRow.vue';
import type { CriteriaOverlayManager } from '@/entrypoints/content/logic/criteria-overlay-manager';
import { setActiveDisplayLocalePreference } from '@/utils/i18n';
import { isImeComposing, runIfNotComposing } from '@/utils/ime';
import type { DraftStat, SimilarBudget, SimilarSearchDraft } from '@/utils/similar-item-search';
import { createFakeBookmarkModel } from './helpers/fake-bookmark-model';

const mountedCleanups: Array<() => void> = [];

function mountComponent(root: Component): { container: HTMLElement; unmount: () => void } {
  const container = document.createElement('div');
  document.body.append(container);
  const app = createApp(root);
  app.mount(container);
  const unmount = () => {
    app.unmount();
    container.remove();
  };
  mountedCleanups.push(unmount);
  return { container, unmount };
}

function createImeKeydown(
  key: string,
  options: { isComposing?: boolean; keyCode?: number } = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    isComposing: options.isComposing ?? false,
  });
  if (options.keyCode !== undefined) {
    Object.defineProperty(event, 'keyCode', { value: options.keyCode });
  }
  return event;
}

async function typeIntoInput(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

async function simulateNumberBadInput(input: HTMLInputElement): Promise<void> {
  Object.defineProperty(input, 'validity', {
    value: { badInput: true },
    configurable: true,
  });
  await typeIntoInput(input, '');
}

function clearMockValidity(input: HTMLInputElement): void {
  Object.defineProperty(input, 'validity', {
    value: { badInput: false },
    configurable: true,
  });
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
  await nextTick();
}

beforeEach(() => {
  setActiveDisplayLocalePreference('zh-TW');
});

afterEach(() => {
  while (mountedCleanups.length > 0) {
    mountedCleanups.pop()?.();
  }
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('utils/ime', () => {
  it('detects standard isComposing and legacy keyCode 229', () => {
    expect(isImeComposing(createImeKeydown('Enter', { isComposing: true }))).toBe(true);
    expect(isImeComposing(createImeKeydown('Enter', { keyCode: 229 }))).toBe(true);
    expect(isImeComposing(createImeKeydown('Enter'))).toBe(false);
  });

  it('skips action and leaves event untouched during composition, and runs normally otherwise', () => {
    const action = vi.fn();
    const composingEvent = createImeKeydown('Escape', { isComposing: true });
    runIfNotComposing(composingEvent, action, { stop: true, prevent: true });
    expect(action).not.toHaveBeenCalled();
    expect(composingEvent.defaultPrevented).toBe(false);

    const normalEvent = createImeKeydown('Escape');
    runIfNotComposing(normalEvent, action, { stop: true, prevent: true });
    expect(action).toHaveBeenCalledTimes(1);
    expect(normalEvent.defaultPrevented).toBe(true);
  });
});

describe('Input & Button exposed focus/select contract', () => {
  it('exposes focus() and select() on Input without .$el casts', async () => {
    const inputCompRef = shallowRef<InstanceType<typeof Input> | null>(null);
    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () => h(Input, { ref: inputCompRef, modelValue: '混沌石' });
        },
      }),
    );
    await nextTick();

    const nativeInput = container.querySelector<HTMLInputElement>('input')!;
    const selectSpy = vi.spyOn(nativeInput, 'select');
    inputCompRef.value?.focus();
    expect(document.activeElement).toBe(nativeInput);

    inputCompRef.value?.select();
    expect(selectSpy).toHaveBeenCalledTimes(1);
  });

  it('exposes focus() on Button without .$el casts', async () => {
    const buttonCompRef = shallowRef<InstanceType<typeof Button> | null>(null);
    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () => h(Button, { ref: buttonCompRef }, () => '下一步');
        },
      }),
    );
    await nextTick();

    const nativeButton = container.querySelector<HTMLButtonElement>('button')!;
    buttonCompRef.value?.focus({ preventScroll: true });
    expect(document.activeElement).toBe(nativeButton);
  });
});

describe('CJK IME Enter / Esc guards', () => {
  it('ItemTypeSelectorPanel ignores Enter and arrows during IME composition and focuses via exposed focus()', async () => {
    const onSelect = vi.fn();
    const groups: TypeSelectorGroup[] = [
      {
        groupLabel: '防具',
        singleOptions: [
          { key: 'body-armour', label: '胸甲', fullLabel: '胸甲' },
          { key: 'helmet', label: '頭盔', fullLabel: '頭盔' },
        ],
      },
    ];
    const panelRef = shallowRef<InstanceType<typeof ItemTypeSelectorPanel> | null>(null);
    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(ItemTypeSelectorPanel, {
              ref: panelRef,
              searchQuery: '',
              activeCategory: 'body-armour',
              groupedAvailableTypes: groups,
              recentOptions: [],
              onSelect,
            });
        },
      }),
    );
    await nextTick();

    const input = container.querySelector<HTMLInputElement>('input')!;
    panelRef.value?.focusSearchInput();
    expect(document.activeElement).toBe(input);

    const composingDown = createImeKeydown('ArrowDown', { isComposing: true });
    input.dispatchEvent(composingDown);
    const composingEnter = createImeKeydown('Enter', { isComposing: true });
    input.dispatchEvent(composingEnter);
    const keyCode229Enter = createImeKeydown('Enter', { keyCode: 229 });
    input.dispatchEvent(keyCode229Enter);
    await nextTick();

    expect(onSelect).not.toHaveBeenCalled();
    expect(composingDown.defaultPrevented).toBe(false);
    expect(composingEnter.defaultPrevented).toBe(false);

    input.dispatchEvent(createImeKeydown('ArrowDown'));
    await nextTick();
    input.dispatchEvent(createImeKeydown('Enter'));
    await nextTick();
    expect(onSelect).toHaveBeenCalledWith('helmet');
  });

  it('BookmarkFolderNode & BookmarkRow ignore composing Enter/Esc and guard concurrent async rename saves', async () => {
    const folder: BookmarkGroup = { id: 'g-1', name: '通貨', order: 0 };
    const bookmark: Bookmark = {
      id: 'bm-1',
      name: '神聖石',
      url: 'https://pathofexile.com/trade/search/Standard/abc',
      groupId: 'g-1',
      searchRecordId: 'abc',
      order: 0,
    };

    let resolveRename!: (ok: boolean) => void;
    const renameCalls: unknown[] = [];
    const host = createFakeBookmarkWorkspaceHost();
    const model = createFakeBookmarkModel({ groups: [folder], bookmarks: [bookmark] });
    const origExecute = model.execute.bind(model);
    model.execute = ((intent: Parameters<typeof model.execute>[0]) => {
      if (intent.type === 'rename-group' || intent.type === 'rename-bookmark') {
        renameCalls.push(intent);
        return new Promise((resolve) => {
          resolveRename = (ok) => {
            if (ok) {
              void origExecute(intent).then(resolve);
            } else {
              resolve({ ok: false, error: { code: 'storage-failure', message: 'failed' } });
            }
          };
        });
      }
      return origExecute(intent as never);
    }) as typeof model.execute;

    const workspace = createBookmarkWorkspace(host, { version: 'poe1', model });
    workspace.editing.startRenameGroup(folder);
    workspace.editing.setEditingGroupName('新通貨');

    const { container } = mountComponent(
      defineComponent({
        setup() {
          provide(BOOKMARK_PANE_CONTEXT_KEY, {
            tree: workspace.tree,
            editing: workspace.editing,
            menus: workspace.menus,
            actions: workspace.actions,
            preview: workspace.preview,
          });
          return () => h(BookmarkFolderNode, { node: { folder, depth: 0 } });
        },
      }),
    );
    await nextTick();

    const folderInput = container.querySelector<HTMLInputElement>('.group-header-row input')!;
    expect(folderInput).toBeTruthy();

    // Composing Enter / Esc must not save or cancel
    const composingEnter = createImeKeydown('Enter', { isComposing: true });
    folderInput.dispatchEvent(composingEnter);
    const composingEsc = createImeKeydown('Escape', { isComposing: true });
    folderInput.dispatchEvent(composingEsc);
    await nextTick();
    expect(renameCalls).toHaveLength(0);
    expect(workspace.editing.editingGroupId.value).toBe('g-1');
    expect(composingEnter.defaultPrevented).toBe(false);
    expect(composingEsc.defaultPrevented).toBe(false);

    // Non-composing Enter followed immediately by blur while async save is in flight must save once
    folderInput.dispatchEvent(createImeKeydown('Enter'));
    folderInput.dispatchEvent(new FocusEvent('blur'));
    await nextTick();
    expect(renameCalls).toHaveLength(1);

    resolveRename(true);
    await flushMicrotasks();
    expect(workspace.editing.editingGroupId.value).toBeNull();

    // Same IME guard + in-flight dedupe for BookmarkRow
    workspace.editing.startRenameBookmark(bookmark);
    workspace.editing.setEditingBookmarkName('混沌石');
    await nextTick();

    const rowInput = container.querySelector<HTMLInputElement>('.bookmark-row-item input')!;
    expect(rowInput).toBeTruthy();
    rowInput.dispatchEvent(createImeKeydown('Enter', { keyCode: 229 }));
    rowInput.dispatchEvent(createImeKeydown('Escape', { isComposing: true }));
    await nextTick();
    expect(renameCalls).toHaveLength(1);
    expect(workspace.editing.editingBookmarkId.value).toBe('bm-1');

    rowInput.dispatchEvent(createImeKeydown('Enter'));
    rowInput.dispatchEvent(new FocusEvent('blur'));
    await nextTick();
    expect(renameCalls).toHaveLength(2);

    resolveRename(true);
    await flushMicrotasks();
    expect(workspace.editing.editingBookmarkId.value).toBeNull();
  });

  it('PobBuildImportDialog ignores Enter during IME composition and submits on normal Enter', async () => {
    const onSubmit = vi.fn();
    const portal = document.createElement('div');
    document.body.append(portal);

    mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(ConfigProvider, { teleportTo: portal, scrollBody: false }, () =>
              h(PobBuildImportDialog, {
                open: true,
                isBusy: false,
                errorKey: null,
                onSubmit,
              }),
            );
        },
      }),
    );
    await nextTick();

    const codeInput = portal.querySelector<HTMLInputElement>('[data-pob-build-input]')!;
    const nameInput = portal.querySelector<HTMLInputElement>('[data-pob-build-name-input]')!;
    await typeIntoInput(codeInput, 'https://pobb.in/example');
    await typeIntoInput(nameInput, '拓荒流派');

    const composingEnter = createImeKeydown('Enter', { isComposing: true });
    nameInput.dispatchEvent(composingEnter);
    await nextTick();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(composingEnter.defaultPrevented).toBe(false);

    nameInput.dispatchEvent(createImeKeydown('Enter'));
    await nextTick();
    expect(onSubmit).toHaveBeenCalledWith('https://pobb.in/example', '拓荒流派');
  });

  it('StatGroupTemplateToolbar ignores Escape during IME composition and closes search on normal Escape', async () => {
    const query = shallowRef('抗性');
    const manager = {
      version: 'poe1',
      templates: ref([]),
      canUndo: ref(false),
      busy: ref(false),
      beginSaveTemplate: vi.fn(),
      undo: vi.fn(),
      exportTemplates: vi.fn(() => '[]'),
      clearTemplates: vi.fn(),
    } as unknown as CriteriaOverlayManager;

    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(StatGroupTemplateToolbar, {
              manager,
              canSave: true,
              query: query.value,
              'onUpdate:query': (value: string) => {
                query.value = value;
              },
            });
        },
      }),
    );
    await nextTick();

    const toggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-test="stat-group-template-search-toggle"]',
    )!;
    toggleBtn.click();
    await nextTick();

    const searchInput = container.querySelector<HTMLInputElement>(
      '[data-test="stat-group-template-search"]',
    )!;
    expect(document.activeElement).toBe(searchInput);

    const composingEsc = createImeKeydown('Escape', { isComposing: true });
    searchInput.dispatchEvent(composingEsc);
    await nextTick();
    expect(composingEsc.defaultPrevented).toBe(false);
    expect(query.value).toBe('抗性');
    expect(container.querySelector('[data-test="stat-group-template-search"]')).not.toBeNull();

    searchInput.dispatchEvent(createImeKeydown('Escape'));
    await nextTick();
    expect(query.value).toBe('');
    expect(container.querySelector('[data-test="stat-group-template-search"]')).toBeNull();
  });
});

describe('Numeric Input passive v-model sync without stale text on re-render', () => {
  it('ResultBoardMinCountStepper reverts invalid and below-min edits consistently across re-renders', async () => {
    const count = shallowRef(2);
    const bump = shallowRef(0);
    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h('div', { 'data-bump': bump.value }, [
              h(ResultBoardMinCountStepper, {
                min: 2,
                modelValue: count.value,
                'onUpdate:modelValue': (value: number) => {
                  count.value = value;
                },
              }),
            ]);
        },
      }),
    );
    await nextTick();

    const input = container.querySelector<HTMLInputElement>('[data-board-min-count]')!;
    expect(input.value).toBe('2');

    // Invalid non-numeric text while model is already at min=2
    await typeIntoInput(input, 'abc');
    expect(count.value).toBe(2);
    input.dispatchEvent(new FocusEvent('blur'));
    await nextTick();
    expect(input.value).toBe('2');

    // Trigger parent re-render — stale "abc" must not return
    bump.value += 1;
    await nextTick();
    expect(input.value).toBe('2');

    // Backspace clearing then typing a valid multi-digit value works
    await typeIntoInput(input, '');
    expect(input.value).toBe('');
    await typeIntoInput(input, '12');
    expect(count.value).toBe(12);
    expect(input.value).toBe('12');
  });

  it('SimilarBudgetField reverts invalid/non-positive values without stale passive Input state on re-render', async () => {
    const budget = shallowRef<SimilarBudget | undefined>({ max: 50, currency: 'chaos' });
    const disabled = shallowRef(false);
    const updates: Array<SimilarBudget | undefined> = [];

    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(SimilarBudgetField, {
              budget: budget.value,
              disabled: disabled.value,
              onUpdate: (next: SimilarBudget | undefined) => {
                updates.push(next);
                budget.value = next;
              },
            });
        },
      }),
    );
    await nextTick();

    const input = container.querySelector<HTMLInputElement>('[data-similar-budget-max]')!;
    expect(input.value).toBe('50');

    // Enter invalid non-numeric text (browser sets input.value = '' & validity.badInput = true) -> reverts to 50
    await simulateNumberBadInput(input);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    clearMockValidity(input);
    await nextTick();
    expect(input.value).toBe('50');
    expect(updates).toHaveLength(0);

    // Re-render via disabled prop -> must stay 50, never revert to stale 'abc'
    disabled.value = true;
    await nextTick();
    disabled.value = false;
    await nextTick();
    expect(input.value).toBe('50');

    // Enter negative amount when budget is undefined -> stays empty after re-render
    budget.value = undefined;
    await nextTick();
    expect(input.value).toBe('');
    await typeIntoInput(input, '-5');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(input.value).toBe('');
    disabled.value = true;
    await nextTick();
    expect(input.value).toBe('');
  });

  it('SimilarDraftEditor clamps out-of-range tolerance and reverts invalid property bounds cleanly across re-renders', async () => {
    const draft = shallowRef<SimilarSearchDraft>({
      version: 'poe1',
      category: 'armour.chest',
      baseType: 'Astral Plate',
      scope: 'category',
      goal: 'comparable',
      tolerance: 100,
      status: 'securable',
      stats: [],
      properties: [{ id: 'ar', value: 500, enabled: true, threshold: 400, customized: false }],
    });
    const disabled = shallowRef(false);

    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(SimilarDraftEditor, {
              draft: draft.value,
              disabled: disabled.value,
              onUpdate: (updater: (current: SimilarSearchDraft) => SimilarSearchDraft) => {
                draft.value = updater(draft.value);
              },
            });
        },
      }),
    );
    await nextTick();

    const toleranceInput = container.querySelector<HTMLInputElement>('[data-similar-tolerance]')!;
    expect(toleranceInput.value).toBe('100');

    // Typing 150 while already at max 100 must clamp and stay '100' after re-render
    await typeIntoInput(toleranceInput, '150');
    toleranceInput.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(toleranceInput.value).toBe('100');
    disabled.value = true;
    await nextTick();
    disabled.value = false;
    await nextTick();
    expect(toleranceInput.value).toBe('100');

    // Property bound invalid input (badInput) must not clear threshold and reverts to 400 across re-renders
    const propMinInput = container.querySelector<HTMLInputElement>(
      '[data-property-bound][data-bound="min"]',
    )!;
    expect(propMinInput.value).toBe('400');
    await simulateNumberBadInput(propMinInput);
    expect(draft.value.properties[0].threshold).toBe(400);
    propMinInput.dispatchEvent(new FocusEvent('blur'));
    clearMockValidity(propMinInput);
    await nextTick();
    expect(propMinInput.value).toBe('400');
    disabled.value = true;
    await nextTick();
    expect(propMinInput.value).toBe('400');
  });

  it('SimilarDraftStatRow reverts invalid stat bound on blur without stale passive Input state', async () => {
    const stat = shallowRef<DraftStat>({
      key: 'explicit.stat_1',
      id: 'explicit.stat_1',
      text: '+100 to maximum Life',
      value: 100,
      threshold: 80,
      role: 'reference',
      domain: 'any',
      customized: false,
      pseudo: false,
    });
    const disabled = shallowRef(false);
    const commits: Array<[string, number | undefined]> = [];

    const { container } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(SimilarDraftStatRow, {
              stat: stat.value,
              disabled: disabled.value,
              onCommitBound: (field: string, value: number | undefined) => {
                commits.push([field, value]);
              },
            });
        },
      }),
    );
    await nextTick();

    const minInput = container.querySelector<HTMLInputElement>(
      '[data-stat-bound][data-bound="min"]',
    )!;
    expect(minInput.value).toBe('80');

    await simulateNumberBadInput(minInput);
    expect(commits).toHaveLength(0);
    minInput.dispatchEvent(new FocusEvent('blur'));
    clearMockValidity(minInput);
    await nextTick();
    expect(minInput.value).toBe('80');
    expect(commits).toHaveLength(0);

    disabled.value = true;
    await nextTick();
    expect(minInput.value).toBe('80');
  });
});
