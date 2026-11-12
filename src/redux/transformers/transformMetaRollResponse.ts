/**
 * @file `transformMetaRollResponse.ts`
 * @since porygonz
 *
 * MetaRoll (https://metaroll.app, free API, attribution required) publishes usage from the Pokemon Champions
 * in-game ranked ladder: per Pokemon, abilities / items / moves / natures with their share of that Pokemon's
 * appearances, and its most used stat-point spreads. This turns the whole capture (`/api/v1/all.json`) into
 * one "MetaRoll Usage" preset per Pokemon, shaped like the "Showdown Usage" presets (usage alts as fractions).
 */

import { type AbilityName, type ItemName, type MoveName } from '@smogon/calc';
import { type CalcdexPokemonPreset } from '@showdex/interfaces/calc';
import { calcPresetCalcdexId } from '@showdex/utils/calc';
import { getDexForFormat, getGenlessFormat } from '@showdex/utils/dex';
import { processUsageAlts } from '@showdex/utils/presets';

export interface MetaRollUsageOption {
  name: string;
  percent: number | null;
}

export interface MetaRollEntry {
  name: string;
  rank?: number;
  abilities?: MetaRollUsageOption[];
  items?: MetaRollUsageOption[];
  moves?: MetaRollUsageOption[];
  natures?: MetaRollUsageOption[];
  spreads?: { statPoints: Record<'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe', number>; percent: number }[];
}

export interface MetaRollAllResponse {
  season?: string;
  capturedAt?: string;
  entries?: MetaRollEntry[];
}

export const METAROLL_PRESET_NAME = 'MetaRoll Usage';

const toFractions = <T extends string>(options: MetaRollUsageOption[]): Record<T, number> => Object.fromEntries(
  (options || []).filter((o) => !!o?.name).map((o) => [o.name, Math.max(0, (o.percent || 0) / 100)]),
) as Record<T, number>;

// Champions IVs are always 31
const IVS = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };

export const transformMetaRollResponse = (
  response: MetaRollAllResponse,
  gen: number,
  format: string,
): CalcdexPokemonPreset[] => {
  const entries = response?.entries || [];
  const genless = getGenlessFormat(format);
  const updated = response?.capturedAt ? (new Date(response.capturedAt).valueOf() || null) : null;
  const output: CalcdexPokemonPreset[] = [];
  // MetaRoll writes a few names without punctuation ("Sirfetchd", "Mr Mime"): use the dex's spelling
  const dex = getDexForFormat(format);
  const speciesName = (name: string) => {
    const species = dex?.species?.get?.(name);
    return (species?.exists && species.name) || name;
  };

  for (const entry of entries) {
    if (!entry?.name) {
      continue;
    }

    const preset: CalcdexPokemonPreset = {
      calcdexId: null,
      id: null,
      source: 'usage',
      name: METAROLL_PRESET_NAME,
      gen: gen as CalcdexPokemonPreset['gen'],
      format: genless,
      speciesForme: speciesName(entry.name),
    };

    const altAbilities = processUsageAlts(toFractions<AbilityName>(entry.abilities), format, 'abilities');
    const altItems = processUsageAlts(toFractions<ItemName>(entry.items), format, 'items');
    const altMoves = processUsageAlts(toFractions<MoveName>(entry.moves), format, 'moves');

    if (altAbilities.length) {
      preset.altAbilities = altAbilities;
      [[preset.ability]] = altAbilities;
    }

    if (altItems.length) {
      preset.altItems = altItems;
      [[preset.item]] = altItems;
    }

    if (altMoves.length) {
      preset.altMoves = altMoves;
      preset.moves = altMoves.slice(0, 4).map((m) => m[0]);
    }

    // Champions spreads are stat points (0-32 each), kept in `evs` like Showdex's other Champions presets;
    // MetaRoll publishes natures separately from spreads, so every spread gets the most used nature
    const nature = (entry.natures?.[0]?.name || 'Serious') as CalcdexPokemonPreset['nature'];

    preset.spreads = (entry.spreads || []).slice(0, 10).map((s) => ({
      nature,
      ivs: { ...IVS },
      evs: { ...s.statPoints },
      usage: (s.percent || 0) / 100,
    }));

    preset.nature = nature;
    preset.ivs = { ...IVS };
    preset.evs = { ...preset.spreads[0]?.evs };
    preset.updated = updated;
    preset.calcdexId = calcPresetCalcdexId(preset);
    preset.id = preset.calcdexId;
    output.push(preset);
  }

  return output;
};
