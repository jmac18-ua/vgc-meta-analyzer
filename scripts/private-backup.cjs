'use strict';
// Copia cifrada de los datos que Git no guarda (39). La contraseña se escribe en el terminal: no se guarda, no se
// registra y no viaja en argumentos ni en variables de entorno. El archivo es OpenPGP estándar y se abre también con
// `gpg --decrypt`, sin este programa.
const fs = require('node:fs');
const os = require('node:os');
const {join, dirname, resolve, relative, basename, sep} = require('node:path');
const {createHash} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {DatabaseSync, backup} = require('node:sqlite');

const REPO = process.env.VGC_BACKUP_REPO || 'vgc-datos';
const MIN_PASSWORD = 14;
// Lo que no se puede rehacer o costaría mucho. Smogon, data/replays, data/sim y vgc.db se descargan o se generan.
const SOURCES = ['data/teaching.sqlite', 'data/own-teams.json', 'data/practice-reviews.json', 'data/showdown.sqlite',
  'data/pool.json', 'data/pools', 'data/exports', 'models', 'runs', 'checkpoints'];

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, {encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true, ...options});
  if (r.error) throw Error(`No se pudo ejecutar ${basename(cmd)}: ${r.error.message}`);
  if (r.status !== 0) throw Error(`${basename(cmd)}: ${(r.stderr || '').trim().split('\n').slice(-3).join(' ')}`);
  return r.stdout;
}

let gpgPath;
function gpg() {
  if (gpgPath) return gpgPath;
  const options = ['gpg', join(process.env.ProgramFiles || '', 'Git/usr/bin/gpg.exe')];
  gpgPath = options.find(p => spawnSync(p, ['--version'], {windowsHide: true}).status === 0);
  if (!gpgPath) throw Error('Falta gpg. En Windows viene con Git.');
  return gpgPath;
}

/** gpg con su carpeta propia dentro de `cwd` (no toca el llavero del usuario) y la contraseña por la entrada estándar. */
function crypt(cwd, password, args) {
  fs.mkdirSync(join(cwd, 'gnupg'), {recursive: true, mode: 0o700});
  try {
    run(gpg(), ['--homedir', './gnupg', '--batch', '--yes', '--quiet', '--no-symkey-cache', '--pinentry-mode', 'loopback',
      '--passphrase-fd', '0', ...args], {cwd, input: password + '\n'});
  } finally {
    const conf = join(dirname(gpgPath), 'gpgconf' + (gpgPath.endsWith('.exe') ? '.exe' : ''));
    spawnSync(gpgPath === 'gpg' ? 'gpgconf' : conf, ['--homedir', './gnupg', '--kill', 'all'], {cwd, windowsHide: true});
    fs.rmSync(join(cwd, 'gnupg'), {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}

function sha256(file) {
  const hash = createHash('sha256'), fd = fs.openSync(file, 'r'), chunk = Buffer.allocUnsafe(1 << 20);
  try { for (let n; (n = fs.readSync(fd, chunk)) > 0;) hash.update(chunk.subarray(0, n)); } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function* walk(path) {
  if (!fs.statSync(path).isDirectory()) { yield path; return; }
  for (const name of fs.readdirSync(path).sort()) yield* walk(join(path, name));
}

const isDatabase = file => /\.(sqlite|db)$/.test(file);
function checkDatabase(file) {
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('Base de datos dañada: ' + basename(file));
  } finally { db.close(); }
}

/** Reúne una instantánea en `target`: las bases con la API de copia de SQLite, aunque la aplicación esté abierta. */
async function collect(root, target, sources = SOURCES) {
  const files = {};
  for (const source of sources) {
    if (!fs.existsSync(join(root, source))) continue;
    for (const file of walk(join(root, source))) {
      if (/\.(sqlite|db)-(wal|shm|journal)$/.test(file)) continue;
      const name = relative(root, file).split(sep).join('/'), copy = join(target, name);
      fs.mkdirSync(dirname(copy), {recursive: true});
      if (isDatabase(file)) {
        const db = new DatabaseSync(file, {readOnly: true});
        try { await backup(db, copy); } finally { db.close(); }
        const snapshot = new DatabaseSync(copy);          // sin WAL: un único archivo que se puede abrir en solo lectura
        try { snapshot.exec('PRAGMA journal_mode=DELETE'); } finally { snapshot.close(); }
        checkDatabase(copy);
      } else fs.copyFileSync(file, copy);
      files[name] = {bytes: fs.statSync(copy).size, sha256: sha256(copy)};
    }
  }
  if (!Object.keys(files).length) throw Error('No hay datos que copiar.');
  fs.writeFileSync(join(target, 'manifiesto.json'), JSON.stringify({version: 1, date: new Date().toISOString(), files}, null, 1));
  return files;
}

/** Comprueba que `dir` contiene exactamente lo que dice su manifiesto y que las bases se abren. */
function verify(dir) {
  const {version, files} = JSON.parse(fs.readFileSync(join(dir, 'manifiesto.json'), 'utf8'));
  if (version !== 1) throw Error('Versión de copia desconocida.');
  const found = [...walk(dir)].map(f => relative(dir, f).split(sep).join('/')).filter(n => n !== 'manifiesto.json');
  const extra = found.find(n => !Object.hasOwn(files, n));
  if (extra) throw Error('Archivo no incluido en el manifiesto: ' + extra);
  for (const [name, want] of Object.entries(files)) {
    if (!found.includes(name) || sha256(join(dir, name)) !== want.sha256) throw Error('Archivo ausente o distinto: ' + name);
    if (isDatabase(name)) checkDatabase(join(dir, name));
  }
  return found.length;
}

async function scratch(work) {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'vgc-copia-'));
  try { return await work(dir); } finally { fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); }
}

/** Crea `file` (.tar.gz.gpg) con una instantánea de `root`. El texto en claro solo existe en una carpeta temporal. */
async function encrypt(root, file, password, sources) {
  if (fs.existsSync(file)) throw Error('Ya existe: ' + file);
  return scratch(async dir => {
    fs.mkdirSync(join(dir, 'datos'));
    const files = await collect(root, join(dir, 'datos'), sources);
    run('tar', ['-czf', 'copia.tar.gz', '-C', 'datos', '.'], {cwd: dir});
    crypt(dir, password, ['--symmetric', '--cipher-algo', 'AES256', '--s2k-mode', '3', '--s2k-digest-algo', 'SHA512',
      '--s2k-count', '65011712', '--compress-algo', 'none', '--output', 'copia.gpg', 'copia.tar.gz']);
    fs.mkdirSync(dirname(file), {recursive: true});
    fs.copyFileSync(join(dir, 'copia.gpg'), file, fs.constants.COPYFILE_EXCL);
    return {files: Object.keys(files).length, bytes: fs.statSync(file).size, sha256: sha256(file)};
  });
}

/** Descifra y verifica en una carpeta temporal. Solo si todo es correcto la deja en `target`, que no debe existir. */
async function decrypt(file, target, password) {
  if (target && fs.existsSync(target)) throw Error('El destino ya existe: ' + target);
  return scratch(dir => {
    fs.copyFileSync(file, join(dir, 'copia.gpg'));
    try { crypt(dir, password, ['--output', 'copia.tar.gz', '--decrypt', 'copia.gpg']); }
    catch { throw Error('No se pudo descifrar: contraseña incorrecta o archivo dañado.'); }
    fs.mkdirSync(join(dir, 'datos'));
    run('tar', ['-xzf', 'copia.tar.gz', '-C', 'datos'], {cwd: dir});
    const files = verify(join(dir, 'datos'));
    if (target) {
      fs.mkdirSync(dirname(resolve(target)), {recursive: true});
      fs.cpSync(join(dir, 'datos'), target, {recursive: true, errorOnExist: true, force: false});
      verify(target);
    }
    return files;
  });
}

/** Nombre completo del repositorio, solo si es privado. */
function privateRepo(gh = args => run('gh', args)) {
  const repo = JSON.parse(gh(['repo', 'view', REPO, '--json', 'nameWithOwner,isPrivate']));
  if (repo.isPrivate !== true) throw Error(`${repo.nameWithOwner} no es privado. No se sube nada.`);
  return repo.nameWithOwner;
}

function askHidden(question) {
  const {stdin, stdout} = process;
  if (!stdin.isTTY) throw Error('La contraseña se escribe en un terminal interactivo.');
  return new Promise((done, fail) => {
    let text = '';
    stdout.write(question);
    stdin.setRawMode(true); stdin.setEncoding('utf8'); stdin.resume();
    const end = () => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', read); stdout.write('\n'); };
    function read(chunk) {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') { end(); return done(text); }
        if (c === '\x03') { end(); return fail(Error('Cancelado.')); }
        if (c === '\x7f' || c === '\b') text = [...text].slice(0, -1).join('');
        else if (c >= ' ') text += c;
      }
    }
    stdin.on('data', read);
  });
}

async function newPassword() {
  console.log(`\nElige una contraseña de al menos ${MIN_PASSWORD} caracteres y guárdala en tu gestor de contraseñas.\n` +
    'Sin ella nadie puede abrir la copia. No se verá al escribirla.\n');
  for (;;) {
    const one = await askHidden('Contraseña: ');
    if ([...one].length < MIN_PASSWORD) { console.log(`Es corta: necesita ${MIN_PASSWORD} caracteres.`); continue; }
    if (await askHidden('Repítela: ') === one) return one;
    console.log('No coinciden. Empieza de nuevo.');
  }
}

async function main([action, ...args]) {
  const root = resolve(__dirname, '..'), MB = n => (n / 1e6).toFixed(0) + ' MB';
  if (action === 'create' && !args.length) {
    const repo = privateRepo();
    gpg();
    const tag = 'copia-' + new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    const file = join(root, 'data/backups/cifradas', tag + '.tar.gz.gpg');
    const password = await newPassword();
    console.log('Copiando y cifrando…');
    const made = await encrypt(root, file, password);
    console.log(`${made.files} archivos, ${MB(made.bytes)} cifrados. Subiendo a ${repo}…`);
    run('gh', ['release', 'create', tag, file, '-R', repo, '--title', tag, '--notes', `Copia cifrada (OpenPGP, AES-256).\n\nSHA-256: ${made.sha256}`]);
    console.log('Descargándola para comprobar que se puede restaurar…');
    await scratch(async dir => {
      run('gh', ['release', 'download', tag, '-R', repo, '-D', dir]);
      const got = join(dir, basename(file));
      if (sha256(got) !== made.sha256) throw Error('La copia descargada no coincide con la subida.');
      await decrypt(got, null, password);
    });
    console.log(`COPIA CORRECTA: ${tag}. También queda cifrada en ${relative(root, file)}`);
  } else if (action === 'list' && !args.length) {
    console.log(run('gh', ['release', 'list', '-R', privateRepo()]).trim() || 'No hay copias.');
  } else if (action === 'restore' && args.length === 2) {
    const [source, target] = args;
    const password = await askHidden('Contraseña de la copia: ');
    const files = await scratch(dir => {
      if (fs.existsSync(source)) return decrypt(source, target, password);
      run('gh', ['release', 'download', source, '-R', privateRepo(), '-D', dir, '-p', '*.gpg']);
      return decrypt(join(dir, fs.readdirSync(dir)[0]), target, password);
    });
    console.log(`Restaurados y comprobados ${files} archivos en ${target}`);
  } else throw Error('Uso: create | list | restore COPIA_O_ARCHIVO CARPETA_NUEVA');
}

module.exports = {encrypt, decrypt, privateRepo};
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error('ERROR: ' + e.message); process.exitCode = 1; });
