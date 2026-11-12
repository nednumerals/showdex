import {
  type PkmnApiSmogonFormatPresetResponse,
  type PkmnApiSmogonFormatStatsResponse,
  type PkmnApiSmogonPresetRequest,
  type PkmnApiSmogonPresetResponse,
  type PkmnApiSmogonRandomsPresetResponse,
  type PkmnApiSmogonRandomsStatsResponse,
} from '@showdex/interfaces/api';
import { type CalcdexPokemonPreset } from '@showdex/interfaces/calc';
import { buildBundleQuery, buildPresetQuery, createTagProvider } from '@showdex/redux/factories';
import {
  transformBundlePresetResponse,
  transformFormatPresetResponse,
  transformFormatStatsResponse,
  type MetaRollAllResponse,
  transformMetaRollResponse,
  transformPresetResponse,
  transformRandomsPresetResponse,
  transformRandomsStatsResponse,
} from '@showdex/redux/transformers';
import { env, runtimeFetch } from '@showdex/utils/core';

export const METAROLL_ALL_URL = 'https://metaroll.app/api/v1/all.json';
import { pkmnApi } from './pkmnApi';
import { PokemonReduxTagType } from './tagTypes';

export const presetApi = pkmnApi.injectEndpoints({
  overrideExisting: true,

  endpoints: (build) => ({
    pokemonBundledPreset: build.query<CalcdexPokemonPreset[], PkmnApiSmogonPresetRequest>({
      queryFn: buildBundleQuery(transformBundlePresetResponse),
      providesTags: createTagProvider(PokemonReduxTagType.Preset),
    }),

    pokemonFormatPreset: build.query<CalcdexPokemonPreset[], PkmnApiSmogonPresetRequest>({
      queryFn: buildPresetQuery<PkmnApiSmogonPresetResponse | PkmnApiSmogonFormatPresetResponse>(
        'smogon',
        env('pkmn-presets-format-path'),
        ({ formatOnly }) => (formatOnly ? transformFormatPresetResponse : transformPresetResponse),
      ),

      providesTags: createTagProvider(PokemonReduxTagType.Preset),
    }),

    pokemonFormatStats: build.query<CalcdexPokemonPreset[], PkmnApiSmogonPresetRequest>({
      queryFn: buildPresetQuery<PkmnApiSmogonFormatStatsResponse>(
        'usage',
        env('pkmn-presets-format-stats-path'),
        () => transformFormatStatsResponse,
      ),

      providesTags: createTagProvider(PokemonReduxTagType.Preset),
    }),

    // porygonz: Pokemon Champions in-game ranked ladder usage from MetaRoll (https://metaroll.app)
    pokemonMetaRollUsage: build.query<CalcdexPokemonPreset[], PkmnApiSmogonPresetRequest>({
      queryFn: async (args) => {
        try {
          const response = await runtimeFetch<MetaRollAllResponse>(METAROLL_ALL_URL);
          return { data: response.ok ? transformMetaRollResponse(response.json(), args.gen, args.format) : [] };
        } catch (error) {
          return { data: [] as CalcdexPokemonPreset[] }; // offline / blocked: fall back to Showdex's own presets
        }
      },

      keepUnusedDataFor: 3600,
      providesTags: createTagProvider(PokemonReduxTagType.Preset),
    }),

    pokemonRandomsPreset: build.query<CalcdexPokemonPreset[], PkmnApiSmogonPresetRequest>({
      queryFn: buildPresetQuery<PkmnApiSmogonRandomsPresetResponse>(
        'smogon',
        env('pkmn-presets-randoms-path'),
        () => transformRandomsPresetResponse,
      ),

      providesTags: createTagProvider(PokemonReduxTagType.Preset),
    }),

    pokemonRandomsStats: build.query<CalcdexPokemonPreset[], PkmnApiSmogonPresetRequest>({
      queryFn: buildPresetQuery<PkmnApiSmogonRandomsStatsResponse>(
        'usage',
        env('pkmn-presets-randoms-stats-path'),
        () => transformRandomsStatsResponse,
      ),

      providesTags: createTagProvider(PokemonReduxTagType.Preset),
    }),
  }),
});

export const {
  usePokemonBundledPresetQuery,
  usePokemonFormatPresetQuery,
  usePokemonFormatStatsQuery,
  usePokemonMetaRollUsageQuery,
  usePokemonRandomsPresetQuery,
  usePokemonRandomsStatsQuery,
} = presetApi;
