import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { complete, type Battle } from './stats';
import type { Observations } from './observations';
import { meta } from './meta';

export const historyFile = resolve(process.env.VGC_HISTORY_DB || 'data/showdown.sqlite');

// Keep only the two sides and their result. Names, chat and raw logs stay out of SQLite.
export class History {
  private readonly db: DatabaseSync;
  constructor(file = historyFile) {
    mkdirSync(dirname(file), {recursive:true});
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS battles (
        room TEXT PRIMARY KEY, format TEXT NOT NULL, recorded_at TEXT NOT NULL,
        bo3 INTEGER NOT NULL, p1 TEXT NOT NULL, p2 TEXT NOT NULL,
        elo1 INTEGER, elo2 INTEGER, result TEXT NOT NULL CHECK(result IN ('p1','p2','tie'))
      );
      CREATE INDEX IF NOT EXISTS battles_format ON battles(format,recorded_at);
    `);
  }

  save(b: Battle, observations?: Observations) {
    if (!observations) return this.writeBattle(b);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS observations (
        room TEXT PRIMARY KEY REFERENCES battles(room), details TEXT NOT NULL
      )`);
      this.writeBattle(b,observations.public?.uploadedAt);
      this.db.prepare('INSERT OR IGNORE INTO observations(room,details) VALUES(?,?)')
        .run(b.roomId.replace(/^>/,''),JSON.stringify(observations));
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private writeBattle(b: Battle,recordedAt=new Date().toISOString()) {
    const room = b.roomId.replace(/^>/,'');
    const format = /^battle-([a-z0-9]+)-\d+$/.exec(room)?.[1];
    if (!format || !complete(b)) throw Error('Partida incompleta o sala no pública');
    const result = b.tie ? 'tie' : b.winner === b.players.p1 ? 'p1' : 'p2';
    const change = this.db.prepare(`
      INSERT INTO battles (room,format,recorded_at,bo3,p1,p2,elo1,elo2,result)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(room) DO UPDATE SET
        elo1=coalesce(excluded.elo1,battles.elo1), elo2=coalesce(excluded.elo2,battles.elo2)
      WHERE battles.p1=excluded.p1 AND battles.p2=excluded.p2 AND battles.result=excluded.result
    `).run(room,format,recordedAt,Number(b.isBo3),
      JSON.stringify([...b.teams.p1].sort()),JSON.stringify([...b.teams.p2].sort()),
      b.elo.p1,b.elo.p2,result);
    if (!change.changes) throw Error('Conflicto de equipos o resultado para '+room);
  }

  *battles(formats:string[]): Generator<Battle> {
    for (const format of formats) {
      for (const row of this.db.prepare('SELECT * FROM battles WHERE format=?').iterate(format)) {
        yield {
          roomId:'>'+row.room,format,isBo3:!!row.bo3,players:{p1:'p1',p2:'p2'},
          teams:{p1:JSON.parse(String(row.p1)),p2:JSON.parse(String(row.p2))},
          elo:{p1:row.elo1 as number|null,p2:row.elo2 as number|null},
          tie:row.result==='tie',winner:row.result==='tie'?null:String(row.result)
        };
      }
    }
  }

  meta(query:Record<string,unknown>) {
    const data=meta(this.db,query);
    if(!data) return null;
    const {from,to}=query;
    let previous=null;
    if(typeof from==='string' && from && typeof to==='string' && to){
      const start=Date.parse(from), end=Date.parse(to);
      const prior=start-(end-start+86400000);
      if(prior>=Date.parse('0001-01-01')){
        const dates={from:new Date(prior).toISOString().slice(0,10),to:new Date(start-86400000).toISOString().slice(0,10)};
        const result=meta(this.db,{...query,...dates,format:data.format});
        if(result) previous={...dates,battles:result.battles,usage:result.usage};
      }
    }
    return {...data,previous};
  }

  summary() {
    return this.db.prepare(`SELECT format AS formato, count(*) AS partidas,
      sum(elo1 IS NOT NULL OR elo2 IS NOT NULL) AS conElo, max(recorded_at) AS ultimaUTC
      FROM battles GROUP BY format ORDER BY ultimaUTC DESC`).all();
  }
  has(room:string) {
    return !!this.db.prepare('SELECT 1 FROM battles WHERE room=?').get(room.replace(/^>/,''));
  }
  close() { this.db.close(); }
}

if (require.main === module) {
  const history = new History();
  console.log('Historial de Showdown',historyFile);
  console.table(history.summary());
  history.close();
}
