'use strict';
// Copiloto en directo (13, 15). Recibe del conector del navegador las líneas de las salas de combate del propio
// jugador, incluida su petición privada (`|request|`), y propone hasta tres acciones legales del modelo verificado.
// No juega ni envía nada: el jugador decide en su cliente. Nunca recibe credenciales ni cookies.
//
// Reglas de asistencia (15), por sala:
//  - partidas puntuadas (`|rated|`): sin ayuda en directo; al terminar se ofrece la revisión posterior;
//  - el resto, solo cuando el jugador confirma que esa partida admite asistencia (privada, amistosa o de prueba);
//  - reglamentos sin modelo: no se aconseja;
//  - sin noticias del navegador durante `staleMs` con una petición pendiente, o estado seguido que no cuadra con la
//    petición: se deja de aconsejar y se dice por qué. Al reconectar, Showdown reenvía el registro completo
//    (`|init|battle`) y se empieza una sesión nueva.
const rules = require('../vgc_ai/resources/formats.json');
const showdown = require('./showdown.cjs');
const {briefing} = require('./briefing.cjs');

// Líneas que no se guardan: chat, entradas y salidas de la sala, HTML y nombres.
const DROP = new Set(['c', 'c:', 'chat', 'j', 'J', 'l', 'L', 'n', 'N', 'join', 'leave', 'name', 'raw', 'html', 'uhtml', 'uhtmlchange', 'pm', 'title', 'badge', 'notify', 'tempnotify', 'tempnotifyoff', 'bigerror', 'hidelines', 'unlink', 'userlist', 'tier-notice']);
const MAX_LINES = 6000;

/** Reglamento de la sala a partir de su id (`battle-gen9vgc2024regg-123`, también las partidas de un BO3). */
function formatOf(room) {
  const m = /^battle-([a-z0-9]+)-\d+/.exec(room);
  if (!m) return null;
  const id = m[1];
  for (const [key, rule] of Object.entries(rules.formats)) {
    const ids = [key, ...(rule.rooms || [])];
    if (ids.includes(id) || ids.includes(id.replace(/bo3$/, ''))) return key;
  }
  return id;
}

const labels = keys => keys.map(k => rules.formats[k]?.label || k);
const listed = names => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' y ' + names.at(-1);

/** Set más habitual de una especie en la colección del reglamento: lo que se supone de un rival sin hoja abierta. */
const pools = new Map();
function usualSet(format) {
  if (!pools.has(format)) {
    let known = null;
    try {
      const {loadPool, index} = require('./builder.cjs'), {Dex} = showdown.forFormat(format), dex = Dex.forFormat(format);
      const {sets} = index(loadPool(format), dex);
      known = name => (sets.get(dex.species.get(name).name) || sets.get(dex.species.get(name).baseSpecies))?.[0] || null;
    } catch { known = () => null; }                            // sin colección no se supone nada
    pools.set(format, known);
  }
  return pools.get(format);
}

function clean(line) {
  if (!line.startsWith('|')) return null;
  const op = line.split('|')[1];
  if (DROP.has(op)) return null;
  if (op === 'player') return line.split('|').slice(0, 3).join('|') + '|';      // sin nombre, avatar ni puntuación
  return line;
}

class Room {
  constructor(id) {
    this.id = id;
    this.format = formatOf(id);
    this.lines = [];
    this.side = null;
    this.rated = false;
    this.allowed = false;
    this.ended = false;
    this.winner = null;
    this.rqid = null;
    this.waiting = false;
    this.timer = '';
    this.errors = [];
    this.seen = 0;
    this.last = null;
    this.review = null;
    this.request = null;
    this.sheets = {};
  }
}

class LiveCopilot {
  /** `Agent`: clase con la interfaz de NeuralRival (sim/neural.cjs); `now` y `staleMs` permiten probar los tiempos. */
  constructor({Agent, now = Date.now, staleMs = 45000, settleMs = 250, models} = {}) {
    this.Agent = Agent || require('./neural.cjs').NeuralRival;
    // Reglamentos con modelo; las pruebas pueden añadir otros para probar la mecánica de un BO3 con un agente falso.
    this.models = new Set(models || Object.entries(rules.formats).filter(([, r]) => r.ai).map(([k]) => k));
    this.now = now;
    this.staleMs = staleMs;
    this.settleMs = settleMs;
    this.rooms = new Map();
    this.agent = null;
    this.agentFormat = null;
    this.agentRoom = null;
    this.fed = 0;
    this.queue = Promise.resolve();
    this.timers = new Map();
  }

  /** Mensaje del conector: `>sala` seguido de líneas, tal como lo envía el servidor de Showdown. */
  ingest(message, {host = ''} = {}) {
    const text = String(message);
    const lines = text.split('\n');
    const id = lines[0].startsWith('>') ? lines.shift().slice(1).trim() : '';
    if (!/^battle-[a-z0-9]+-\d+/.test(id)) return null;
    let room = this.rooms.get(id);
    if (lines.some(l => l.startsWith('|init|battle'))) {
      // Sala nueva o reconexión: Showdown reenvía todo. Se conserva la confirmación del jugador.
      const allowed = room?.allowed || false;
      room = new Room(id);
      room.allowed = allowed;
      room.host = host;
      this.rooms.set(id, room);
      if (this.agentRoom === id) this.agentRoom = null;          // la sesión del modelo se rehace entera
    }
    if (!room) return null;          // líneas sueltas de una sala abierta antes de conectar: se espera al registro
    room.seen = this.now();
    for (const raw of lines) {
      const line = clean(raw);
      if (line === null) continue;
      const [, op, a] = line.split('|');
      if (op === 'request') {
        if (!a) continue;
        const req = JSON.parse(line.slice(9));
        room.side = req.side?.id || room.side;
        room.rqid = req.rqid ?? null;
        room.waiting = !req.wait && Boolean(req.active || req.forceSwitch || req.teamPreview);
        room.request = req;
      } else if (op === 'rated') room.rated = true;
      else if (op === 'win' || op === 'tie') { room.ended = true; room.winner = op === 'win' ? a : null; room.waiting = false; }
      else if (op === 'inactive' || op === 'inactiveoff') room.timer = op === 'inactive' ? a : '';
      else if (op === 'error') room.errors.push(a);
      else if (op === 'showteam') {                             // hojas de equipo abiertas
        try { room.sheets[a] = showdown.forFormat(room.format).Teams.unpack(line.split('|').slice(3).join('|')) || undefined; } catch { /* sin hoja */ }
      }
      room.lines.push(line);
    }
    if (room.lines.length > MAX_LINES) room.lines.splice(0, room.lines.length - MAX_LINES);
    this.schedule(room);
    return room;
  }

  /** Motivo por el que no se aconseja en esta sala, o '' si se puede. */
  blocked(room) {
    const rule = rules.formats[room.format];
    if (!this.models.has(room.format)) return `El copiloto funciona en ${listed(labels([...this.models]))}. Esta sala es de ${rule?.label || room.format}.`;
    if (room.rated) return 'Partida puntuada: la ayuda en directo no está permitida. Al terminar puedes revisarla con el copiloto.';
    if (!room.allowed) return 'Confirma que esta partida admite asistencia (privada, amistosa o de prueba; nunca oficial ni puntuada).';
    if (!room.side) return 'Aún no ha llegado tu petición privada: solo se aconseja en partidas en las que juegas tú.';
    return '';
  }

  allow(id, ok) {
    const room = this.rooms.get(id);
    if (!room) return false;
    if (ok && room.rated) return false;
    room.allowed = Boolean(ok);
    room.last = null;
    if (room.allowed) this.schedule(room);
    return true;
  }

  /** Espera a que llegue el registro del turno (Showdown manda la petición antes) y entonces aconseja. */
  schedule(room) {
    clearTimeout(this.timers.get(room.id));
    if (room.ended || this.blocked(room) || !room.waiting) return;
    this.timers.set(room.id, setTimeout(() => { this.timers.delete(room.id); this.advise(room.id); }, this.settleMs));
  }

  advise(id) {
    this.queue = this.queue.then(() => this.adviseNow(id)).catch(() => {});
    return this.queue;
  }

  /** Un proceso del modelo sirve a un solo reglamento: al cambiar de reglamento se arranca otro. */
  async agentFor(room) {
    if (this.agent && this.agentFormat === room.format) return this.agent;
    this.agent?.close();
    this.agent = this.agentFormat = this.agentRoom = null;
    const agent = new this.Agent();
    try { await agent.start(room.format, room.side, {mode: 'copilot', k: 3}); }
    catch (err) { agent.close(); throw err; }
    this.agent = agent;
    this.agentFormat = room.format;
    return agent;
  }

  /** Sugerencia para el panel, con su explicación si se puede calcular. Sin ella, el consejo sigue siendo válido. */
  suggestion(room, rqid, out, state, extra = {}) {
    const options = out.options.map(o => ({choice: o.choice, text: o.text, prob: o.prob}));
    let why = null;
    if (state && room.request && room.request.rqid === (out.rqid ?? rqid)) {
      try {
        why = briefing({format: room.format, state, request: room.request, sheet: room.sheets[room.side === 'p1' ? 'p2' : 'p1'],
          choices: options.map(o => o.choice), usual: usualSet(room.format)});
      } catch { why = null; }
    }
    why?.options.forEach((slots, i) => { options[i].slots = slots; });
    return {type: 'suggestion', rqid: out.rqid ?? rqid, turn: out.turn, kind: out.kind, value: out.win_prob, latency_ms: out.latency_ms, options,
      ...(why ? {speeds: why.speeds, threats: why.threats, sheet: Boolean(room.sheets[room.side === 'p1' ? 'p2' : 'p1'])} : {}), ...extra};
  }

  async adviseNow(id) {
    const room = this.rooms.get(id);
    if (!room || room.ended || this.blocked(room) || !room.waiting) return;
    const rqid = room.rqid;
    try {
      const agent = await this.agentFor(room);
      if (this.agentRoom !== id) {
        await agent.reset(room.side);
        this.agentRoom = id;
        this.fed = 0;
      }
      const lines = room.lines.slice(this.fed);
      this.fed = room.lines.length;
      const out = await agent.feed(lines);
      if (out.type === 'suggestion') room.last = this.suggestion(room, rqid, out, out.state);
      else if (out.type === 'rejected') room.last = out.retry ? this.suggestion(room, rqid, out.retry, out.state, {rejected: out.error}) : {type: 'rejected', rqid, error: out.error};
      else if (out.type === 'unreliable') room.last = {type: 'unreliable', rqid, reason: out.reason};
    } catch (err) {
      this.agentRoom = null;               // la próxima vez, sesión nueva con el registro completo
      room.last = {type: 'error', rqid, reason: err.message};
    }
  }

  /** Estado de cada sala para el panel: solo la sugerencia de la petición pendiente. */
  view() {
    const now = this.now();
    return [...this.rooms.values()].sort((x, y) => y.seen - x.seen).map(room => {
      const rule = rules.formats[room.format];
      const stale = !room.ended && room.waiting && now - room.seen > this.staleMs;
      const reason = this.blocked(room);
      let current = null;
      if (!room.ended && !reason && room.waiting) {
        if (stale) current = {type: 'stale', rqid: room.rqid, reason: `sin noticias del navegador desde hace ${Math.round((now - room.seen) / 1000)} s; vuelve a abrir la sala para reconectar`};
        else current = room.last && room.last.rqid === room.rqid ? room.last : {type: 'pending', rqid: room.rqid};
      }
      return {room: room.id, format: room.format, label: rule?.label || room.format, side: room.side, rated: room.rated, allowed: room.allowed,
        ended: room.ended, winner: room.winner, rqid: room.rqid, timer: room.timer, blocked: reason, current, rejected: room.errors.length,
        reviewable: room.ended && this.models.has(room.format) && Boolean(room.side), review: room.review ? {steps: room.review.length} : null};
    });
  }

  /**
   * Revisión posterior de una partida terminada (también las puntuadas): el modelo, con lo que el jugador veía en
   * cada petición, frente a lo que hizo (sus movimientos y cambios del turno siguiente).
   */
  async reviewRoom(id) {
    const room = this.rooms.get(id);
    if (!room || !room.ended || !room.side) throw Error('La revisión está disponible al terminar una partida en la que jugabas.');
    if (!this.models.has(room.format)) throw Error('Sin modelo para este reglamento.');
    await this.agentFor(room);
    await this.agent.reset(room.side);
    this.agentRoom = null;
    const mine = room.side;
    const steps = [];
    let chunk = [];
    const flush = async () => {
      if (!chunk.length) return;
      const out = await this.agent.feed(chunk);
      chunk = [];
      if (out.type === 'suggestion') steps.push({turn: out.turn, kind: out.kind, options: out.options.map(o => ({text: o.text, prob: o.prob})), value: out.win_prob, played: []});
      else if (out.type === 'unreliable') steps.push({turn: out.turn, unreliable: out.reason, played: []});
    };
    // Una decisión está completa cuando han llegado su petición y el final del registro que la precede
    // (vista previa, turno o fin de turno), en cualquier orden: Showdown no garantiza cuál llega antes.
    const lines = room.lines;
    const quiet = l => l === '|' || /^\|(t:|inactive|inactiveoff|timer)\|/.test(l);
    let request = false, boundary = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const [, op, actor, value] = line.split('|');
      // Lo que hizo el jugador tras la última sugerencia.
      if (steps.length && ['move', 'switch', 'drag'].includes(op) && actor?.startsWith(mine)) {
        const who = actor.split(': ')[1];
        steps.at(-1).played.push(op === 'move' ? `${who}: ${value}` : `entra ${who}`);
      }
      chunk.push(line);
      if (op === 'request' && actor) {
        const req = JSON.parse(line.slice(9));
        if (!req.wait && (req.active || req.forceSwitch || req.teamPreview)) request = true;
      }
      if (op === 'turn' || op === 'teampreview' || op === 'upkeep') boundary = true;
      if (!request || !boundary) continue;
      // Tras «upkeep» puede venir aún la línea del turno nuevo: va con esta decisión.
      let j = i + 1;
      while (j < lines.length && quiet(lines[j])) j++;
      if (op === 'upkeep' && lines[j]?.startsWith('|turn|')) { chunk.push(...lines.slice(i + 1, j + 1)); i = j; }
      await flush();
      request = boundary = false;
    }
    await flush();
    room.review = steps;
    return {room: id, side: mine, winner: room.winner, steps,
      note: 'Sugerencias del modelo con lo que veías en cada turno. La probabilidad es la de que el modelo elija la acción, no la de ganar; la valoración es una estimación sin calibrar.'};
  }

  close() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.agent?.close();
    this.agent = this.agentFormat = null;
  }
}

module.exports = {LiveCopilot, formatOf, clean};

if (require.main === module) {
  // Proceso del servidor: un mensaje cada vez.
  const live = new LiveCopilot();
  let queue = Promise.resolve();
  process.on('disconnect', () => { live.close(); process.exit(); });
  process.on('message', msg => {
    queue = queue.then(async () => {
      try {
        if (msg.op === 'ingest') for (const m of msg.messages || []) live.ingest(m, {host: msg.host});
        if (msg.op === 'allow' && !live.allow(msg.room, msg.ok)) throw Error('No se puede activar la ayuda en esa sala.');
        if (msg.op === 'review') { const review = await live.reviewRoom(msg.room); process.send({review, loaded: live.agentFormat}); return; }
        if (msg.op === 'settle') await new Promise(r => setTimeout(r, live.settleMs + 20)).then(() => live.queue);
        process.send({rooms: live.view(), loaded: live.agentFormat});
      } catch (err) { process.send({failure: err.message, loaded: live.agentFormat}); }
    });
  });
}
