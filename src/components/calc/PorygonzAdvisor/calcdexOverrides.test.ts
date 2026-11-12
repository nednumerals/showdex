import { describe, expect, it } from 'vitest';
import { type CalcdexPokemon, type CalcdexPokemonPreset } from '@showdex/interfaces/calc';
import { calcdexOverrides } from './calcdexOverrides';

const preset = (calcdexId: string, moves: string[], item = 'Life Orb', ability = 'Rough Skin', nature = 'Jolly') => ({
  calcdexId, moves, item, ability, nature,
} as unknown as CalcdexPokemonPreset);

const auto = preset('auto', ['Protect', 'Rock Slide', 'Dragon Claw', 'Earthquake']);
const megaZ = preset('megaz', ['Protect', 'Power Gem', 'Draco Meteor', 'Earth Power'], 'Garchompite Z', 'Rough Skin', 'Modest');

const mon = (p: Partial<CalcdexPokemon>) => ({
  speciesForme: 'Garchomp', presetId: 'auto', autoPresetId: 'auto', moves: auto.moves, ...p,
} as unknown as CalcdexPokemon);

describe('calcdexOverrides', () => {
  it('sends nothing for the automatic preset', () => {
    expect(calcdexOverrides([mon({})], [auto, megaZ])).toEqual({});
  });

  it('sends an item or ability you set', () => {
    expect(calcdexOverrides([mon({ dirtyItem: 'Choice Scarf' as never, dirtyAbility: 'Sand Veil' as never })], [auto]))
      .toEqual({ Garchomp: { item: 'Choice Scarf', ability: 'Sand Veil' } });
  });

  it('sends moves you edited', () => {
    const moves = ['Protect', 'Rock Slide', 'Dragon Claw', 'Stomping Tantrum'];
    expect(calcdexOverrides([mon({ moves: moves as never })], [auto])).toEqual({ Garchomp: { moves } });
  });

  it('sends a preset you picked over the automatic one', () => {
    expect(calcdexOverrides([mon({ presetId: 'megaz', moves: megaZ.moves as never })], [auto, megaZ])).toEqual({
      Garchomp: { item: 'Garchompite Z', ability: 'Rough Skin', moves: megaZ.moves, nature: 'Modest' },
    });
  });

  it('ignores Pokemon without a forme and the server-sourced preset', () => {
    expect(calcdexOverrides([mon({ speciesForme: '' }), mon({ presetId: 'megaz', presetSource: 'server' as never, moves: megaZ.moves as never })],
      [auto, megaZ])).toEqual({});
  });
});
