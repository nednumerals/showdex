/**
 * @file `calcdexOverrides.ts`
 * @since porygonz
 *
 * What you changed in the Calcdex for the opponent's Pokemon, sent to the advisor as `overrides`.
 */

import { type CalcdexPokemon, type CalcdexPokemonPreset } from '@showdex/interfaces/calc';

export interface SetOverride {
  item?: string;
  ability?: string;
  moves?: string[];
  nature?: string;
}

const sameMoves = (a?: string[], b?: string[]) => {
  const x = (a || []).filter(Boolean).map(String).sort();
  const y = (b || []).filter(Boolean).map(String).sort();

  return x.length === y.length && x.every((m, i) => m === y[i]);
};

// what you changed in the Calcdex for the opponent's Pokemon: an item / ability you set, moves you edited
// or a preset you picked over the automatic one (not what the automatic preset filled in)
export const calcdexOverrides = (
  pokemon: CalcdexPokemon[],
  battlePresets: CalcdexPokemonPreset[],
): Record<string, SetOverride> => {
  const out: Record<string, SetOverride> = {};

  for (const p of pokemon || []) {
    const name = p?.speciesForme;

    if (!name) {
      continue;
    }

    const all = [...(p.presets || []), ...(battlePresets || [])];
    const preset = all.find((x) => x?.calcdexId && x.calcdexId === p.presetId);
    const picked = !!p.presetId && !!p.autoPresetId && p.presetId !== p.autoPresetId && p.presetSource !== 'server';
    const edited = !!preset && !sameMoves(p.moves, preset.moves);
    const o: SetOverride = {};

    if (p.dirtyItem) {
      o.item = p.dirtyItem;
    } else if (picked && preset?.item) {
      o.item = preset.item;
    }

    if (p.dirtyAbility) {
      o.ability = p.dirtyAbility;
    } else if (picked && preset?.ability) {
      o.ability = preset.ability;
    }

    if ((picked || edited) && p.moves?.filter(Boolean).length) {
      o.moves = p.moves.filter(Boolean);
    }

    if (picked && preset?.nature) {
      o.nature = preset.nature;
    }

    if (Object.keys(o).length) {
      out[name] = o;
    }
  }

  return out;
};

