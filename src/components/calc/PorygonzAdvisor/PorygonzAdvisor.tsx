/**
 * @file `PorygonzAdvisor.tsx`
 * @since porygonz
 *
 * The porygonz engine's top 3 choices for the current turn, like a chess engine's lines.
 *
 * * Talks to the local advisor (`.venv/bin/python train.py advise --name <run>` in the porygonz repo),
 *   which rebuilds the battle from the client's protocol log + your request and asks the trained model.
 * * Only shown when you are a player in a doubles battle (it needs your request).
 * * Refreshes whenever a new request arrives: the instant policy advice first, then (when "Auto search" is
 *   on and the turn timer allows) the slower one-turn lookahead for the same request, which replaces it.
 * * Shows the mode: Bo1 (closed sheets, the opponent's sets are guessed) or Bo3 (open team sheets).
 * * Your Calcdex edits count: an item / ability you set for an opponent, moves you changed or a preset you
 *   picked are sent along (`overrides`), kept in every guess at their sets, and the advice is asked again.
 * * Bo1: when the opponent's six are a team paste the advisor has, it says so and you can presume that team
 *   (its sets are used; what the battle shows still wins, and contradictions are listed) or keep the sheet
 *   closed (the default). The choice is per battle (`known_team`).
 * * Model menu: "Auto" uses the advisor's recommendation for this battle's format and mode (measured
 *   head-to-head results, `porygonz/ovgc/models.py`), or pick any model; the pick is remembered per format.
 */

import * as React from 'react';
import cx from 'classnames';
import { Button } from '@showdex/components/ui';
import { HttpMethod } from '@showdex/consts/core';
import { CalcdexContext } from '@showdex/components/calc/CalcdexContext/CalcdexContext';
import { detectClassicHost, detectPreactHost } from '@showdex/utils/host';
import { runtimeFetch } from '@showdex/utils/core';
import { calcdexOverrides } from './calcdexOverrides';
import styles from './PorygonzAdvisor.module.scss';

export const PORYGONZ_ADVISOR_URL = 'http://127.0.0.1:8765';

/** don't start an automatic search with less than this many seconds left on the turn timer */
const MIN_SEARCH_SECONDS = 15;

interface AdvisorLine {
  text: string;
  choice: string;
  p: number;
  search?: number | null;
  /** lowest probability over the opponent-set guesses, and in how many it was the top play */
  worst?: number;
  top_in?: string;
}

interface AssumedField {
  name: string;
  seen: boolean;
  /** set by you in the Calcdex */
  you?: boolean;
  /** proved by the battle (no Life Orb recoil, outsped something only a Choice Scarf could, ...) */
  deduced?: boolean;
  /** from the team paste you chose to presume */
  known?: boolean;
  percent: number | null;
}


interface AssumedSet {
  mon: string;
  item: AssumedField;
  ability: AssumedField;
  moves: AssumedField[];
}

interface BlockedMove {
  mon: string;
  move: string;
  why: string;
}

interface MegaCall {
  mon: string;
  /** the model's probability of Mega Evolving it this turn, averaged over the set guesses */
  p: number;
  mega: boolean;
}

interface WatchItem {
  mon: string;
  move: string;
  percent: number;
  likely: boolean;
  why: string;
  /** 'ability': an ability that punishes attackers (Spicy Spray, Rough Skin...), not a move */
  kind?: string;
}

interface Recommendation {
  id: string | null;
  label: string | null;
  why: string;
}

interface ModelInfo {
  id: string;
  label: string;
  kind: 'ovgc' | 'porygonz';
  formats: string[];
  /** whether it was trained on this battle's format */
  plays_format?: boolean | null;
}

interface ModelsResponse {
  models?: ModelInfo[];
  format?: string;
  recommended?: Record<string, Recommendation>;
  error?: string;
}

interface KnownTeam {
  id: string;
  name: string;
  /** one of your own pastes (user-*.txt) */
  user: boolean;
  format: string;
  /** the presumed paste only: where the battle contradicts it */
  conflicts?: string[];
}

interface AdvisorResponse {
  turn?: number;
  kind?: 'move' | 'preview' | 'wait';
  mode?: 'policy' | 'search';
  /** 'bo1-closed': the opponent's sets are guessed; 'bo3-open': both team sheets are shown */
  sheets?: 'bo1-closed' | 'bo3-open';
  value?: number | null;
  top?: AdvisorLine[];
  watch?: WatchItem[];
  assumed?: AssumedSet[];
  mega?: MegaCall[];
  blocked?: BlockedMove[];
  /** plays ranked last because they help the opponent (an Intimidate into Defiant / Competitive) */
  backfire?: BlockedMove[];
  /** notes: at team preview e.g. an Intimidate lead into a likely Defiant; in battle what it proved about items */
  notes?: string[];
  /** the opponent's uncommon choices seen so far: the advice then weighs unusual sets more */
  offmeta?: { seen: string[]; flatness: number };
  worlds?: number;
  attribution?: string;
  run?: string;
  model?: string;
  model_id?: string;
  /** opponents whose set includes your Calcdex edits -> which fields */
  overrides?: Record<string, string[]>;
  /** Calcdex edits the advisor couldn't use (e.g. a move outside the format's movepool) */
  overrides_ignored?: string[];
  /** Bo1: team pastes whose six species are the opponent's */
  known_teams?: KnownTeam[];
  /** Bo1: the paste presumed for this advice */
  known_team?: KnownTeam;
  known_team_ignored?: string;
  format?: string;
  chosen?: 'auto' | 'manual';
  recommended?: Recommendation;
  plays_format?: boolean;
  error?: string;
}

interface RoomLike {
  battle?: { stepQueue?: string[]; gameType?: string; ended?: boolean };
  request?: { rqid?: number; wait?: boolean; side?: { id?: string } } & Record<string, unknown>;
}

export interface PorygonzAdvisorProps {
  className?: string;
  battleId?: string;
}

const getRoom = (battleId: string): RoomLike => {
  if (!battleId) {
    return null;
  }

  if (detectClassicHost(window)) {
    return (window.app?.rooms?.[battleId] as unknown as RoomLike) || null;
  }

  if (detectPreactHost(window)) {
    return (window.PS?.rooms?.[battleId] as unknown as RoomLike) || null;
  }

  return null;
};

// seconds left this turn from the timer's latest "|inactive|Time left: N sec this turn ..." since the last
// |turn| line (null: no timer running or no message yet this turn)
const timeLeft = (log: string[]): number | null => {
  for (let i = log.length - 1; i >= 0; i--) {
    const line = log[i] || '';

    if (line.startsWith('|turn|')) {
      return null;
    }

    const m = /^\|inactive\|Time left: (\d+) sec this turn/.exec(line);

    if (m) {
      return Number(m[1]);
    }
  }

  return null;
};

// the battle's format from its room id (battle-<format>-<n>), like the advisor reads it
const roomFormat = (battleId: string): string => /^battle-([a-z0-9]+)-\d+/.exec(battleId || '')?.[1] || '';

// the model pick, remembered per format (best effort: storage can be unavailable)
const pickKey = (format: string) => `porygonz.model.${format || 'any'}`;

const loadPick = (format: string): string => {
  try {
    return window.localStorage?.getItem(pickKey(format)) || 'auto';
  } catch {
    return 'auto';
  }
};

const savePick = (format: string, id: string) => {
  try {
    window.localStorage?.setItem(pickKey(format), id);
  } catch {
    // not remembered
  }
};

// "4/6" (best play in 4 of 6 guesses at the opponent's sets) -> true when it's best in under half of them
const setDependent = (topIn?: string): boolean => {
  const m = /^(\d+)\/(\d+)$/.exec(topIn || '');

  return !!m && Number(m[2]) > 1 && Number(m[1]) / Number(m[2]) < 0.5;
};

const pct = (x?: number | null) => (typeof x === 'number' ? `${Math.round(x * 100)}%` : '--');

// "Leftovers (seen)" / "Leftovers 88%" / "Leftovers" (no usage figure)
const field = (f?: AssumedField) => (!f?.name ? '?' : f.seen ? `${f.name} (seen)` : f.deduced ? `${f.name} (deduced)`
  : f.you ? `${f.name} (you)` : f.known ? `${f.name} (paste)`
  : typeof f.percent === 'number' ? `${f.name} ${Math.round(f.percent)}%` : f.name);

export const PorygonzAdvisor = ({
  className,
  battleId,
}: PorygonzAdvisorProps): React.JSX.Element => {
  const [result, setResult] = React.useState<AdvisorResponse>(null);
  const [error, setError] = React.useState<string>(null);
  const [loading, setLoading] = React.useState(false);
  const [enabled, setEnabled] = React.useState(true);
  const [autoSearch, setAutoSearch] = React.useState(true);
  const [searching, setSearching] = React.useState(false);
  const format = roomFormat(battleId);
  const calcdex = React.useContext(CalcdexContext);
  const foeKey = (getRoom(battleId)?.request?.side?.id === 'p2' ? 'p1' : 'p2') as 'p1' | 'p2';
  const foePokemon = calcdex?.state?.[foeKey]?.pokemon;
  const battlePresets = calcdex?.presets?.presets;
  const overrides = React.useMemo(() => calcdexOverrides(foePokemon, battlePresets), [battlePresets, foePokemon]);
  const overridesKey = JSON.stringify(overrides);
  const [pick, setPick] = React.useState<string>(() => loadPick(format));
  // Bo1: the team paste presumed for the opponent ('' = closed sheet), per battle
  const [knownTeam, setKnownTeam] = React.useState<string>('');
  const [models, setModels] = React.useState<ModelsResponse>(null);
  const lastKey = React.useRef<string>(null);
  const searchedRqid = React.useRef<number>(null);
  const inFlight = React.useRef(false);

  // returns true when the advice was shown (still for the current request)
  const ask = React.useCallback(async (search: boolean): Promise<boolean> => {
    const room = getRoom(battleId);
    const request = room?.request;
    const side = request?.side?.id;

    if (!room?.battle || !request || request.wait || !side || inFlight.current) {
      return false;
    }

    const rqid = request.rqid;

    inFlight.current = true;
    setLoading(true);
    setSearching(search);

    try {
      const response = await runtimeFetch<AdvisorResponse>(`${PORYGONZ_ADVISOR_URL}/recommend`, {
        method: HttpMethod.POST,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          room: battleId,
          side,
          log: room.battle.stepQueue || [],
          request,
          search,
          k: 3,
          model: pick,
          ...(Object.keys(overrides).length && { overrides }),
          ...(!!knownTeam && { known_team: knownTeam }),
        }),
      });

      const json = response.json();

      if (!response.ok || json?.error) {
        throw new Error(json?.error || `advisor answered ${response.status}`);
      }

      if (getRoom(battleId)?.request?.rqid !== rqid) {
        return false; // the turn moved on while we waited: this advice is stale
      }

      setResult(json);
      setError(null);

      return true;
    } catch (e) {
      setError((e as Error)?.message || String(e));

      return false;
    } finally {
      inFlight.current = false;
      setLoading(false);
      setSearching(false);
    }
  }, [battleId, knownTeam, overrides, pick]);

  // the model menu: what the advisor has, and what it recommends for this battle (refreshed now and then,
  // so a new run or eval shows up without reloading)
  React.useEffect(() => {
    let live = true;

    const load = async () => {
      try {
        const response = await runtimeFetch<ModelsResponse>(
          `${PORYGONZ_ADVISOR_URL}/models?room=${encodeURIComponent(battleId || '')}`,
          { method: HttpMethod.GET },
        );
        const json = response.json();

        if (live && response.ok && !json?.error) {
          setModels(json);
        }
      } catch {
        // offline: the advice call reports it
      }
    };

    void load();
    const timer = setInterval(() => void load(), 60_000);

    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [battleId]);

  const choose = (id: string) => {
    setPick(id);
    savePick(format, id);
    lastKey.current = null;      // ask again with the new model right away
    searchedRqid.current = null;
  };

  // a new request (rqid) or new protocol lines -> fresh policy advice; then, once per request, the search
  React.useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    const timer = setInterval(() => {
      const room = getRoom(battleId);
      const request = room?.request;

      if (!room?.battle || room.battle.ended || !request || request.wait) {
        return;
      }

      const key = `${request.rqid ?? ''}:${room.battle.stepQueue?.length ?? 0}:${overridesKey}:${knownTeam}`;

      if (key === lastKey.current || inFlight.current) {
        return; // (busy: try again on the next tick, so a new turn is never skipped)
      }

      lastKey.current = key;

      void ask(false).then((shown) => {
        const left = timeLeft(getRoom(battleId)?.battle?.stepQueue || []);

        if (!shown || !autoSearch || searchedRqid.current === request.rqid
          || (left !== null && left < MIN_SEARCH_SECONDS) || getRoom(battleId)?.request?.rqid !== request.rqid) {
          return;
        }

        searchedRqid.current = request.rqid;
        void ask(true);
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [ask, autoSearch, battleId, enabled, knownTeam, overridesKey]);

  // an edit in the Calcdex, or a team presumed / dropped: search again for this request too
  React.useEffect(() => {
    searchedRqid.current = null;
  }, [knownTeam, overridesKey]);

  // a new battle: its sheet starts closed
  React.useEffect(() => {
    setKnownTeam('');
  }, [battleId]);

  const room = getRoom(battleId);

  if (!room?.request?.side?.id || room?.battle?.gameType !== 'doubles') {
    return null;
  }

  const offline = !!error && /fetch|network|ECONNREFUSED|Failed/i.test(error);

  // "Auto" names what it picks for the mode this battle is in (from the last advice; else Bo1, or the only mode)
  const recs = models?.recommended || {};
  const autoRec = result?.recommended || recs[result?.sheets || ''] || recs['bo1-closed'] || Object.values(recs)[0];
  const fitting = (models?.models || []).filter((m) => m.plays_format !== false);
  const others = (models?.models || []).filter((m) => m.plays_format === false);
  const pickMissing = pick !== 'auto' && !!models?.models && !models.models.some((m) => m.id === pick);

  return (
    <div className={cx(styles.container, className)}>
      <div className={styles.header}>
        <span className={styles.title}>Porygonz</span>

        {
          (searching || result?.mode === 'search') &&
          <span className={styles.meta}>
            {searching ? 'searching…' : 'searched'}
          </span>
        }

        {
          !!result?.sheets &&
          <span
            className={styles.meta}
            title={result.sheets === 'bo3-open'
              ? 'open team sheets: the opponent\'s real sets are used'
              : 'closed team sheets: the opponent\'s sets are guessed from ladder usage (see Assumed sets)'}
          >
            {result.sheets === 'bo3-open' ? 'Bo3 · open sheets' : result.known_team ? 'Bo1 · presumed paste' : 'Bo1 · guessing sets'}
          </span>
        }

        <select
          className={styles.select}
          value={pickMissing ? 'auto' : pick}
          title={autoRec ? `Auto picks ${autoRec.label || 'nothing'}: ${autoRec.why}` : 'model'}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="auto">
            {autoRec?.label ? `Auto (${autoRec.label})` : 'Auto'}
          </option>
          {
            !!fitting.length &&
            <optgroup label={`for ${models?.format || 'this format'}`}>
              {fitting.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}{m.id === autoRec?.id ? ' ★' : ''}
                </option>
              ))}
            </optgroup>
          }
          {
            !!others.length &&
            <optgroup label="not trained for this format">
              {others.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </optgroup>
          }
        </select>

        <span className={styles.value} title="the model's estimate of your chance to win from here">
          {typeof result?.value === 'number' ? `Win chance ~${pct((result.value + 1) / 2)}` : ''}
        </span>

        <Button
          className={styles.button}
          label={loading ? '…' : 'Search'}
          tooltip="one-turn lookahead over sampled opponent sets (slower)"
          disabled={loading || !enabled}
          onPress={() => void ask(true)}
        />

        <Button
          className={styles.button}
          label={autoSearch ? 'Auto' : 'Manual'}
          tooltip={`Auto: search every turn after the instant advice (skipped under ${MIN_SEARCH_SECONDS}s on the timer); Manual: only on "Search"`}
          onPress={() => setAutoSearch((v) => !v)}
        />

        <Button
          className={styles.button}
          label={enabled ? 'On' : 'Off'}
          tooltip="automatic advice each turn"
          onPress={() => setEnabled((v) => !v)}
        />
      </div>

      {
        !!error &&
        <div className={styles.error}>
          {offline
            ? 'advisor offline (nothing on 127.0.0.1:8765) - start it in WSL: cd ~/porygonz && vendor/openVGCengine/.venv/bin/python scripts/advisor.py'
            : error}
        </div>
      }

      {
        !error && !!result?.model_id && result.plays_format === false &&
        <div className={styles.offmeta}>
          {result.model} wasn&apos;t trained for {result.format} - its advice here is unreliable
          {result.recommended?.label ? ` (recommended: ${result.recommended.label})` : ''}
        </div>
      }

      {
        !error && result?.chosen === 'manual' && !!result.recommended?.id && result.recommended.id !== result.model_id &&
        result.plays_format !== false &&
        <div className={styles.note} title={result.recommended.why}>
          Recommended for this battle: {result.recommended.label} ({result.recommended.why})
        </div>
      }

      {
        !error && result?.sheets === 'bo1-closed' && !!(result.known_teams?.length || knownTeam) &&
        <div className={styles.note}>
          <span title="their six species are those of a team paste you have: presume it is that team (its sets are used; what the battle shows still wins) or keep treating the sheet as closed">
            Recognised team:{' '}
          </span>
          <select
            className={styles.select}
            value={knownTeam}
            onChange={(e) => setKnownTeam(e.target.value)}
          >
            <option value="">closed sheet (guess their sets)</option>
            {(result.known_teams || []).map((t) => (
              <option key={t.id} value={t.id} title={t.id}>
                presume {t.name}{t.user ? '' : ` (${t.format})`}
              </option>
            ))}
            {
              !!knownTeam && !(result.known_teams || []).some((t) => t.id === knownTeam) &&
              <option value={knownTeam}>{knownTeam}</option>
            }
          </select>
        </div>
      }

      {
        !error && !!result?.known_team?.conflicts?.length &&
        <div className={styles.offmeta} title="the battle showed things the presumed paste doesn't have: they're used instead, but it may be another team">
          Not like the paste: {result.known_team.conflicts.join('; ')}
        </div>
      }

      {
        !error && !!result?.known_team_ignored &&
        <div className={styles.note}>
          Presumed team not used: {result.known_team_ignored}
        </div>
      }

      {
        !error && !!result?.overrides_ignored?.length &&
        <div className={styles.note}>
          Calcdex edits not used: {result.overrides_ignored.join('; ')}
        </div>
      }

      {
        !error && result?.kind === 'wait' &&
        <div className={styles.empty}>waiting for the opponent</div>
      }

      {
        !error && !!result?.offmeta?.seen?.length &&
        <div className={styles.offmeta} title="the guesses at their sets now give rarer options more weight">
          Off-meta opponent: {result.offmeta.seen.join(', ')} - expecting unusual sets
        </div>
      }

      {
        !error && !!result?.mega?.length &&
        <div className={styles.mega}>
          {result.mega.map((m) => (
            <span key={m.mon} className={m.mega ? styles.megaYes : styles.megaNo} title="the model's Mega Evolution call for this turn">
              {m.mega ? `Mega Evolve ${m.mon} (${pct(m.p)})` : `Hold ${m.mon}'s Mega (${pct(1 - m.p)})`}
            </span>
          ))}
        </div>
      }

      {
        !error && !!result?.top?.length &&
        <ol className={styles.lines}>
          {result.top.map((line, i) => (
            <li
              key={`${line.text}:${i}`}
              className={styles.line}
              title={[
                typeof line.search === 'number'
                  ? `win chance if you play this: ${pct(line.search)} (lookahead); the model picks it ${pct(line.p)} of the time`
                  : `the model picks this ${pct(line.p)} of the time (Search for win chances)`,
                line.top_in ? `best play in ${line.top_in} guesses at the opponent's sets` : '',
                line.choice ? `/choose ${line.choice}` : '',
              ].filter(Boolean).join('\n')}
            >
              <span className={styles.rank}>{i + 1}</span>
              <span className={styles.text}>
                {line.text}
                {
                  setDependent(line.top_in) &&
                  <span className={styles.risky}> ⚠ depends on their sets</span>
                }
              </span>
              <span className={styles.prob}>
                {typeof line.search === 'number' ? `${pct(line.search)} win` : `${pct(line.p)} pick`}
              </span>
            </li>
          ))}
        </ol>
      }

      {
        !error && !!result?.top?.length &&
        <div className={styles.legend}>
          {result.top.some((l) => typeof l.search === 'number')
            ? 'win = your chance to win with that play, from a one-turn lookahead'
            : 'pick = how often the model chooses that play (win chances come with the lookahead)'}
        </div>
      }

      {
        !error && !!result?.notes?.length &&
        <div className={styles.offmeta}>
          {result.notes.map((n) => <div key={n}>{n}</div>)}
        </div>
      }

      {
        !error && !!result?.backfire?.length &&
        <div className={styles.watch}>
          <div className={styles.watchTitle} title="ranked below every play that doesn't do this">Backfires (ranked last)</div>
          {result.backfire.map((b) => (
            <div key={`${b.mon}:${b.move}`} className={styles.watchLine}>
              {b.mon}: {b.move} - {b.why}
            </div>
          ))}
        </div>
      }

      {
        !error && !!result?.blocked?.length &&
        <div className={styles.watch}>
          <div className={styles.watchTitle} title="the model liked these, but they can't work right now">Left out (would fail)</div>
          {result.blocked.map((b) => (
            <div key={`${b.mon}:${b.move}`} className={styles.watchLine}>
              {b.mon}: {b.move} - {b.why}
            </div>
          ))}
        </div>
      }

      {
        !error && !!result?.assumed?.length &&
        <div className={styles.watch}>
          <div
            className={styles.watchTitle}
            title="the sets the advice assumes: revealed parts marked (seen), your Calcdex edits (you), a presumed team paste (paste), the rest from ladder usage - edit the opponent's set in the Calcdex to change it"
          >
            Assumed sets
          </div>
          {result.assumed.map((a) => (
            <div key={a.mon} className={styles.watchLine}>
              <strong>{a.mon}</strong> @ {field(a.item)} · {field(a.ability)} · {a.moves.map(field).join(', ')}
            </div>
          ))}
        </div>
      }

      {
        !error && !!result?.watch?.length &&
        <div className={styles.watch}>
          <div className={styles.watchTitle}>Watch for</div>
          {result.watch.map((w) => (
            <div key={`${w.mon}:${w.move}`} className={styles.watchLine}>
              {w.kind === 'ability'
                ? `${w.mon}'s ${w.move}: ${w.why}`
                : `${w.mon}: ${w.move} (${Math.round(w.percent)}%${w.likely ? '' : ', not assumed'}) - ${w.why}`}
            </div>
          ))}
        </div>
      }

      {
        !!result?.attribution &&
        <div className={styles.attribution}>{result.attribution}</div>
      }
    </div>
  );
};
