import WebSocket from 'ws';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { aws, queue, rooms, showdownUrl } from './config';
import { merge, roomOf, type RecordState } from './capture';
import { complete } from './stats';
import { Field } from './observations';

const sqs = new SQSClient(aws);
const single = process.env.VGC_SINGLE_ROOM === '1';
const probeRoom = single ? process.env.VGC_PROBE_ROOM : undefined;
if (probeRoom && !/^battle-gen\d+(?:champions)?vgc\d{4}[a-z0-9]*-\d+$/.test(probeRoom)) {
  throw Error('Identificador de sala de prueba inválido');
}
let selected: string | undefined = probeRoom;
// Only the isolated test may collect a whole game before starting LocalStack.
const observing = Boolean(probeRoom && process.send && process.env.VGC_OBSERVE_ONLY === '1');
const saveOne = observing && process.argv.includes('--save-one');
let publicField = new Field();
const recovery = Boolean(probeRoom && process.send && process.env.VGC_RECOVERY === '1');
let preview: RecordState | undefined;
let lastTurn = 0;
let captured = false;
const folder = process.env.VGC_OUTBOX || join(process.cwd(), 'data/outbox');
if (!saveOne) mkdirSync(folder,{recursive:true});
let busy = false;
async function drain() {
  if (busy) return;
  busy = true;
  try {
    for (const file of readdirSync(folder).filter(f => f.endsWith('.msg')).sort()) {
      const path = join(folder,file);
      await sqs.send(new SendMessageCommand({QueueUrl:queue, MessageBody:readFileSync(path,'utf8')}));
      unlinkSync(path);
    }
  } catch (error) { console.error('Mensajes pendientes en disco',error); }
  finally { busy = false; }
}
const drainTimer = observing ? undefined : setInterval(drain,2000);
if (!observing) void drain();

// A room may disappear from the public listing while its battle is still active.
const joined = new Map<string,number>();
const seen = new Map<string,number>();
let interrupted = false;
let currentSocket: WebSocket | undefined;
if (recovery) process.on('message', msg=>{
  if (msg !== 'interrupt-probe' || interrupted) return;
  if (currentSocket?.readyState !== WebSocket.OPEN) {
    process.send?.({type:'showdown-error',message:'La conexión ya estaba cerrada antes de la prueba.'});
    return;
  }
  interrupted = true;
  console.log('Interrupción controlada de la conexión de espectador.');
  currentSocket.terminate();
});

function connect() {
  const ws = new WebSocket(showdownUrl, {handshakeTimeout:15000, rejectUnauthorized:true});
  currentSocket = ws;
  const reconnecting = interrupted;
  let fatal = false;
  const subscribed = new Set<string>();
  let resumed = false;
  function subscribe(id:string) {
    if (subscribed.has(id)) return;
    subscribed.add(id);
    ws.send('|/join '+id);
  }
  let alive = true;
  function refresh() {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
    if (single && selected) {
      joined.set(selected, Infinity);
      subscribe(selected);
      return;
    }
    const now = Date.now();
    for (const [id,until] of joined) if (until <= now) {
      if (subscribed.delete(id)) ws.send('|/leave '+id);
      joined.delete(id);
    }
    for (const id of joined.keys()) subscribe(id);
    for (const [id,until] of seen) if (until <= now) seen.delete(id);
    for (const fmt of rooms) ws.send('|/cmd roomlist '+fmt);
  }
  const timer = setInterval(refresh,30000);
  ws.on('open',()=>{
    if (selected) console.log('Showdown conectado. Entrando en', selected);
    else console.log('Showdown conectado. Buscando salas públicas', rooms.join(', '));
    refresh();
  });
  ws.on('pong',()=>{ alive = true; });
  ws.on('error',(error:NodeJS.ErrnoException)=>{
    const code = error.code || 'WS_ERROR';
    const message = 'Showdown ['+code+'] '+error.message.split('\n')[0]?.slice(0,200);
    if (/CERT|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) {
      fatal = true;
      clearInterval(drainTimer);
      process.exitCode = 1;
      if (process.send) return process.send({type:'showdown-error',message});
    }
    console.error(message);
  });
  ws.on('close',code=>{
    clearInterval(timer);
    if (fatal || captured) return;
    if (single) console.warn('Conexión cerrada (%d). Reintentando en 5 s.',code);
    setTimeout(connect,5000);
  });
  ws.on('message', data => {
    const body = data.toString();
    const room = roomOf(body);
    if (room) {
      const id = room.slice(1);
      if (!subscribed.has(id) || captured) return;
      const events = body.split(/\r?\n/);
      if(saveOne){
        if(events.includes('|init|battle')) publicField=new Field();
        publicField.feed(events);
      }
      const lines = events.filter(l=>/^\|(tier|player|poke|win|tie)\||^\|tie$|^\|raw\|.*rating:/i.test(l));
      if (events.some(l=>/^\|(noinit|deinit)\b/.test(l))) {
        joined.delete(id);
        subscribed.delete(id);
      }
      if (single) {
        const turn = Number(events.filter(l=>/^\|turn\|\d+$/.test(l)).at(-1)?.split('|')[2]);
        if (turn > lastTurn) {
          lastTurn = turn;
          console.log('Turno observado', turn);
        }
        if (events.some(l=>/^\|(noinit|deinit)\b/.test(l)) && !lines.some(l=>/^\|(win|tie)\b/.test(l))) {
          process.send?.({type:'showdown-error',message:'La sala se cerró sin resultado disponible.'});
        }
      }
      if (!lines.length) return;
      const message = [room,...lines].join('\n');
      if (!saveOne) {
        const path = join(folder,Date.now()+'-'+randomUUID());
        writeFileSync(path+'.tmp',message,{flush:true});
        renameSync(path+'.tmp',path+'.msg');
      }
      if (recovery && reconnecting && !resumed && lines.some(l=>l.startsWith('|poke|'))) {
        resumed = true;
        process.send?.('rejoined');
      }
      if (observing) {
        preview = merge(message,preview);
        const sizes = [preview.teams.p1.length,preview.teams.p2.length].join('+');
        if (lines.some(l=>l.startsWith('|poke|'))) console.log('Vista previa recibida',sizes);
        if (preview.winner || preview.tie) {
          captured = true;
          if (complete(preview)) {
            console.log('Resultado recibido',preview.tie ? 'empate' : 'victoria', '· Equipos',sizes);
            if (saveOne) {
              const {History} = require('./history') as typeof import('./history');
              const history = new History();
              try { history.save(preview,publicField.data); } finally { history.close(); }
            }
            process.send?.('captured');
          } else {
            process.send?.({type:'showdown-error',message:'Resultado recibido pero faltan jugadores o equipos válidos ('+sizes+').'});
          }
          ws.close();
        }
        return;
      }
      void drain();
      if (lines.some(l=>/^\|(win|tie)\b/.test(l))) joined.set(id,Date.now()+30000);
      return;
    }
    for (const line of body.split('\n')) {
      const prefix = '|queryresponse|roomlist|';
      if (!line.startsWith(prefix)) continue;
      try {
        const reply = JSON.parse(line.slice(prefix.length));
        if (!reply?.rooms) {
          console.warn('Showdown no ha facilitado la lista de salas.');
          continue;
        }
        const ids = Object.keys(reply.rooms);
        if (single && !selected) console.log('Salas devueltas por Showdown', ids.length);
        let added = 0;
        for (const id of ids) {
          if ((single && selected) || added >= 3 || joined.size >= 24) break;
          if (!rooms.some(f => id.startsWith('battle-'+f+'-')) || seen.has(id) || joined.has(id)) continue;
          joined.set(id,Date.now()+2*3600000);
          if (single) {
            selected = id;
            console.log('Sala pública seleccionada', id);
          }
          seen.set(id,Date.now()+3*3600000);
          subscribe(id);
          added++;
        }
      } catch (e) { console.error('Lista de salas inválida',e); }
    }
  });
}
if (process.env.VGC_DRAIN_ONLY !== '1' || !probeRoom || !process.send) connect();
