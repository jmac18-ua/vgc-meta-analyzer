const fs=require('node:fs');
const {join,resolve}=require('node:path');
const {createHash}=require('node:crypto');
const {root,job,number,atomic,read,MiB}=require('./data-job.cjs');
const {copyHistory}=require('./history-copy.cjs');
const {formats}=require('../vgc_ai/resources/formats.json');
const {merge}=require('../dist/src/capture');
const {complete}=require('../dist/src/stats');
const {Field}=require('../dist/src/observations');
const {quality}=require('../dist/src/public-log');
const {History}=require('../dist/src/history');
const endpoint='https://replay.pokemonshowdown.com/';
const supported=new Set(Object.values(formats).flatMap(f=>f.rooms));
function isPublic(row,format){
  return row && (row.private===0||row.private===false) && !row.password &&
    typeof row.id==='string' && new RegExp('^'+format+'-[0-9]{1,16}$').test(row.id);
}
function decode(row,id,format){
  if(!isPublic(row,format)||row.id!==id||row.formatid!==format)return {reason:'identity'};
  if(!Number.isSafeInteger(row.uploadtime)||row.uploadtime<1 || row.uploadtime*1000>Date.now()+86400000)return {reason:'date'};
  if(typeof row.log!=='string')return {reason:'log'};
  const lines=row.log.split(/\r?\n/);
  if(!lines.includes('|gametype|doubles')||lines.some(l=>l.startsWith('|split|')))return {reason:'visibility'};
  if(lines.filter(l=>/^\|(win|tie)(\||$)/.test(l)).length!==1)return {reason:'result'};
  const battle=merge('>battle-'+id+'\n'+row.log);
  if(!complete(battle)||battle.players.p1===battle.players.p2)return {reason:'incomplete'};
  const field=new Field();
  field.feed(lines);
  const log=field.data.public;
  log.source='replay';
  if(typeof row.rated==='boolean')log.rated=row.rated;
  else if(!log.rated)log.rated=false;
  log.uploadedAt=new Date(row.uploadtime*1000).toISOString();
  const report=quality(log);
  if(report.issues.length)return {reason:report.issues[0]};
  return {battle,details:field.data,report};
}
async function replay({get,check,status},argv,file=resolve(process.env.VGC_HISTORY_DB||join(root,'showdown.sqlite')),dir=join(root,'replays')){
  const [format='gen9championsvgc2026regmd',size,mode='resume',until]=argv;
  if(until && (mode!=='resume'||!/^20\d\d-(0[1-9]|1[0-2])-01$/.test(until)))throw Error('Fecha de corte inválida');
  if(!supported.has(format)||!['resume','latest'].includes(mode)) throw Error('Formato o modo inválido');
  const limit=number(size,5,25);
  fs.mkdirSync(dir,{recursive:true});
  const scope=createHash('sha256').update(resolve(file)).digest('hex').slice(0,16);
  const path=join(dir,scope+'-'+format+(mode==='latest'?'.latest':until?'.before-'+until:'')+'.json');
  const cursor=fs.existsSync(path)?read(path):{pending:[],before:until?Date.parse(until)/1000:null,done:false,rejected:{},accepted:0};
  if(mode==='latest'){cursor.pending=[];cursor.before=null;cursor.done=false;}
  if(cursor.done&&!cursor.pending.length){console.log('Fin del archivo. Usa latest para consultar novedades.');return {done:true};}
  let history;
  try{
    if(fs.existsSync(file)){
      const backup=await copyHistory(file,join(dir,'backups',scope+'-'+Date.now()+'.sqlite'));
      console.log('Copia verificada',backup.rooms,backup.sha256);
    }
    history=new History(file);
    let attempts=0,pages=0;
    status.accepted=0;status.duplicates=0;
    while(attempts<limit){
      check();
      if(!cursor.pending.length){
        if(cursor.done||pages>=2)break;
        const params=new URLSearchParams({format});
        if(cursor.before)params.set('before',String(cursor.before));
        const result=await get(endpoint+'search.json?'+params,MiB);
        const rows=JSON.parse(String(result).replace(/^\]/,''));
        if(!Array.isArray(rows)||rows.length>51)throw Error('Página de repeticiones inválida');
        const next=rows.at(-1)?.uploadtime;
        if(rows.length===51 && (!Number.isSafeInteger(next)||next<=0||cursor.before && next>=cursor.before))
          throw Error('Paginación sin avance');
        cursor.pending=[...new Set(rows.filter(r=>isPublic(r,format)).map(r=>r.id))];
        cursor.before=next??null;cursor.done=rows.length<51;
        atomic(path,cursor);pages++;
        continue;
      }
      const id=cursor.pending[0];
      if(!isPublic({id,private:0},format))throw Error('ID inválido en el punto de reanudación');
      if(history.has('battle-'+id)) status.duplicates++;
      else{
        let result;
        attempts++;
        try{
          const body=await get(endpoint+id+'.json',2*MiB);
          result=decode(JSON.parse(String(body)),id,format);
        }catch(e){
          if(![404,410].includes(e.status))throw e;
          result={reason:'unavailable'};
        }
        check();
        if(result.reason){
          const key=result.reason;
          cursor.rejected[key]=(cursor.rejected[key]||0)+1;
          console.log(id,key);
        }else{
          history.save(result.battle,result.details);
          console.log(id,result.report);
          cursor.accepted++;status.accepted++;
        }
      }
      cursor.pending.shift();
      atomic(path,cursor);
    }
    console.log({accepted:cursor.accepted,pending:cursor.pending.length,rejected:cursor.rejected});
    return {done:cursor.done&&!cursor.pending.length,accepted:status.accepted};
  }finally{history?.close();}
}
module.exports={decode,replay,isPublic};
if(require.main===module)job('replays',ctx=>replay(ctx,process.argv.slice(2))).catch(e=>{console.error(e.message);process.exitCode=1});
