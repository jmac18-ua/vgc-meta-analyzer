const fs = require('node:fs');
const os = require('node:os');
const {resolve,dirname,join} = require('node:path');
const {createHash} = require('node:crypto');
const {DatabaseSync,backup} = require('node:sqlite');

function inspect(db) {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) throw Error('Error de integridad');
  const hash = createHash('sha256');
  const observations = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='observations'").get();
  hash.update(String(observations));
  function scan(sql) {
    let count = 0;
    for (const row of db.prepare(sql).iterate()) {
      hash.update(JSON.stringify(row)+'\n');
      count++;
    }
    return count;
  }
  const rooms = scan('SELECT room,format,recorded_at,bo3,p1,p2,elo1,elo2,result FROM battles ORDER BY room');
  const details = observations ? scan('SELECT room,details FROM observations ORDER BY room') : 0;
  return {rooms,details,sha256:hash.digest('hex')};
}

function ensureNew(file) {
  for (const suffix of ['', '-wal','-shm','-journal'])
    if (fs.existsSync(file+suffix)) throw Error('Destino ocupado: '+file+suffix);
}

async function copyHistory(source,target,progress) {
  const file = resolve(target);
  ensureNew(file);
  const db = new DatabaseSync(resolve(source),{readOnly:true});
  let temp;
  try {
    // Pin one read snapshot for the fingerprint and the online backup.
    db.exec('PRAGMA busy_timeout=3000; BEGIN');
    const before = inspect(db);
    fs.mkdirSync(dirname(file),{recursive:true});
    temp = fs.mkdtempSync(join(dirname(file),'.vgc-copy-'));
    const snapshot = join(temp,'snapshot.sqlite');
    await backup(db,snapshot,{rate:progress?1:128,...(progress && {progress})});
    db.exec('COMMIT');
    const check = new DatabaseSync(snapshot);
    try {
      check.exec('PRAGMA journal_mode=DELETE');
      if (inspect(check).sha256 !== before.sha256) throw Error('Diferencias por sala');
    } finally { check.close(); }
    ensureNew(file);
    fs.copyFileSync(snapshot,file,fs.constants.COPYFILE_EXCL);
    return {...before,file,rssMiB:Math.round(process.memoryUsage.rss()/1048576),freeMiB:Math.round(os.freemem()/1048576)};
  } finally {
    db.close();
    if (temp) fs.rmSync(temp,{recursive:true,force:true});
  }
}

module.exports = {copyHistory};
if (require.main===module) {
  const [action,...args] = process.argv.slice(2);
  const current = resolve(process.env.VGC_HISTORY_DB || 'data/showdown.sqlite');
  if (action==='backup' && args.length===1) args.unshift(current);
  else if (action!=='restore' || args.length!==2 || resolve(args[1]).toLowerCase()===current.toLowerCase()) {
    console.error('Uso: backup DESTINO | restore COPIA DESTINO_NUEVO (distinto del historial activo)');
    process.exitCode=1;
  }
  if (!process.exitCode) copyHistory(...args).then(console.log).catch(e=>{console.error(e.message);process.exitCode=1});
}

