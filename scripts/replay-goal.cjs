const {resolve,join}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {job,number,root}=require('./data-job.cjs');
const {gameCoverage}=require('./dataset.cjs');
const {replay}=require('./replays.cjs');

async function collect(ctx,format,target,batches,until){
  if(!/^gen9championsvgc2026regm[cd]$/.test(format))throw Error('Usa el reglamento base M-C o M-D');
  const file=resolve(process.env.VGC_HISTORY_DB||join(root,'showdown.sqlite'));
  let room=format+'bo3';
  for(let i=0;i<=batches;i++){
    ctx.check();
    const db=new DatabaseSync(file,{readOnly:true});
    let summary;
    try{summary=gameCoverage(db,format,ctx.check);}finally{db.close();}
    const {valid,bothSheets,bothElo}=summary.total;
    Object.assign(ctx.status,{target,valid,bothSheets,bothElo,batchesCompleted:i});
    console.log(JSON.stringify(summary));
    if(i===batches||valid>=target)break;
    const result=await replay(ctx,[room,Math.min(25,target-valid),'resume',until],file);
    if(result.done){
      if(room===format)break;
      room=format;
    }else if(!result.accepted&&!ctx.status.duplicates)throw Error('Lote sin partidas válidas. Revisar rechazos.');
  }
}
const [format='gen9championsvgc2026regmc',target,batches,until]=process.argv.slice(2);
job('replays',ctx=>collect(ctx,format,number(target,1000,1000),number(batches,1,2),until))
  .catch(e=>{console.error(e.message);process.exitCode=1;});
