import {existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

export function smogon(format:string,file='data/vgc.db') {
  if (!format || !existsSync(file)) return [];
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    const periods=db.prepare('SELECT id,month,cutoff,battles FROM snapshots WHERE format=? ORDER BY month DESC,cutoff DESC');
    const ranking=db.prepare('SELECT species,usage FROM pokemon_usage WHERE snapshot_id=? ORDER BY usage DESC,species');
    return periods.all(format).map(({id,month,cutoff,battles})=>({
      month,cutoff,battles,rows:ranking.all(id!)
    }));
  } finally { db.close(); }
}
