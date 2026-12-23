'use strict';
// Rival neuronal en la práctica (11c): vista del rival, recurso a la IA por reglas y partida real verificada.
const test = require('node:test');
const assert = require('node:assert/strict');
const {freemem} = require('node:os');

const REGG = 'gen9vgc2024regg';
const MC = 'gen9championsvgc2026regmc';
const pool = require('../../data/pool.json').teams;

function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

/** Agente de prueba: registra lo que ve y responde con `reply(lines)`. */
function fake(reply) {
  return class {
    constructor() { this.seen = []; this.calls = 0; this.info = {runtime: 'prueba', model: {source: {run: 'falso', version: 1}}}; }
    async start() { return this.info; }
    async decide(lines) { this.calls++; this.seen.push(...lines); return {choice: reply(lines)}; }
    stats() { return {decisions: this.calls}; }
    close() { this.closed = true; }
  };
}

async function game(Agent, seed = 1, max = 40, format = REGG, teams = pool) {
  const {playAsync} = require('../../sim/practice.cjs');
  const rnd = lcg(seed);
  let s = await playAsync({teams: [teams[2][1], teams[9][1]], format, rival: 'neural'}, Agent);
  s = await playAsync({selection: [0, 1, 2, 3], step: 0});
  for (let n = 0; n < max && !s.ended; n++) {
    let next;
    for (let k = 0; k < 8 && (!next || next.error); k++) {     // reintenta combinaciones que el simulador rechaza
      next = await playAsync({selection: s.options.map(list => Math.floor(rnd() * list.length)), step: s.step});
    }
    s = next;
  }
  return s;
}

test('el agente recibe solo la vista del rival y la partida queda registrada', async () => {
  const Agent = fake(() => 'default');
  const s = await game(Agent);
  assert.equal(s.rival.agent, 'neural');
  assert.ok(s.rival.played > 0 && s.rival.played === s.rival.decisions);
  const {Game} = require('../../sim/practice.cjs');
  assert.equal(s.record.rival.agent, 'neural');
  // La partida se reproduce sin el agente: el registro guarda los comandos aplicados.
  const again = Game.replay([pool[2][1], pool[9][1]], s.record);
  assert.equal(again.battle.turn, s.turn);
});

test('vista del rival: su canal y sus peticiones, nunca las del jugador', async () => {
  const {Game} = require('../../sim/practice.cjs');
  const g = new Game({teams: [pool[2][1], pool[9][1]], format: REGG, rivalView: true});
  const view = g.p2view.join('\n');
  assert.match(view, /\|poke\|p1\|/);
  const requests = g.p2view.filter(l => l.startsWith('|request|')).map(l => JSON.parse(l.slice(9)));
  assert.ok(requests.length >= 1 && requests.every(r => r.side.id === 'p2'));
  assert.doesNotMatch(view, /"id":"p1"/);
  g.apply('p1', 'team 1234');
  g.apply('p2', 'team 1234');
  g.p2view.length = 0;
  g.apply('p1', 'move 1 1, move 1 1');
  // Lo que eligió el jugador no aparece en la vista del rival hasta que se resuelve el turno.
  assert.ok(!g.p2view.some(l => l.includes('|move|p1a')));
});

test('si el agente falla o Showdown rechaza su jugada, decide la IA por reglas y se cuenta', async () => {
  let calls = 0;
  const Broken = fake(() => { calls++; if (calls % 2) throw Error('sin respuesta'); return 'move 9'; });
  const s = await game(Broken, 3, 6);
  assert.ok(s.rival.errors > 0, 'errores del agente');
  assert.ok(s.rival.rejected > 0, 'jugadas rechazadas');
  assert.equal(s.rival.fallback, s.rival.errors + s.rival.rejected);
  assert.match(s.rival.lastError, /sin respuesta/);
});

// Partida real contra el modelo exportado. Es opcional (VGC_TEST_NEURAL=1) porque arranca Python y, en Windows sin
// onnxruntime nativo, WSL (hasta ~2,3 GB mientras dura). Además exige intérprete, modelo compatible y memoria.
const {check} = require('../../sim/neural.cjs');
const lowMemory = freemem() < 1100 * 1048576;
const wanted = process.env.VGC_TEST_NEURAL === '1';
let report = null;
if (wanted && !lowMemory) report = check(REGG);
const skip = !wanted ? 'opcional: VGC_TEST_NEURAL=1' : lowMemory ? 'menos de 1,1 GiB libres' :
  !report?.ok ? 'modelo o intérprete no disponibles: ' + JSON.stringify((report?.checks || []).filter(c => !c.ok)) : false;

const mcEnabled = process.env.VGC_TEST_MC_NEURAL === '1';
test('M-C verifica sus grafos y completa la práctica con su propio vocabulario',
  {skip: !mcEnabled, timeout: 180000}, async () => {
    const mc = check(MC);
    assert.ok(mc.ok, JSON.stringify(mc.checks));
    assert.equal(mc.model.format, MC);
    const s = await game(undefined, 7, 60, MC, require('../../data/pools/' + MC + '.json').teams);
    assert.ok(s.ended);
    assert.equal(s.rival.agent, 'neural');
    assert.equal(s.rival.errors, 0, s.rival.lastError);
    assert.equal(s.rival.rejected, 0);
    assert.ok(s.rival.decisions >= 3 && s.rival.model_p95_ms < 100);
    console.log('rival M-C', JSON.stringify(s.rival));
  });

test('compatibilidad comprobada antes de cargar el modelo', {skip}, () => {
  assert.equal(report.model.format, REGG);
  for (const name of ['manifiesto', 'reglamento', 'vocabulario', 'salidas de referencia']) {
    assert.ok(report.checks.find(c => c.name === name)?.ok, name);
  }
});

test('partida completa contra la red: jugadas legales, latencia y memoria medidas', {skip, timeout: 180000}, async () => {
  const s = await game(undefined, 7, 60);
  assert.ok(s.ended, 'la partida termina');
  assert.equal(s.rival.agent, 'neural');
  assert.match(s.rival.label, /Red neuronal · run2 v252/);
  assert.equal(s.rival.errors, 0, s.rival.lastError);
  assert.equal(s.rival.rejected, 0);
  assert.ok(s.rival.decisions >= 3);
  assert.ok(s.rival.model_p95_ms < 100, 'latencia del modelo ' + s.rival.model_p95_ms);
  assert.ok(s.rival.rss_mb > 0 && s.rival.rss_mb < 400, 'memoria ' + s.rival.rss_mb);
  console.log('rival neuronal:', JSON.stringify(s.rival));
});

function loadTs(file) {
  const path = require('node:path'), fs = require('node:fs');
  const root = path.resolve(__dirname, '../..');
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { delete require.cache[file]; return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('API: elegir rival, ver el agente activo y guardar la práctica con él', {skip, timeout: 240000}, async t => {
  const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
  const root = path.resolve(__dirname, '../..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-neural-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  process.env.VGC_REVIEWS = path.join(dir, 'reviews.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const call = async (url, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
    return {status: r.status, body: await r.json().catch(() => ({}))};
  };
  t.after(() => { server.close(); fs.rmSync(dir, {recursive: true, force: true}); delete process.env.VGC_REVIEWS; });
  const ma = (await call('/practice/agents?format=gen9championsvgc2026regma')).body;
  assert.equal(ma.find(a => a.id === 'neural').available, false, 'sin modelo para M-A');
  assert.equal((await call('/practice', {index: 0, format: 'gen9championsvgc2026regma', rival: 'neural'})).status, 400);
  assert.equal((await call('/practice', {index: 0, rival: 'otro'})).status, 400);
  if (mcEnabled) {
    const options = (await call('/practice/agents?format=' + MC)).body;
    assert.ok(options.find(a => a.id === 'heuristic').default);
    assert.ok(options.find(a => a.id === 'neural').available);
    const mc = (await call('/practice', {index: 0, format: MC, rival: 'neural'})).body;
    assert.equal(mc.rival?.agent, 'neural', mc.failure);
    await call('/practice', {session: mc.session, stop: true});
  }
  const agents = (await call('/practice/agents?format=' + REGG)).body;
  const neural = agents.find(a => a.id === 'neural');
  assert.ok(neural.available, neural.reason);
  assert.ok(agents.find(a => a.id === 'heuristic').default, 'la IA por reglas sigue siendo la predeterminada');
  let s = (await call('/practice', {index: 4, rival: 'neural'})).body;
  if (/MiB libres/.test(s.failure || '')) return t.skip(s.failure);     // la guarda de memoria actuó (WSL en frío)
  assert.equal(s.rival?.agent, 'neural', JSON.stringify(s).slice(0, 400));
  assert.ok(!('record' in s));
  s = (await call('/practice', {session: s.session, selection: [0, 1, 2, 3], step: 0})).body;
  for (let n = 0; n < 60 && !s.ended; n++) {
    const next = (await call('/practice', {session: s.session, selection: s.options.map(() => 0), step: s.step})).body;
    if (!next.error) s = next;
    else s = (await call('/practice', {session: s.session, selection: s.options.map((l, i) => i ? l.length - 1 : 0), step: s.step})).body;
  }
  if (!s.ended) s = (await call('/practice', {session: s.session, stop: true})).body;
  assert.ok(s.review);
  const list = (await call('/reviews')).body;
  assert.equal(list[0].summary.rival, 'neural');
});
