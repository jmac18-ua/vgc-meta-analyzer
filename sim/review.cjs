'use strict';
// Revisión posterior de prácticas (12). Reproduce la partida guardada con su semilla y sus comandos y nunca la
// modifica: cada operación parte de una reproducción nueva.
//   stdin  -> {op:'timeline'|'analyze'|'branch', teams, record, step?, selections?, rival?}
//   stdout <- resultado | {failure}
// Al cliente solo llega lo que el jugador veía: estados visibles, registro del canal propio y etiquetas de opciones.
const {Game} = require('./practice.cjs');
const {calc} = require('./calc.cjs');
const {loadPool, index} = require('./builder.cjs');

class UserError extends Error {}
const WEATHER = {sunnyday: 'sun', desolateland: 'sun', raindance: 'rain', primordialsea: 'rain', sandstorm: 'sand', snowscape: 'snow', snow: 'snow', hail: 'snow'};
const TERRAIN = {electricterrain: 'electric', grassyterrain: 'grassy', psychicterrain: 'psychic', mistyterrain: 'misty'};
const PROTECT = ['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct', 'maxguard'];
const FIRST_TURN = ['fakeout', 'firstimpression', 'matblock'];

function check(input) {
  const {teams, record} = input || {};
  if (!Array.isArray(teams) || teams.length !== 2 || !teams.every(t => typeof t === 'string')) throw new UserError('Partida guardada incompleta.');
  if (!record || !Array.isArray(record.events) || !record.seed) throw new UserError('Partida guardada incompleta.');
  return {teams, record};
}
const decisions = record => record.events.filter(([side]) => side === 'p1').length;

/** Índices y etiquetas de la elección del jugador a partir de su comando. */
function chosen(game, cmd) {
  if (cmd.startsWith('team ')) {
    const order = [...cmd.slice(5)].map(n => Number(n) - 1);
    const names = order.map(i => game.battle.p1.pokemon[i]?.name || '?');
    return {index: order, labels: [`Lleva ${names.join(', ')}; salen ${names.slice(0, 2).join(' y ')}`]};
  }
  const parts = cmd.split(',').map(s => s.trim());
  const index = parts.map((part, i) => (game.options[i] || []).findIndex(o => o.cmd === part));
  return {index, labels: parts.map((part, i) => game.options[i]?.[index[i]]?.label || part)};
}

function view(state) {
  return {turn: state.turn, preview: state.preview, ended: state.ended, winner: state.winner, mine: state.mine, foes: state.foes};
}

/** Decisiones del jugador con lo que veía antes de cada una y lo que ocurrió después. */
function timeline(input) {
  const {teams, record} = check(input);
  const game = Game.replay(teams, {...record, events: []});
  const steps = [];
  let current = null;
  for (const [side, cmd] of record.events) {
    if (side === 'p1') {
      const before = game.state();
      const choice = chosen(game, cmd);
      current = {step: steps.length, ...view(before), options: before.options, chosen: choice.labels, chosenIndex: choice.index, log: [], start: game.log.length};
      steps.push(current);
    }
    if (!game.apply(side, cmd)) throw new UserError('La partida guardada no se puede reproducir con este simulador.');
    if (current) current.log = game.log.slice(current.start);
  }
  for (const s of steps) delete s.start;
  const end = game.state();
  return {format: record.format, steps, result: view(end)};
}

let pool = null;
/** Set supuesto para una especie del rival: el más habitual en la colección del reglamento. */
function assumed(format, dex, species) {
  if (!pool || pool.format !== format) pool = {format, idx: index(loadPool(format), dex)};
  const name = dex.species.get(species).name;
  const sets = pool.idx.sets.get(name) || pool.idx.sets.get(dex.species.get(species).baseSpecies);
  if (sets) return {...sets[0], species: name};
  // Sin datos de la colección: set neutro (primera habilidad, sin objeto ni inversión).
  const sp = dex.species.get(species);
  if (!sp.exists) return null;
  const zero = {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0};
  return {species: name, ability: sp.abilities[0], item: '', nature: 'Serious', evs: zero, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31},
    level: 50, moves: ['Splash'], teraType: sp.types[0], neutral: true};
}

/** Evalúa la decisión `step` usando solo lo que el jugador conocía entonces (sets del rival supuestos). */
function analyze(input) {
  const {teams, record} = check(input);
  const step = Number(input.step);
  if (!Number.isInteger(step) || step < 0 || step >= decisions(record)) throw new UserError('Turno fuera de la partida.');
  const game = Game.replay(teams, record, step);
  const before = game.state();
  if (before.preview) return {step, preview: true, slots: [], assumptions: ['La vista previa no se evalúa: solo se conocen las especies del rival.']};
  const cmd = record.events.filter(([side]) => side === 'p1')[step][1];
  return {step, ...evaluate(game, record.format, cmd)};
}

/**
 * Daño, prioridad y riesgos de cada opción del jugador en el estado actual de `game`, con la elección `cmd` marcada.
 * Solo usa lo que el jugador ve. Del rival se supone el set más habitual de la colección, salvo lo que la partida ya
 * ha revelado (objeto y habilidad), que se toma como hecho. `basis` separa hechos, hojas abiertas e hipótesis.
 */
function evaluate(game, format, cmd) {
  const battle = game.battle, dex = battle.dex;
  const before = game.state();
  const choice = chosen(game, cmd);
  const facts = new Map();
  const weather = WEATHER[battle.field.weather] || 'none', terrain = TERRAIN[battle.field.terrain] || 'none';
  const screens = Object.fromEntries(['reflect', 'lightscreen', 'auroraveil'].map(c => [c, Boolean(battle.p2.sideConditions[c])]));
  const assumptions = new Map();
  const foeInfo = foe => {
    if (!foe || foe.fainted) return null;
    const shown = foe.illusion || foe;
    const base = assumed(format, dex, shown.species.name);
    if (!base) return {shown, set: null};
    const seen = game.revealed?.[shown.name] || {};
    const set = {...base, ...(seen.item !== undefined ? {item: seen.item} : {}), ...(seen.ability ? {ability: seen.ability} : {})};
    const tera = foe.terastallized || '';
    if (!assumptions.has(shown.species.name)) {
      const known = [seen.moves?.length && 'movimientos ' + seen.moves.join(' / '), seen.item !== undefined && (seen.item ? 'objeto ' + seen.item : 'sin objeto (lo ha gastado o perdido)'),
        seen.ability && 'habilidad ' + seen.ability, tera && 'teracristalizado a ' + tera].filter(Boolean);
      if (known.length) facts.set(shown.species.name, `Rival ${shown.species.name}: ${known.join(', ')}.`);
      const rest = [seen.item === undefined && (set.item || 'sin objeto'), !seen.ability && set.ability, set.moves.join(' / ')].filter(Boolean).join(', ');
      assumptions.set(shown.species.name, set.neutral
        ? `Rival ${shown.species.name}: no aparece en la colección; se supone un set neutro (${set.ability}, sin objeto ni inversión de puntos).`
        : `Rival ${shown.species.name}: se supone el set más habitual de la colección (${rest})${known.length ? ', corregido con lo revelado' : ''}.`);
    }
    const percent = Number.parseInt(foe.getHealth().shared, 10) || 1;
    return {shown, set: {...set, teraType: tera || set.teraType}, tera: Boolean(tera), hp: Math.max(1, Math.min(100, percent)), boosts: {...foe.boosts}, status: foe.status || ''};
  };
  const foes = battle.p2.active.map(foeInfo);
  const slots = battle.p1.active.map((mon, i) => {
    const list = game.options[i] || [];
    const slot = {pokemon: mon?.name || '—', chosen: choice.labels[i], options: [], flags: []};
    if (!mon || mon.fainted) return slot;
    for (const option of list) {
      const entry = {label: option.label, kind: option.cmd.startsWith('switch') ? 'switch' : option.cmd === 'pass' ? 'pass' : 'move'};
      const m = /^move (\d+)(?: (-?\d+))?/.exec(option.cmd);
      if (m) {
        const move = dex.moves.get(mon.moveSlots[Number(m[1]) - 1].id);
        const target = Number(m[2] || 0);
        entry.move = move.name;
        if (move.priority) entry.priority = move.priority;
        if (move.category === 'Status') entry.kind = 'status';
        else if (target < 0) entry.kind = 'ally';
        else {
          const targets = target > 0 ? [target - 1] : ['allAdjacentFoes', 'allAdjacent'].includes(move.target) ? [0, 1] : [];
          const accuracy = move.accuracy === true ? 1 : move.accuracy / 100;
          let expected = 0, ko = 0;
          const parts = [];
          for (const t of targets) {
            const info = foes[t];
            if (!info || !info.set) continue;
            try {
              const r = calc({format, move: move.id,
                attacker: {set: mon.set, boosts: {...mon.boosts}, status: mon.status || '', tera: Boolean(mon.terastallized) || option.cmd.endsWith(' terastallize'), mega: Boolean(mon.species.isMega) || option.cmd.endsWith(' mega')},
                defender: {set: info.set, boosts: info.boosts, status: info.status, tera: info.tera, hp: info.hp},
                field: {weather, terrain, ...screens, spread: targets.length > 1 && foes.filter(Boolean).length > 1}});
              const typeImmune = !dex.getImmunity(move.type, info.tera ? [info.set.teraType] : info.shown.species.types);
              if (r.immune || !r.rolls.length) {
                parts.push({target: info.shown.species.name, immune: true, basis: typeImmune ? 'hecho' : 'hipótesis'});
                continue;
              }
              const mean = r.rolls.reduce((a, b) => a + b, 0) / r.rolls.length;
              const share = Math.min(100, 100 * mean / r.hp) * accuracy; // % de la vida actual
              expected += share;
              ko += (r.ko[0]?.chance || 0) * accuracy;
              parts.push({target: info.shown.species.name, range: [Math.round(100 * r.rolls[0] / r.hp), Math.round(100 * r.rolls[15] / r.hp)].map(v => Math.min(v, 100)), ko: Math.round(100 * (r.ko[0]?.chance || 0) * accuracy)});
            } catch (err) { if (process.env.VGC_DEBUG) console.error(move.id, err.message); }
          }
          entry.targets = parts;
          entry.expected = Math.round(expected);
          entry.ko = Math.round(100 * Math.min(ko, 2)) / 100;
        }
      }
      slot.options.push(entry);
    }
    // Posibles errores con información conocida.
    const pick = list.findIndex(o => o.cmd === (cmd.split(',')[i] || '').trim());
    const mine = slot.options[pick];
    if (!mine) return slot;
    const movesUsed = mon.activeMoveActions || 0;
    if (mine.move && FIRST_TURN.includes(dex.moves.get(mine.move).id) && movesUsed > 0) {
      slot.flags.push({severity: 'error', basis: 'hecho', message: `${mine.move} solo funciona en el primer turno en el campo y ${mon.name} ya había actuado.`});
    }
    if (mine.move && PROTECT.includes(dex.moves.get(mine.move).id) && mon.volatiles.stall) {
      slot.flags.push({severity: 'posible', basis: 'hecho', message: `${mine.move} justo después de protegerse: la probabilidad de éxito baja a 1/3 o menos.`});
    }
    for (const part of mine.targets || []) {
      if (part.immune) slot.flags.push({severity: part.basis === 'hecho' ? 'error' : 'posible', basis: part.basis,
        message: `${mine.move} no afecta a ${part.target}${part.basis === 'hecho' ? ' por su tipo visible' : ' si tiene la habilidad supuesta'}.`});
    }
    if (mine.kind === 'ally') slot.flags.push({severity: 'posible', basis: 'hecho', message: `${mine.move} golpea a tu aliado.`});
    if (mine.kind === 'move' && mine.expected !== undefined) {
      const best = slot.options.filter(o => o.kind === 'move' && o.expected !== undefined).sort((a, b) => b.expected - a.expected || b.ko - a.ko)[0];
      if (best && best !== mine && best.expected - mine.expected >= 25 && best.ko >= mine.ko) {
        slot.flags.push({severity: 'posible', basis: 'hipótesis', message: `${best.label} prometía más daño (≈${best.expected} % frente a ≈${mine.expected} % de la vida visible) con los sets supuestos.`});
      }
    }
    return slot;
  });
  const field = [battle.field.pseudoWeather.trickroom && 'Espacio Raro activo: actúan antes los más lentos (salvo prioridad).',
    battle.p1.sideConditions.tailwind && 'Viento Afín a tu favor.', battle.p2.sideConditions.tailwind && 'Viento Afín a favor del rival.'].filter(Boolean);
  return {turn: before.turn, slots, weather, terrain, field, assumptions: [
    'Se usa solo lo visible en ese turno: especies, vida en %, estados, cambios de características, teracristal, clima, campo y pantallas.',
    ...facts.values(),
    ...assumptions.values(),
    'Daño esperado: media de las 16 tiradas por la precisión, en % de la vida visible del objetivo. No es una probabilidad de ganar.',
    'No se tiene en cuenta la acción real del rival.',
  ], basis: {facts: [...facts.values(), ...field], sheets: [], hypotheses: [...assumptions.values()]}};
}

function lcg(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/**
 * Prueba otra línea desde la decisión `step`: aplica `selections` (una por turno) sobre una reproducción con la
 * misma semilla. El rival repite su acción original de ese turno si sigue siendo legal (`same`) o decide con la IA
 * por reglas (`ai`). La partida guardada no cambia.
 */
function branch(input) {
  const {teams, record} = check(input);
  const step = Number(input.step);
  const total = decisions(record);
  if (!Number.isInteger(step) || step < 0 || step >= total) throw new UserError('Turno fuera de la partida.');
  const selections = Array.isArray(input.selections) ? input.selections.slice(0, 30) : [];
  if (!selections.length) throw new UserError('Elige al menos una acción.');
  const mode = input.rival === 'ai' ? 'ai' : 'same';
  // Acciones originales del rival tras cada decisión del jugador.
  const after = [];
  let k = -1;
  for (const [side, cmd] of record.events) {
    if (side === 'p1') { k++; after[k] = []; } else if (k >= 0) after[k].push(cmd);
  }
  const original = Game.replay(teams, record, step + 1);
  const shown = timeline({teams, record}).steps[step];
  const game = Game.replay(teams, record, step);
  game.random = lcg(step * 7919 + 17);
  const turns = [];
  for (let j = 0; j < selections.length; j++) {
    if (game.battle.ended) break;
    const before = game.state();
    const {cmd, error} = game.command(selections[j]);
    if (error) throw new UserError(`Turno ${before.turn}: ${error}`);
    const labels = chosen(game, cmd).labels;
    const start = game.log.length;
    const events = game.events.length;
    if (!game.apply('p1', cmd)) throw new UserError(`Turno ${before.turn}: combinación inválida. ${game.battle.p1.choice.error}`);
    const plan = mode === 'same' ? [...(after[step + j] || [])] : [];
    const planned = plan.length;
    game.rival(plan);
    const used = game.events.slice(events + 1).filter(([side]) => side === 'p2').map(([, c]) => c);
    const same = planned > 0 && used.length === planned && used.every((c, n) => c === after[step + j][n]);
    const rival = !used.length ? 'el rival no tenía que elegir' : mode === 'ai' ? 'IA por reglas' : same ? 'misma acción que en la partida'
      : planned ? 'IA por reglas (la acción original ya no era legal)' : 'IA por reglas (en la partida el rival no elegía aquí)';
    turns.push({...view(game.state()), chosen: labels, log: game.log.slice(start), rival});
  }
  const next = game.state();
  return {step, mode, original: {chosen: shown.chosen, log: shown.log, after: view(original.state())},
    turns, options: next.ended ? [] : next.options, preview: next.preview,
    note: 'Simulación con la misma semilla y los sets reales del rival: muestra qué habría pasado, no lo que sabías en ese momento. La partida guardada no cambia.'};
}

function run(input) {
  if (input?.op === 'timeline') return timeline(input);
  if (input?.op === 'analyze') return analyze(input);
  if (input?.op === 'branch') return branch(input);
  throw new UserError('Operación desconocida.');
}

module.exports = {timeline, analyze, evaluate, chosen, branch, run, UserError};

if (require.main === module) {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { text += chunk; });
  process.stdin.on('end', () => {
    let out;
    try { out = run(JSON.parse(text)); }
    catch (err) { out = {failure: err instanceof UserError || err instanceof SyntaxError ? err.message : 'Error de la revisión: ' + err.message}; }
    process.stdout.write(JSON.stringify(out));
  });
}
