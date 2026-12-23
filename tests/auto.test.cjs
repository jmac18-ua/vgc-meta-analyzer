const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {once} = require('node:events');
const {setTimeout:sleep} = require('node:timers/promises');
const {spawn,execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {DatabaseSync} = require('node:sqlite');
const {WebSocketServer} = require('ws');
const {Collector} = require('../scripts/auto-collector.cjs');
const {History} = require('../dist/src/history');
const {Field} = require('../dist/src/observations');
const normal = 'gen9championsvgc2026regmd';
const bo3 = normal+'bo3';
const makeId = (fmt,n)=>'battle-'+fmt+'-'+n;
const commands = 'scripts/capture-control.cjs';

function preview(id) {
  return ['>'+id,'|player|p1|PlayerX|1|1510','|player|p2|PlayerY|2|',
    ...['p1','p2'].flatMap(s=>Array.from({length:6},(_,n)=>'|poke|'+s+'|'+s+n+', L50|')),
    '|start','|switch|p1a: secretNickname|p10, L50|100/100','|switch|p1b: second|p11, L50|100/100',
    '|turn|1','|move|p1a: secretNickname|Protect|p1a: secretNickname','|c|someone|not_for_storage'].join('\n');
}

async function until(condition) {
  for (let i=0;i<200;i++) {
    if (condition()) return;
    await sleep(30);
  }
  assert.fail('Tiempo de espera agotado');
}

async function fixture(t) {
  const file = join(mkdtempSync(join(tmpdir(),'vgc-auto-')),'history.sqlite');
  const wss = new WebSocketServer({host:'127.0.0.1',port:0});
  await once(wss,'listening');
  t.after(()=>{ for (const ws of wss.clients) ws.terminate(); wss.close(); });
  const url = 'ws://127.0.0.1:'+wss.address().port;
  return {file,wss,url};
}

test('rotación normal y BO3, reconexión, límite de salas y persistencia',async t=>{
  const {file,wss,url} = await fixture(t);
  const joined = [];
  let connections = 0;
  wss.on('connection',ws=>{
    connections++;
    ws.send('|formats|,1|Champions|[Gen 9 Champions] VGC 2026 Reg M-D,19e|[Gen 9 Champions] VGC 2026 Reg M-D (Bo3),19e');
    ws.on('message',buf=>{
      const cmd = buf.toString();
      if (cmd.startsWith('|/cmd roomlist ')) {
        const fmt = cmd.split(' ')[2];
        const ids = [makeId(fmt,1)+'-private',makeId(fmt,2),makeId(fmt,3)];
        ws.send('|queryresponse|roomlist|'+JSON.stringify({rooms:Object.fromEntries(ids.map(id=>[id,{}]))}));
      } else if (cmd.startsWith('|/join ')) {
        const id = cmd.split(' ')[1];
        joined.push(id);
        ws.send(preview(id));
        if (connections===1 && joined.length===2) ws.close();
        if (connections>1 && id.endsWith('-2')) {
          ws.send('>'+id+'\n|win|PlayerX');
          ws.send('>'+id+"\n|raw|PlayerY's rating: 1590");
        }
      }
    });
  });
  const collector = new Collector({file,url,limit:2,poll:70,retry:60,grace:120,free:()=>2**31,log:()=>{}});
  t.after(()=>collector.stop());
  collector.start();
  await until(()=>joined.length>=6);
  assert.deepEqual(joined.slice(0,2),[makeId(normal,2),makeId(bo3,2)]);
  assert.deepEqual(joined.slice(2,4),joined.slice(0,2));
  assert.ok(joined.slice(4).every(id=>id.endsWith('-3')));
  assert.equal(collector.rooms.size,2);
  assert.equal(collector.saved,2);
  collector.stop();
  assert.equal(collector.dropped,2);
  const history = new History(file);
  const rows = [...history.battles([normal,bo3])];
  history.close();
  assert.equal(rows.length,2);
  assert.ok(rows.every(b=>b.elo.p2===1590));
  const db = new DatabaseSync(file,{readOnly:true});
  const obs = db.prepare('select details from observations').all();
  db.close();
  assert.equal(obs.length,2);
  assert.doesNotMatch(JSON.stringify(obs),/PlayerX|secretNickname|not_for_storage/);
  const data = JSON.parse(obs[0].details).p1;
  assert.deepEqual(data.leads,['p10','p11']);
  assert.deepEqual(data.moves.p10,['Protect']);
  assert.deepEqual(data.revealed,['p10','p11']);
});

test('parada durante la espera de reconexión cancela los reintentos',async t=>{
  const {file,wss,url} = await fixture(t);
  let count=0;
  wss.on('connection',ws=>{count++; ws.close();});
  const collector = new Collector({file,url,retry:120,free:()=>2**31,log:()=>{}});
  t.after(()=>collector.stop());
  collector.start();
  await until(()=>collector.state==='Reconectando');
  collector.stop();
  await sleep(250);
  assert.equal(count,1);
});

test('los cambios de posición y de Pokémon conservan los leads y los movimientos observados',()=>{
  const field = new Field();
  field.feed(preview('ejemplo').split('\n'));
  field.feed(['|swap|p1a: alias|1','|move|p1a: alias|Tailwind|','|switch|p1b: alias|p13, L50|',
    '|move|p1b: alias|Surf|','|move|p1b: alias|Surf|']);
  assert.deepEqual(field.data.p1.leads,['p10','p11']);
  assert.deepEqual(field.data.p1.moves.p11,['Tailwind']);
  assert.deepEqual(field.data.p1.moves.p13,['Surf']);
  assert.deepEqual(field.data.p2.leads,[null,null]);
});

test('la pausa por memoria permite guardar la sala activa e ignora respuestas tardías',async t=>{
  const {file,url} = await fixture(t);
  let free = 900;
  const sent = [];
  const c = new Collector({file,url,format:normal,free:()=>free*2**20,rss:()=>46*2**20,log:()=>{}});
  c.send = command=>sent.push(command);
  c.start();
  t.after(()=>c.stop());
  const offer = id=>c.receive('|queryresponse|roomlist|'+JSON.stringify({rooms:{[id]:{}}}));
  const first = makeId(normal,1), next = makeId(normal,2);
  offer(first);
  c.receive(preview(first));
  free = 650;
  c.checkMemory();
  c.search();
  offer(next);
  assert.deepEqual(sent,['/join '+first]);
  assert.match(c.status(),/650 MiB.*pausa/);
  c.receive('>'+first+'\n|win|PlayerX');
  assert.ok(c.db.has(first));
  free = 800;
  c.checkMemory();
  assert.ok(c.paused);
  free = 896;
  c.checkMemory();
  offer(next);
  assert.ok(c.rooms.has(next));
  c.stop();
  assert.equal(c.dropped,1);
});

test('la parada distingue RAM libre y consumo del proceso con la lectura que la activó',()=>{
  for (const [free,rss,reason] of [[511,46,/menos de 512/],[900,151,/superior a 150/]]) {
    const logs = [];
    const c = new Collector({free:()=>free*2**20,rss:()=>rss*2**20,log:s=>logs.push(s)});
    c.checkMemory();
    assert.ok(c.stopped);
    assert.match(logs[0],reason);
    assert.ok(logs[0].includes('RAM del proceso '+rss+' MiB · RAM libre del equipo '+free+' MiB'));
  }
});

test('límites de memoria y salas antes de abrir la base',()=>{
  assert.throws(()=>new Collector({limit:3}),/1 o 2/);
  assert.throws(()=>new Collector({free:()=>100}).start(),/768 MiB/);
});

test('inicio, estado, instancia única, parada, reinicio y cierre sin procesos residentes', {timeout:30000},async t=>{
  const {file,wss,url} = await fixture(t);
  const env = {...process.env,VGC_HISTORY_DB:file,SHOWDOWN_WS_URL:url,VGC_FORMAT:normal,VGC_MAX_ROOMS:'1'};
  const run = async action=>(await promisify(execFile)(process.execPath,[commands,action],{env,timeout:5000})).stdout;
  const logs = [];
  function start() {
    const child = spawn(process.execPath,[commands,'start'],{env,stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',data=>logs.push(data.toString()));
    child.stderr.on('data',data=>logs.push(data.toString()));
    t.after(()=>{if(child.exitCode===null) child.kill();});
    return child;
  }
  let joins = 0;
  wss.on('connection',ws=>ws.on('message',buf=>{
    if (buf.toString().startsWith('|/cmd roomlist')) {
      ws.send('|queryresponse|roomlist|'+JSON.stringify({rooms:{[makeId(normal,9)]:{},[makeId(normal,10)]:{}}}));
    } else if (buf.toString().startsWith('|/join ')) {
      const id = buf.toString().split(' ')[1];
      joins++;
      ws.send(preview(id)+'\n|tie');
    }
  }));
  assert.match(await run('status'),/detenido/);
  for (let i=0;i<2;i++) {
    const child = start();
    const exit = once(child,'exit');
    await until(()=>logs.filter(line=>line.includes('Guardada battle-')).length===i+1 || child.exitCode!==null);
    assert.equal(child.exitCode,null,logs.join(''));
    const status = await run('status');
    assert.match(status,/Guardadas 1/);
    console.log('Control local',status.trim());
    if (!i) await assert.rejects(run('start'),/Ya hay un capturador activo/);
    assert.match(await run('stop'),/Detenido/);
    assert.equal((await exit)[0],0);
    await until(()=>wss.clients.size===0);
    assert.match(await run('status'),/detenido/);
  }
  assert.equal(joins,2);
  const history = new History(file);
  assert.equal(history.summary()[0].partidas,2);
  history.close();
});
