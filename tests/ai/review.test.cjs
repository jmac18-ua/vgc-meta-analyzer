// 12 · Revisión posterior: registro por turnos, reproducción con la misma semilla, análisis con lo conocido
// y líneas alternativas sin modificar la partida guardada.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const hasSim = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown'));
const hasPools = fs.existsSync(path.join(root, 'data/pool.json')) && fs.existsSync(path.join(root, 'data/pools/gen9championsvgc2026regma.json'));
const skip = !hasSim ? 'falta sim/node_modules' : !hasPools ? 'faltan las colecciones de equipos' : false;
const REGG = 'gen9vgc2024regg', MA = 'gen9championsvgc2026regma';
const sim = () => require(path.join(root, 'sim/node_modules/pokemon-showdown'));

/** Juega una partida completa con elecciones aleatorias reproducibles. */
function playOut(format, teams, seed = 1) {
  const {Game} = require('../../sim/practice.cjs');
  const game = new Game({teams, format});
  let s = 0x9e3779b9 * seed >>> 0;
  game.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  let state = game.act([0, 1, 2, 3]);
  for (let n = 0; n < 80 && !state.ended; n++) {
    const next = game.act(state.options.map(list => Math.floor(game.random() * list.length)));
    if (!next.error) state = next;
  }
  return {game, state, record: game.record(), teams: game.teams};
}

test('una partida se reproduce exactamente con su semilla y sus comandos (Reg. G y M-A)', {skip}, () => {
  const {Game} = require('../../sim/practice.cjs');
  for (const [format, file] of [[REGG, 'data/pool.json'], [MA, 'data/pools/gen9championsvgc2026regma.json']]) {
    const pool = require(path.join(root, file)).teams;
    for (let g = 0; g < 3; g++) {
      const teams = [pool[g][1], pool[g + 11][1]];
      const {state, record, teams: mounted} = playOut(format, teams, g + 1);
      assert.ok(state.ended, 'partida terminada');
      const again = Game.replay(mounted, record).state();
      assert.deepEqual([again.turn, again.winner, again.log, again.mine, again.foes], [state.turn, state.winner, state.log, state.mine, state.foes]);
    }
  }
});

test('línea temporal: una entrada por decisión con lo que el jugador veía, sin información oculta', {skip}, () => {
  const {timeline} = require('../../sim/review.cjs');
  const {Teams, Dex} = sim();
  const pool = require('../../data/pool.json').teams;
  const teams = [pool[0][1], pool[4][1]];
  const {record, state} = playOut(REGG, teams, 7);
  const tl = timeline({teams, record});
  assert.equal(tl.steps.length, record.events.filter(([side]) => side === 'p1').length);
  assert.equal(tl.steps[0].preview, true);
  assert.match(tl.steps[0].chosen[0], /^Lleva /);
  assert.deepEqual([tl.result.turn, tl.result.winner], [state.turn, state.winner]);
  for (const s of tl.steps.slice(1)) {
    assert.equal(s.chosen.length, 2);
    s.chosenIndex.forEach((n, i) => assert.equal(s.options[i][n], s.chosen[i], 'el índice elegido corresponde a la etiqueta'));
  }
  const text = JSON.stringify(tl);
  assert.ok(!/"(record|events|seed|teams)"/.test(text), 'sin registro interno');
  const own = new Set(Teams.unpack(teams[0]).flatMap(s => [s.item, s.ability, ...s.moves]).map(x => Dex.toID(x)));
  const used = tl.steps.flatMap(s => s.log).join('\n');
  for (const set of Teams.unpack(teams[1])) {
    for (const secret of [set.item, set.ability, ...set.moves]) {
      const name = Dex.items.get(secret).exists ? Dex.items.get(secret).name : Dex.abilities.get(secret).exists ? Dex.abilities.get(secret).name : Dex.moves.get(secret).name;
      if (own.has(Dex.toID(secret)) || used.includes(name)) continue;
      assert.ok(!text.includes(name), `no revela ${name} del rival`);
    }
  }
});

test('aceptación: repetir un turno con la misma semilla y probar otra línea sin tocar la partida guardada', {skip}, () => {
  const {timeline, branch} = require('../../sim/review.cjs');
  const pool = require('../../data/pool.json').teams;
  const teams = [pool[2][1], pool[6][1]];
  const {record} = playOut(REGG, teams, 3);
  const frozen = JSON.stringify(record);
  const tl = timeline({teams, record});
  for (const s of tl.steps) {
    const same = branch({teams, record, step: s.step, selections: [s.chosenIndex]});
    assert.deepEqual(same.turns[0].log, s.log, `turno ${s.turn} repetido igual`);
    assert.deepEqual(same.turns[0].mine, same.original.after.mine);
    assert.deepEqual(same.turns[0].foes, same.original.after.foes);
    if (!s.preview) assert.ok(['misma acción que en la partida', 'el rival no tenía que elegir'].includes(same.turns[0].rival), same.turns[0].rival);
  }
  // Otra línea desde el primer turno de combate: dos turnos distintos con el rival repitiendo y con la IA.
  const first = tl.steps[1];
  // Primera opción distinta de la elegida, sin teracristal ni megaevolución y sin repetir el mismo cambio en ambos.
  const alternative = first.options.map((list, i) => {
    const k = list.findIndex((label, n) => n !== first.chosenIndex[i] && !/ · (Tera|Megaevolución)/.test(label) && !(i === 1 && /^Cambiar/.test(label)));
    return k >= 0 ? k : first.chosenIndex[i];
  });
  const a = branch({teams, record, step: 1, selections: [alternative]});
  assert.deepEqual(a.turns[0].chosen, alternative.map((n, i) => first.options[i][n]));
  const more = a.options.length ? [alternative, a.options.map(() => 0)] : [alternative];
  const b1 = branch({teams, record, step: 1, selections: more, rival: 'ai'});
  const b2 = branch({teams, record, step: 1, selections: more, rival: 'ai'});
  assert.deepEqual(b1, b2, 'la línea con IA es reproducible');
  assert.equal(JSON.stringify(record), frozen, 'la partida guardada no cambia');
  assert.deepEqual(timeline({teams, record}), tl, 'la revisión sigue igual después de explorar');
  assert.throws(() => branch({teams, record, step: 1, selections: [[99, 0]]}), /Elige las dos acciones/);
  assert.throws(() => branch({teams, record, step: 999, selections: [[0, 0]]}), /fuera de la partida/);
});

test('análisis con lo conocido: errores seguros y supuestos declarados', {skip}, () => {
  const {Game} = require('../../sim/practice.cjs');
  const {analyze} = require('../../sim/review.cjs');
  const {Teams} = sim();
  const pack = text => Teams.pack(Teams.import(text));
  const pool = require('../../data/pool.json').teams;
  const mine = pack(`Incineroar @ Sitrus Berry\nAbility: Intimidate\nLevel: 50\nTera Type: Ghost\nEVs: 252 HP / 4 Atk / 252 SpD\nCareful Nature\n- Fake Out\n- Flare Blitz\n- Knock Off\n- Parting Shot\n\nAmoonguss @ Rocky Helmet\nAbility: Regenerator\nLevel: 50\nTera Type: Water\nEVs: 252 HP / 252 Def / 4 SpD\nBold Nature\n- Protect\n- Spore\n- Pollen Puff\n- Rage Powder`)
    + ']' + Teams.pack(Teams.unpack(pool[5][1]).filter(s => !['Incineroar', 'Amoonguss'].includes(s.species)).slice(0, 4));
  const rival = pack(`Gholdengo @ Choice Specs\nAbility: Good as Gold\nLevel: 50\nTera Type: Steel\nEVs: 4 HP / 252 SpA / 252 Spe\nModest Nature\n- Protect\n- Make It Rain\n- Shadow Ball\n- Nasty Plot\n\nFlutter Mane @ Focus Sash\nAbility: Protosynthesis\nLevel: 50\nTera Type: Fairy\nEVs: 4 HP / 252 SpA / 252 Spe\nTimid Nature\n- Protect\n- Moonblast\n- Shadow Ball\n- Icy Wind`)
    + ']' + Teams.pack(Teams.unpack(pool[8][1]).filter(s => !['Gholdengo', 'Flutter Mane'].includes(s.species)).slice(0, 4));
  const game = new Game({teams: [mine, rival], format: REGG, seed: [1, 2, 3, 4], validate: false});
  for (const [side, cmd] of [['p1', 'team 1234'], ['p2', 'team 1234'],
    ['p1', 'move 1 1, move 1'], ['p2', 'move 1, move 1'], // Fake Out a Gholdengo (Fantasma) y Protección
    ['p1', 'move 1 1, move 1'], ['p2', 'move 1, move 1']]) assert.ok(game.apply(side, cmd), side + ' ' + cmd);
  const record = game.record();
  const first = analyze({teams: [mine, rival], record, step: 1});
  const [inc, amo] = first.slots;
  assert.ok(inc.flags.some(f => f.severity === 'error' && f.basis === 'hecho' && /no afecta a Gholdengo/.test(f.message)), JSON.stringify(inc.flags));
  assert.ok(!inc.flags.some(f => /primer turno/.test(f.message)), 'Fake Out sí vale en el primer turno');
  assert.equal(amo.flags.length, 0);
  assert.ok(inc.options.some(o => o.kind === 'move' && o.expected > 0), 'evalúa el daño de las alternativas');
  assert.ok(first.assumptions.some(a => /set (más habitual|neutro)/.test(a)) && first.assumptions.some(a => /No es una probabilidad de ganar/.test(a)));
  const second = analyze({teams: [mine, rival], record, step: 2});
  assert.ok(second.slots[0].flags.some(f => f.severity === 'error' && /primer turno/.test(f.message)), JSON.stringify(second.slots[0].flags));
  assert.ok(second.slots[1].flags.some(f => /después de protegerse/.test(f.message)), JSON.stringify(second.slots[1].flags));
  assert.equal(analyze({teams: [mine, rival], record, step: 0}).preview, true);
});

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { delete require.cache[file]; return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('API: la práctica se guarda al terminar y se revisa sin exponer el registro', {skip: skip || (fs.existsSync(path.join(root, 'node_modules/express')) ? false : 'falta express')}, async t => {
  if (os.freemem() < 900 * 1048576) return t.skip('memoria libre insuficiente para practicar');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-review-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  process.env.VGC_REVIEWS = path.join(dir, 'reviews.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const call = async (url, body, method = body ? 'POST' : 'GET') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined});
    return {status: r.status, body: await r.json().catch(() => ({}))};
  };
  t.after(async () => {
    await call('/practice', {stop: true, session: 'fin'}).catch(() => {});
    server.close();
    fs.rmSync(dir, {recursive: true, force: true});
    delete process.env.VGC_REVIEWS;
  });
  let s = (await call('/practice', {index: 3})).body;
  assert.ok(!('record' in s), 'el registro no sale del servidor');
  s = (await call('/practice', {session: s.session, selection: [0, 1, 2, 3], step: 0})).body;
  for (let n = 0; n < 60 && !s.ended; n++) {
    const next = (await call('/practice', {session: s.session, selection: s.options.map(() => 0), step: s.step})).body;
    assert.ok(!('record' in next));
    if (!next.error) s = next;
  }
  if (!s.ended) s = (await call('/practice', {session: s.session, stop: true})).body;
  assert.ok(s.review, 'devuelve el identificador de la revisión');
  const list = (await call('/reviews')).body;
  assert.equal(list.length, 1);
  assert.ok(!('teams' in list[0]) && !('record' in list[0]));
  assert.ok(list[0].summary.turns >= 1 && list[0].summary.foes.length === 6);
  const file = () => crypto.createHash('sha256').update(fs.readFileSync(process.env.VGC_REVIEWS)).digest('hex');
  const before = file();
  const detail = await call('/reviews/' + s.review);
  assert.equal(detail.status, 200);
  assert.ok(!/"(record|events|seed|teams)"/.test(JSON.stringify(detail.body)));
  const step = detail.body.steps[1];
  const analysis = await call(`/reviews/${s.review}/analyze`, {step: 1});
  assert.equal(analysis.status, 200);
  assert.equal(analysis.body.slots.length, 2);
  const same = await call(`/reviews/${s.review}/branch`, {step: 1, selections: [step.chosenIndex]});
  assert.equal(same.status, 200);
  assert.deepEqual(same.body.turns[0].log, step.log);
  assert.equal((await call(`/reviews/${s.review}/branch`, {step: 1, selections: [[99, 99]]})).status, 400);
  assert.equal(file(), before, 'revisar no modifica la partida guardada');
  assert.equal((await call('/reviews/no-existe')).status, 404);
  assert.deepEqual((await call('/reviews/' + s.review, undefined, 'DELETE')).body, {removed: true});
  assert.equal((await call('/reviews')).body.length, 0);
});
