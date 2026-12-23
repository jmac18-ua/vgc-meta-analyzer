const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {History}=require('../../dist/src/history');
const {Field}=require('../../dist/src/observations');

test('Periodos UTC equivalentes, cobertura y desempates por composición',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'vgc-meta-'));
  const file=join(dir,'history.sqlite');
  const h=new History(file);
  const db=new DatabaseSync(file);
  t.after(()=>{db.close();h.close();fs.rmSync(dir,{recursive:true,force:true})});
  const save=(n,time,bo3,elo,obs)=>{
    const roomId='battle-gen9vgc2024regg'+(bo3?'bo3':'')+'-'+n;
    h.save({roomId,isBo3:bo3,players:{p1:'a',p2:'b'},winner:'a',
      teams:{p1:['F','E','D','C','B','A'],p2:['G','H','I','J','K','L']},
      elo:{p1:elo,p2:null}},obs);
    db.prepare('UPDATE battles SET recorded_at=? WHERE room=?').run(time+'Z',roomId);
  };
  const observations=new Field().data;
  save(1,'2024-02-28T00:00:00.000',true,1600);
  save(2,'2024-02-29T23:59:59.999',true,1400);
  save(3,'2024-03-01T00:00:00.000',true,1600,observations);
  observations.p1.revealed=['A','B','C','D'];
  observations.p2.revealed=['G','H','I','X'];
  save(4,'2024-03-02T23:59:59.999',true,1600,observations);
  save(5,'2024-03-02T23:59:59.999',false,1800);
  save(6,'2024-03-03T00:00:00.000',true,2000);
  const dates={from:'2024-03-01',to:'2024-03-02'};
  const d=h.meta({...dates,mode:'bo3',minElo:'1500'});
  assert.deepEqual([d.previous.from,d.previous.to,d.previous.battles],['2024-02-28','2024-02-29',1]);
  assert.equal(d.previous.usage[0].base,2);
  assert.deepEqual([d.battles,d.missing,d.unknownFour,d.bo3Rooms],[2,1,3,2]);
  assert.deepEqual(d.best.map(t=>t.elo),[1600,null]);
  assert.match(d.best[0].room,/-4$/);
  const all=h.meta(dates);
  assert.equal(all.best[0].elo,1800);
  assert.equal(all.bestBo3[0].elo,1600);
  assert.equal(all.sixes[0].base,6);
  assert.equal(h.meta({from:dates.from}).previous,null);
});

test('BO3 exige el anuncio público, formato correcto, orden continuo y equipos distinguibles',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  const a=['A','B','C','D','E','F'], b=['G','H','I','J','K','L'];
  const banner=(id,n)=>'|uhtml|bestof|<h2><strong>Game '+n+'</strong> of <a href="/game-bestof3-gen9vgc2024reggbo3-'+id+'">a best-of-3</a></h2>';
  let sequence=0;
  function save(lines,p1=a,p2=b,elo=1500){
    const field=new Field();
    field.feed(lines);
    h.save({roomId:'battle-gen9vgc2024reggbo3-'+(++sequence),isBo3:true,
      teams:{p1,p2},players:{p1:'a',p2:'b'},winner:'a',elo:{p1:elo,p2:elo}},field.data);
  }
  save([banner(1,1)],a,b,1200);
  save([banner(1,2).replace('uhtml','uhtmlchange')],b,a);
  save([banner(1,3)]);
  save([banner(2,1)],a,a);
  save([banner(2,2)],a,a);
  save([banner(3,1),banner(4,1)]);
  save([banner(5,1).replace('regg','regf')]);
  save(['|c|user|'+banner(1,1)]);
  save([banner(6,1).replace('-6"','-6-secretpw"')]);
  const d=h.meta({});
  assert.equal(d.bo3Rooms,9);
  assert.equal(d.linkedRooms,5);
  assert.equal(d.series.length,2);
  assert.equal(d.series[0].winner,a.join(' + '));
  assert.equal(d.series[0].score,'2–1');
  assert.equal(d.series[1].winner,null);
  assert.equal(h.meta({minElo:'1400'}).series[0].winner,null);
  save([banner(1,3)]);
  assert.equal(h.meta({}).series[0].winner,null);
});
