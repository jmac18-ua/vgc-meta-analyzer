const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {decode,replay}=require('../../scripts/replays.cjs');
const {coverage,examples,exportData,completeGames,gameCoverage}=require('../../scripts/dataset.cjs');
const {catalog,importFile}=require('../../scripts/smogon-sync.cjs');
const {copyHistory}=require('../../scripts/history-copy.cjs');
const {Field}=require('../../dist/src/observations');
const format='gen9championsvgc2026regmdbo3';
const id=format+'-123';
const team=['Incineroar','Sneasler','Garchomp','Froslass','Kingambit','Rillaboom'];
const packed=team.map(name=>name+'||SitrusBerry|Intimidate|FakeOut,Protect|Adamant|secretEVs|M|secretIVs||50|').join(']');
function fixture(){
  const lines=['|gametype|doubles','|player|p1|AlicePrivate|1|1432','|player|p2|BobPrivate|1|1580',
    ...['p1','p2'].flatMap(s=>team.map(n=>'|poke|'+s+'|'+n+', L50|')),
    '|showteam|p1|'+packed,'|start',
    ...['p1','p2'].flatMap(s=>['a','b'].map((letter,i)=>'|switch|'+s+letter+': nick'+i+'|'+team[i]+', L50|100/100')),
    '|-ability|p1a: nick0|Intimidate','|-weather|RainDance','|-fieldstart|move: Electric Terrain',
    '|c|AlicePrivate|secreto','|request|{"secret":"never"}','|turn|1',
    '|move|p2a: nick0|Thunderbolt|p1a: nick0','|-damage|p1a: nick0|65/100y|[of] p2a: nick0',
    '|-status|p1a: nick0|par','|-item|p2a: nick0|Leftovers','|-mega|p2a: nick0|Example|Stone',
    '|move|p1b: nick1|Protect|p1b: nick1','|move|p2b: nick1|Copied|p1a: nick0|[from] ability: Dancer',
    '|showteam|p2|'+packed,'|turn|2','|move|p1a: nick0|Fake Out|p2a: nick0','|win|AlicePrivate'];
  return {id,formatid:format,private:0,password:null,uploadtime:1700000000,log:lines.join('\n'),inputlog:'private-command'};
}
function temp(t){
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'vgc-data-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('causalidad, hojas públicas tardías, efectos y anonimización',()=>{
  const row=fixture(),{details,report}=decode(row,id,format);
  assert.equal(report.sheets,2);
  assert.doesNotMatch(JSON.stringify(details),/AlicePrivate|BobPrivate|nick|secret|private-command|never/);
  const samples=[...examples('battle-'+id,format,details)];
  assert.equal(samples.length,3);
  assert.deepEqual(samples[0].labels,[{slot:'p1b',move:'Protect'}]);
  assert.equal(samples[0].observation.sheets.length,1);
  assert.equal(samples[2].observation.sheets.length,2);
  assert.ok(samples[2].observation.lines.some(l=>l.includes('|65/100|')));
  const unsafe=structuredClone(details);
  unsafe.public.events.unshift({turn:0,line:'|request|private'});
  assert.equal([...examples(id,format,unsafe)].length,0);
  assert.doesNotMatch(JSON.stringify(samples[0].observation),/Thunderbolt|Leftovers|65\/100|\|win|Stone/);
  assert.match(JSON.stringify(samples[2].observation),/Leftovers/);
  assert.deepEqual(samples[0].observation.lines,samples[1].observation.lines);
  const changed=decode({...row,log:row.log.replace('Thunderbolt','Surf').replace('win|AlicePrivate','win|BobPrivate')},id,format);
  assert.deepEqual([...examples(id,format,changed.details)][0].observation,samples[0].observation);
  const field=new Field();
  field.feed(['|split|p1','|-damage|p1a: hidden|135/187','|-damage|p1a: hidden|72/100']);
  assert.doesNotMatch(JSON.stringify(field.data),/187|hidden/);
  assert.match(JSON.stringify(field.data),/72\/100/);
});
test('vgc-replay/1 conserva resultados, hojas, serie BO3 y reglamento de B',()=>{
  const raw=fixture();
  const {details}=decode({...raw,log:'|rated|\n'+raw.log},id,format);
  const base=format.slice(0,-3);
  details.series={id:'game-bestof3-'+format+'-44',game:2};
  const row={room:'battle-'+id,format,bo3:1,result:'p2',elo1:1333,elo2:null};
  const [game]=completeGames(row,details);
  assert.equal(game.schema,'vgc-replay/1');
  assert.deepEqual([game.id,game.mode,game.format,game.roomFormat,game.winner,game.rated],
    [row.room,'bo3',base,format,'p2',true]);
  assert.deepEqual(game.ratings,{p1:1333,p2:null});
  assert.equal(game.splitGroup,details.series.id);
  assert.equal(game.game,2);
  assert.equal(game.timeline.events.length,details.public.events.length);
  assert.equal(game.timeline.events.filter(e=>e.sheet).length,2);
  assert.doesNotMatch(JSON.stringify(game),/nick|secret|100y|AlicePrivate|request/);
  assert.equal([...completeGames({...row,result:'tie'},details)][0].winner,null);
  assert.equal([...completeGames(row,{})].length,0);
  const red=decode({...raw,log:raw.log.replace('65/100y','20/100r')},id,format);
  assert.ok([...completeGames(row,red.details)][0].timeline.events.some(e=>e.line?.includes('|20/100|')));
});
test('el corte histórico conserva su cursor separado de la búsqueda reciente',async t=>{
  const dir=temp(t),file=join(dir,'history.sqlite'),urls=[];
  const ctx={get:async url=>{urls.push(url);return '[]';},check(){},status:{}};
  await replay(ctx,[format,1,'resume','2026-12-01'],file,dir);
  await replay(ctx,[format,1,'resume'],file,dir);
  assert.match(urls[0],/before=1796083200/);
  assert.doesNotMatch(urls[1],/before/);
  await assert.rejects(replay(ctx,[format,1,'resume','2026-99-01'],file,dir),/Fecha/);
});
test('rechaza partidas privadas, incompletas, ajenas o con saltos de turno',()=>{
  const d=fixture();
  for(const delta of [{private:1},{password:'pw'},{formatid:'other'},{id:id+'-pw'},
    {log:d.log.replace('|turn|2','|turn|4')},{log:d.log.replace('|win|AlicePrivate','')},
    {log:d.log.replace('|poke|p2|Sneasler','|poke|p2|Garchomp')},{log:'|split|p1\n'+d.log}])
    assert.ok(decode({...d,...delta},id,format).reason);
});
test('reanudación, deduplicación, cobertura y exportación inmutable tras error HTTP',async t=>{
  const dir=temp(t),file=join(dir,'history.sqlite'),second=format+'-124';
  let calls=0;
  const get=async url=>{
    calls++;
    if(url.includes('search.json'))return JSON.stringify([id,id,second,id+'-private'].map(id=>({id,private:0,uploadtime:1700000000})));
    if(calls===3)throw Error('429');
    return JSON.stringify({...fixture(),id:url.includes(second)?second:id});
  };
  const ctx={get,check(){},status:{}};
  await assert.rejects(replay(ctx,[format,'2'],file,dir),/429/);
  await replay(ctx,[format,'2'],file,dir);
  assert.equal(calls,4);
  await replay(ctx,[format,'2','latest'],file,dir);
  assert.equal(calls,5);
  const restored=join(dir,'restored');
  assert.equal((await copyHistory(file,restored)).details,2);
  const db=new DatabaseSync(restored,{readOnly:true});
  try{
    const c=coverage(db)[format];
    assert.deepEqual([c.rooms,c.valid,c.replay,c.bothSheets,c.examples],[2,2,2,2,6]);
    const out=join(dir,'export.jsonl');
    assert.equal(exportData(db,out,()=>{}).count,6);
    assert.throws(()=>exportData(db,out,()=>{}),/ocupado/);
    assert.doesNotMatch(fs.readFileSync(out,'utf8'),/AlicePrivate|BobPrivate|secret|winner|elo1/);
    const base=format.slice(0,-3);
    const report=gameCoverage(db,base);
    assert.equal(report.total.bothSheetsAndElo,2);
    assert.equal(report.bo1.valid,0);
    assert.equal(report.bo3.valid,2);
    assert.equal(exportData(db,join(dir,'games.jsonl'),()=>{},base,true).count,2);
    assert.throws(()=>exportData(db,join(dir,'wrong.jsonl'),()=>{},format,true),/base/);
  }finally{db.close();}
});
test('Smogon conserva periodos, formatos y cortes, sin reemplazar equipos',t=>{
  const dir=temp(t),file=join(dir,'chaos.json'),db=join(dir,'vgc.db');
  const row=catalog('<a href="gen9championsvgc2026regmc-1760.json">x</a><a href="gen9ou-0.json">y</a>','2026-11')[0];
  const store=(r,battles=10)=>{
    fs.writeFileSync(file,JSON.stringify({info:{metagame:r.format,cutoff:r.cutoff,'number of battles':battles},data:{A:{usage:.25,'Raw count':3,Moves:{Surf:5}}}}));
    importFile(file,db,r,'https://www.smogon.com/stats/'+r.month);
  };
  store(row);
  const d=new DatabaseSync(db);
  try{
    d.exec("INSERT INTO team_pool VALUES(1,1,'test','test')");
    store(row,20);store({...row,month:'2026-10'});store({...row,cutoff:0});store({...row,format:format});
    assert.equal(d.prepare('SELECT count(*) n FROM snapshots').get().n,4);
    assert.equal(d.prepare('SELECT battles FROM snapshots WHERE id=1').get().battles,10);
    assert.equal(d.prepare('SELECT count(*) n FROM team_pool').get().n,1);
    assert.equal(d.prepare('SELECT count(*) n FROM smogon_sources').get().n,4);
    assert.throws(()=>importFile(file,db,row,'bad'));
  }finally{d.close();}
});
