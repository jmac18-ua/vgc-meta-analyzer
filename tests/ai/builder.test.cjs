// 10 · Construcción en conversación: estado entre mensajes, dos alternativas legales y explicaciones.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const hasSim = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown'));
const REGG = 'gen9vgc2024regg', MA = 'gen9championsvgc2026regma';
const regPool = fs.existsSync(path.join(root, 'data/pool.json')) && fs.existsSync(path.join(root, 'data/pools/gen9championsvgc2026regma.json'));
const skip = !hasSim ? 'falta sim/node_modules' : !regPool ? 'faltan las colecciones de equipos' : false;

const sim = () => require(path.join(root, 'sim/node_modules/pokemon-showdown'));
const names = packed => sim().Teams.unpack(packed).map(s => sim().Dex.species.get(s.species).name);
function legal(format, packed) {
  const {Teams, TeamValidator} = sim();
  return TeamValidator.get(format).validateTeam(Teams.unpack(packed));
}

test('«mantén estos dos y mejora el cruce contra lluvia» conserva el equipo y propone dos alternativas legales', {skip}, () => {
  const {build} = require('../../sim/builder.cjs');
  const start = require('../../data/pool.json').teams[0][1];
  const before = names(start);
  const r = build({format: REGG, state: {packed: start}, message: 'Mantén estos dos y mejora el cruce contra lluvia', selected: [0, 1]});
  assert.deepEqual(r.state.keep, before.slice(0, 2));
  assert.deepEqual(r.state.threats, ['rain']);
  assert.deepEqual(names(r.state.packed), before, 'el estado conserva el equipo de partida');
  assert.equal(r.alternatives.length, 2);
  assert.notEqual(r.alternatives[0].packed, r.alternatives[1].packed);
  for (const alt of r.alternatives) {
    const team = names(alt.packed);
    assert.equal(team.length, 6);
    assert.equal(legal(REGG, alt.packed), null, 'alternativa legal en Reg. G');
    for (const kept of before.slice(0, 2)) assert.ok(team.includes(kept), 'mantiene ' + kept);
    assert.equal(alt.removed.length, 2, 'cambia dos miembros no fijados');
    assert.ok(alt.added.every(n => !before.includes(n)), 'no vuelve a meter a los que salen');
    assert.ok(alt.explanations.synergy.length && alt.explanations.speed.length && alt.explanations.damage.length);
    assert.ok(alt.explanations.synergy.some(x => /lluvia/.test(x)));
    assert.ok(alt.explanations.speed.some(x => /Velocidad a nivel 50/.test(x)));
    assert.ok(alt.explanations.damage.some(x => /%/.test(x)));
  }
  assert.ok(Math.max(...r.alternatives.map(a => a.score)) > r.before, 'mejora la puntuación de cruce contra lluvia');
});

test('las restricciones se acumulan entre mensajes y se respetan rechazos y exclusiones', {skip}, () => {
  const {build} = require('../../sim/builder.cjs');
  const start = require('../../data/pool.json').teams[0][1];
  const first = build({format: REGG, state: {packed: start}, message: 'Mantén estos dos y mejora el cruce contra lluvia', selected: [0, 1]});
  const accepted = first.alternatives[0];
  const rejected = first.alternatives[1].added;
  // Aceptar la primera y rechazar los añadidos de la segunda (como hace la interfaz), luego pedir otra cosa.
  const victim = names(accepted.packed).find(n => !first.state.keep.includes(n));
  const second = build({format: REGG, state: {...first.state, packed: accepted.packed, avoid: rejected},
    message: `Sin ${victim} y contra espacio raro`});
  assert.deepEqual(second.state.keep, first.state.keep);
  assert.deepEqual(second.state.threats, ['rain', 'trick-room']);
  assert.ok(second.state.exclude.includes(victim));
  for (const alt of second.alternatives) {
    const team = names(alt.packed);
    assert.ok(!team.includes(victim), 'excluido');
    assert.ok(rejected.every(n => !team.includes(n) || names(accepted.packed).includes(n)), 'rechazados');
    for (const kept of first.state.keep) assert.ok(team.includes(kept));
    assert.equal(legal(REGG, alt.packed), null);
  }
  const reset = build({format: REGG, state: second.state, message: 'Olvida las restricciones'});
  assert.deepEqual([reset.state.threats, reset.state.exclude, reset.state.style], [[], [], '']);
});

test('Champions M-A: estilo, fijados por nombre, megas y sin teracristal', {skip}, () => {
  const {build} = require('../../sim/builder.cjs');
  const r = build({format: MA, state: {}, message: 'Quiero un equipo de sol, mantén Charizard'});
  assert.equal(r.state.style, 'sun');
  assert.deepEqual(r.state.keep, ['Charizard']);
  const {Teams, Dex} = sim();
  for (const alt of r.alternatives) {
    assert.equal(legal(MA, alt.packed), null, 'legal en M-A');
    const sets = Teams.unpack(alt.packed);
    assert.ok(names(alt.packed).includes('Charizard'));
    assert.ok(sets.every(s => !s.teraType), 'sin Tera');
    assert.ok(sets.filter(s => Dex.forFormat(MA).species.get(s.species).baseStats.spe).length === 6);
    assert.ok(sets.some(s => ['drought', 'chlorophyll', 'solarpower', 'protosynthesis'].includes(Dex.toID(s.ability))), 'encaja con el sol');
  }
});

test('errores comprensibles', {skip}, () => {
  const {build, UserError} = require('../../sim/builder.cjs');
  assert.throws(() => build({format: 'gen9championsvgc2026regmd', state: {}, message: 'hola'}), /no está habilitada/);   // M-D: sin estadísticas aún
  assert.throws(() => build({format: 'gen9ou', state: {}, message: 'hola'}), UserError);
  assert.throws(() => build({format: REGG, state: {packed: 'basura'}, message: 'mejora'}), UserError);
  const start = require('../../data/pool.json').teams[0][1];
  assert.throws(() => build({format: REGG, state: {packed: start, keep: names(start)}, message: 'mejora'}), /fijados/);
  // Estado manipulado: se descarta lo desconocido.
  const r = build({format: REGG, state: {threats: ['<script>'], style: 'x', keep: 'y'}, message: 'contra sol'});
  assert.deepEqual(r.state.threats, ['sun']);
});

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('ruta POST /api/build', {skip: skip || (fs.existsSync(path.join(root, 'node_modules/express')) ? false : 'falta express')}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-build-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  const post = async body => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/build`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return {status: r.status, body: await r.json()};
  };
  const ok = await post({format: REGG, state: {}, message: 'Equipo de espacio raro'});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.alternatives.length, 2);
  assert.equal(ok.body.state.style, 'trick-room');
  assert.equal((await post({format: REGG, state: {}, message: 'x'.repeat(501)})).status, 400);
  assert.equal((await post({format: 'gen9ou', state: {}, message: 'hola'})).status, 400);
});
