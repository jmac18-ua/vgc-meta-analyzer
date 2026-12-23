const WebSocket = require('ws');
const os = require('node:os');
const {advertised,isVgc} = require('./showdown-rooms.cjs');
const {formats,showdownUrl} = require('../vgc_ai/resources/formats.json');
const {roomOf,merge} = require('../dist/src/capture');
const {complete} = require('../dist/src/stats');
const {Field} = require('../dist/src/observations');
const {History} = require('../dist/src/history');
const MiB = 1024*1024;

class Collector {
  constructor({url=process.env.SHOWDOWN_WS_URL || showdownUrl, file,
    format=process.env.VGC_FORMAT || process.env.VGC_STATS_FORMAT, limit=Number(process.env.VGC_MAX_ROOMS || 2),
    poll=30000, retry=5000, grace=5000, free=os.freemem, rss=process.memoryUsage.rss,
    log=console.log, onStop=()=>{}}={}) {
    if (![1,2].includes(limit)) throw Error('VGC_MAX_ROOMS debe ser 1 o 2');
    if (format && !Object.hasOwn(formats,format)) throw Error('Reglamento desconocido: '+format);
    const parsed = new URL(url);
    if (parsed.protocol!=='wss:' && !(parsed.protocol==='ws:' && ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname)))
      throw Error('Se requiere WSS fuera del equipo local');
    this.fixed = Boolean(format);
    this.filters = formats[format || 'gen9championsvgc2026regmd'].rooms;
    Object.assign(this,{url,file,limit,poll,retry,grace,free,rss,log,onStop});
    this.paused = false;
    this.rooms = new Map();
    this.skip = new Map();
    this.saved = this.dropped = this.attempts = this.cursor = 0;
    this.state = 'Preparando';
    this.stopped = false;
  }

  memory() {
    const free = this.free(), rss = this.rss();
    return {free,rss,summary:'RAM del proceso '+Math.ceil(rss/MiB)+' MiB · RAM libre del equipo '+Math.floor(free/MiB)+' MiB'};
  }

  status(memory=this.memory()) {
    return this.state+' · Salas '+this.rooms.size+'/'+this.limit+' · Guardadas '+this.saved+
      ' · Descartadas '+this.dropped+' · '+memory.summary+
      (this.paused && !this.stopped?' · Búsqueda en pausa por memoria':'');
  }

  checkMemory() {
    const memory = this.memory();
    if (memory.rss>150*MiB) return this.stop('Parada preventiva por consumo del proceso superior a 150 MiB',false,memory);
    if (memory.free<512*MiB) return this.stop('Parada preventiva por menos de 512 MiB libres en el equipo',false,memory);
    if (!this.paused && memory.free<768*MiB) {
      this.paused = true;
      this.log('Se mantienen las salas abiertas. Búsqueda en pausa hasta 896 MiB libres · '+memory.summary);
    } else if (this.paused && memory.free>=896*MiB) {
      this.paused = false;
      this.log('Búsqueda reanudada · '+memory.summary);
    }
  }

  start() {
    if (this.db || this.stopped) return;
    const memory = this.memory();
    if (memory.free<768*MiB) throw Error('Se necesitan 768 MiB libres para iniciar · '+memory.summary);
    this.db = new History(this.file);
    this.guard = setInterval(()=>this.checkMemory(),5000);
    this.progress = setInterval(()=>this.log(this.status()),60000);
    this.connect();
  }

  connect() {
    if (this.stopped) return;
    this.state = 'Conectando';
    const ws = this.ws = new WebSocket(this.url,{handshakeTimeout:15000,rejectUnauthorized:true,
      maxPayload:2*MiB,perMessageDeflate:false});
    let alive = true;
    ws.once('open',()=>{
      if (this.stopped) return;
      this.state = 'Conectado';
      this.log(this.status());
      for (const [id,room] of this.rooms) if (!room.saved) this.send('/join '+id);
      // Wait briefly for the format list sent on connection.
      this.first = setTimeout(()=>this.search(),Math.min(1500,this.poll));
      this.timer = setInterval(()=>{
        if (ws.readyState!==WebSocket.OPEN) return;
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
        this.search();
      },this.poll);
    });
    ws.on('pong',()=>{alive=true;});
    ws.on('message',data=>{
      if (this.stopped) return;
      this.attempts = 0;
      try { this.receive(data.toString()); }
      catch (err) { this.stop('Error de captura: '+err.message,true); }
    });
    ws.on('error',err=>{
      if (this.stopped) return;
      const code = err.code || 'WS_ERROR';
      if (/CERT|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return this.stop('Error TLS '+code,true);
      this.log('Error de conexión',code);
    });
    ws.once('close',()=>{
      clearTimeout(this.first);
      clearInterval(this.timer);
      if (this.stopped) return;
      const delay = Math.min(60000,this.retry*2**Math.min(this.attempts++,5));
      this.state = 'Reconectando';
      this.log('Reconexión en '+delay/1000+' s');
      this.reconnect = setTimeout(()=>this.connect(),delay);
    });
  }

  send(command) {
    if (this.ws?.readyState===WebSocket.OPEN) this.ws.send('|'+command);
  }

  search() {
    const now = Date.now();
    for (const [id,until] of this.skip) if (until<=now) this.skip.delete(id);
    for (const [id,room] of this.rooms) {
      if (now-room.updated>15*60000 || now-room.joined>2*3600000) this.release(id);
    }
    const available = this.limit-this.rooms.size;
    if (this.paused || !available) return;
    // Rotate formats, so a busy ladder cannot occupy every free slot indefinitely.
    for (let n=0;n<Math.min(available,this.filters.length);n++)
      this.send('/cmd roomlist '+this.filters[this.cursor++ % this.filters.length]);
  }

  receive(body) {
    const lines = body.split(/\r?\n/);
    const key = roomOf(body);
    if (key) return this.battle(key.slice(1),lines);
    for (const line of lines) {
      if (!this.fixed && line.startsWith('|formats|')) {
        const ids = advertised(line);
        if (ids.length) {
          this.filters = ids;
          this.log('Formatos VGC',ids.join(', '));
        }
      }
      const prefix = '|queryresponse|roomlist|';
      if (this.paused || !line.startsWith(prefix)) continue;
      let reply;
      try { reply = JSON.parse(line.slice(prefix.length)); }
      catch { this.log('Respuesta de salas ilegible'); continue; }
      if (!reply?.rooms) continue;
      for (const id of Object.keys(reply.rooms)) {
        if (this.rooms.size>=this.limit) break;
        const fmt = /^battle-([a-z0-9]+)-\d+$/.exec(id)?.[1];
        if (!fmt || !isVgc(fmt) || !this.filters.includes(fmt) || this.rooms.has(id) ||
            this.skip.has(id) || this.db.has(id)) continue;
        this.rooms.set(id,{field:new Field(),joined:Date.now(),updated:Date.now()});
        this.send('/join '+id);
        this.log('Observando',id);
        break;
      }
    }
  }

  battle(id,lines) {
    const room = this.rooms.get(id);
    if (!room) return;
    room.updated = Date.now();
    if (!room.saved) {
      // Rejoining a room can deliver its entire public log again.
      if(lines.includes('|init|battle') || lines.includes('|start') && lines.some(l=>l.startsWith('|poke|'))){
        room.field=new Field();
      }
      room.field.feed(lines);
    }
    const facts = lines.filter(l=>/^\|(tier|player|poke|win|tie)\||^\|tie$|^\|raw\|.*rating:/i.test(l));
    if (facts.length) {
      room.data = merge(['>'+id,...facts].join('\n'),room.data);
      if (complete(room.data)) {
        if (!room.saved) {
          this.db.save(room.data,room.field.data);
          this.saved++;
          room.saved = true;
          this.log('Guardada',id,'· Total de sesión',this.saved);
          // Results are already durable. Keep listening briefly for late ratings.
          room.leave = setTimeout(()=>this.release(id),this.grace);
        } else if (facts.some(l=>/rating:|^\|player\|/i.test(l))) {
          this.db.save(room.data);
        }
      }
    }
    if (lines.some(l=>/^\|(noinit|deinit)\b/.test(l))) this.release(id);
  }

  release(id) {
    const room = this.rooms.get(id);
    if (!room) return;
    clearTimeout(room.leave);
    this.rooms.delete(id);
    this.send('/leave '+id);
    if (!room.saved) {
      this.dropped++;
      this.skip.set(id,Date.now()+10*60000);
    }
  }

  stop(reason='Parada solicitada',failed=false,memory=this.memory()) {
    if (this.stopped) return;
    this.stopped = true;
    this.state = 'Detenido';
    for (const timer of [this.guard,this.progress,this.timer,this.first,this.reconnect]) clearTimeout(timer);
    for (const room of this.rooms.values()) {
      clearTimeout(room.leave);
      if (!room.saved) this.dropped++;
    }
    this.rooms.clear();
    this.skip.clear();
    this.ws?.terminate();
    this.db?.close();
    this.log(reason+' · '+this.status(memory));
    this.onStop(failed);
  }
}
module.exports = {Collector};
