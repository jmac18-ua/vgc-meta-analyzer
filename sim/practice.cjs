// Motivos públicos de |cant| que se explican en el relato de la partida.
const CANT = {flinch: 'retrocede', slp: 'dormido', par: 'paralizado', frz: 'congelado', recharge: 'recarga', 'move: Taunt': 'mofa',
  'move: Disable': 'anulado', 'move: Imprison': 'sellado', 'ability: Truant': 'pereza'};
const showdown = require('./showdown.cjs');           // simulador de cada reglamento (02c)
const rules = require('../vgc_ai/resources/formats.json');
const {estimates, conceal} = require('./estimate.cjs');
const {speedRange} = require('./briefing.cjs');
const {moveDescription} = require('./move-description.cjs');

/** Rival tal como lo ve el jugador: nombre visible (Ilusión incluida), vida compartida en % y estado. */
function foeView(p) {
  if (!p) return '—';
  const shown = p.illusion || p;
  const [hp, status] = p.getHealth().shared.split(' ');
  const percent = hp === '0' ? 0 : Number.parseInt(hp, 10);
  return shown.name+' · '+percent+'% '+(status && status!=='fnt' ? status : '')+(p.terastallized ? ' · Tera '+p.terastallized : '');
}

/** Causas de daño o curación que no son un ataque. Los nombres de objetos, habilidades y movimientos se dejan tal cual. */
const CAUSE = {psn: 'el veneno', tox: 'el veneno', brn: 'la quemadura', confusion: 'la confusión', Recoil: 'el retroceso', recoil: 'el retroceso',
  drain: 'el drenaje', Sandstorm: 'la tormenta de arena', 'Grassy Terrain': 'el campo de hierba'};
const NOTE = {'-supereffective': 'muy eficaz', '-resisted': 'poco eficaz', '-crit': 'crítico'};

/**
 * Transcripción legible del canal del jugador. La vida se expresa en porcentaje, como en el tablero, y sale solo de
 * lo que Showdown publica en ese canal: exacta para el jugador y redondeada para el rival.
 */
class Transcript {
  constructor(lines) { this.lines = lines; this.hp = {}; this.notes = {}; this.hits = {}; }

  feed(line) {
    const parts = line.split('|'), [, op, actor = '', value = ''] = parts;
    const place = actor.slice(0, 3), name = x => x.split(': ')[1];
    const who = (actor.startsWith('p2') ? 'Rival · ' : 'Tú · ')+name(actor);
    const say = text => { this.lines.push(who+' '+text); };
    if (['move', 'switch', 'drag', 'turn', 'upkeep'].includes(op)) { this.notes = {}; this.hits = {}; }
    if (op === 'move') say('usa '+value);
    if (op === 'faint') say('cae');
    if (op === '-mega') say('megaevoluciona');
    if (op === '-terastallize') say('teracristaliza ('+value+')');
    if (op === 'cant') say('no se mueve'+(CANT[value] ? ' ('+CANT[value]+')' : ''));
    if (op === 'switch' || op === 'drag') { this.hp[place] = parts[4]; say('entra'); }
    if (op === 'swap') { const other = place.slice(0, 2)+(place[2] === 'a' ? 'b' : 'a'); [this.hp[place], this.hp[other]] = [this.hp[other], this.hp[place]]; }
    if (op === 'turn') this.lines.push('Turno '+actor);
    if (NOTE[op]) (this.notes[place] ||= new Set()).add(NOTE[op]);
    if (op === '-miss') say('falla el ataque'+(name(value) ? ' contra '+name(value) : ''));
    if (op === '-immune') say('es inmune');
    if (op === '-start' && value.startsWith('perish')) say(value === 'perish0' ? 'agota la cuenta de Perish Song' : 'caerá en '+value.slice(6)+(value === 'perish1' ? ' turno' : ' turnos')+' por Perish Song');
    if (op === '-fail') say('no consigue ningún efecto');
    if (op === '-activate' && /^move: (Protect|Wide Guard|Quick Guard)$/.test(value)) say('se protege');
    if (op === '-activate' && value === 'move: Substitute' && line.includes('[damage]')) say('aguanta con el sustituto');
    if (['-damage', '-heal', '-sethp'].includes(op)) this.health(place, value, parts.slice(4), say);
  }

  health(place, now, extra, say) {
    const before = this.hp[place];
    this.hp[place] = now;
    if (before === undefined || before.split(' ')[0] === now.split(' ')[0]) return;
    const percent = text => { const [hp, max] = text.split(' ')[0].split('/').map(Number); return hp ? Math.ceil(100*hp/max) : 0; };
    const from = extra.find(x => x.startsWith('[from] '))?.slice(7).replace(/^(item|ability|move): /, '');
    const left = percent(now), old = percent(before);
    const text = (start, tail) => {
      const change = left-start;
      return (left > start || Number(now.split(/[/ ]/)[0]) > Number(before.split(/[/ ]/)[0]) ? 'recupera ' : 'pierde ')
        +(change ? Math.abs(change)+' %' : 'menos del 1 %')+' (queda '+left+' %)'+tail;
    };
    if (from || extra.includes('[silent]')) return say(text(old, from ? ' por '+(CAUSE[from] || from) : ''));
    // Los golpes de un mismo ataque se suman en una sola línea.
    const notes = [...(this.notes[place] || [])], hit = this.hits[place];
    const tail = n => [n > 1 ? n+' golpes' : '', ...notes].filter(Boolean).map(x => ' · '+x).join('');
    if (hit) {
      hit.count++;
      const line = this.lines[hit.at];
      this.lines[hit.at] = line.slice(0, line.lastIndexOf(' pierde ')+1)+text(hit.start, tail(hit.count));
    } else {
      say(text(old, tail(1)));
      if (left <= old) this.hits[place] = {at: this.lines.length-1, start: old, count: 1};
    }
  }
}

/**
 * Los seis de la vista previa del rival y lo que el jugador sabe de cada uno. Se alimenta solo del canal del jugador:
 * no dice a quién eligió hasta que sale, y un Pokémon con Ilusión cuenta como aquel al que imita.
 */
class FoeTeam {
  constructor(base) { this.base = base; this.list = []; this.slots = {}; }

  feed(line) {
    const [, op, actor = '', value = '', health = ''] = line.split('|');
    if (op === 'poke' && actor === 'p2') {
      const name = value.split(',')[0];
      this.list.push({name, species: name.replace(/-\*$/, ''), hp: 100, status: '', tera: '', seen: false});
    }
    if (!actor.startsWith('p2')) return;
    const place = actor.slice(0, 3), name = actor.split(': ')[1], species = value.split(',')[0];
    if (op === 'switch' || op === 'drag') this.enter(place, name, species, health);
    if (op === 'replace') {                         // cae la Ilusión: el imitado vuelve a como estaba
      const {mon, before} = this.slots[place] || {};
      if (mon) {
        const {hp, status, tera} = mon;
        Object.assign(mon, before);
        this.enter(place, name, species, '', {hp, status, tera});
      }
    }
    if (op === 'swap') { const other = 'p2'+(place[2] === 'a' ? 'b' : 'a'); [this.slots[place], this.slots[other]] = [this.slots[other], this.slots[place]]; }
    const mon = actor[2] === ':' ? this.list.find(m => m.seen && m.name === name) : this.slots[place]?.mon;
    if (!mon) return;
    if (['-damage', '-heal', '-sethp'].includes(op)) this.health(mon, value);
    if (op === 'faint') Object.assign(mon, {hp: 0, status: ''});
    if (op === '-status') mon.status = value;
    if (op === '-curestatus') mon.status = '';
    if (op === '-terastallize') mon.tera = value;
    if (op === 'detailschange') mon.species = species;
  }

  enter(place, name, species, health, known) {
    const mon = this.list.find(m => this.base(m.species) === this.base(species));
    if (!mon) { delete this.slots[place]; return; }
    this.slots[place] = {mon, before: {...mon}};
    Object.assign(mon, {name, species, seen: true}, known);
    if (health) this.health(mon, health);
  }

  health(mon, text) {
    const [amount, status = ''] = text.split(' '), [hp, max] = amount.split('/').map(Number);
    mon.hp = hp ? Math.ceil(100*hp/(max || 100)) : 0;
    mon.status = status === 'fnt' ? '' : status;
  }

  /** `out`: ya se han visto los cuatro elegidos y este no es uno de ellos. */
  view() {
    const active = Object.values(this.slots).map(s => s?.mon), all = this.list.filter(m => m.seen).length >= 4;
    return this.list.map(({seen, ...m}) => ({...m,
      state: !seen ? (all ? 'out' : 'unseen') : !m.hp ? 'fainted' : active.find(a => a?.name === m.name) ? 'active' : 'bench'}));
  }
}

/**
 * Las hojas públicas muestran la habilidad de la megaevolución. Al validar, Showdown la cambia por una de la forma base;
 * aquí se aplica ese mismo cambio para que nadie empiece con ella. Devuelve null si el equipo no es legal.
 */
function mountable(team, sim, validator) {
  const sets = sim.Teams.unpack(team), fixed = sim.Teams.unpack(team);
  if (validator.validateTeam(fixed)) return null;
  if (sets.every((s, i) => s.ability === fixed[i].ability)) return team;
  return sim.Teams.pack(sets.map((s, i) => ({...s, ability: fixed[i].ability})));
}

/** Opción para la interfaz: movimiento, objetivo y eficacia por tipos visibles, sin comandos ni puntuaciones. */
const act = ({kind, name, type, status, target, to, mod, tera, eff}) => ({kind, name, type, status, target, to, mod, tera, eff});

const WEATHER = {raindance: 'Lluvia', primordialsea: 'Lluvia intensa', sunnyday: 'Sol', desolateland: 'Sol intenso', sandstorm: 'Tormenta de arena',
  snowscape: 'Nieve', snow: 'Nieve', hail: 'Granizo', deltastream: 'Turbulencias', electricterrain: 'Campo eléctrico', grassyterrain: 'Campo de hierba',
  mistyterrain: 'Campo de niebla', psychicterrain: 'Campo psíquico', trickroom: 'Espacio raro', gravity: 'Gravedad'};

/** Cuenta finales de turno, incluso si hay un cambio obligado antes de la siguiente petición de movimientos. */
function conditions(battle, clocks) {
  const {field, p1, p2} = battle, out = [];
  for (const kind of ['weather', 'terrain']) {
    const id = field[kind], state = field[kind+'State'];
    if (!id) continue;
    const label = WEATHER[id] || id;
    if (!state.duration) out.push(label);
    else if (state.source?.side === p1) out.push(label+' '+state.duration);
    else {
      // La duración interna delata el objeto. Tras el quinto turno solo queda una posibilidad.
      const {age, item} = clocks[kind] || {};
      const rock = {raindance:'damprock', sunnyday:'heatrock', sandstorm:'smoothrock', snowscape:'icyrock', hail:'icyrock'};
      const extender = kind === 'terrain' ? 'terrainextender' : rock[id];
      const duration = item === undefined ? [5, 8] : [item === extender ? 8 : 5];
      const left = duration.map(n => n - age).filter(n => n > 0);
      out.push(label+' '+(left.join(' o ') || '?'));
    }
  }
  for (const [id, state] of Object.entries(field.pseudoWeather)) {
    if (WEATHER[id]) out.push(WEATHER[id]+' '+(state.duration ?? '?'));
  }
  for (const [side, who] of [[p1, 'tuyo'], [p2, 'rival']]) {
    const wind = side.sideConditions.tailwind;
    if (wind) out.push('Viento afín '+who+' '+wind.duration);
  }
  return out;
}

/** Posiciones posibles a igual prioridad. Ni desempata con el orden interno ni consulta la velocidad real del rival. */
function speedOrder(game, mine, foes) {
  const live = game.battle, copy = live.constructor.fromJSON(JSON.stringify(live.toJSON()));
  for (const p of copy.p2.active) {
    if (!p) continue;
    conceal(copy, p, game.revealed);
    // Liviano no se anuncia al perder el objeto. El simulador lo aplica incluso tras ocultar la habilidad.
    if (p.ability !== 'unburden') delete p.volatiles.unburden;
  }
  const rows = [];
  for (const side of [copy.p1, copy.p2]) {
    side.active.forEach((p, i) => {
      if (!p || p.fainted) return;
      const own = side === copy.p1;
      const [low, high = low] = own ? [p.getStat('spe')] : speedRange(copy, p, game.format);
      rows.push({mon: (own ? mine : foes)[i], low, high});
    });
  }
  const trick = !!copy.field.getPseudoWeather('trickroom');
  for (const row of rows) {
    const others = rows.filter(r => r !== row);
    const first = 1 + others.filter(r => trick ? r.high < row.low : r.low > row.high).length;
    const last = 1 + others.filter(r => trick ? r.low <= row.high : r.high >= row.low).length;
    row.mon.speed = {low: row.low, high: row.high, first, last};
  }
}

/** Mecánicas propias que cambian el tipo de un ataque al megaevolucionar. */
const MEGA_NORMAL = {aerilate: 'Flying', pixilate: 'Fairy', refrigerate: 'Ice', galvanize: 'Electric', dragonize: 'Dragon'};
const MEGA_WEATHER = {drought: 'Fire', drizzle: 'Water', sandstream: 'Rock', snowwarning: 'Ice'};

/** Tipo con el que saldría el ataque: clima, habilidad propia y mecánica elegida. No toca el azar de la partida. */
function moveType(battle, p, id, mod, mechanic) {
  const move = battle.dex.getActiveMove(id), prng = battle.prng;
  if (mod === 'tera' && move.id === 'terablast') return mechanic;
  if (mod === 'mega') {
    const ability = battle.dex.abilities.get(battle.dex.species.get(mechanic).abilities[0]).id;
    if (move.id === 'weatherball' && MEGA_WEATHER[ability]) return MEGA_WEATHER[ability];
    if (move.type === 'Normal' && move.id !== 'weatherball' && MEGA_NORMAL[ability]) return MEGA_NORMAL[ability];
  }
  battle.prng = prng.clone(); // ordenar efectos con la misma velocidad consume azar
  try {
    battle.singleEvent('ModifyType', move, null, p, null, move, move);
    battle.runEvent('ModifyType', p, null, move, move);
  } finally { battle.prng = prng; }
  return move.type;
}

/** Eficacia de un ataque contra unos tipos visibles, con las excepciones del propio ataque o de su usuario. */
function typeEffect(battle, p, move, type, types, tera) {
  if (type === 'Stellar') return tera ? 2 : 1;
  const pierce = ['scrappy', 'mindseye'].includes(p.ability) && ['Normal', 'Fighting'].includes(type);
  const against = pierce ? types.filter(t => t !== 'Ghost') : types;
  if (!battle.dex.getImmunity(type, against)) return 0;
  const extra = move.id === 'freezedry' && against.includes('Water') ? 2 : 0; // de resistido a muy eficaz
  return 2 ** (battle.dex.getEffectiveness(type, against) + extra);
}

/**
 * Partida de práctica. Registra la semilla y los comandos aplicados por cada lado (`events`), de modo que
 * `Game.replay` reproduce exactamente cualquier punto (revisión posterior, 12).
 */
class Game {
  /** `rivalView`: guarda también lo que ve el rival (su canal y sus peticiones) para un agente externo (11c). */
  constructor({teams, format, seed, validate = true, rivalView = false}) {
    this.format = format || 'gen9vgc2024regg';
    const rule = rules.formats[this.format];
    if (!rule || !rule.practice) throw Error('La práctica no está disponible en '+this.format);
    const sim = showdown.forFormat(this.format);
    // Una partida guardada se reproduce con los equipos exactos con los que se jugó.
    if (validate) {
      const validator = sim.TeamValidator.get(this.format);
      teams = teams.map(team => mountable(team, sim, validator));
      if (teams.includes(null)) throw Error('Equipo incompatible con '+(rule.label || this.format));
    }
    this.teams = teams;
    this.log = [];
    this.transcript = new Transcript(this.log);
    this.preview = [];
    this.foeTeam = new FoeTeam(name => this.battle.dex.species.get(name).baseSpecies);
    this.events = [];
    this.step = 0;
    this.aiTurn = null;
    this.options = [];
    this.random = Math.random;
    this.agent = null;
    this.rivalStats = {played: 0, fallback: 0, rejected: 0, errors: []};
    this.p2view = rivalView ? [] : null;
    // Lo que ve el jugador (su canal y sus peticiones), para el copiloto (13), y lo que el rival ha revelado (14).
    this.p1log = [];
    this.clocks = {};
    this.revealed = {};
    this.copilot = null;
    // Como el servidor de Showdown (room-battle), cada petición recibe un rqid creciente; el simulador no lo pone.
    this.rqid = 0;
    this.p1rqid = null;
    this.battle = new sim.Battle({formatid: this.format, ...(seed ? {seed} : {}), send: (type, data) => {
      if (type === 'sideupdate') {
        const text = Array.isArray(data) ? data.join('\n') : data;
        const side = text.slice(0, 2);
        const lines = text.slice(3).split('\n').filter(Boolean).map(line => {
          if (!line.startsWith('|request|')) return line;
          const req = JSON.parse(line.slice(9));
          req.rqid = ++this.rqid;
          if (side === 'p1') this.p1rqid = req.rqid;
          return '|request|' + JSON.stringify(req);
        });
        if (side === 'p2' && this.p2view) this.p2view.push(...lines);
        if (side === 'p1') this.p1log.push(...lines);
      }
      if (type !== 'update') return;
      const channels = sim.extractChannelMessages(Array.isArray(data) ? data.join('\n') : data, [1, 2]);
      if (this.p2view) this.p2view.push(...channels[2].filter(Boolean));
      const lines = channels[1];
      this.p1log.push(...lines.filter(Boolean));
      for (const line of lines) {
        const [, op, actor, value] = line.split('|');
        if (op === '-weather' && value !== '[upkeep]') this.startClock('weather');
        if (op === '-fieldstart' && /Terrain$/.test(actor)) this.startClock('terrain');
        if (op === 'upkeep') {
          for (const clock of Object.values(this.clocks)) clock.age++;
        }
        if (actor?.startsWith('p2') && ['move', '-item', '-enditem', '-ability'].includes(op)) {
          const name = actor.split(': ')[1], seen = this.revealed[name] ||= {moves: []};
          if (op === 'move' && !line.includes('[from]') && !seen.moves.includes(value)) seen.moves.push(value);
          if (op === '-item') seen.item = value;
          if (op === '-enditem') seen.item = '';
          // As One se anuncia como «As One» seguido de Unnerve (y Chilling/Grim Neigh al debilitar): se conserva As One.
          if (op === '-ability' && !/^As One/.test(seen.ability || '')) seen.ability = value === 'As One' ? 'As One (' + (/Shadow/.test(this.battle.p2.pokemon.find(p => p.name === name)?.species.name || '') ? 'Spectrier' : 'Glastrier') + ')' : value;
        }
        this.transcript.feed(line);
        this.foeTeam.feed(line);
        if (op === 'poke' && actor === 'p2') this.preview.push(value.split(',')[0]); // vista previa pública del rival
      }
    }});
    this.seed = this.battle.prngSeed;
    this.battle.setPlayer('p1', {name: 'Tú', team: teams[0]});
    this.battle.setPlayer('p2', {name: 'IA', team: teams[1]});
    this.battle.sendUpdates();
  }

  /** Solo importa el objeto conocido al activarse el efecto, aunque luego cambie de manos. */
  startClock(kind) {
    const b = this.battle, source = b.field[kind+'State'].source;
    const item = source?.side === b.p2 ? this.revealed[(source.illusion || source).name]?.item : undefined;
    this.clocks[kind] = {age:0, item:item === undefined ? undefined : b.dex.items.get(item).id};
  }

  /** Registro para la revisión: semilla, formato y comandos en el orden aplicado. No incluye los equipos. */
  record() {
    return {seed: this.seed, format: this.format, events: this.events.map(e => [...e]),
      rival: this.agent ? {agent: 'neural', model: this.agent.info?.model?.source ?? null} : {agent: 'heuristic'}};
  }

  /** Qué agente juega como rival y cómo va (latencia, memoria, rechazos). */
  rivalInfo() {
    if (!this.agent) return {agent: 'heuristic', label: 'IA por reglas'};
    const src = this.agent.info?.model?.source || {};
    return {agent: 'neural', label: 'Red neuronal · ' + [src.run, src.version && 'v' + src.version].filter(Boolean).join(' '),
      runtime: this.agent.info?.runtime, start_ms: this.agent.info?.start_ms, ...this.agent.stats(), ...this.rivalStats,
      errors: this.rivalStats.errors.length, lastError: this.rivalStats.errors.at(-1) || ''};
  }

  choices(side) {
    const battle = this.battle;
    const req = side.activeRequest;
    if (!req || req.teamPreview || req.wait) return [];
    const bench = side.pokemon.flatMap((p,i)=> i>=2 && !p.fainted
      ? [{cmd:'switch '+(i+1),label:'Cambiar a '+p.name,score:0,kind:'switch',name:p.name}] : []);
    const pass = {cmd:'pass',label:'Pasar',score:0,kind:'pass',name:'Pasar'};
    return [0,1].map(i=>{
      if (req.forceSwitch) {
        if (!req.forceSwitch[i]) return [pass];
        return req.forceSwitch.filter(Boolean).length>bench.length ? [...bench,pass] : bench;
      }
      const p = side.active[i], a=req.active?.[i];
      if (!p || p.fainted || !a || req.side.pokemon[i].commanding) return [pass];
      const list = [];
      a.moves.forEach((mv,j)=>{
        if (mv.disabled || mv.pp===0) return;
        const move=battle.dex.moves.get(mv.id);
        const target=mv.target;
        const foes=side.foe.active.flatMap((q,k)=>q && !q.fainted ? [k+1] : []);
        let targets=[0];
        if (['normal','any','adjacentFoe'].includes(target)) targets=foes;
        if (['adjacentAlly','adjacentAllyOrSelf'].includes(target)) targets=[];
        if (['normal','any','adjacentAlly','adjacentAllyOrSelf'].includes(target) && side.active[1-i] && !side.active[1-i].fainted) targets.push(i-2);
        if (target==='adjacentAllyOrSelf') targets.push(-1-i);
        for (const t of targets) {
          const foe=t>0 ? side.foe.active[t-1] : null;
          const name=foe ? (foe.illusion || foe).name : (t<0 ? side.active[-t-1].name : '');
          const cmd='move '+(j+1)+(t?' '+t:'');
          const label=mv.move+(t?' → '+(t>0?'Rival ':'Aliado ')+name:'');
          let score=move.category==='Status' ? 22 : (move.basePower || 60)*(p.hasType(move.type)?1.5:1);
          if (foe && move.category!=='Status') {
            score*=battle.dex.getImmunity(move.type,foe) ? 2**battle.dex.getEffectiveness(move.type,foe) : 0;
          }
          if (t<0 && move.category!=='Status') score=-10;
          const shown=foe && (foe.illusion || foe);
          // Eficacia solo con tipos visibles: con Ilusión se usan los del Pokémon que se ve.
          const types=shown && move.category!=='Status' && (foe.terastallized && foe.terastallized!=='Stellar' ? [foe.terastallized] : shown.getTypes());
          const info=(mod,mechanic)=>{
            const type=moveType(battle,p,move.id,mod,mechanic);
            return {kind:'move',name:mv.move,type,status:move.category==='Status',target:t,to:name,mod,
              ...(types ? {eff:typeEffect(battle,p,move,type,types,!!foe.terastallized)} : {})};
          };
          list.push({cmd,label,score:score+this.random()*12,...info('')});
          if (a.canTerastallize) list.push({cmd:cmd+' terastallize',label:label+' · Tera '+a.canTerastallize,score:score-1,...info('tera',a.canTerastallize),tera:a.canTerastallize});
          if (a.canMegaEvo) list.push({cmd:cmd+' mega',label:label+' · Megaevolución',score:score+4,...info('mega',p.canMegaEvo)});
        }
      });
      if (!a.trapped && !a.maybeTrapped) list.push(...bench);
      // Solo queda apoyar a un compañero debilitado: no hace nada, pero Showdown no deja pasar con un Pokémon vivo.
      if (!list.length) a.moves.forEach((mv,j)=>{
        if (mv.disabled || mv.pp===0 || mv.target!=='adjacentAlly') return;
        const type=moveType(battle,p,mv.id,'',undefined), to=side.active[1-i]?.name || '';
        list.push({cmd:'move '+(j+1)+' '+(i-2),label:mv.move+(to?' → Aliado '+to:''),score:0,kind:'move',name:mv.move,type,status:true,target:i-2,to,mod:''});
      });
      return list.length ? list : [pass];
    });
  }

  /** IA por reglas del rival. */
  cpu() {
    const side=this.battle.p2;
    if (side.activeRequest.teamPreview) return 'team '+[1,2,3,4,5,6].sort(()=>this.random()-.5).slice(0,4).join('');
    const [a,b]=this.choices(side);
    let best=-Infinity, cmd='default';
    for (const x of a||[]) for (const y of b||[]) {
      if (x.cmd===y.cmd && x.cmd.startsWith('switch')) continue;
      if (x.cmd.endsWith(' mega') && y.cmd.endsWith(' mega')) continue; // una megaevolución por turno
      const score=x.score+y.score;
      if (score>best) { best=score; cmd=x.cmd+', '+y.cmd; }
    }
    return cmd;
  }

  state(error='', extra={}) {
    const b=this.battle;
    this.options=b.ended ? [] : this.choices(b.p1);
    const describe=p=>p ? p.name+' · '+Math.ceil(100*p.hp/p.maxhp)+'% '+(p.status||'')+(p.terastallized?' · Tera '+p.terastallized:'') : '—';
    return {format:this.format,turn:b.turn,step:this.step,preview:b.requestState==='teampreview',ended:b.ended,winner:b.winner,rival:this.rivalInfo(),
      rqid:this.p1rqid,aiTurn:this.aiTurn,copilot:this.copilot ? this.copilot.view(this) : null,
      mine:b.p1.pokemon.map(describe),foes:b.turn ? b.p2.active.map(foeView) : this.preview,foeTeam:this.foeTeam.view(),
      options:this.options.map(list=>list.map(x=>x.label)),acts:this.acts(),field:this.field(),log:this.recent(),error,...extra};
  }

  /** Opciones para los botones, con el daño estimado de cada ataque. Si el cálculo falla, la partida sigue sin él. */
  acts() {
    let damage=null;
    try { damage=estimates(this,this.options); } catch { damage=null; }
    const descriptions = new Map(), dex = this.battle.dex;
    return this.options.map((list,i)=>list.map((o,j)=>{
      const view = act(o);
      if (o.kind === 'move') {
        if (!descriptions.has(o.name)) descriptions.set(o.name, moveDescription(dex, dex.moves.get(o.name)));
        view.description = descriptions.get(o.name);
      }
      if (damage?.[i][j]) view.dmg = damage[i][j];
      return view;
    }));
  }

  /** Transcripción de los dos últimos turnos jugados, con un límite por si se alargan. */
  recent() {
    const turns=this.log.flatMap((line,i)=>/^Turno \d+$/.test(line) ? [i] : []);
    return this.log.slice(turns.at(-3) ?? 0).slice(-80);
  }

  /** Campo para dibujar el combate: solo lo que el jugador ve. */
  field() {
    const b=this.battle;
    const status=p=>p.fainted || p.status==='fnt' ? '' : p.status || '';
    const boosts=p=>Object.fromEntries(Object.entries(p.boosts).filter(([,n])=>n));
    const own=p=>p && {name:p.name,species:p.species.name,hp:Math.ceil(100*p.hp/p.maxhp),status:status(p),tera:p.terastallized || '',
      currentHp:p.hp,maxHp:p.maxhp,item:b.dex.items.get(p.item).name || '',boosts:boosts(p)};
    if (b.requestState==='teampreview') return {
      mine:b.p1.pokemon.map(p=>({...own(p),ability:b.dex.abilities.get(p.ability).name || '',moves:p.moveSlots.map(m=>m.move)})),
      foes:this.preview.map(name=>({name,species:name.replace(/-\*$/,''),hp:100,status:'',tera:''})),active:0,conditions:[]};
    const foe=p=>{
      if (!p) return null;
      const shown=p.illusion || p, [hp]=p.getHealth().shared.split(' ');
      return {name:shown.name,species:shown.species.name,hp:hp==='0' ? 0 : Number.parseInt(hp,10),status:status(p),tera:p.terastallized || '',boosts:boosts(p)};
    };
    const mine=b.p1.pokemon.map(own), foes=b.p2.active.map(foe);
    if (!b.ended) {
      try { speedOrder(this, mine, foes); } catch { /* Si no se puede estimar, el turno sigue disponible. */ }
    }
    return {mine,foes,active:b.p1.active.length,conditions:conditions(b,this.clocks)};
  }

  /** Comando del jugador para una selección (índices de la vista previa o de las opciones), o un error. */
  command(selection) {
    const battle=this.battle;
    if (!Array.isArray(selection) || !selection.every(Number.isInteger)) return {error:'Selección inválida'};
    if (battle.requestState==='teampreview') {
      if (selection.length!==4 || new Set(selection).size!==4 || selection.some(n=>n<0 || n>=6)) return {error:'Elige cuatro Pokémon.'};
      return {cmd:'team '+selection.map(n=>n+1).join('')};
    }
    if (!this.options.length) this.options=this.choices(battle.p1);
    if (selection.length!==2 || selection.some((n,i)=>!this.options[i]?.[n])) return {error:'Elige las dos acciones.'};
    return {cmd:selection.map((n,i)=>this.options[i][n].cmd).join(', ')};
  }

  /** Aplica un comando de un lado y lo registra. Devuelve false si el simulador lo rechaza. */
  apply(side, cmd) {
    const turn=this.battle.turn;
    if (!this.battle.choose(side, cmd)) return false;
    if (side==='p2') this.aiTurn=turn;          // última jugada del rival, para señalarla (34)
    this.events.push([side, cmd]);
    if (side==='p1') this.step++;
    this.battle.sendUpdates();
    return true;
  }

  /** El rival decide mientras le toque y el jugador no tenga petición pendiente. `plan` fuerza comandos concretos si son legales. */
  rival(plan=[]) {
    const battle=this.battle;
    while (!battle.ended && battle.p2.requestState && !battle.p2.isChoiceDone()) {
      const wanted=plan.shift();
      if (!(wanted && this.apply('p2',wanted)) && !this.apply('p2',this.cpu()) && !this.apply('p2','default')) throw Error('Acción rival inválida');
      if (battle.p1.requestState) break;
    }
  }

  act(selection) {
    if (this.battle.ended) return this.state('La partida ha terminado.');
    const {cmd,error}=this.command(selection);
    if (error) return this.state(error);
    if (!this.apply('p1',cmd)) return this.state('Combinación inválida. '+this.battle.p1.choice.error);
    this.rival();
    return this.state();
  }

  /**
   * Turno del rival con un agente externo (11c). Si el agente falla, no responde o Showdown rechaza su jugada,
   * decide la IA por reglas y se cuenta; la partida nunca queda parada.
   */
  async rivalAgent() {
    const battle=this.battle;
    while (!battle.ended && battle.p2.requestState && !battle.p2.isChoiceDone()) {
      let cmd=null;
      try { cmd=(await this.agent.decide(this.p2view.splice(0))).choice; }
      catch (err) { this.rivalStats.errors.push(err.message); }
      if (cmd && this.apply('p2',cmd)) this.rivalStats.played++;
      else {
        if (cmd) this.rivalStats.rejected++;
        if (!this.apply('p2',this.cpu()) && !this.apply('p2','default')) throw Error('Acción rival inválida');
        this.rivalStats.fallback++;
      }
      if (battle.p1.requestState) break;
    }
  }

  async actAsync(selection) {
    if (!this.agent) return this.act(selection);
    if (this.battle.ended) return this.state('La partida ha terminado.');
    const {cmd,error}=this.command(selection);
    if (error) return this.state(error);
    if (!this.apply('p1',cmd)) return this.state('Combinación inválida. '+this.battle.p1.choice.error);
    await this.rivalAgent();
    return this.state();
  }

  /**
   * Reproduce una partida registrada hasta justo antes de la decisión número `stop` del jugador
   * (0 = vista previa). Sin `stop`, hasta el final.
   */
  static replay(teams, record, stop=Infinity) {
    const game=new Game({teams,format:record.format,seed:record.seed,validate:false});
    let decision=0;
    for (const [side,cmd] of record.events) {
      if (side==='p1' && decision++>=stop) break;
      if (!game.apply(side,cmd)) throw Error('El registro no se puede reproducir ('+side+': '+cmd+').');
    }
    return game;
  }
}

let game;
/** Práctica con la IA por reglas (síncrona). Para el rival neuronal, `playAsync`. */
function play({teams,selection,format,peek,step:expected}) {
  if (teams) {
    game?.agent?.close();
    game=new Game({teams,format});
    return game.state('',{record:game.record(),teams:game.teams});
  }
  if (!game) throw Error('No hay partida.');
  if (peek) return game.state('',{record:game.record()});
  // Reintento tras perder la respuesta: la acción de ese paso ya se aplicó y no se repite.
  if (expected!==undefined && expected!==game.step) return game.state('Esa acción ya se había aplicado. Este es el estado actual.',{stale:true,record:game.record()});
  return {...game.act(selection),record:game.record()};
}

// Proceso del copiloto (13): se conserva entre partidas (revancha) y se cierra al apagarlo o al salir.
let copilotAgent=null, copilotFormat='';
async function copilotOn(format, Copilot) {
  if (!rules.formats[format]?.ai) throw Error('Este reglamento no tiene red neuronal para el copiloto.');
  if (copilotAgent && copilotFormat!==format) copilotOff();       // cada proceso sirve a un solo reglamento
  if (!copilotAgent) {
    const agent=new (Copilot || require('./neural.cjs').NeuralRival)();
    try { await agent.start(format,'p1',{mode:'copilot',k:3}); }
    catch (err) { agent.close(); throw err; }
    copilotAgent=agent;
    copilotFormat=format;
  }
  return new (require('./copilot.cjs').PracticeCopilot)(copilotAgent);
}
function copilotOff() {
  copilotAgent?.close();
  copilotAgent=null;
}

/**
 * Igual que `play`, con `rival: 'neural'` para jugar contra el modelo verificado (11c) y `copilot` para pedir
 * sugerencias del modelo para el jugador (13). `Agent` y `Copilot` sustituyen al proceso real en las pruebas.
 */
async function playAsync(msg, Agent, Copilot) {
  if (msg.copilot!==undefined && !msg.teams) {
    if (!game) throw Error('No hay partida.');
    if (!msg.copilot) { game.copilot=null; copilotOff(); return game.state('',{record:game.record()}); }
    // Si el copiloto no arranca, la partida sigue sin él.
    try {
      if (!game.copilot) { game.copilot=await copilotOn(game.format, Copilot); await game.copilot.update(game,{fresh:true}); }
    } catch (err) {
      game.copilot=null;
      copilotOff();
      return game.state('No se pudo activar el copiloto: '+err.message,{record:game.record()});
    }
    return game.state('',{record:game.record()});
  }
  let out;
  if (msg.teams && msg.rival==='neural') {
    game?.agent?.close();
    const next=new Game({teams:msg.teams,format:msg.format,rivalView:true});
    const agent=new (Agent || require('./neural.cjs').NeuralRival)();
    try { await agent.start(next.format); }
    catch (err) { agent.close(); throw err; }
    next.agent=agent;
    game=next;
    out=game.state('',{record:game.record(),teams:game.teams});
  } else if (msg.teams || !game?.agent || msg.peek || (msg.step!==undefined && msg.step!==game.step)) {
    out=play(msg);
  } else {
    out={...await game.actAsync(msg.selection),record:game.record()};
    if (game.battle.ended) game.agent.close();
  }
  if (msg.teams) {
    if (msg.copilot && rules.formats[game.format]?.ai) {
      try { game.copilot=await copilotOn(game.format, Copilot); }
      catch (err) { copilotOff(); out={...out,error:'No se pudo activar el copiloto: '+err.message}; }
    } else copilotOff();
  }
  if (game?.copilot && !out.failure) {
    // Partida nueva o reconexión: sesión nueva con el registro completo; si no, solo lo nuevo.
    await game.copilot.update(game,{fresh:Boolean(msg.teams || msg.peek)});
    out={...out,copilot:game.copilot.view(game)};
  }
  return out;
}
if (require.main===module) {
  // Un mensaje cada vez: el rival neuronal responde de forma asíncrona.
  let queue=Promise.resolve();
  process.on('disconnect',()=>{ game?.agent?.close(); copilotOff(); process.exit(); });
  process.on('message',msg=>{
    queue=queue.then(async()=>{
      try { process.send(await playAsync(msg)); }
      catch (err) { process.send({failure:err.message}); }
    });
  });
}
module.exports={play,playAsync,foeView,act,Transcript,moveType,typeEffect,Game,current:()=>game};
