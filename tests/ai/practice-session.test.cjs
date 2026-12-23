// 11b · Práctica: acciones inválidas, información visible, recuperación, revancha, pérdida de conexión y caducidad.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const hasSim = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown'));
const hasPool = fs.existsSync(path.join(root, 'data/pool.json'));
const skip = !hasSim ? 'falta sim/node_modules' : !hasPool ? 'falta data/pool.json' : false;
const REGG = 'gen9vgc2024regg';
const enoughMemory = () => os.freemem() >= 900 * 1048576;

const pool = () => require('../../data/pool.json').teams;
const sim = () => require(path.join(root, 'sim/node_modules/pokemon-showdown'));

test('acciones inválidas: no cambian la partida y después se puede jugar', {skip}, () => {
  const {play} = require('../../sim/practice.cjs');
  const [mine, rival] = [pool()[0][1], pool()[1][1]];
  let s = play({teams: [mine, rival], format: REGG});
  assert.equal(s.preview, true);
  for (const selection of [[0, 1, 2], [0, 0, 1, 2], [0, 1, 2, 6], [0, 1, 2, -1], ['a', 1, 2, 3], 'team 1234', null]) {
    const r = play({selection, step: 0});
    assert.ok(r.error, 'rechaza ' + JSON.stringify(selection));
    assert.equal(r.preview, true);
    assert.equal(r.step, 0);
  }
  s = play({selection: [0, 1, 2, 3], step: 0});
  assert.equal(s.preview, false);
  assert.equal(s.step, 1);
  for (const selection of [[0], [0, 1, 2], [99, 0], [0, 99], [-1, 0], [0.5, 0]]) {
    const r = play({selection, step: 1});
    assert.ok(r.error, 'rechaza ' + JSON.stringify(selection));
    assert.equal(r.step, 1);
    assert.equal(r.turn, s.turn);
  }
  // Combinación que el simulador rechaza: los dos activos cambian al mismo Pokémon.
  const both = s.options.map(list => list.findIndex(l => /^Cambiar a /.test(l) && l === s.options[0].find(x => /^Cambiar a /.test(x))));
  if (both.every(i => i >= 0)) {
    const r = play({selection: both, step: 1});
    assert.match(r.error, /Combinación inválida/);
    assert.equal(r.step, 1);
  }
  const ok = play({selection: [0, 0], step: 1});
  assert.equal(ok.error, '');
  assert.equal(ok.step, 2);
  // Reenvío de la misma acción tras perder la respuesta: no se aplica dos veces.
  const again = play({selection: [0, 0], step: 1});
  assert.equal(again.stale, true);
  assert.equal(again.step, 2);
  assert.deepEqual(again.log, ok.log);
  assert.deepEqual(play({peek: true}).log, ok.log, 'consultar no avanza');
});

test('el cliente solo recibe información visible para el jugador', {skip}, () => {
  const {play, foeView} = require('../../sim/practice.cjs');
  const {Teams, Dex} = sim();
  const [mine, rival] = [pool()[0][1], pool()[2][1]];
  const hidden = Teams.unpack(rival);
  let s = play({teams: [mine, rival], format: REGG});
  // Vista previa: solo las especies que Showdown publica (con formas ocultas como Urshifu-*), sin objetos ni movimientos.
  assert.equal(s.foes.length, 6);
  for (const name of s.foes) assert.ok(hidden.some(m => Dex.species.get(m.species).baseSpecies === Dex.species.get(name.replace(/-\*$/, '')).baseSpecies));
  const secrets = set => [set.item, set.ability, ...set.moves].filter(Boolean).map(x => Dex.items.get(x).exists ? Dex.items.get(x).name : Dex.abilities.get(x).exists ? Dex.abilities.get(x).name : Dex.moves.get(x).name);
  const own = new Set(Teams.unpack(mine).flatMap(secrets)); // lo propio también aparece en las opciones
  const check = state => {
    // Los tipos son nombres públicos («Psychic» también es un movimiento).
    const text = JSON.stringify(state, (key, value) => ['type', 'tera'].includes(key) ? undefined : value);
    const used = state.log.join('\n');
    for (const set of hidden) {
      for (const secret of secrets(set)) {
        if (used.includes(secret) || own.has(secret)) continue; // ya revelado en el registro o compartido con el equipo propio
        assert.ok(!text.includes(secret), `no revela ${secret} de ${set.species}`);
      }
      for (const v of Object.values(set.evs || {})) if (v > 0) assert.ok(!text.includes(`"${v}`), 'sin EVs');
    }
    if (!state.preview) for (const foe of state.foes) assert.match(foe, /^(.+ · \d{1,3}% .*|—)$/, 'vida del rival en porcentaje');
  };
  check(s);
  s = play({selection: [0, 1, 2, 3], step: 0});
  check(s);
  assert.equal(s.foes.length, 2, 'después de la vista previa solo los activos');
  for (let i = 0; i < 4 && !s.ended; i++) { s = play({selection: s.options.map(() => 0), step: s.step}); check(s); }

  // Ilusión: el rival aparece con el disfraz, no como Zoroark.
  const {Battle} = require(path.join(root, 'sim/node_modules/pokemon-showdown/dist/sim/battle'));
  const zoroark = 'Zoroark-Hisui||focussash|illusion|shadowball,hypervoice,protect,nastyplot|Timid|4,,,252,,252||||50|,,,,,Normal';
  const filler = Teams.unpack(pool()[3][1]).slice(1);
  const battle = new Battle({formatid: REGG, seed: [1, 2, 3, 4]});
  battle.setPlayer('p1', {team: mine});
  battle.setPlayer('p2', {team: zoroark + ']' + Teams.pack(filler)});
  battle.choose('p1', 'team 1234');
  battle.choose('p2', 'team 1234');
  const lead = battle.p2.active[0];
  assert.equal(lead.species.baseSpecies, 'Zoroark');
  assert.ok(lead.illusion, 'el simulador aplica Ilusión');
  assert.ok(!foeView(lead).includes('Zoroark'), foeView(lead));
  assert.ok(foeView(lead).startsWith(lead.illusion.name));
});

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { delete require.cache[file]; return require(file); } finally { require.extensions['.ts'] = previous; }
}

async function server(t, idle) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-session-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  if (idle) process.env.VGC_PRACTICE_IDLE_MS = String(idle); else delete process.env.VGC_PRACTICE_IDLE_MS;
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  const call = async body => {
    const r = await fetch(`http://127.0.0.1:${listener.address().port}/api/practice`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return {status: r.status, body: await r.json().catch(() => ({}))};
  };
  t.after(async () => {
    await call({stop: true, session: 'fin'}).catch(() => {});
    listener.close();
    fs.rmSync(dir, {recursive: true, force: true});
    delete process.env.VGC_PRACTICE_IDLE_MS;
  });
  return call;
}
const practiceChildren = () => process._getActiveHandles().filter(h => h && h.constructor && h.constructor.name === 'ChildProcess' && (h.spawnargs || []).some(a => String(a).endsWith('practice.cjs')));
const httpSkip = skip || (fs.existsSync(path.join(root, 'node_modules/express')) ? false : 'falta express');

test('recuperar tras recargar, reintentar sin duplicar, sustituir y revancha', {skip: httpSkip}, async t => {
  if (!enoughMemory()) return t.skip('memoria libre insuficiente para practicar');
  const call = await server(t);
  const start = await call({index: 0});
  assert.equal(start.status, 200);
  const session = start.body.session;
  const foes = start.body.foes;
  // Recarga: el cliente reenvía la sesión guardada y recibe el mismo estado.
  const resumed = await call({session, resume: true});
  assert.equal(resumed.status, 200);
  assert.deepEqual([resumed.body.preview, resumed.body.step, resumed.body.mine], [true, 0, start.body.mine]);
  const turn = await call({session, selection: [0, 1, 2, 3], step: 0});
  assert.equal(turn.body.step, 1);
  // Respuesta perdida y reintento: devuelve el estado actual sin aplicar otra vez.
  const retry = await call({session, selection: [0, 1, 2, 3], step: 0});
  assert.equal(retry.body.stale, true);
  assert.deepEqual([retry.body.step, retry.body.turn, retry.body.log], [1, turn.body.turn, turn.body.log]);
  assert.equal((await call({session: 'otra', resume: true})).status, 410, 'otra sesión no la recupera');
  assert.equal((await call({index: 1})).status, 409, 'sin la sesión no se sustituye');
  // Revancha a mitad de partida con la sesión: mismo equipo y mismo rival desde la vista previa.
  const again = await call({session, rematch: true});
  assert.equal(again.status, 200);
  assert.notEqual(again.body.session, session);
  assert.deepEqual([again.body.preview, again.body.mine, again.body.foes], [true, start.body.mine, foes]);
  assert.equal((await call({session, resume: true})).status, 410, 'la sesión anterior deja de valer');
  // Abandonar y pedir revancha después.
  assert.deepEqual((await call({session: again.body.session, stop: true})).body, {ended: true, rematch: true});
  const lost = await call({session: again.body.session, resume: true});
  assert.equal(lost.status, 410);
  assert.equal(lost.body.rematch, true);
  const third = await call({session: again.body.session, rematch: true});
  assert.equal(third.status, 200);
  assert.deepEqual(third.body.foes, foes);
  assert.equal((await call({session: third.body.session, stop: true})).body.ended, true);
  assert.equal((await call({session: 'desconocida', rematch: true})).status, 410);
});

test('la eficacia y el campo no delatan a un rival con Ilusión', {skip}, () => {
  const {Game} = require('../../sim/practice.cjs');
  const {Dex, Teams} = sim();
  const zoroark = 'Zoroark-Hisui||focussash|illusion|shadowball,hypervoice,protect,nastyplot|Timid|4,,,252,,252||||50|,,,,,Normal';
  const game = new Game({teams: [pool()[0][1], zoroark + ']' + Teams.pack(Teams.unpack(pool()[3][1]).slice(1))], format: REGG, seed: [1, 2, 3, 4], validate: false});
  assert.ok(game.apply('p1', 'team 1234') && game.apply('p2', 'team 1234'));
  const lead = game.battle.p2.active[0], shown = lead.illusion;
  assert.ok(shown);
  const s = game.state();
  assert.equal(s.field.foes[0].species, shown.species.name);
  assert.ok(!JSON.stringify([s.field, s.acts]).includes('Zoroark'));
  const attacks = s.acts.flat().filter(a => a.target === 1 && !a.status);
  assert.ok(attacks.length);
  for (const a of attacks) {
    const types = shown.species.types;
    assert.equal(a.eff, Dex.getImmunity(a.type, types) ? 2 ** Dex.getEffectiveness(a.type, types) : 0);
  }
  assert.equal(s.acts.length, s.options.length);
  s.acts.forEach((list, i) => assert.equal(list.length, s.options[i].length));
});

test('el tipo mostrado cuenta el clima, la habilidad y la mecánica, sin gastar azar', {skip}, () => {
  const {moveType, typeEffect} = require('../../sim/practice.cjs');
  const {Battle} = require(path.join(root, 'sim/node_modules/pokemon-showdown/dist/sim/battle'));
  const battle = new Battle({formatid: REGG, seed: [1, 2, 3, 4]});
  battle.setPlayer('p1', {team: pool()[0][1]});
  battle.setPlayer('p2', {team: pool()[2][1]});
  battle.choose('p1', 'team 1234');
  battle.choose('p2', 'team 1234');
  const p = battle.p1.active[0], seed = String(battle.prng.getSeed()), log = battle.log.length;
  battle.field.weather = '';
  assert.equal(moveType(battle, p, 'weatherball', ''), 'Normal');
  battle.field.weather = 'sunnyday';
  assert.equal(moveType(battle, p, 'weatherball', ''), 'Fire');
  assert.equal(moveType(battle, p, 'terablast', ''), 'Normal');
  assert.equal(moveType(battle, p, 'terablast', 'tera', 'Water'), 'Water');
  assert.equal(moveType(battle, p, 'hypervoice', 'mega', 'Salamence-Mega'), 'Flying');
  p.ability = 'pixilate';
  assert.equal(moveType(battle, p, 'hypervoice', ''), 'Fairy');
  const move = id => battle.dex.moves.get(id);
  assert.equal(typeEffect(battle, p, move('freezedry'), 'Ice', ['Water']), 2);
  assert.equal(typeEffect(battle, p, move('freezedry'), 'Ice', ['Water', 'Ground']), 4);
  assert.equal(typeEffect(battle, p, move('hypervoice'), 'Normal', ['Ghost']), 0);
  p.ability = 'mindseye';
  assert.equal(typeEffect(battle, p, move('hypervoice'), 'Normal', ['Ghost']), 1);
  assert.equal(String(battle.prng.getSeed()), seed);
  assert.equal(battle.log.length, log);
});

test('caducidad y cierre del simulador', {skip: httpSkip}, async t => {
  if (!enoughMemory()) return t.skip('memoria libre insuficiente para practicar');
  const call = await server(t, 400);
  const start = await call({index: 0});
  assert.equal(start.status, 200);
  await new Promise(resolve => setTimeout(resolve, 700));
  const expired = await call({session: start.body.session, selection: [0, 1, 2, 3], step: 0});
  assert.equal(expired.status, 410);
  assert.match(expired.body.failure, /caducó por inactividad/);
  assert.equal(expired.body.rematch, true);
  assert.equal(practiceChildren().filter(c => c.exitCode === null && !c.killed).length, 0, 'el proceso se cierra al caducar');

  const again = await call({session: start.body.session, rematch: true});
  assert.equal(again.status, 200);
  const [worker] = practiceChildren().filter(c => c.exitCode === null && !c.killed);
  assert.ok(worker, 'proceso de práctica activo');
  worker.kill();
  await new Promise(resolve => worker.once('exit', resolve));
  const crashed = await call({session: again.body.session, selection: [0, 1, 2, 3], step: 0});
  assert.equal(crashed.status, 410);
  assert.match(crashed.body.failure, /simulador local se cerró/);
  assert.equal(crashed.body.rematch, true);
  const fresh = await call({index: 2});
  assert.equal(fresh.status, 200, 'tras el cierre se puede practicar de nuevo');
  assert.equal((await call({session: fresh.body.session, stop: true})).body.ended, true);
});
