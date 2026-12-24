// 34 · Enseñar a la IA: decisiones del rival con lo que sabía, correcciones legales, archivo permanente y API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const REGG = 'gen9vgc2024regg';
const skip = !fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown')) ? 'falta sim/node_modules'
  : !fs.existsSync(path.join(root, 'data/pool.json')) ? 'falta la colección de equipos' : false;

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { delete require.cache[file]; return require(file); } finally { require.extensions['.ts'] = previous; }
}
function playOut(seed) {
  const {Game} = require('../../sim/practice.cjs');
  const pool = require('../../data/pool.json').teams;
  const teams = [pool[seed][1], pool[seed + 7][1]];
  const game = new Game({teams, format: REGG, seed: [seed, 2, 3, 4]});
  let s = seed * 7919;
  game.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  let state = game.act([0, 1, 2, 3]);
  for (let n = 0; n < 80 && !state.ended; n++) {
    const next = game.act(state.options.map(l => Math.floor(game.random() * l.length)));
    if (!next.error) state = next;
  }
  return {teams, record: game.record(), state};
}
const temp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-teach-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
};

test('cada decisión de la IA muestra lo que sabía y no los datos ocultos del jugador', {skip}, () => {
  const {timeline} = require('../../sim/teach.cjs');
  const {Teams, Dex} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
  const {teams, record} = playOut(3);
  const frozen = JSON.stringify(record);
  const tl = timeline({teams, record});
  assert.equal(tl.steps.length, record.events.filter(([s]) => s === 'p2').length);
  assert.equal(tl.steps[0].preview, true);
  assert.equal(tl.steps[0].you.length, 6);
  for (const s of tl.steps.slice(1)) s.chosenIndex.forEach((n, i) => assert.equal(s.options[i][n], s.chosen[i]));
  const ai = new Set(Teams.unpack(teams[1]).flatMap(s => [s.item, s.ability, ...s.moves]).map(Dex.toID));
  const shown = JSON.stringify(tl.steps.map(({log: _, ...s}) => s));
  for (const set of Teams.unpack(teams[0])) for (const id of [set.item, ...set.moves]) {
    const name = Dex.items.get(id).exists ? Dex.items.get(id).name : Dex.moves.get(id).name;
    if (!ai.has(Dex.toID(id))) assert.ok(!shown.includes(name), 'no revela ' + name);
  }
  assert.equal(JSON.stringify(record), frozen);
});

test('avisa de los ataques sin efecto o contra el compañero, y solo de esos', {skip}, () => {
  const {timeline, doubtsOf} = require('../../sim/teach.cjs');
  const move = extra => ({kind: 'move', name: 'Close Combat', status: false, target: 1, to: 'Basculegion', eff: 0, ...extra});
  const one = o => doubtsOf([[o]], [0]);
  assert.deepEqual(one(move()), ['Close Combat no hace nada a tu Basculegion por su tipo']);
  assert.deepEqual(one(move({target: -2, eff: undefined, to: 'Kingambit'})), ['Close Combat va contra su propio Kingambit']);
  for (const fine of [move({eff: 0.5}), move({eff: undefined, target: 0, to: ''}), move({status: true, target: -2, eff: undefined}), {kind: 'switch', name: 'Kingambit'}, {kind: 'pass'}])
    assert.deepEqual(one(fine), []);
  assert.deepEqual(doubtsOf([[move()], [move()]], [-1, 0]).length, 1, 'una acción automática no avisa');
  // En partidas reales coincide con las acciones elegidas y la vista previa nunca avisa.
  const {steps} = timeline(playOut(3));
  for (const s of steps) assert.equal(s.doubts.length, s.preview ? 0 : s.acts.filter((l, i) => {
    const a = l[s.chosenIndex[i]];
    return a?.kind === 'move' && !a.status && (a.eff === 0 || a.target < 0);
  }).length);
});

test('una corrección debe ser legal en el simulador', {skip}, () => {
  const {timeline, verify} = require('../../sim/teach.cjs');
  const {teams, record} = playOut(5);
  const first = timeline({teams, record}).steps[1];
  const same = verify({teams, record, step: 1, selection: first.chosenIndex});
  assert.equal(same.same, true);
  assert.deepEqual(same.labels, first.chosen);
  const sw = first.options.map(l => l.findIndex(o => o.startsWith('Cambiar')));
  if (sw.every(n => n >= 0)) assert.throws(() => verify({teams, record, step: 1, selection: sw}), /no es legal/);
  assert.throws(() => verify({teams, record, step: 1, selection: [99, 0]}), /dos acciones/);
  assert.throws(() => verify({teams, record, step: 0, selection: [0, 0, 1, 2]}), /cuatro Pokémon/);
  assert.throws(() => verify({teams, record, step: 999, selection: [0, 0]}), /fuera de la partida/);
  assert.equal(verify({teams, record, step: 0, selection: [3, 1, 0, 2]}).cmd, 'team 4213');
});

test('el archivo conserva más de 30 partidas, importa las anteriores una vez y borra en cascada', {skip}, t => {
  const {TeachStore} = loadTs(path.join(root, 'src/ai/teach.ts'));
  const file = path.join(temp(t), 'teaching.sqlite');
  const review = id => ({id, saved: '2026-12-23T10:00:' + String(id).padStart(2, '0'), format: REGG, reason: '', teams: ['b', 'a'], record: {seed: 1, format: REGG, events: []},
    summary: {turns: 3, winner: '', ended: true, mine: [], foes: []}});
  let store = new TeachStore(() => [review('0')], file);
  for (let i = 1; i <= 40; i++) store.save(review(String(i)), new Set([2, 1]));
  assert.equal(store.list().length, 41);
  assert.deepEqual(store.list()[0].marks, [1, 2]);
  assert.ok(!/"(teams|record|cmd)"/.test(JSON.stringify(store.list())));
  const lesson = {step: 1, turn: 1, cmd: 'pass, pass', labels: ['x'], verdict: 'fix', reason: 'otro', note: ''};
  store.teach('1', lesson);
  store.teach('1', {...lesson, note: 'segunda'});
  assert.deepEqual(store.lessons('1').map(l => l.note), ['segunda']);
  store.remove('0');
  store.remove('1');
  store = new TeachStore(() => [review('0')], file);
  assert.equal(store.list().length, 39, 'lo borrado no reaparece');
  assert.equal(store.lessons('1').length, 0);
});

test('API: marcar, archivar, corregir y exportar', {skip}, async t => {
  if (os.freemem() < 900 * 1048576) return t.skip('memoria libre insuficiente para practicar');
  const dir = temp(t);
  process.env.VGC_TEACHING = path.join(dir, 'teaching.sqlite');
  process.env.VGC_REVIEWS = path.join(dir, 'reviews.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const app = express();
  loadTs(path.join(root, 'src/assistant.ts')).assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const call = async (url, body, method = body ? 'POST' : 'GET') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
    return {status: r.status, body: await r.json().catch(() => ({}))};
  };
  t.after(async () => { await call('/practice', {stop: true, session}).catch(() => {}); server.closeAllConnections(); server.close(); });
  let session = '';
  const started = await call('/practice', {index: 3});
  assert.equal(started.status, 200, started.body.failure);
  let s = started.body;
  session = s.session;
  assert.equal(s.aiTurn, null);
  s = (await call('/practice', {session, selection: [0, 1, 2, 3], step: 0})).body;
  assert.equal(s.aiTurn, 0);
  assert.deepEqual((await call('/practice/mark', {session, turn: 0, on: true})).body.marks, [0]);
  assert.equal((await call('/practice/mark', {session, turn: 9, on: true})).status, 400);
  assert.equal((await call('/practice/mark', {session: 'otra', turn: 0, on: true})).status, 410);
  assert.equal((await call('/teach')).body.length, 0, 'la partida en curso no se puede consultar');
  s = (await call('/practice', {session, selection: s.options.map(() => 0), step: s.step})).body;
  assert.deepEqual(s.marks, [0]);
  const id = s.ended ? s.review : (await call('/practice', {session, stop: true})).body.review;
  const [item] = (await call('/teach')).body;
  assert.equal(item.id, id);
  assert.deepEqual(item.marks, [0]);
  const detail = (await call('/teach/' + id)).body;
  assert.ok(!/"(record|events|seed|teams|cmd)"/.test(JSON.stringify(detail)));
  const fix = await call(`/teach/${id}/lessons`, {step: 0, selection: detail.steps[0].chosenIndex.slice().reverse(), reason: 'seleccion', note: 'mejor así'});
  assert.equal(fix.status, 200, fix.body.failure);
  assert.equal(fix.body[0].verdict, 'fix');
  const good = await call(`/teach/${id}/lessons`, {step: 1, selection: detail.steps[1].chosenIndex});
  assert.equal(good.body[1].verdict, 'good');
  assert.equal((await call(`/teach/${id}/lessons`, {step: 1, selection: [99, 0]})).status, 400);
  assert.equal((await call(`/teach/${id}/lessons`, {step: 1, selection: [0, 0], reason: 'x'})).status, 400);
  assert.equal((await call('/teach/no')).status, 404);
  const teams = (await call(`/teach/${id}/steps/1/teams`)).body;
  assert.ok(teams.teams.you.length === 4 && teams.teams.ai.length === 4 && teams.attacks.length, 'equipos y daños de la decisión');
  assert.equal((await call(`/teach/${id}/steps/99/teams`)).status, 400);
  assert.equal((await call(`/teach/${id}/steps/1/teams?you=7`)).status, 400);
  assert.equal((await call('/teach/no/steps/1/teams')).status, 404);
  const summary = (await call('/teach/summary')).body;
  assert.equal(summary.fixes, 1);
  assert.deepEqual(summary.reasons, [{reason: 'seleccion', count: 1, notes: ['mejor así']}]);
  const {train, reserved, groups} = summary.formats[0].goals;
  assert.deepEqual([summary.formats[0].format, summary.formats[0].ready, train.have + reserved.have, groups.have], [REGG, false, 1, 1]);
  const [report] = require('../../scripts/teach-export.cjs').run(REGG, process.env.VGC_TEACHING, path.join(dir, 'out'));
  assert.deepEqual([report.partidas, report.correcciones, report.buenas, report.errores], [1, 1, 1, []]);
  const line = fs.readFileSync(report.archivo, 'utf8');
  assert.ok(!line.includes('mejor así'), 'las notas no se exportan');
  assert.equal(JSON.parse(line).lessons.length, 2);
  assert.equal((await call(`/teach/${id}/lessons/0`, undefined, 'DELETE')).body.length, 1);
});

const REGMC = 'gen9championsvgc2026regmc';
const mon = (species, moves, extra = {}) => ({name: species, species, level: 50, nature: 'Serious', ability: '', item: '', evs: {}, ivs: {}, moves, ...extra});
/** Partida preparada: `mine` y `foes` son los dos que salen; el resto es relleno. */
function board(mine, foes, before = () => {}) {
  const {Game} = require('../../sim/practice.cjs');
  const {matchup} = require('../../sim/matchup.cjs');
  const {Teams} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
  const filler = ['Pelipper', 'Torkoal', 'Whimsicott', 'Dondozo'].map(s => mon(s, ['Protect']));
  const game = new Game({teams: [mine, foes].map(t => Teams.pack([...t, ...filler])), format: REGG, seed: [1, 2, 3, 4], validate: false});
  game.apply('p1', 'team 1234');
  game.apply('p2', 'team 1234');
  before(game.battle);
  return use => {
    const out = matchup(game, use);
    out.hit = (side, move, name) => out.attacks.find(a => a.side === side && a.move === move).hits.find(h => h.name === name);
    return out;
  };
}

test('los dos equipos en una decisión: datos reales, sin cambiar la partida ni la vista de la IA', {skip}, () => {
  const {timeline, teamsAt} = require('../../sim/teach.cjs');
  const {Teams} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
  const {teams, record} = playOut(3);
  const frozen = JSON.stringify(record), before = JSON.stringify(timeline({teams, record}));
  const first = teamsAt({teams, record, step: 0});
  assert.deepEqual([first.preview, first.attacks.length, first.teams.you.length, first.teams.ai.length], [true, 0, 6, 6]);
  const sets = Teams.unpack(teams[0]);
  for (const [i, m] of first.teams.you.entries()) {
    const set = sets[i];
    assert.deepEqual([m.nature, m.points.hp, m.moves.length, m.hp], [set.nature, set.evs.hp, set.moves.length, m.maxhp]);
  }
  const step = timeline({teams, record}).steps.find(s => s.kind === 'move');
  const now = teamsAt({teams, record, step: step.step});
  assert.equal(now.turn, step.turn);
  assert.equal(now.teams.you.length, 4);
  for (const m of step.ai) assert.equal(Math.ceil(100 * now.teams.ai.find(x => x.name === m.name).hp / now.teams.ai.find(x => x.name === m.name).maxhp), m.hp);
  for (const a of now.attacks) for (const h of a.hits) if (h.min !== undefined) assert.ok(h.min <= h.max && h.percent[0] <= h.percent[1]);
  assert.equal(JSON.stringify(record), frozen);
  assert.equal(JSON.stringify(timeline({teams, record})), before);
  assert.throws(() => teamsAt({teams, record, step: 999}), /fuera de la partida/);
  assert.throws(() => teamsAt({teams, record, step: step.step, use: {you: 5}}), /Hueco/);
});

test('veredictos: derrota, puede, aguanta, inmune y ataques con condición', {skip}, () => {
  const bolt = mon('Raging Bolt', ['Thunderbolt', 'Thunderclap', 'Draco Meteor', 'Electro Shot'], {ability: 'Protosynthesis', nature: 'Modest', evs: {spa: 252}, teraType: 'Stellar'});
  const incin = mon('Incineroar', ['Fake Out', 'Flare Blitz'], {ability: 'Blaze'});
  const at = board([bolt, incin], [mon('Jolteon', ['Thunderbolt'], {ability: 'Volt Absorb', item: 'Focus Sash'}), mon('Dragonite', ['Extreme Speed'], {ability: 'Inner Focus', item: 'Focus Sash'})]);
  const r = at();
  assert.equal(r.hit('you', 'Thunderbolt', 'Jolteon').result, 'immune', 'Absorbe Electricidad');
  assert.equal(r.hit('you', 'Draco Meteor', 'Dragonite').result, 'survives', 'Banda Focus con toda la vida');
  assert.equal(r.attacks.find(a => a.move === 'Thunderclap').note, 'attack');
  assert.equal(r.attacks.find(a => a.move === 'Electro Shot').note, 'charge');
  assert.equal(r.hit('you', 'Fake Out', 'Dragonite').result, 'no');
  const hurt = hp => board([bolt, incin], [mon('Snorlax', ['Body Slam'], {ability: 'Immunity'}), mon('Dragonite', ['Extreme Speed'], {ability: 'Inner Focus'})], b => {
    b.p2.active[0].hp = hp;
    b.p1.active[1].activeMoveActions = 1;
  })();
  const full = hurt(999).hit('you', 'Thunderbolt', 'Snorlax');
  assert.equal(full.result, 'no');
  assert.equal(hurt(full.min).hit('you', 'Thunderbolt', 'Snorlax').result, 'ko');
  const edge = hurt(full.max).hit('you', 'Thunderbolt', 'Snorlax');
  assert.equal(edge.result, 'chance');
  assert.ok(edge.chance >= 1 && edge.chance < 16);
  assert.equal(hurt(full.max + 1).hit('you', 'Thunderbolt', 'Snorlax').result, 'no');
  assert.equal(hurt(50).hit('you', 'Fake Out', 'Snorlax').result, 'fails', 'Sorpresa ya no funciona');
  // La bonificación única de la Tera Astral se aplica igual a las 16 tiradas.
  const tera = board([bolt, incin], [mon('Snorlax', ['Body Slam'], {ability: 'Immunity'}), mon('Dragonite', ['Extreme Speed'])])({you: 0});
  const hit = tera.hit('you', 'Thunderbolt', 'Snorlax');
  assert.ok(tera.teams.you[0].used && tera.teams.you[0].mechanic === 'tera' && hit.min > full.min && hit.min < hit.max);
});

test('el daño coincide con ataques ejecutados en el simulador (Reg. G y M-C)', {skip}, () => {
  const {Game} = require('../../sim/practice.cjs');
  const {matchup} = require('../../sim/matchup.cjs');
  const files = [[REGG, 'data/pool.json'], [REGMC, 'data/pools/' + REGMC + '.json']].filter(([, f]) => fs.existsSync(path.join(root, f)));
  let checked = 0;
  for (const [format, file] of files) for (let seed = 1; seed <= 3; seed++) {
    const pool = require(path.join(root, file)).teams;
    const game = new Game({teams: [pool[seed][1], pool[seed + 11][1]], format, seed: [seed, 5, 6, 7]});
    let s = seed * 104729;
    game.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    let state = game.act([0, 1, 2, 3]);
    for (let n = 0; n < 6 && !state.ended; n++) {
      if (game.battle.requestState === 'move') {
        const Battle = game.battle.constructor, text = JSON.stringify(game.battle.toJSON());
        for (const a of matchup({battle: Battle.fromJSON(text), format}).attacks) for (const h of a.hits) {
          if (a.note || h.accuracy || !['no', 'ko', 'chance', 'immune'].includes(h.result)) continue;
          const battle = Battle.fromJSON(text), sides = {you: battle.p1, ai: battle.p2};
          const user = sides[a.side].active[a.slot], foe = sides[h.to].active[h.slot], hp = foe.hp;
          let lost = 0;
          const damage = foe.damage.bind(foe);
          foe.damage = (d, source, effect) => { const x = damage(d, source, effect); if (effect?.effectType === 'Move') lost += x; return x; };
          const move = battle.dex.getActiveMove(a.move);
          if (!move.willCrit) move.willCrit = false;
          battle.actions.useMove(move, user, {target: foe});
          if (move.multihit) continue;
          checked++;
          const [min, max] = h.result === 'immune' ? [0, 0] : [Math.min(h.min, hp), Math.min(h.max, hp)];
          assert.ok(lost >= min && lost <= max, `${format} ${a.move} de ${user.name} a ${foe.name}: ${lost} fuera de ${min}–${max}`);
        }
      }
      const next = game.act(state.options.map(l => Math.floor(game.random() * l.length)));
      if (!next.error) state = next;
    }
  }
  assert.ok(checked > 100, 'ataques comprobados: ' + checked);
});
