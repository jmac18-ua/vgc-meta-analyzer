'use strict';
// Enseñar a la IA (34). Reproduce una práctica TERMINADA desde el lado del rival para que el jugador señale sus fallos.
//   stdin  -> {op:'timeline'|'check'|'teams', teams, record, step?, selection?, use?}
//   stdout <- resultado | {failure}
// `step` numera las decisiones del rival (p2). Cada una se muestra con lo que la IA sabía entonces: sus peticiones, su
// equipo y lo visible del jugador. `teams` enseña además los dos equipos completos, solo para el jugador. `exportGame` genera el registro `vgc-teach/1` que consume vgc_ai/data/teach.py.
const {Game, foeView, act} = require('./practice.cjs');
const {matchup} = require('./matchup.cjs');

class UserError extends Error {}

function check(input) {
  const {teams, record} = input || {};
  if (!Array.isArray(teams) || teams.length !== 2 || !teams.every(t => typeof t === 'string') ||
      !record || !Array.isArray(record.events) || !record.seed) throw new UserError('Partida guardada incompleta.');
  return {teams, record};
}
const open = (teams, record, rivalView = false) => new Game({teams, format: record.format, seed: record.seed, validate: false, rivalView});
function apply(game, side, cmd) {
  if (!game.apply(side, cmd)) throw new UserError('La partida guardada no se puede reproducir con este simulador.');
}

const wording = label => label.replace('→ Rival ', '→ tu ').replace('→ Aliado ', '→ su aliado ');
/** Opciones legales de la IA. En la vista previa no hay lista: se eligen cuatro miembros en orden. */
const choicesOf = game => game.choices(game.battle.p2).map(list => list.map(o => ({...o, label: wording(o.label)})));

function read(game, cmd, options) {
  if (cmd.startsWith('team ')) {
    const index = [...cmd.slice(5)].map(n => Number(n) - 1);
    const names = index.map(i => game.battle.p2.pokemon[i]?.name || '?');
    return {index, labels: [`Lleva ${names.join(', ')}; salen ${names.slice(0, 2).join(' y ')}`]};
  }
  const parts = cmd.split(',').map(s => s.trim());
  const index = options.map((list, i) => list.findIndex(o => o.cmd === parts[i]));
  return {index, labels: options.map((list, i) => list[index[i]]?.label || 'Acción automática')};
}

/** Jugadas que conviene mirar: ataques sin efecto por tipo o contra el propio compañero. Solo avisa; no es una lección. */
function doubtsOf(options, index) {
  return index.flatMap((n, i) => {
    const o = options[i]?.[n];
    if (o?.kind !== 'move' || o.status) return [];
    if (o.eff === 0) return [`${o.name} no hace nada a tu ${o.to} por su tipo`];
    return o.target < 0 ? [`${o.name} va contra su propio ${o.to}`] : [];
  });
}

/** Lo que la IA sabía antes de decidir. Nunca incluye objetos, movimientos ni reservas del jugador no vistos. */
function view(game) {
  const b = game.battle, dex = b.dex, preview = b.requestState === 'teampreview';
  const own = p => ({name: p.name, hp: Math.ceil(100 * p.hp / p.maxhp), status: p.status || '', active: !preview && b.p2.active.includes(p),
    item: dex.items.get(p.item).name || '', ability: dex.abilities.get(p.ability).name || '', moves: p.moveSlots.map(m => m.move)});
  return {turn: b.turn, preview, kind: preview ? 'preview' : b.requestState === 'switch' ? 'switch' : 'move',
    ai: b.p2.pokemon.map(own),
    you: preview ? b.p1.pokemon.map(p => p.name) : b.p1.active.map(foeView)};
}

function timeline(input) {
  const {teams, record} = check(input);
  const game = open(teams, record);
  const steps = [];
  let current = null, from = 0;
  for (const [side, cmd] of record.events) {
    if (side === 'p2') {
      if (current) current.log = game.log.slice(from);
      from = game.log.length;
      const options = choicesOf(game);
      const {index, labels} = read(game, cmd, options);
      current = {step: steps.length, ...view(game), options: options.map(l => l.map(o => o.label)), acts: options.map(l => l.map(act)), chosen: labels, chosenIndex: index, doubts: doubtsOf(options, index), log: []};
      steps.push(current);
    }
    apply(game, side, cmd);
  }
  if (current) current.log = game.log.slice(from);
  return {steps, winner: game.battle.winner || '', ended: game.battle.ended};
}

/** Partida reproducida hasta justo antes de la decisión `step` de la IA, y lo que eligió. */
function until(teams, record, step) {
  const total = record.events.filter(([side]) => side === 'p2').length;
  if (!Number.isInteger(step) || step < 0 || step >= total) throw new UserError('Decisión fuera de la partida.');
  const game = open(teams, record);
  let k = 0, original = '';
  for (const [side, cmd] of record.events) {
    if (side === 'p2' && k++ === step) { original = cmd; break; }
    apply(game, side, cmd);
  }
  return {game, original};
}

/** Los dos equipos con sus datos reales en esa decisión y lo que haría cada ataque. */
function teamsAt(input) {
  const {teams, record} = check(input), use = input.use || {};
  if (Object.values(use).some(n => n !== 0 && n !== 1)) throw new UserError('Hueco no válido.');
  return matchup(until(teams, record, input.step).game, use);
}

/** Comprueba en el simulador la jugada propuesta y la traduce al comando que se guarda. */
function verify(input) {
  const {teams, record} = check(input);
  const {step, selection} = input;
  const {game, original} = until(teams, record, step);
  if (!Array.isArray(selection) || !selection.every(Number.isInteger)) throw new UserError('Selección inválida.');
  const options = choicesOf(game);
  let cmd;
  if (game.battle.requestState === 'teampreview') {
    if (selection.length !== 4 || new Set(selection).size !== 4 || selection.some(n => n < 0 || n >= game.battle.p2.pokemon.length))
      throw new UserError('Elige cuatro Pokémon en orden.');
    cmd = 'team ' + selection.map(n => n + 1).join('');
  } else {
    if (selection.length !== options.length || selection.some((n, i) => !options[i][n])) throw new UserError('Elige las dos acciones.');
    cmd = selection.map((n, i) => options[i][n].cmd).join(', ');
  }
  const labels = read(game, cmd, options).labels;
  const turn = game.battle.turn;
  if (!game.battle.choose('p2', cmd)) throw new UserError('Esa combinación no es legal. ' + (game.battle.p2.choice.error || ''));
  return {step, turn, cmd, labels, same: cmd === original};
}

/** Registro para entrenar: las líneas que vio cada lado y en qué punto decidió. Sin notas del jugador. */
function exportGame({id, group, saved, usePlayer, teams, record, lessons}) {
  check({teams, record});
  const game = open(teams, record, true);
  const views = {p1: game.p1log, p2: game.p2view};
  const count = {p1: 0, p2: 0};
  const decisions = [];
  for (const [side, cmd] of record.events) {
    decisions.push({side, step: count[side]++, at: views[side].length, cmd});
    apply(game, side, cmd);
  }
  const winner = game.battle.winner;
  return {schema: 'vgc-teach/1', id, format: record.format, group, saved, rival: record.rival || null, usePlayer: Boolean(usePlayer),
    winner: winner === 'Tú' ? 'p1' : winner === 'IA' ? 'p2' : null, views, decisions,
    lessons: lessons.map(({step, cmd, verdict, reason}) => ({step, cmd, verdict, reason}))};
}

function run(input) {
  if (input?.op === 'timeline') return timeline(input);
  if (input?.op === 'check') return verify(input);
  if (input?.op === 'teams') return teamsAt(input);
  throw new UserError('Operación desconocida.');
}
module.exports = {timeline, verify, teamsAt, doubtsOf, exportGame, run, UserError};

if (require.main === module) {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { text += chunk; });
  process.stdin.on('end', () => {
    let out;
    try { out = run(JSON.parse(text)); }
    catch (err) { out = {failure: err instanceof UserError || err instanceof SyntaxError ? err.message : 'Error al preparar la lección: ' + err.message}; }
    process.stdout.write(JSON.stringify(out));
  });
}
