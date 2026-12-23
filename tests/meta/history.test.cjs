const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join} = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {copyHistory} = require('../../scripts/history-copy.cjs');
const {History} = require('../../dist/src/history');
for (const observed of [false,true]) test('SQLite concurrent snapshot, observations='+observed,async t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'vgc-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const [source,copy,restored]=['source','copy','restored'].map(x=>join(dir,x));
  new History(source).close();
  const writer=new DatabaseSync(source);
  try {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO battles VALUES('r1','f','date',0,'[1]','[2]',1300,NULL,'p1')");
    if(observed) writer.exec("CREATE TABLE observations(room TEXT PRIMARY KEY REFERENCES battles(room), details TEXT); INSERT INTO observations VALUES('r1','{}')");
    let written=false;
    const first=await copyHistory(source,copy,()=>{
      if(written) return;
      writer.exec("BEGIN; UPDATE battles SET elo1=1500; INSERT INTO battles VALUES('r2','f','date',1,'[3]','[4]',NULL,NULL,'tie')");
      if(observed) writer.exec("INSERT INTO observations VALUES('r2','{}')");
      writer.exec('COMMIT');
      written=true;
    });
    assert.ok(written);
    assert.equal(writer.prepare('SELECT count(*) n FROM battles').get().n,2);
    const second=await copyHistory(copy,restored);
    assert.equal(first.sha256,second.sha256);
    assert.equal(second.details,Number(observed));
    assert.equal(second.rooms,1);
    const db=new DatabaseSync(restored,{readOnly:true});
    try {
      assert.deepEqual({...db.prepare('SELECT room,p1,p2,result,elo1 FROM battles').get()},{room:'r1',p1:'[1]',p2:'[2]',result:'p1',elo1:1300});
      if(observed) assert.equal(db.prepare("SELECT details FROM observations WHERE room='r1'").get().details,'{}');
    } finally { db.close(); }
    await assert.rejects(copyHistory(copy,source),/ocupado/);
    const bad=join(dir,'bad');
    fs.writeFileSync(bad,'invalid sqlite file');
    await assert.rejects(copyHistory(bad,bad+'2'));
    assert.ok(!fs.existsSync(bad+'2'));
  } finally { writer.close(); }
});
