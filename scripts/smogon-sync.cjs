const fs=require('node:fs');
const {join}=require('node:path');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const {root,job,number,snapshot,MiB}=require('./data-job.cjs');
const base='https://www.smogon.com/stats/';
const valid=/^gen9championsvgc2026regm[cd](?:bo3)?$/;
function catalog(html,month){
  const rows=[];
  for(const [,format,c] of html.matchAll(/href="([a-z0-9]+)-(\d{1,4})\.json"/g)){
    if(valid.test(format)) rows.push({format,cutoff:Number(c),month});
  }
  return rows.sort((a,b)=>b.cutoff-a.cutoff||a.format.localeCompare(b.format));
}
// Use B's exact distribution normalisation, but never let its replace path run.
const ingest=String.raw`
import sys,json,hashlib
from pathlib import Path
from vgc_ai.data.store import Store
file,db,fmt,month,c,url=sys.argv[1:]
raw=Path(file).read_bytes()
d=json.loads(raw)
if d['info']['metagame']!=fmt or d['info']['cutoff']!=int(c):
    raise ValueError('Reglamento o corte incorrecto')
if d['info']['number of battles']<=0 or not d['data']:
    raise ValueError('Muestra vacía')
for name,m in d['data'].items():
    if not name.strip() or not 0<=m['usage']<=1 or int(m['Raw count'])<0:
        raise ValueError('Uso inválido')
s=Store('sqlite:///'+db)
s.execute('BEGIN IMMEDIATE')
if not s.latest_snapshot(fmt,int(c),month):
    s.execute('CREATE TABLE IF NOT EXISTS smogon_sources(snapshot_id INTEGER PRIMARY KEY REFERENCES snapshots(id) ON DELETE CASCADE,url TEXT NOT NULL,sha256 TEXT NOT NULL)')
    # ingest_chaos commits, so provenance is inserted by the same transaction via a temporary trigger.
    s.conn.create_function('source_url',0,lambda:url)
    s.conn.create_function('source_hash',0,lambda:hashlib.sha256(raw).hexdigest())
    s.execute('CREATE TEMP TRIGGER source AFTER INSERT ON snapshots BEGIN INSERT INTO smogon_sources VALUES(NEW.id,source_url(),source_hash()); END')
    s.ingest_chaos(d,fmt,int(c),month)
s.conn.close()
`;
function importFile(file,db,row,url){
  const result=spawnSync(process.env.VGC_PYTHON||'python',['-B','-c',ingest,file,db,row.format,row.month,String(row.cutoff),url],
    {encoding:'utf8',timeout:90000,windowsHide:true,env:{...process.env,PYTHONUTF8:'1'}});
  if(result.status!==0) throw result.error||Error(result.stderr);
}
async function coverage(file,dir,check){
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    const sources=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='smogon_sources'").get();
    const query=db.prepare('SELECT s.id,s.month,s.format,s.cutoff,s.battles,'+
      '(SELECT count(*) FROM pokemon_usage p WHERE p.snapshot_id=s.id) AS species,'+
      (sources?'a.sha256 FROM snapshots s LEFT JOIN smogon_sources a ON a.snapshot_id=s.id':'NULL AS sha256 FROM snapshots s')+
      ' ORDER BY s.month,s.format,s.cutoff');
    let verified=0,problems=0;
    for(const row of query.iterate()){
      check();
      if(!valid.test(row.format))continue;
      const {sha256,...summary}=row;
      if(!/^20\d\d-\d\d$/.test(row.month)||!Number.isInteger(row.cutoff))throw Error('Clave no válida');
      const raw=join(dir,row.format+'-'+row.cutoff+'-'+row.month+'.json');
      let ok=false;
      if(sha256&&fs.existsSync(raw)&&row.battles>0&&row.species>0){
        const hash=createHash('sha256');
        for await(const buf of fs.createReadStream(raw))hash.update(buf);
        ok=hash.digest('hex')===sha256;
      }
      if(ok)verified++;else problems++;
      console.log({...summary,verified:ok});
    }
    console.log({verified,problems});
    if(problems)throw Error('Hay muestras sin verificar');
  }finally{db.close();}
}
async function sync({get,check},argv){
  const [mode='list',count,oldest='2026-09',only]=argv;
  if(mode==='coverage')return coverage(join(root,'vgc.db'),join(root,'smogon'),check);
  if(!['list','update'].includes(mode)||!/^20\d\d-(0[1-9]|1[0-2])$/.test(oldest)||only&&!valid.test(only))throw Error('Argumentos inválidos');
  const limit=number(count,4,12);
  const db=join(root,'vgc.db'),dir=join(root,'smogon');
  const html=String(await get(base,2*MiB));
  const months=[...new Set([...html.matchAll(/href="(20\d\d-\d\d)\/"/g)].map(m=>m[1]))].sort().reverse().filter(m=>m>=oldest).slice(0,12);
  let imported=0,copied=false;
  for(const month of months){
    const path=base+month+'/chaos/';
    const rows=catalog(String(await get(path,3*MiB)),month).filter(r=>!only||r.format===only);
    console.log(month,rows.map(r=>r.format.replace('gen9championsvgc2026reg','')+'/'+r.cutoff));
    for(const row of rows){
      if(mode==='list') continue;
      if(fs.existsSync(db)){
        const d=new DatabaseSync(db,{readOnly:true});
        try{if(d.prepare('SELECT id FROM snapshots WHERE format=? AND month=? AND cutoff=?').get(row.format,month,row.cutoff)) continue;}
        finally{d.close();}
      }
      const key=row.format+'-'+row.cutoff;
      const file=join(dir,key+'-'+month+'.json'),url=path+key+'.json';
      fs.mkdirSync(dir,{recursive:true});
      const tmp=file+'.part';
      const cached=fs.existsSync(file);
      try{
        if(!cached)await get(url,24*MiB,tmp);
        check();
        if(!copied){await snapshot(db);copied=true;}
        check();importFile(cached?file:tmp,db,row,url);
        if(!cached) fs.renameSync(tmp,file);
      }finally{if(!cached)fs.rmSync(tmp,{force:true});}
      console.log('Importado',month,key);
      if(++imported>=limit)return;
    }
  }
}
module.exports={catalog,importFile,sync};
if(require.main===module)job(process.argv[2]==='coverage'?'dataset':'smogon',ctx=>sync(ctx,process.argv.slice(2))).catch(e=>{console.error(e.message);process.exitCode=1});
