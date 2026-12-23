'use strict';
// Partidas simuladas en el formato de partidas reales acordado con A (`vgc-replay/1`), con las elecciones
// verdaderas de cada jugador (`truth`). Sirven para medir qué parte de las acciones recupera el conversor de
// registros públicos (vgc_ai/data/replays.py) y con qué precisión.
//   node sim/sample-replays.cjs <formato> <partidas> [semilla] [--no-sheets]  > salida.jsonl
// El registro público se obtiene con el mismo código de A (src/public-log.ts): mismas líneas permitidas y
// mismos apodos anónimos (m1, m2…). Las hojas abiertas se emulan con `|showteam|` (sin puntos ni naturaleza).
const fs = require('node:fs');
const path = require('node:path');
const showdown = require('./showdown.cjs');

const ROOT = path.resolve(__dirname, '..');
const [format, games = '10', seedArg = '1'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const sheets = !process.argv.includes('--no-sheets');
const rules = require('../vgc_ai/resources/formats.json');
const rule = rules.formats[format];
if (!rule) throw Error('Reglamento desconocido: ' + format);

function loadTs(file) {
  const ts = require(path.join(ROOT, 'node_modules/typescript'));
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
  const m = {exports: {}};
  new Function('module', 'exports', 'require', out)(m, m.exports, require);
  return m.exports;
}
const {PublicLog} = loadTs(path.join(ROOT, 'src/public-log.ts'));

function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];

/** Elección aleatoria legal para la petición de un lado (con megaevolución o teracristal a veces). */
function candidates(battle, side, rnd) {
  const req = side.activeRequest;
  if (req.teamPreview) {
    const order = [1, 2, 3, 4, 5, 6].sort(() => rnd() - 0.5).slice(0, 4);
    return ['team ' + order.join('')];
  }
  const bench = req.side.pokemon.map((p, i) => ({p, i})).filter(({p, i}) => i >= 2 && !p.condition.endsWith(' fnt'));
  const slots = [0, 1].map(slot => {
    if (req.forceSwitch) {
      if (!req.forceSwitch[slot]) return ['pass'];
      return bench.length ? bench.map(({i}) => 'switch ' + (i + 1)) : ['pass'];
    }
    const act = req.active?.[slot];
    const mon = req.side.pokemon[slot];
    if (!act || !mon || mon.condition.endsWith(' fnt') || mon.commanding) return ['pass'];
    const out = [];
    act.moves.forEach((m, i) => {
      if (m.disabled || m.pp === 0) return;
      const target = m.target;
      let targets = [''];
      if (['normal', 'any', 'adjacentFoe'].includes(target)) targets = [' 1', ' 2', ...(target !== 'adjacentFoe' ? [slot ? ' -1' : ' -2'] : [])];
      else if (['adjacentAlly', 'adjacentAllyOrSelf'].includes(target)) targets = [slot ? ' -1' : ' -2'];
      for (const t of targets) {
        out.push(`move ${i + 1}${t}`);
        if (act.canMegaEvo) out.push(`move ${i + 1}${t} mega`);
        if (act.canTerastallize) out.push(`move ${i + 1}${t} terastallize`);
      }
    });
    if (!act.trapped) for (const {i} of bench) out.push('switch ' + (i + 1));
    return out.length ? out : ['move 1'];
  });
  return [slots.map(list => pick(rnd, list)).join(', ')];
}

/** Lo que eligió el lado, leído de la elección ya interpretada por Showdown. */
function truth(side) {
  const acts = side.choice.actions;
  if (acts.some(a => a.choice === 'team')) {
    return {team: acts.filter(a => a.choice === 'team').sort((a, b) => b.priority - a.priority).map(a => a.pokemon.species.name)};
  }
  const slots = [null, null];
  for (const a of acts) {
    const slot = a.pokemon?.position;
    if (slot === undefined || slot > 1) continue;
    if (a.choice === 'move') slots[slot] = {move: a.moveid, targetLoc: a.targetLoc || 0, mech: Boolean(a.mega || a.terastallize)};
    else if (a.choice === 'switch' || a.choice === 'instaswitch') slots[slot] = {switch: a.target.baseSpecies.name === a.target.species.name ? a.target.species.name : a.target.set.species};
  }
  return {slots: slots.map(s => s || {pass: true})};
}

function packSheet(Teams, team) {
  return Teams.pack(team.map(s => ({...s, evs: undefined, ivs: undefined, nature: ''})));
}

function play(sim, teams, seed, id) {
  const {Battle, Teams} = sim;
  const battle = new Battle({formatid: format, seed: [seed, 7, 11, 13]});
  battle.setPlayer('p1', {name: 'Jugador A', team: teams[0]});
  battle.setPlayer('p2', {name: 'Jugador B', team: teams[1]});
  const rnd = lcg(seed);
  const decisions = [];
  for (let n = 0; n < 500 && !battle.ended; n++) {
    let progressed = false;
    for (const side of [battle.p1, battle.p2]) {
      if (!side.requestState || side.isChoiceDone()) continue;
      const kind = side.activeRequest?.teamPreview ? 'preview' : side.activeRequest?.forceSwitch ? 'switch' : 'move';
      let ok = false;
      for (let k = 0; k < 30 && !ok; k++) ok = side.choose(candidates(battle, side, rnd)[0]);
      if (!ok) { side.clearChoice(); side.choose('default'); }
      // Private reference for tests only. Never copy this into the public timeline.
      const active = side.active.map(mon => !mon || mon.fainted ? null : ({
        species: mon.species.name, hp: mon.hp / mon.maxhp, status: mon.status, ability: mon.ability,
      }));
      decisions.push({side: side.id, turn: battle.turn, kind, active, ...truth(side)});
      progressed = true;
      if (battle.allChoicesDone()) { battle.commitChoices(); break; }
    }
    if (!progressed) break;
  }
  // Registro público: lo que ve un espectador (sin las líneas privadas de |split|), con apodos anónimos.
  const pub = new PublicLog();
  pub.data.source = 'replay';
  const lines = battle.log.slice();
  if (sheets) {
    const at = lines.findIndex(l => l.startsWith('|teampreview'));
    lines.splice(at, 0, `|showteam|p1|${packSheet(Teams, Teams.unpack(teams[0]))}`, `|showteam|p2|${packSheet(Teams, Teams.unpack(teams[1]))}`);
  }
  for (const line of lines) pub.feed(line);
  return {
    schema: 'vgc-replay/1', id: `${format}-sim${id}`, format, source: 'sim', rated: false, ratings: {p1: null, p2: null},
    winner: battle.winner === 'Jugador A' ? 'p1' : battle.winner === 'Jugador B' ? 'p2' : null,
    turns: battle.turn, timeline: pub.data, truth: decisions,
  };
}

const sim = showdown.forFormat(format);
const poolFile = path.join(ROOT, rule.pool || `data/pools/${format}.json`);
const pool = JSON.parse(fs.readFileSync(poolFile, 'utf8')).teams.map(t => t[1]);
const rnd = lcg(Number(seedArg) * 7919);
for (let g = 0; g < Number(games); g++) {
  const teams = [pick(rnd, pool), pick(rnd, pool)];
  process.stdout.write(JSON.stringify(play(sim, teams, Number(seedArg) * 1000 + g, g)) + '\n');
}
