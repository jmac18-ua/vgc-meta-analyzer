// 20 · Biblioteca de equipos propios: listar, versionar, duplicar y recuperar tras reiniciar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const skip = fs.existsSync(path.join(root, 'node_modules/express')) ? false : 'falta node_modules/express';

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { return require(file); } finally { require.extensions['.ts'] = previous; }
}
const parsed = (packed, valid = true) => ({format: 'gen9vgc2024regg', team: [], text: '', packed, issues: valid ? [] : [{member: 0, field: 'species', message: 'x'}], valid, practice: true});

test('versiones, duplicado y recuperación desde el archivo propio', {skip}, () => {
  const {TeamStore, TeamInputError} = loadTs(path.join(root, 'src/ai/teams.ts'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-lib-'));
  try {
    const file = path.join(dir, 'sub', 'own-teams.json');
    const store = new TeamStore(file);
    assert.deepEqual(store.list(), []);
    const a = store.save(parsed('A1', false), 'Lluvia');
    store.save(parsed('A2'), 'Lluvia', a.id);
    store.save(parsed('A3'), 'Lluvia v3', a.id);

    // Recuperar al reiniciar: otro almacén sobre el mismo archivo.
    const again = new TeamStore(file);
    const [summary] = again.list();
    assert.equal(summary.name, 'Lluvia v3');
    assert.equal(summary.versions, 3);
    assert.deepEqual(summary.latest.version, 3);
    assert.deepEqual(again.get(a.id).versions.map(v => [v.version, v.packed, v.valid]), [[1, 'A1', false], [2, 'A2', true], [3, 'A3', true]]);

    const last = again.duplicate(a.id);
    assert.equal(last.name, 'Copia de Lluvia v3');
    assert.equal(last.version.version, 1);
    assert.equal(again.version(last.id).packed, 'A3');
    const old = again.duplicate(a.id, 1);
    assert.equal(again.version(old.id).packed, 'A1');
    assert.equal(again.version(old.id).valid, false, 'el duplicado conserva el estado de validación');
    assert.equal(again.list().length, 3);
    assert.equal(again.get(a.id).versions.length, 3, 'el original no cambia');
    assert.throws(() => again.duplicate(a.id, 9), TeamInputError);
    assert.throws(() => again.duplicate('no-existe'), TeamInputError);
    assert.throws(() => again.save(parsed('X'), 'x', 'no-existe'), TeamInputError);

    // Las versiones antiguas se recortan sin reutilizar números.
    for (let i = 0; i < 52; i++) again.save(parsed('B' + i), 'Muchas', old.id);
    const versions = again.get(old.id).versions;
    assert.equal(versions.length, 50);
    assert.equal(versions[versions.length - 1].version, 53);
    assert.ok(!fs.readdirSync(path.dirname(file)).some(name => name.endsWith('.tmp')), 'sin temporales');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('ruta de duplicado de la biblioteca', {skip}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-lib-api-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const {TeamStore} = loadTs(path.join(root, 'src/ai/teams.ts'));
  const seed = new TeamStore().save(parsed('S1'), 'Semilla');
  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  const base = `http://127.0.0.1:${server.address().port}/api/own-teams`;
  const post = async (url, body) => {
    const r = await fetch(base + url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return {status: r.status, body: await r.json()};
  };
  const copy = await post('/' + seed.id + '/duplicate', {});
  assert.equal(copy.status, 200);
  assert.equal(copy.body.name, 'Copia de Semilla');
  assert.equal((await post('/' + seed.id + '/duplicate', {version: 1})).status, 200);
  assert.equal((await post('/' + seed.id + '/duplicate', {version: 'x'})).status, 400);
  assert.equal((await post('/' + seed.id + '/duplicate', {version: 7})).status, 400);
  assert.equal((await post('/no-existe/duplicate', {})).status, 400);
  const list = await (await fetch(base)).json();
  assert.deepEqual(list.map(x => x.name).sort(), ['Copia de Semilla', 'Copia de Semilla', 'Semilla']);
});
