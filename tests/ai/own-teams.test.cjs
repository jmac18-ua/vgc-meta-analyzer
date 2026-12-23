// 09b · API de equipos propios: guardar versiones fuera del historial y practicar con la versión validada.
// Transpila src/assistant.ts y src/ai/teams.ts en memoria: no escribe en dist/ ni requiere la compilación compartida.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const poolFile = process.env.VGC_POOL || path.join(root, 'data/pool.json');
const ready = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown')) && fs.existsSync(poolFile)
  && fs.existsSync(path.join(root, 'node_modules/express'));
const skip = ready ? false : 'faltan sim/node_modules, express o data/pool.json';
const REGG = 'gen9vgc2024regg';

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
    }).outputText;
    module._compile(output, filename);
  };
  try { return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('equipos propios: guardar versiones, validar y practicar con la versión guardada', {skip}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-own-'));
  const file = path.join(dir, 'own-teams.json');
  process.env.VGC_OWN_TEAMS = file;
  process.chdir(root); // sim/teams.cjs y sim/practice.cjs se resuelven desde la raíz
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const {TeamStore} = loadTs(path.join(root, 'src/ai/teams.ts'));
  assert.throws(() => new TeamStore(path.join(dir, 'vgc.db')), /historial/);

  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (url, body) => {
    const response = await fetch(base + url, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
    return {status: response.status, body: await response.json()};
  };
  t.after(async () => {
    await call('/practice', {stop: true, session: 'fin'}).catch(() => {});
    server.close();
    fs.rmSync(dir, {recursive: true, force: true});
  });

  const formats = await call('/own-teams/formats');
  assert.ok(formats.body.some(f => f.id === REGG && f.practice));
  assert.equal((await call('/own-teams')).body.length, 0);

  // Contratos existentes intactos.
  const pool = (await call('/teams-local')).body;
  assert.ok(Array.isArray(pool) && pool.length >= 2 && pool[0].length === 2);

  // Importar el texto exportado de un equipo de la colección, editarlo y guardarlo.
  const parsed = await call('/own-teams/parse', {format: REGG, packed: pool[0][1]});
  assert.equal(parsed.status, 200);
  assert.equal(parsed.body.valid, true);
  const imported = await call('/own-teams/parse', {format: REGG, text: parsed.body.text});
  assert.equal(imported.body.packed, parsed.body.packed);
  assert.equal((await call('/own-teams/parse', {format: 'gen9ou', text: 'x'})).status, 400);

  const draft = imported.body.team.map(set => ({...set}));
  draft[1] = {...draft[0]}; // forma repetida: se guarda como borrador con errores
  const first = await call('/own-teams', {name: 'Mi equipo', format: REGG, team: draft});
  assert.equal(first.status, 200);
  assert.equal(first.body.valid, false);
  assert.ok(first.body.issues.some(x => x.member === 1 && x.field === 'species'));
  const {id} = first.body.saved;
  assert.equal(first.body.saved.version.version, 1);
  const rejected = await call('/practice', {own: {id}});
  assert.equal(rejected.status, 400);

  const second = await call('/own-teams', {id, name: 'Mi equipo', format: REGG, text: imported.body.text});
  assert.equal(second.body.valid, true);
  assert.equal(second.body.saved.version.version, 2);
  const list = (await call('/own-teams')).body;
  assert.deepEqual(list.map(x => [x.name, x.versions, x.latest.valid]), [['Mi equipo', 2, true]]);
  const stored = (await call('/own-teams/' + id)).body;
  assert.equal(stored.versions[1].packed, imported.body.packed);
  assert.equal((await call('/own-teams/no-existe')).status, 404);
  assert.equal((await call('/own-teams', {id: 'no-existe', format: REGG, text: imported.body.text})).status, 400);

  // Persistencia en el archivo propio, recuperable con otro almacén.
  assert.equal(new TeamStore(file).version(id).packed, imported.body.packed);
  assert.equal((await call('/practice', {own: {id, version: 9}})).status, 404);

  if (os.freemem() < 768 * 1048576) {
    t.diagnostic('Práctica omitida: menos de 768 MiB libres (el servidor la rechazaría).');
    return;
  }
  const game = await call('/practice', {own: {id, version: 2}});
  assert.equal(game.status, 200, JSON.stringify(game.body));
  assert.equal(game.body.preview, true);
  assert.equal(game.body.mine.length, 6);
  game.body.mine.forEach((label, i) => assert.ok(imported.body.team[i].species.startsWith(label.split(' · ')[0]), label));
  assert.equal((await call('/practice', {index: 0})).status, 409, 'una sola práctica activa');
  const turn = await call('/practice', {session: game.body.session, selection: [0, 1, 2, 3]});
  assert.equal(turn.body.turn, 1);
  assert.equal((await call('/practice', {session: game.body.session, stop: true})).body.ended, true);

  // El inicio por índice sigue funcionando.
  if (os.freemem() < 768 * 1048576) {
    t.diagnostic('Práctica por índice omitida: menos de 768 MiB libres.');
    return;
  }
  const byIndex = await call('/practice', {index: 1});
  assert.equal(byIndex.status, 200, JSON.stringify(byIndex.body));
  assert.equal(byIndex.body.preview, true);
  assert.equal((await call('/practice', {session: byIndex.body.session, stop: true})).body.ended, true);
});
