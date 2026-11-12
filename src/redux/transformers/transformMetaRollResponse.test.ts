import {
  describe, expect, it, vi,
} from 'vitest';

// the real helpers pull in the redux store (needs a browser window); the transform only needs their contracts
vi.mock('@showdex/utils/presets', () => ({
  processUsageAlts: (stats: Record<string, number>) => Object.entries(stats || {}).sort((a, b) => b[1] - a[1]),
}));
vi.mock('@showdex/utils/calc', () => ({
  calcPresetCalcdexId: (p: { speciesForme: string, name: string }) => `${p.name}:${p.speciesForme}`,
}));
vi.mock('@showdex/utils/dex', () => ({
  getGenlessFormat: (f: string) => f?.replace(/^gen\d+/, ''),
  getDexForFormat: () => ({ species: { get: (n: string) => ({ exists: true, name: n === 'Sirfetchd' ? 'Sirfetch’d' : n }) } }),
}));

// eslint-disable-next-line import/first
import { METAROLL_PRESET_NAME, transformMetaRollResponse } from './transformMetaRollResponse';

describe('transformMetaRollResponse()', () => {
  const response = {
    season: 'M-8',
    capturedAt: '2026-11-10T14:46:14.000Z',
    entries: [{
      name: 'Houndoom',
      abilities: [{ name: 'Flash Fire', percent: 90 }, { name: 'Unnerve', percent: 5.5 }],
      items: [{ name: 'Houndoominite', percent: 86.3 }, { name: 'Focus Sash', percent: 7.9 }],
      moves: [
        { name: 'Protect', percent: 91.9 }, { name: 'Heat Wave', percent: 90.1 }, { name: 'Dark Pulse', percent: 89.9 },
        { name: 'Snarl', percent: 28 }, { name: 'Solar Beam', percent: 18.9 },
      ],
      natures: [{ name: 'Timid', percent: 70 }, { name: 'Modest', percent: 30 }],
      spreads: [{ statPoints: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, percent: 40 }],
    }],
  };

  it('makes one MetaRoll usage preset per Pokemon, most used first', () => {
    const [preset] = transformMetaRollResponse(response, 9, 'gen9championsvgc2026regmc');

    expect(preset.name).toBe(METAROLL_PRESET_NAME);
    expect(preset.source).toBe('usage');
    expect(preset.speciesForme).toBe('Houndoom');
    expect(preset.item).toBe('Houndoominite');
    expect(preset.ability).toBe('Flash Fire');
    expect(preset.moves).toEqual(['Protect', 'Heat Wave', 'Dark Pulse', 'Snarl']);
    expect(preset.altItems[0]).toEqual(['Houndoominite', 0.863]);
    expect(preset.altMoves.map((m) => m[0])).toContain('Solar Beam');
  });

  it('keeps stat points as evs, with the most used nature and 31 IVs', () => {
    const [preset] = transformMetaRollResponse(response, 9, 'gen9championsvgc2026regmc');

    expect(preset.nature).toBe('Timid');
    expect(preset.evs).toEqual({ hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 });
    expect(preset.ivs.spe).toBe(31);
    expect(preset.spreads[0].usage).toBeCloseTo(0.4);
    expect(preset.calcdexId).toBeTruthy();
  });

  it("uses the dex's spelling of the species name", () => {
    const [preset] = transformMetaRollResponse({ entries: [{ name: 'Sirfetchd' }] }, 9, 'gen9championsvgc2026regmc');

    expect(preset.speciesForme).toBe('Sirfetch’d');
  });

  it('returns nothing for an empty or failed response', () => {
    expect(transformMetaRollResponse(null, 9, 'gen9championsvgc2026regmc')).toEqual([]);
  });
});
