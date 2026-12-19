import { describe, expect, it } from 'vitest';
import { buildLabelers, findGearSections, pickRareCategories } from '../e2e/live/ninja-gear';
import { ninjaBuildsUrl } from '../e2e/live/ninja-page';

describe('pickRareCategories', () => {
  it('只留稀有類別且使用率達門檻', () => {
    const picked = pickRareCategories(
      [
        { text: 'Rare Ring', percent: 96 },
        { text: 'Magic Flask', percent: 99 },
        { text: 'Rare Staff', percent: 0.5 },
        { text: 'Prism of Belief', percent: 3 },
      ],
      1,
    );
    expect(picked.map((item) => item.text)).toEqual(['Rare Ring']);
  });
});

it('findGearSections 找出底材與詞綴清單', () => {
  expect(
    findGearSections(['ITEMS', 'GLOVES BASE TYPES', 'GLOVES MODS', 'MAIN SKILLS', 'PASSIVES']),
  ).toEqual({ baseTypes: 'GLOVES BASE TYPES', mods: 'GLOVES MODS' });
  expect(findGearSections(['ITEMS'])).toEqual({ baseTypes: null, mods: null });
});

describe('buildLabelers', () => {
  const label = buildLabelers({
    stats: [
      { id: 'explicit.stat_1', text: '+# 最大生命 (+# to maximum Life)' },
      { id: 'implicit.stat_1', text: '+# to maximum Life' },
      { id: 'explicit.stat_2', text: '+#% to Fire Resistance' },
    ],
    baseTypes: [
      { type: 'Ornate Mitts', text: '華麗手套 (Ornate Mitts)' },
      { type: 'Grim Gloves', text: 'Grim Gloves' },
    ],
  });

  it('詞綴以英文比對官方中文，未中文化時回傳 null', () => {
    expect(label.mod('# to maximum Life')).toBe('+# 最大生命');
    expect(label.mod('#% to Fire Resistance')).toBeNull();
    expect(label.mod('# to Unknown')).toBeNull();
  });

  it('底材以英文類型比對官方中文', () => {
    expect(label.baseType('Ornate Mitts')).toBe('華麗手套');
    expect(label.baseType('Grim Gloves')).toBeNull();
  });
});

it('ninjaBuildsUrl', () => {
  expect(ninjaBuildsUrl('standard')).toBe('https://poe.ninja/poe2/builds/standard');
  expect(ninjaBuildsUrl('standard', 'Rare Gloves')).toBe(
    'https://poe.ninja/poe2/builds/standard?items=Rare%20Gloves',
  );
});
