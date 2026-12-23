'use strict';
// Comprobación de una instalación de Showdown antes de sustituir la de sim/ (02c).
//
//   node sim/check-sim.cjs --baseline data/sim-baseline.json            (con la instalación actual: graba la referencia)
//   node sim/check-sim.cjs --compare data/sim-baseline.json --sim <dir> (con la candidata: la compara)
//   node sim/check-sim.cjs --compare data/sim-baseline.json             (sin --sim: cada reglamento con su simulador
//                                                                         registrado en formats.json, como en uso)
//
// Informa de la versión, de qué reglamentos registrados en formats.json incluye, de cuántos equipos de cada colección
// siguen siendo válidos y de si las partidas grabadas se reproducen igual: si no, las revisiones guardadas (12) dejarían
// de ser exactas al cambiar de simulador.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const rules = require('../vgc_ai/resources/formats.json');
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const simDir = arg('--sim') ? path.resolve(arg('--sim')) : null;
const showdown = require('./showdown.cjs');
const GAMES = Number(arg('--games')) || 6;

function load(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const {Battle} = require(path.join(dir, 'dist/sim/battle'));
  const {TeamValidator} = require(path.join(dir, 'dist/sim/team-validator'));
  const {Teams} = require(path.join(dir, 'dist/sim/teams'));
  const {Dex} = require(path.join(dir, 'dist/sim/dex'));
  let commit = null;
  try { commit = fs.readFileSync(path.join(dir, '.commit'), 'utf8').trim(); } catch { /* instalación de npm */ }
  return {version: pkg.version, commit, Battle, TeamValidator, Teams, Dex};
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/** Partida determinista: cada lado elige al azar (semilla fija) entre las peticiones válidas. */
function play(sim, format, teams, seed) {
  const battle = new sim.Battle({formatid: format, seed: [seed, 2, 3, 4]});
  battle.setPlayer('p1', {name: 'p1', team: teams[0]});
  battle.setPlayer('p2', {name: 'p2', team: teams[1]});
  const rnd = lcg(seed), events = [];
  for (let n = 0; n < 400 && !battle.ended; n++) {
    for (const side of [battle.p1, battle.p2]) {
      if (!side.requestState || side.isChoiceDone()) continue;
      const req = side.activeRequest;
      let cmd = 'default';
      if (req?.teamPreview) cmd = 'team ' + [1, 2, 3, 4, 5, 6].sort(() => rnd() - .5).slice(0, 4).join('');
      else if (req?.active && !req.forceSwitch) cmd = req.active.map(a => 'move ' + (1 + Math.floor(rnd() * a.moves.length))).join(', ');
      if (!battle.choose(side.id, cmd)) battle.choose(side.id, cmd = 'default');
      events.push([side.id, cmd]);
    }
  }
  return {seed: [seed, 2, 3, 4], events, hash: digest(battle), turn: battle.turn, winner: battle.winner};
}

function replay(sim, format, teams, record) {
  const battle = new sim.Battle({formatid: format, seed: record.seed});
  battle.setPlayer('p1', {name: 'p1', team: teams[0]});
  battle.setPlayer('p2', {name: 'p2', team: teams[1]});
  for (const [side, cmd] of record.events) if (!battle.choose(side, cmd)) return {error: `${side}: ${cmd}`};
  return {hash: digest(battle), turn: battle.turn};
}

// Sin las marcas de tiempo (`|t:|`), que cambian en cada ejecución.
const digest = battle => crypto.createHash('sha256').update(battle.log.filter(l => !l.startsWith('|t:|')).join('\n')).digest('hex').slice(0, 16);

function pools(simFor) {
  const out = {};
  for (const [id, rule] of Object.entries(rules.formats)) {
    const file = path.join(ROOT, rule.pool || 'data/pools/' + id + '.json');
    let sim;
    try { sim = simFor(id); } catch (err) { out[id] = {present: false, error: err.message}; continue; }
    const format = sim.Dex.formats.get(id);
    const entry = {present: !!format.exists, build: !!rule.build, sim: sim.version + (sim.commit ? '@' + sim.commit.slice(0, 7) : '')};
    if (format.exists && fs.existsSync(file)) {
      const teams = JSON.parse(fs.readFileSync(file, 'utf8')).teams.map(t => t[1]);
      const validator = sim.TeamValidator.get(id);
      entry.teams = teams.length;
      entry.invalid = teams.filter(t => validator.validateTeam(sim.Teams.unpack(t))).length;
    }
    out[id] = entry;
  }
  return out;
}

function main() {
  const t0 = Date.now();
  const candidate = simDir ? load(simDir) : null;
  const simFor = id => candidate || showdown.forFormat(id);
  const sim = candidate || showdown.base();
  const report = {sim: simDir || 'registro por reglamento (formats.json)', version: sim.version, commit: sim.commit, formats: pools(simFor)};
  const baseline = arg('--baseline'), compare = arg('--compare');
  const games = [];
  for (const [id, rule] of Object.entries(rules.formats)) {
    if (!rule.practice) continue;
    const file = path.join(ROOT, rule.pool || 'data/pools/' + id + '.json');
    if (!fs.existsSync(file)) continue;
    const teams = JSON.parse(fs.readFileSync(file, 'utf8')).teams.map(t => t[1]);
    for (let g = 0; g < GAMES; g++) games.push({format: id, teams: [teams[g * 2 % teams.length], teams[(g * 2 + 1) % teams.length]], seed: 101 + g});
  }
  if (baseline) {
    const recorded = games.map(g => ({...g, ...play(simFor(g.format), g.format, g.teams, g.seed)}));
    fs.writeFileSync(path.resolve(baseline), JSON.stringify({version: sim.version, commit: sim.commit, games: recorded}));
    report.baseline = {file: baseline, games: recorded.length};
  }
  if (compare) {
    const ref = JSON.parse(fs.readFileSync(path.resolve(compare), 'utf8'));
    const results = ref.games.map(g => {
      if (!simFor(g.format).Dex.formats.get(g.format).exists) return {format: g.format, status: 'sin reglamento'};
      const r = replay(simFor(g.format), g.format, g.teams, g);
      return {format: g.format, status: r.error ? 'rechaza ' + r.error : r.hash === g.hash ? 'idéntica' : 'distinta'};
    });
    report.compare = {against: {version: ref.version, commit: ref.commit}, games: results.length,
      identical: results.filter(r => r.status === 'idéntica').length, differing: results.filter(r => r.status !== 'idéntica')};
  }
  report.ms = Date.now() - t0;
  console.log(JSON.stringify(report, null, 1));
}

main();
