import { rooms } from './config';

export type Side = 'p1' | 'p2';
export const sides: Side[] = ['p1', 'p2'];
export interface Battle {
  roomId: string;
  players: Record<Side, string>;
  teams: Record<Side, string[]>;
  elo: Record<Side, number | null>;
  winner: string | null;
  tie?: boolean;
  format: string;
  isBo3: boolean;
}

export function complete(b: Battle) {
  return sides.every(s => b.players?.[s] && b.teams?.[s]?.length === 6 && new Set(b.teams[s]).size === 6)
    && (b.tie || sides.some(s => b.players[s] === b.winner));
}

type Key = Record<string, unknown>;
export async function scanAll(page: (key?: Key) => Promise<{Items?: object[] | undefined, LastEvaluatedKey?: Key | undefined}>) {
  const battles: Battle[] = [];
  let key: Key | undefined;
  do {
    const result = await page(key);
    for (const item of result.Items ?? []) {
      const battle = item as Battle;
      const id = battle.roomId?.replace(/^>?battle-/, '').split('-')[0];
      if (id && rooms.includes(id) && complete(battle)) battles.push(battle);
    }
    key = result.LastEvaluatedKey;
  } while (key && Object.keys(key).length);
  return battles;
}

export function aggregate(battles: Iterable<Battle>, mode: string, minElo: number, kind: 'stats'|'teams'|'pokemon', name = '') {
  const counts = new Map<string, {appearances:number, wins:number, ties:number, sum:number, rated:number}>();
  const mates = new Map<string, number>();
  let filteredBattles = 0, totalBattles = 0;
  for (const b of battles) {
    totalBattles++;
    if (!complete(b) || (mode === 'bo3' && !b.isBo3)) continue;
    const values = sides.map(s => b.elo?.[s]).filter((n): n is number => typeof n === 'number' && n > 0);
    const elo = values.length ? values.reduce((a,b) => a+b, 0) / values.length : null;
    if (minElo > 0 && (elo === null || elo < minElo)) continue;
    filteredBattles++;
    for (const side of sides) {
      const team = b.teams[side];
      const keys = kind === 'teams' ? [[...team].sort().join(' | ')] : team;
      for (const key of keys) {
        if (kind === 'pokemon') {
          if (key.toLowerCase() !== name.toLowerCase()) continue;
          for (const mate of team) if (mate !== key) mates.set(mate, (mates.get(mate) ?? 0) + 1);
        }
        const c = counts.get(key) ?? {appearances:0,wins:0,ties:0,sum:0,rated:0};
        c.appearances++;
        if (b.tie) c.ties++;
        else if (b.winner === b.players[side]) c.wins++;
        if (elo !== null) { c.sum += elo; c.rated++; }
        counts.set(key,c);
      }
    }
  }
  const leaderboard = [...counts].filter(([,c]) => kind !== 'teams' || c.appearances >= 3)
    .map(([key,c]) => ({
      ...(kind === 'teams' ? {id:key,pokemonList:key.split(' | ')} : {pokemon:key}),
      appearances:c.appearances, ties:c.ties,
      usage:(100*c.appearances/(2*filteredBattles)).toFixed(2)+'%',
      winRate:(100*c.wins/c.appearances).toFixed(2)+'%',
      avgElo:c.rated ? c.sum/c.rated : null
    })).sort((a,b) => b.appearances-a.appearances);
  const topTeammates = [...mates].map(([pokemon, sharedBattles]) => ({pokemon,sharedBattles}))
    .sort((a,b) => b.sharedBattles-a.sharedBattles).slice(0,5);
  return {totalBattles,filteredBattles,leaderboard,topTeammates};
}
