import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, complete, scanAll } from '../src/stats';
import { merge, processMessage, type RecordState } from '../src/capture';
import { rooms } from '../src/config';
import { Field } from '../src/observations';

const room = '>battle-'+rooms[0]+'-100';
const preview = [room,'|player|p1|Ana|1|1510','|player|p2|Bob|1|1490',
  ...['p1','p2'].flatMap(s=>Array.from({length:6},(_,i)=>'|poke|'+s+'|'+s+i+', L50|'))].join('\n');

test('panel local separa reglamentos, modalidades y actividad observada',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  assert.equal(h.meta({})?.battles,0);
  const base=merge(preview+'\n|win|Ana');
  h.save({...base,roomId:'battle-gen9vgc2026-1',isBo3:false});
  assert.equal(h.meta({})?.observedTeams,0);
  const field=new Field();
  field.feed(['|start','|switch|p1a: a|p11','|switch|p1b: b|p10','|move|p1b: b|Protect','|move|p1b: b|Protect']);
  h.save({...base,roomId:'battle-gen9vgc2026bo3-2',isBo3:true},field.data);
  h.save({...base,roomId:'battle-gen9vgc2025-3'});
  const d=h.meta({format:'gen9vgc2026',minElo:'1500'})!;
  assert.equal(d.battles,2);
  assert.equal(d.meanElo,1500);
  assert.equal(d.trios.length,40);
  assert.equal(d.sixes.length,2);
  assert.equal(d.sixes[0]?.count,2);
  assert.equal(d.best.length,2);
  assert.equal(d.bestBo3[0]?.elo,1510);
  assert.equal(d.bo3Rooms,1);
  assert.equal(d.missing,1);
  assert.equal(d.unknownFour,4);
  assert.equal(d.usage[0]?.base,4);
  assert.equal(d.pairs.length,30);
  assert.equal(d.pairs[0]?.count,2);
  assert.equal(d.field.length,2);
  assert.equal(d.leads[0]?.name,'p10 + p11');
  assert.deepEqual(d.moves,[{name:'p10 · Protect',base:1,count:1,wins:1,ties:0}]);
  assert.equal(h.meta({mode:'bo3'})?.observedTeams,1);
  assert.equal(h.meta({mode:'bo1'})?.observedTeams,0);
  assert.equal(h.meta({minElo:'1501'})?.battles,0);
  const date=d.latest.slice(0,10);
  assert.equal(h.meta({from:date,to:date})?.battles,2);
  assert.equal(h.meta({to:'2000-01-01'})?.battles,0);
  assert.equal(h.meta({from:'2026-02-29'}),null);
  assert.equal(h.meta({mode:'wrong'}),null);
});

test('paginación, reglamento, Elo y BO3 coherentes en las tres vistas',async()=>{
  const base = merge(preview+'\n|win|Ana');
  const records = Array.from({length:10},(_,i)=>({...base,roomId:room+i,isBo3:i<3}));
  const page2 = [...records.slice(2), {...base,roomId:'>battle-otro-1'},merge(room+'\n|win|Ana')];
  const all = await scanAll(async key=>key ? {Items:page2} : {Items:records.slice(0,2),LastEvaluatedKey:{roomId:'cursor'}});
  assert.equal(all.length,10);
  for (const kind of ['stats','teams','pokemon'] as const) {
    const r = aggregate(all,'bo3',1500,kind,'P10');
    assert.equal(r.filteredBattles,3);
    assert.equal(r.leaderboard[0]?.usage,'50.00%');
    assert.equal(r.leaderboard[0]?.winRate,'100.00%');
    assert.equal(aggregate(all,'bo3',1501,kind).filteredBattles,0);
  }
});

test('empate sin Elo cuenta para uso y no concede victoria',()=>{
  const b = merge(preview.replace('|1510','').replace('|1490','')+'\n|tie');
  const result = aggregate([b],'all',0,'stats').leaderboard[0];
  assert.equal(result?.ties,1);
  assert.equal(result?.avgElo,null);
  assert.equal(result?.winRate,'0.00%');
  assert.equal(aggregate([b],'all',1,'stats').filteredBattles,0);
});

test('reentrega, reinicio, resultado antes de la vista previa y fallo de persistencia',async()=>{
  let durable: RecordState | undefined;
  let acks = 0;
  let fail = true;
  const receive = (msg:string)=>processMessage(msg,async()=>structuredClone(durable),async state=>{
    if (fail) throw Error('sin conexión');
    durable = structuredClone(state);
  },async()=>{acks++;});
  const result = room+'\n|win|Ana\n|raw|Ana&#39;s rating: 1610';
  await assert.rejects(receive(result));
  assert.equal(acks,0);
  fail = false;
  await receive(result);
  assert.ok(durable?.expiresAt);
  await receive(preview);
  await receive(preview);
  assert.ok(durable && complete(durable));
  assert.equal(durable.teams.p1.length,6);
  assert.equal(durable.elo.p1,1610);
  assert.equal(durable.expiresAt,undefined);
  assert.equal(acks,3);
});

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fork, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { History } from '../src/history';

async function apiUrl(stdout:NodeJS.ReadableStream) {
  const lines=createInterface({input:stdout});
  for await (const line of lines) {
    const port=/^API VGC \S+ (\d+)$/.exec(line)?.[1];
    if(port) return 'http://127.0.0.1:'+port+'/api/';
  }
  throw Error('La API terminó sin anunciar el puerto');
}

for (const mode of ['listado','directa','diferida','recuperación','continua']) test('captura hasta HTTP con servicios simulados, sala '+mode, {timeout:30000}, async t=>{
  const continuous = mode === 'continua';
  const recovery = mode === 'recuperación';
  const direct = mode !== 'listado' && !continuous;
  const deferred = mode === 'diferida';
  const checksum = (body:string) => createHash('md5').update(body).digest('hex');
  const target = direct ? 'battle-gen9championsvgc2026regmd-987' : room.slice(1);
  let joins = 0, listings = 0;
  const queue:string[] = [];
  let item:unknown;
  let deleted = 0;
  const server = createServer(async (req,res)=>{
    let body = '';
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    const op = String(req.headers['x-amz-target']).split('.').pop();
    let result:unknown = {};
    switch (op) {
      case 'CreateQueue': case 'CreateTable': break;
      case 'DescribeTable': result={Table:{TableStatus:'ACTIVE'}}; break;
      case 'DescribeTimeToLive': result={TimeToLiveDescription:{TimeToLiveStatus:'ENABLED'}}; break;
      case 'SendMessage': queue.push(input.MessageBody); result={MessageId:'1',MD5OfMessageBody:checksum(input.MessageBody)}; break;
      case 'ReceiveMessage':
        if (!queue.length) await sleep(100);
        result = {Messages:queue.length ? [{Body:queue[0],MD5OfBody:checksum(queue[0]!),MessageId:'1',ReceiptHandle:'receipt'}] : []};
        break;
      case 'DeleteMessage': queue.shift(); deleted++; break;
      case 'GetItem': result = {Item:item}; break;
      case 'PutItem': item = input.Item; break;
      case 'Scan': result = {Count:item ? 1 : 0,Items:item ? [item] : []}; break;
      default: res.statusCode = 400;
    }
    res.setHeader('content-type','application/x-amz-json-1.0');
    res.end(JSON.stringify(result));
  });
  const wss = new WebSocketServer({server});
  wss.on('connection',ws=>ws.on('message',data=>{
    if (data.toString() === '|/cmd roomlist '+rooms[0]) {
      listings++;
      const published = continuous ? (listings === 1 ? {[target]:{}} : {}) : {[target]:{},[target+'9']:{}};
      ws.send('|queryresponse|roomlist|'+JSON.stringify({rooms:published}));
    } else if (data.toString().startsWith('|/join ')) {
      assert.equal(data.toString(),'|/join '+target);
      joins++;
      if (deferred || recovery || continuous) {
        ws.send(preview.replace(room,'>'+target)+'\n|turn|3');
        if (joins === 1) { if (!recovery) ws.close(); }
        else {
          ws.send('>'+target+'\n|turn|4');
          ws.send('>'+target+'\n|win|Ana');
        }
      } else ws.send(preview.replace(room,'>'+target)+'\n|win|Ana');
    }
  }));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{for (const client of wss.clients) client.terminate(); wss.close(); server.closeAllConnections(); server.close();});
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const host = '127.0.0.1:'+address.port;
  const dbFile = join(mkdtempSync(join(tmpdir(),'vgc-archive-')),'db.sqlite');
  const env = {...process.env,VGC_HISTORY_DB:dbFile,VGC_FORMAT:direct?'gen9championsvgc2026regmd':rooms[0],
    VGC_PROBE_ROOM:direct?target:'',VGC_SINGLE_ROOM:continuous?'0':'1',PORT:'0',LOCALSTACK_URL:'http://'+host,VGC_QUEUE:'http://'+host+'/000000000000/battle-logs',
    SHOWDOWN_WS_URL:'ws://'+host, VGC_OUTBOX:mkdtempSync(join(tmpdir(),'vgc-test-'))};
  function start(script:string) {
    const child = spawn(process.execPath,['dist/src/'+script+'.js'],{env,stdio:['ignore','pipe','inherit']});
    t.after(()=>{child.kill();});
    return child;
  }
  const api = start('api');
  const url = await apiUrl(api.stdout);
  if (recovery) {
    const child = fork('scripts/live-check.cjs',['capture'],{env:{...env,VGC_RECOVERY:'1',VGC_DRAIN_ONLY:'0',VGC_OBSERVE_ONLY:'0'}});
    t.after(()=>{child.kill();});
    const [stage] = await once(child,'message');
    assert.equal(stage,'preview-stored');
    assert.equal(deleted,1);
    const before = await (await fetch(url+'stats')).json() as {filteredBattles:number};
    assert.equal(before.filteredBattles,0);
    const next = once(child,'message');
    child.send('interrupt-probe');
    assert.equal((await next)[0],'rejoined');
    assert.equal((await once(child,'message'))[0],'stored');
  } else if (deferred) {
    const observer = fork('dist/src/ingestor.js',[],{env:{...env,VGC_OBSERVE_ONLY:'1'}});
    t.after(()=>{observer.kill();});
    const [stage] = await once(observer,'message');
    assert.equal(stage,'captured');
    assert.equal(queue.length,0);
    assert.equal(deleted,0);
    const worker = fork('dist/src/worker.js',[],{env});
    t.after(()=>{worker.kill();});
    const ack = once(worker,'message');
    const drain = fork('dist/src/ingestor.js',[],{env:{...env,VGC_DRAIN_ONLY:'1'}});
    t.after(()=>{drain.kill();});
    assert.equal((await ack)[0],'stored');
  } else {
    start('worker');
    start('ingestor');
  }
  const reconnect = deferred || recovery || continuous;
  for (let i=0;i<150 && deleted < (continuous ? 3 : 1);i++) await sleep(100);
  assert.ok(reconnect ? deleted >= 2 : deleted === 1);
  assert.equal(joins,reconnect ? 2 : 1);
  if (continuous) assert.equal(listings,2);
  if (continuous) {
    const archive = new History(dbFile);
    assert.ok(archive.has(target));
    archive.close();
  }
  const stats = await (await fetch(url+'stats?minElo=1500')).json() as {filteredBattles:number};
  assert.equal(stats.filteredBattles,1);
  const details = await (await fetch(url+'pokemon/p10?minElo=1500')).json() as {usage:string};
  assert.equal(details.usage,'50.00%');
  assert.equal((await fetch(url+'stats?minElo=foo')).status,400);
  assert.equal((await fetch(url+'pokemon/p10?minElo=1501')).status,404);
});

test('historial persistente sin duplicados, sin nombres y con Elo tardío',()=>{
  const file = join(mkdtempSync(join(tmpdir(),'vgc-db-')),'history.sqlite');
  const db = new History(file);
  const initial = merge(preview);
  assert.throws(()=>db.save(initial));
  const battle = merge(room+'\n|win|Ana',initial);
  db.save(battle);
  db.save({...battle,elo:{p1:1650,p2:null}});
  db.save({...battle,elo:{p1:null,p2:null}});
  assert.throws(()=>db.save({...battle,winner:'Bob'}));
  db.save({...battle,roomId:'>battle-gen9championsvgc2026regmdbo3-222',tie:true,winner:null,isBo3:true});
  db.close();
  const reopened = new History(file);
  const rows = [...reopened.battles([rooms[0]!])];
  assert.equal(rows.length,1);
  assert.equal(rows[0]?.elo.p1,1650);
  assert.equal(rows[0]?.players.p1,'p1');
  assert.equal(rows[0]?.winner,'p1');
  assert.equal(aggregate(reopened.battles(['gen9championsvgc2026regmdbo3']),'bo3',0,'stats').leaderboard[0]?.ties,1);
  reopened.close();
  assert.ok(!readFileSync(file).includes('Ana'));
});

test('captura local sin Docker y consulta por HTTP tras cerrar el capturador', {timeout:20000},async t=>{
  const dir = mkdtempSync(join(tmpdir(),'vgc-local-'));
  const env = {...process.env,VGC_FORMAT:rooms[0],VGC_HISTORY_DB:join(dir,'history.sqlite'),
    VGC_OUTBOX:join(dir,'outbox'),LOCALSTACK_URL:'http://127.0.0.1:1',PORT:'0'};
  const wss = new WebSocketServer({host:'127.0.0.1',port:0});
  await once(wss,'listening');
  t.after(()=>{for (const client of wss.clients) client.terminate(); wss.close();});
  wss.on('connection',ws=>ws.on('message',data=>{
    if (data.toString()==='|/join '+room.slice(1)) {
      ws.send(preview);
      ws.send(room+'\n|win|Ana');
    }
  }));
  const addr = wss.address();
  assert.ok(addr && typeof addr!=='string');
  const capture = spawn(process.execPath,['-e',
    "require('./scripts/capture-one.cjs').captureOne(process.argv[1],process.argv[2])",
    room.slice(1),'ws://127.0.0.1:'+addr.port],{env,stdio:['ignore','pipe','inherit']});
  t.after(()=>{capture.kill();});
  assert.equal((await once(capture,'exit'))[0],0);
  assert.deepEqual(readdirSync(dir),['history.sqlite']);
  const api = spawn(process.execPath,['dist/src/api.js','--history'],{env,stdio:['ignore','pipe','inherit']});
  t.after(()=>{api.kill();});
  const result = await fetch((await apiUrl(api.stdout))+'stats');
  const data = await result.json() as {storage:string,filteredBattles:number};
  assert.equal(data.storage,'sqlite');
  assert.equal(data.filteredBattles,1);
});
