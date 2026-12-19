// @vitest-environment happy-dom
/**
 * 裝備欄檢視的武器組切換：PoB 的第一組（主副手）、第二組（Swap）與第三組（Set 3，
 * 昇華「獲得額外武器組」）。切換鈕只在有兩組以上時出現，選取的組別消失時退回第一組。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, shallowRef, type App, type Component } from 'vue';
import type { ShoppingRow } from '@/components/sidebar/pob-build/pob-build-view';
import { resetI18nStateForTests } from '@/utils/i18n';

const weaponRow = (key: string, label: string, slot: string): ShoppingRow => ({
  key,
  kind: 'equipment',
  label,
  englishName: label,
  slot,
  rarity: 'RARE',
  mods: [],
  searchBase: { type: key },
  query: { type: key },
  done: false,
  filters: [],
  pseudo: false,
  searchCustomized: false,
  searchOverride: false,
});

describe('PobGearView：武器組切換', () => {
  let PobGearView: Component;
  let app: App | undefined;
  let container: HTMLElement;
  const rows = shallowRef<ShoppingRow[]>([]);
  let weaponSetChanges = 0;

  beforeAll(async () => {
    PobGearView = (await import('@/components/sidebar/pob-build/PobGearView.vue')).default;
  }, 60_000);

  beforeEach(() => {
    resetI18nStateForTests('zh-TW');
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
  });

  const mount = async (initial: ShoppingRow[]) => {
    rows.value = initial;
    weaponSetChanges = 0;
    app = createApp({
      render: () =>
        h(PobGearView, {
          rows: rows.value,
          onWeaponSetChange: () => {
            weaponSetChanges += 1;
          },
        }),
    });
    app.mount(container);
    await nextTick();
  };
  const query = (selector: string) => container.querySelector<HTMLElement>(selector);
  const setButtons = () =>
    Array.from(container.querySelectorAll<HTMLElement>('[data-pob-build-gear-swap]'));
  const clickSet = async (label: string) => {
    setButtons()
      .find((button) => button.textContent?.trim() === label)!
      .click();
    await nextTick();
  };

  it('只有一組武器時不顯示切換鈕', async () => {
    await mount([weaponRow('main', 'Main Sceptre', 'Weapon 1')]);
    expect(setButtons()).toHaveLength(0);
  });

  it('切到第二組後若第二組消失，立即退回第一組不卡在空格', async () => {
    await mount([
      weaponRow('main', 'Main Sceptre', 'Weapon 1'),
      weaponRow('swap', 'Swap Bow', 'Weapon 1 Swap'),
    ]);
    expect(setButtons().map((button) => button.textContent?.trim())).toEqual([
      'I',
      'II',
      'I',
      'II',
    ]);
    await clickSet('II');
    expect(query('[data-pob-build-gear-tile="weapon1"]')?.textContent).toContain('Swap Bow');
    expect(query('[data-pob-build-gear-empty="weapon2"]')).not.toBeNull();
    // 切換時通知外層關閉預覽；點已選取的組別不算切換
    expect(weaponSetChanges).toBe(1);
    await clickSet('II');
    expect(weaponSetChanges).toBe(1);

    rows.value = [weaponRow('main', 'Main Sceptre', 'Weapon 1')];
    await nextTick();
    expect(setButtons()).toHaveLength(0);
    // 自動退回第一組也換了武器格內容，同樣要通知
    expect(weaponSetChanges).toBe(2);
    expect(query('[data-pob-build-gear-tile="weapon1"]')?.textContent).toContain('Main Sceptre');
  });

  it('有第三武器組時多一顆 III；第二組空著仍保留 II，編號才和遊戲一致', async () => {
    await mount([
      weaponRow('main', 'Main Crossbow', 'Weapon 1'),
      weaponRow('set3', 'Set3 Talisman', 'Weapon 1 Set 3'),
    ]);
    expect(setButtons().map((button) => button.textContent?.trim())).toEqual([
      'I',
      'II',
      'III',
      'I',
      'II',
      'III',
    ]);
    await clickSet('III');
    expect(query('[data-pob-build-gear-tile="weapon1"]')?.textContent).toContain('Set3 Talisman');
    await clickSet('II');
    expect(query('[data-pob-build-gear-empty="weapon1"]')).not.toBeNull();
  });
});
