/**
 * 讀 poe.ninja 流派頁側欄的篩選清單（ITEMS、<部位> BASE TYPES、<物品> MODS…）。
 * 清單是虛擬捲動，一次只畫出看得到的列，所以要逐段捲動收集；
 * 占比取列底色漸層的精確值（畫面文字只到整數）。
 */
import type { Page } from '@playwright/test';

export interface NinjaShare {
  readonly text: string;
  readonly percent: number;
}

export function ninjaBuildsUrl(slug: string, items?: string): string {
  const base = `https://poe.ninja/poe2/builds/${slug}`;
  return items ? `${base}?items=${encodeURIComponent(items)}` : base;
}

/** 等側欄載入，回傳所有清單標題（例：ITEMS、GLOVES BASE TYPES、GLOVES MODS） */
export async function listNinjaSections(page: Page): Promise<string[]> {
  await page.locator('nav section .filter-list').first().waitFor({ timeout: 30_000 });
  // 篩選後側欄會整個重畫，稍等它穩定再讀
  await page.waitForTimeout(1500);
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('nav section')]
      .filter((section) => section.querySelector('.filter-list'))
      .map((section) => section.innerText.split('\n')[0]?.trim() ?? '')
      .filter(Boolean),
  );
}

/** 讀出標題為 `heading`（不分大小寫）的整份清單 */
export async function readNinjaList(page: Page, heading: string): Promise<NinjaShare[]> {
  return page.evaluate(async (wanted) => {
    const section = [...document.querySelectorAll<HTMLElement>('nav section')].find(
      (candidate) => candidate.innerText.split('\n')[0]?.trim().toLowerCase() === wanted,
    );
    const list = section?.querySelector<HTMLElement>('.filter-list');
    if (!list) throw new Error(`ninja 頁面上找不到「${wanted}」清單`);
    const seen = new Map<string, { percent: number; top: number }>();
    for (let top = 0; top <= list.scrollHeight + list.clientHeight; top += 72) {
      list.scrollTop = top;
      list.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => setTimeout(resolve, 120));
      for (const cell of list.querySelectorAll<HTMLElement>('.filter-list-cell')) {
        const text = cell.querySelector('span[title]')?.getAttribute('title');
        const percent = Number.parseFloat(
          cell.getAttribute('style')?.match(/transparent ([\d.]+)%/)?.[1] ?? '',
        );
        const row = cell.parentElement?.style.transform.match(/translateY\(([\d.]+)px/)?.[1];
        if (text && Number.isFinite(percent)) {
          seen.set(text, { percent, top: Number.parseFloat(row ?? '0') });
        }
      }
    }
    list.scrollTop = 0;
    return [...seen]
      .toSorted((a, b) => a[1].top - b[1].top)
      .map(([text, value]) => ({ text, percent: value.percent }));
  }, heading.toLowerCase());
}
