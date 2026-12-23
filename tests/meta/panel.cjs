const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {mkdtempSync,rmSync}=fs;
const {join}=require('node:path');
const {History}=require('../../dist/src/history');
const {copyHistory}=require('../../scripts/history-copy.cjs');

async function verify(){
  const dir=mkdtempSync(join(require('node:os').tmpdir(),'vgc-panel-'));
  const file=join(dir,'history.sqlite');
  let server;
  try {
    if(process.env.VGC_HISTORY_DB) await copyHistory(process.env.VGC_HISTORY_DB,file);
    else new History(file).close();
    const before=fs.readFileSync(file);
    server=spawn(process.execPath,['dist/src/api.js','--history'],{
      env:{...process.env,VGC_HISTORY_DB:file,VGC_OWN_TEAMS:join(dir,'teams.json'),VGC_REVIEWS:join(dir,'reviews.json'),VGC_TEACHING:join(dir,'teaching.sqlite'),PORT:'0'},stdio:['ignore','pipe','inherit']});
    const url=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Panel timeout')),15000);
      server.stdout.on('data',data=>{
        const match=String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
        if(match){clearTimeout(timer);resolve(match[0]);}
      });
    });
    const read=async(route,body)=>{
      const r=await fetch(url+'/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
      const data=await r.json();
      assert.ok(r.ok && !data.failure,JSON.stringify(data.failure || r.status));
      return data;
    };
    const stats=await read('showdown');
    assert.equal((await read('showdown?minElo=99999')).battles,0);
    for(const format of ['gen9vgc2024regg','gen9championsvgc2026regma']){
      const packed=(await read('teams-local?format='+format))[0][1];
      const {team}=await read('own-teams/parse',{format,packed});
      team[0].name='Test';
      const {saved}=await read('own-teams',{name:'Integration',format,team});
      assert.ok(saved.version.valid);
      let state=await read('practice',{own:{id:saved.id,version:saved.version.version}});
      assert.ok(state.preview);
      assert.equal(state.format,format);
      let attempt=0;
      for(let i=0;i<250 && !state.ended;i++){
        const n=state.options[1]?.length || 1;
        const selection=state.preview?[0,1,2,3]:[Math.floor(attempt/n),attempt%n];
        state=await read('practice',{selection,session:state.session,step:state.step});
        attempt=state.error?attempt+1:0;
      }
      assert.ok(state.ended);
      assert.ok(state.review);
      const reviews=await read('reviews');
      assert.ok(reviews.some(r=>r.id===state.review && r.format===format));
      assert.deepEqual(await read('showdown'),stats);
      assert.ok(fs.readFileSync(file).equals(before));
      console.log({format,rooms:stats.battles,turn:state.turn,unchanged:true});
    }
  } finally {
    if(server && server.exitCode===null){
      const ended=require('node:events').once(server,'exit');
      server.kill();
      await ended;
    }
    rmSync(dir,{recursive:true,force:true});
  }
}
verify().catch(e=>{console.error(e);process.exitCode=1});
