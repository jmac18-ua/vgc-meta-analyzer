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
