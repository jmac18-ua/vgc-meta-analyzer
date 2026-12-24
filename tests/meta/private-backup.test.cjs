'use strict';
// Copia cifrada (39): ida y vuelta con una base abierta, contraseña errónea, archivo alterado y repositorio público.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const {join} = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {encrypt, decrypt, privateRepo} = require('../../scripts/private-backup.cjs');

test('la copia cifrada se restaura igual y rechaza contraseñas erróneas y archivos alterados', async t => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'vgc-prueba-copia-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const root = join(dir, 'origen'), file = join(dir, 'copia.gpg'), key = 'clave de prueba con eñe';
  fs.mkdirSync(join(root, 'data'), {recursive: true}); fs.mkdirSync(join(root, 'models/m'), {recursive: true});
  const secret = 'texto-que-no-debe-verse';
  fs.writeFileSync(join(root, 'models/m/peso.pt'), secret.repeat(50));
  const db = new DatabaseSync(join(root, 'data/teaching.sqlite'));
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t(x); INSERT INTO t VALUES('" + secret + "')");       // sigue abierta
  const before = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('vgc-copia-')).length;
  const made = await encrypt(root, file, key);
  assert.equal(made.files, 2);
  assert.ok(!fs.readFileSync(file).includes(secret));
  await assert.rejects(encrypt(root, file, key), /Ya existe/);
  await assert.rejects(decrypt(file, join(dir, 'mal'), key + 'x'), /contraseña incorrecta/);
  const bytes = fs.readFileSync(file); bytes[bytes.length >> 1] ^= 1; fs.writeFileSync(join(dir, 'rota.gpg'), bytes);
  await assert.rejects(decrypt(join(dir, 'rota.gpg'), join(dir, 'mal'), key), /dañado/);
  assert.ok(!fs.existsSync(join(dir, 'mal')), 'un fallo no deja datos a medias');
  const out = join(dir, 'restaurada');
  assert.equal(await decrypt(file, out, key), 2);
  assert.equal(fs.readFileSync(join(out, 'models/m/peso.pt'), 'utf8'), secret.repeat(50));
  const copy = new DatabaseSync(join(out, 'data/teaching.sqlite'), {readOnly: true});
  assert.equal(copy.prepare('SELECT x FROM t').get().x, secret);
  copy.close(); db.close();
  await assert.rejects(decrypt(file, out, key), /ya existe/);
  assert.equal(fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('vgc-copia-')).length, before, 'no queda texto en claro');
});

test('solo se sube a un repositorio privado', () => {
  const reply = isPrivate => () => JSON.stringify({nameWithOwner: 'x/y', isPrivate});
  assert.equal(privateRepo(reply(true)), 'x/y');
  assert.throws(() => privateRepo(reply(false)), /no es privado/);
});
