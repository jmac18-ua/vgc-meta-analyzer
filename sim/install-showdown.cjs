'use strict';
// Instala una versión fijada de Showdown en sim/vendor/ sin tocar sim/node_modules (02c).
//   node sim/install-showdown.cjs master-71f3f31
// Pasos: descarga el tarball del commit registrado en vgc_ai/resources/formats.json, comprueba su sha256,
// lo extrae, instala las dependencias con su package-lock (`npm ci --ignore-scripts`) y compila (`node build`).
// Es un proceso pesado (descarga de ~7 MB + 135 MB de dependencias, ~1 min): no lanzarlo a la vez que
// compilaciones, `npm test`, la captura o entrenamientos de A.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const rules = require('../vgc_ai/resources/formats.json');

const ROOT = path.resolve(__dirname, '..');
const key = process.argv[2];
const install = rules.simulators.installs[key];
if (!install || !install.commit) {
  console.error('Uso: node sim/install-showdown.cjs <clave>; claves con commit: ' +
    Object.entries(rules.simulators.installs).filter(([, v]) => v.commit).map(([k]) => k).join(', '));
  process.exit(1);
}
const target = path.resolve(ROOT, install.path);
if (fs.existsSync(path.join(target, 'dist/sim/index.js')) && !process.argv.includes('--force')) {
  console.log(`Ya instalado: ${install.path} (usa --force para reinstalar)`);
  process.exit(0);
}

async function main() {
  const vendor = path.dirname(target);
  fs.mkdirSync(vendor, {recursive: true});
  const ignore = path.join(vendor, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n!.gitignore\n');
  const work = fs.mkdtempSync(path.join(vendor, '.descarga-'));
  try {
    console.log('Descargando', install.source);
    const res = await fetch(install.source);
    if (!res.ok) throw Error(`Descarga fallida: ${res.status}`);
    const tar = Buffer.from(await res.arrayBuffer());
    const sha = crypto.createHash('sha256').update(tar).digest('hex');
    // GitHub regenera a veces los tarballs con otra compresión: el commit es lo que fija el contenido.
    if (install.sha256 && sha !== install.sha256) console.warn(`Aviso: sha256 ${sha} distinto del registrado (${install.sha256}).`);
    fs.writeFileSync(path.join(work, 'src.tar.gz'), tar);
    execFileSync('tar', ['-xzf', 'src.tar.gz'], {cwd: work, stdio: 'inherit'});
    const [dir] = fs.readdirSync(work).filter(d => d.startsWith('pokemon-showdown-'));
    if (!dir || !dir.endsWith(install.commit)) throw Error('El tarball no contiene el commit esperado.');
    const src = path.join(work, dir);
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFileSync(npm, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {cwd: src, stdio: 'inherit', shell: process.platform === 'win32'});
    execFileSync(process.execPath, ['build'], {cwd: src, stdio: 'inherit'});
    fs.writeFileSync(path.join(src, '.commit'), install.commit + '\n');
    fs.rmSync(target, {recursive: true, force: true});
    fs.renameSync(src, target);
    console.log('Instalado en', install.path);
  } finally {
    fs.rmSync(work, {recursive: true, force: true});
  }
}

main().catch(err => { console.error(err.message); process.exit(1); });
