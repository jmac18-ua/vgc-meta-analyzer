const fs=require('node:fs');
const {join,resolve,dirname}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {root,job,MiB}=require('./data-job.cjs');
const {quality}=require('../dist/src/public-log');
const {formats}=require('../vgc_ai/resources/formats.json');
const baseFormat=new Map(Object.entries(formats).flatMap(([base,f])=>f.rooms.map(room=>[room,base])));
function normalizeHP(line){
  return line.replace(/\|(\d+\/\d+)[gyr](?= |\||$)/g,'|$1');
}
function group(room,format,details){
  const series=details.series?.id;
  return typeof series==='string' && /^game-bestof3-[a-z0-9]+-\d+$/.test(series) &&
    [format,baseFormat.get(format)].some(f=>series.startsWith('game-bestof3-'+f+'-'))?series:room;
}

function* completeGames(row,details){
  const format=baseFormat.get(row.format),log=details?.public;
  if(!format||log?.version!==1||quality(log).issues.length||
     !new RegExp('^battle-'+row.format+'-[0-9]+$').test(row.room)||
     !['p1','p2','tie'].includes(row.result))return;
  const events=log.events.map(e=>e.sheet?{turn:e.turn,sheet:e.sheet}:{turn:e.turn,line:normalizeHP(e.line)});
  yield {schema:'vgc-replay/1',id:row.room,format,roomFormat:row.format,mode:row.bo3?'bo3':'bo1',
    splitGroup:group(row.room,row.format,details),game:details.series?.game??null,
    source:log.source,recordedAt:row.recorded_at,rated:log.rated??null,
    ratings:{p1:row.elo1,p2:row.elo2},winner:row.result==='tie'?null:row.result,
    timeline:{version:1,events,issues:[]}};
}

function* examples(room,format,details){
  const log=details?.public;
  if(log?.version!==1||quality(log).issues.length)return;
  const lines=[],sheets=[];
  let turn=0,cut=0,visible=0;
  let labels=new Map(),blocked=new Set();
  const splitGroup=group(room,format,details);
  function* emit(){
    if(!turn)return;
    for(const side of ['p1','p2']){
      const moves=[...labels.values()].filter(x=>x.slot.startsWith(side)).sort((a,b)=>a.slot.localeCompare(b.slot));
      if(moves.length) yield {version:1,room,splitGroup,
        observation:{format,side,turn,lines:lines.slice(0,cut),sheets:sheets.slice(0,visible)},labels:moves};
    }
  }
  for(const event of log.events){
    if(event.sheet){sheets.push(event.sheet);continue;}
    const [,op,actor='',value='',...tags]=event.line.split('|');
    if(op==='turn'){
      yield* emit();
      turn=Number(actor);cut=lines.length+1;visible=sheets.length;
      labels=new Map();blocked=new Set();
    }else if(turn){
      const slot=actor.slice(0,3);
      if(['switch','drag','replace','faint','cant'].includes(op))blocked.add(slot);
      if(op==='swap')for(const letter of ['a','b'])blocked.add(slot.slice(0,2)+letter);
      if(op==='move' && !blocked.has(slot) && !tags.some(x=>x.startsWith('[from]'))){
        if(labels.has(slot)){labels.delete(slot);blocked.add(slot);}
        else labels.set(slot,{slot,move:value});
      }
    }
    // Tracker expects numeric denominators. Keep Showdown's colour suffix in SQLite.
    lines.push(normalizeHP(event.line));
  }
  yield* emit();
}
function rows(db){
  const obs=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='observations'").get();
  return db.prepare('SELECT room,format,bo3,result,recorded_at,elo1,elo2,'+(obs?'details':'NULL AS details')+' FROM battles '+
    (obs?'LEFT JOIN observations USING(room) ':'')+'ORDER BY room').iterate();
}
function gameCoverage(db,format,check=()=>{}){
  if(!Object.hasOwn(formats,format))throw Error('Reglamento desconocido');
  const counts=()=>({valid:0,oneSheet:0,bothSheets:0,oneElo:0,bothElo:0,bothSheetsAndElo:0,rated:0,unknownRated:0,seriesLinked:0});
  const summary={format,total:counts(),bo1:counts(),bo3:counts(),excluded:0};
  for(const row of rows(db)){
    if(baseFormat.get(row.format)!==format)continue;
    check();
    let details;
    try{details=JSON.parse(row.details);}catch{summary.excluded++;continue;}
    const game=completeGames(row,details).next().value;
    if(!game){summary.excluded++;continue;}
    const sheets=new Set(game.timeline.events.filter(e=>e.sheet).map(e=>e.sheet.side)).size;
    const elo=Object.values(game.ratings).filter(x=>Number.isFinite(x)&&x>0).length;
    for(const c of [summary.total,summary[game.mode]]){
      c.valid++;
      if(sheets===1)c.oneSheet++;
      if(sheets===2)c.bothSheets++;
      if(elo===1)c.oneElo++;
      if(elo===2)c.bothElo++;
      if(sheets===2&&elo===2)c.bothSheetsAndElo++;
      if(game.rated===true)c.rated++;
      if(game.rated===null)c.unknownRated++;
      if(game.splitGroup!==game.id)c.seriesLinked++;
    }
  }
  return summary;
}
function coverage(db,check=()=>{}){
  const summary={};
  for(const row of rows(db)){
    check();
    const c=summary[row.format]??={rooms:0,withElo:0,live:0,replay:0,legacy:0,valid:0,turns:0,moves:0,
      events:0,oneSheet:0,bothSheets:0,examples:0,issues:{},byEvent:{}};
    c.rooms++;if(row.elo1||row.elo2)c.withElo++;
    let d;
    try{d=JSON.parse(row.details);}catch{c.issues.invalidJSON=(c.issues.invalidJSON||0)+1;continue;}
    const log=d?.public;
    if(log?.version!==1){c.legacy++;continue;}
    const q=quality(log);
    if(log.source==='live')c.live++;else c.replay++;
    if(q.sheets===1)c.oneSheet++;if(q.sheets===2)c.bothSheets++;
    for(const k of ['events','moves','turns'])c[k]+=q[k];
    for(const issue of q.issues)c.issues[issue]=(c.issues[issue]||0)+1;
    if(!q.issues.length){
      c.valid++;
      for(const event of log.events){
        const key=event.sheet?'showteam':event.line.split('|',2)[1];
        c.byEvent[key]=(c.byEvent[key]||0)+1;
      }
      for(const sample of examples(row.room,row.format,d))c.examples++;
    }
  }
  return summary;
}
function exportData(db,file,check,format,full=false){
  if(full&&!Object.hasOwn(formats,format))throw Error('Indica el reglamento base de VGC_FORMAT');
  fs.mkdirSync(dirname(file),{recursive:true});
  if(fs.existsSync(file))throw Error('Destino ocupado');
  const tmp=file+'.'+process.pid+'.part';
  const fd=fs.openSync(tmp,'wx');
  let count=0,bytes=0,rooms=0;
  try{
    try{
      for(const row of rows(db)){
        check();
        if(format && (full?baseFormat.get(row.format):row.format)!==format)continue;
        let used=false;
        let details;
        try{details=JSON.parse(row.details);}catch{continue;}
        for(const sample of full?completeGames(row,details):examples(row.room,row.format,details)){
          const text=JSON.stringify(sample)+'\n';
          bytes+=Buffer.byteLength(text);
          if(bytes>256*MiB)throw Error('Exportación superior a 256 MiB. Selecciona un formato.');
          fs.writeFileSync(fd,text);
          count++;used=true;
        }
        if(used)rooms++;
      }
      if(!count)throw Error('Sin ejemplos válidos');
    }finally{fs.closeSync(fd);}
    fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL);
  }finally{fs.rmSync(tmp,{force:true});}
  return {file,rooms,count,bytes};
}
module.exports={examples,coverage,exportData,completeGames,gameCoverage};
if(require.main===module){
  const [mode,format]=process.argv.slice(2);
  job('dataset',({check})=>{
    if(format&&!/^[a-z0-9]+$/.test(format))throw Error('Formato inválido');
    const db=new DatabaseSync(resolve(process.env.VGC_HISTORY_DB||join(root,'showdown.sqlite')),{readOnly:true});
    try{
      if(mode==='coverage')console.log(JSON.stringify(format?gameCoverage(db,format,check):coverage(db,check),null,2));
      else if(mode==='export')console.log(exportData(db,join(root,'exports','public-v1-'+(format||'all')+'-'+Date.now()+'.jsonl'),check,format));
      else if(mode==='games')console.log(exportData(db,join(root,'exports','vgc-replay-1-'+format+'-'+Date.now()+'.jsonl'),check,format,true));
      else throw Error('Usa coverage, export o games');
    }finally{db.close();}
  }).catch(e=>{console.error(e.message);process.exitCode=1});
}
