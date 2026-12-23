import { complete, sides, type Battle } from './stats';

export type RecordState = Battle & {
  revision?: number;
  expiresAt?: number;
  ratings?: Record<string,number>;
};
export function roomOf(body: string) {
  return /^>battle-[a-z0-9]+-[a-z0-9-]+(?=\r?\n|$)/i.exec(body)?.[0];
}

// Keep facts rather than a stream of chat messages. The merge is independent of
// the arrival order of preview, player names, result and post-game ratings.
export function merge(body: string, previous?: RecordState): RecordState {
  const roomId = roomOf(body);
  if (!roomId || (previous && previous.roomId !== roomId)) throw Error('Sala inválida');
  const b: RecordState = previous ? structuredClone(previous) : {
    roomId, format:'', isBo3:roomId.includes('bo3-'), players:{p1:'',p2:''},
    teams:{p1:[],p2:[]}, elo:{p1:null,p2:null}, winner:null
  };
  const ratings = new Map(Object.entries(b.ratings ?? {}));
  for (const line of body.split(/\r?\n/)) {
    const [,op,x,y,,rating] = line.split('|');
    if (op === 'tier' && x) { b.format = x; b.isBo3 ||= /bo3/i.test(x); }
    if (op === 'win' && x) b.winner = x;
    if (op === 'tie') b.tie = true;
    if (op === 'raw') {
      const match = line.replace(/<[^>]*>/g,'').match(/^\|raw\|(.+?)(?:'s|’s|&#39;s|&apos;s) rating:\s*(\d+)/i);
      if (match?.[1] && match[2]) ratings.set(match[1],Number(match[2]));
    }
    if ((x !== 'p1' && x !== 'p2') || !y) continue;
    if (op === 'player') {
      b.players[x] = y;
      if (rating && /^\d+$/.test(rating) && Number(rating)>0) b.elo[x] = Number(rating);
    }
    if (op === 'poke') {
      const mon = y.split(',')[0]?.trim();
      if (mon && !b.teams[x].includes(mon)) b.teams[x].push(mon);
    }
  }
  b.ratings = Object.fromEntries(ratings);
  for (const side of sides) b.elo[side] = ratings.get(b.players[side]) ?? b.elo[side];
  if (complete(b)) delete b.expiresAt;
  else b.expiresAt ??= Math.floor(Date.now()/1000)+86400;
  b.revision = (b.revision ?? 0)+1;
  return b;
}

export async function processMessage(body:string, read: (id:string)=>Promise<RecordState|undefined>,
  save:(state:RecordState, revision:number|undefined)=>Promise<void>, ack:()=>Promise<void>) {
  const room = roomOf(body);
  if (!room) throw Error('Mensaje de sala inválido');
  const previous = await read(room);
  await save(merge(body,previous),previous?.revision);
  await ack();
}
