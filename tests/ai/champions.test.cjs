// 02b · Champions Reg. M-A: colección, reglas del editor, partidas completas y API por reglamento.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const MA = 'gen9championsvgc2026regma';
const REGG = 'gen9vgc2024regg';
const rules = require('../../vgc_ai/resources/formats.json');
const poolFile = path.join(root, rules.formats[MA].pool);
const hasSim = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown'));
const skipPool = !hasSim ? 'falta sim/node_modules' : !fs.existsSync(poolFile) ? 'falta ' + rules.formats[MA].pool + ' (python -m vgc_ai.data.etl --format ' + MA + ')' : false;
const showdown = () => require(path.join(root, 'sim/node_modules/pokemon-showdown'));

const TEAM = `Charizard @ Charizardite Y
Ability: Solar Power
Level: 50
Tera Type: Fire
EVs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Heat Wave
- Solar Beam
- Protect
- Overheat

Incineroar @ Sitrus Berry
Ability: Intimidate
Level: 50
EVs: 32 HP / 32 Atk / 2 SpD
Adamant Nature
- Fake Out
- Flare Blitz
- Parting Shot
- Throat Chop

Garchomp @ Choice Scarf
Ability: Rough Skin
Level: 50
EVs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Earthquake
- Rock Slide
- Dragon Claw
- Stomping Tantrum

Sinistcha @ Kasib Berry
Ability: Hospitality
Level: 50
EVs: 32 HP / 14 Def / 20 SpD
Bold Nature
- Matcha Gotcha
- Rage Powder
- Trick Room
- Life Dew

Kingambit @ Black Glasses
Ability: Defiant
Level: 50
EVs: 32 HP / 32 Atk / 2 Def
Adamant Nature
- Kowtow Cleave
- Sucker Punch
- Iron Head
- Protect

Basculegion @ Mystic Water
Ability: Swift Swim
Level: 50
EVs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Wave Crash
- Last Respects
- Aqua Jet
- Protect`;

test('registro: M-A habilitado para construir y practicar, M-C y M-D con su simulador, Reg. G intacto', () => {
  assert.equal(rules.default, REGG);
  assert.equal(rules.formats[REGG].ai, true);
  assert.equal(rules.formats[REGG].pool, 'data/pool.json');
  assert.deepEqual(rules.formats[MA].mechanics, {tera: false, mega: true, statPoints: true, teamSize: 6});
  assert.equal(rules.formats[MA].ai, false, 'sin modelo neuronal para Champions');
  assert.ok(rules.formats[MA].build && rules.formats[MA].practice);
  // 02c: Reg. G y M-A siguen con 0.11.11; M-C y M-D usan el commit fijado de master, sin «pending».
  assert.equal(rules.formats[REGG].sim, undefined);
  assert.equal(rules.formats[MA].sim, undefined);
  assert.equal(rules.simulators.default, '0.11.11');
  for (const id of ['gen9championsvgc2026regmc', 'gen9championsvgc2026regmd']) {
    assert.equal(rules.formats[id].sim, 'master-71f3f31');
    assert.equal(rules.formats[id].pending, undefined);
    assert.equal(rules.formats[id].ai, id === 'gen9championsvgc2026regmc');
    assert.ok(rules.formats[id].rooms.length, 'la captura de A conserva sus salas');
  }
});

test('colección de M-A: 200 equipos válidos, sin teratipo y separados de Reg. G', {skip: skipPool}, () => {
  const {TeamValidator, Teams, Dex} = showdown();
  const data = JSON.parse(fs.readFileSync(poolFile, 'utf8'));
  assert.equal(data.format, MA);
  assert.equal(data.source, 'smogon');
  assert.equal(data.month, rules.formats[MA].stats.month);
  assert.equal(data.teams.length, 200);
  const validator = TeamValidator.get(MA);
  const dex = Dex.forFormat(MA);
  let megas = 0;
  for (const [, packed] of data.teams) {
    const team = Teams.unpack(packed);
    assert.equal(validator.validateTeam(team), null, packed.slice(0, 80));
    assert.equal(team.length, 6);
    assert.equal(new Set(team.map(s => dex.species.get(s.species).baseSpecies)).size, 6, 'Species Clause');
    for (const set of team) {
      assert.ok(!set.teraType, 'sin teratipo');
      assert.ok(Object.values(set.evs).every(v => v <= 32), 'máx. 32 puntos');
      assert.ok(Object.values(set.evs).reduce((a, b) => a + b, 0) <= 66);
      if (dex.items.get(set.item).megaStone) megas++;
    }
  }
  assert.ok(megas > 0, 'la colección incluye megapiedras');
  const regg = JSON.parse(fs.readFileSync(path.join(root, 'data/pool.json'), 'utf8'));
  assert.equal(regg.format, REGG, 'la colección de Reg. G no cambia de formato');
});

test('editor con reglas de Champions: puntos, IVs, sin teratipo, formas repetidas y reglamentos pendientes', {skip: hasSim ? false : 'falta sim/node_modules'}, () => {
  const {parse, UserError} = require('../../sim/teams.cjs');
  const ok = parse({format: MA, text: TEAM});
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.practice, true);
  assert.deepEqual(ok.mechanics, {tera: false, mega: true, statPoints: true, teamSize: 6});
  assert.ok(ok.team.every(set => set.teraType === ''), 'el teratipo se descarta');
  assert.doesNotMatch(ok.text, /Tera Type/);
  assert.equal(parse({format: MA, text: ok.text}).packed, ok.packed, 'exportar y reimportar conserva el equipo');

  const team = ok.team.map(set => JSON.parse(JSON.stringify(set)));
  team[0].evs.spa = 40;
  team[1].ivs.spe = 0;
  team[2].evs = {hp: 32, atk: 32, def: 32, spa: 0, spd: 0, spe: 0};
  const issues = parse({format: MA, team}).issues;
  assert.ok(issues.some(x => x.member === 0 && x.field === 'evs' && x.stat === 'spa'));
  assert.ok(issues.some(x => x.member === 1 && x.field === 'ivs'));
  assert.ok(issues.some(x => x.member === 2 && x.field === 'evs' && /66/.test(x.message)));

  const forms = ok.team.map(set => ({...set}));
  forms[1] = {...forms[0], species: 'Charizard-Mega-Y', item: 'Charizardite X'};
  const clause = parse({format: MA, team: forms}).issues.filter(x => /Species Clause/.test(x.message));
  assert.deepEqual(clause.map(x => [x.member, x.field]), [[0, 'species'], [1, 'species']]);

  // Reg. G sigue validando con sus reglas (teratipo y EVs).
  assert.equal(parse({format: REGG, text: TEAM}).team[0].teraType, 'Fire');
  assert.ok(UserError);
});

function fullGame(play, teams, format, chooser) {
  let state = play({teams, format});
  assert.equal(state.format, format);
  assert.equal(state.preview, true);
  state = play({selection: [0, 1, 2, 3]});
  let turns = 0, megas = 0;
  while (!state.ended && turns < 120) {
    const before = state.turn;
    const options = state.options;
    // Preferida primero; si el simulador la rechaza (p. ej. dos cambios al mismo Pokémon), otras combinaciones.
    const tries = [options.map((list, i) => chooser(list, i))];
    for (let x = 0; x < (options[0]?.length || 1); x++) for (let y = 0; y < (options[1]?.length || 1); y++) tries.push([x, y].slice(0, options.length));
    for (const selection of tries) {
      state = play({selection});
      if (!state.error) break;
    }
    assert.equal(state.error, '');
    megas += state.log.filter(line => / megaevoluciona$/.test(line)).length;
    if (state.turn !== before) turns++;
  }
  assert.equal(state.ended, true, 'partida terminada');
  return {state, turns, megas};
}

test('partidas completas de M-A con megaevolución y de Reg. G con el mismo simulador', {skip: skipPool}, () => {
  const {play} = require('../../sim/practice.cjs');
  const ma = JSON.parse(fs.readFileSync(poolFile, 'utf8')).teams;
  const {Dex, Teams} = showdown();
  const withMega = ma.findIndex(([, packed]) => Teams.unpack(packed).slice(0, 2).some(set => Dex.items.get(set.item).megaStone));
  assert.ok(withMega >= 0, 'hay un equipo con megapiedra en cabeza');
  // Jugador: megaevoluciona en cuanto puede; si no, primera opción.
  const mega = list => Math.max(0, list.findIndex(o => o.includes('Megaevolución')));
  const a = fullGame(play, [ma[withMega][1], ma[(withMega + 1) % ma.length][1]], MA, mega);
  const b = fullGame(play, [ma[2][1], ma[3][1]], MA, () => 0);
  assert.ok(a.turns > 0 && b.turns > 0);
  assert.ok(a.megas > 0, 'el jugador megaevoluciona');
  const regg = JSON.parse(fs.readFileSync(path.join(root, 'data/pool.json'), 'utf8')).teams;
  const g = fullGame(play, [regg[0][1], regg[1][1]], REGG, () => 0);
  assert.ok(g.turns > 0);
  assert.equal(g.megas, 0, 'Reg. G no tiene megaevolución');
  assert.throws(() => play({teams: [regg[0][1], regg[1][1]], format: MA}), /incompatible con Champions Reg. M-A/);
  assert.throws(() => play({teams: [ma[0][1], ma[1][1]], format: 'gen9championsvgc2026regmd'}), /no está disponible/);
});

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('API por reglamento: lista, colecciones y práctica de M-A sin cambiar las respuestas de Reg. G', {skip: skipPool}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-champ-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (url, body) => {
    const r = await fetch(base + url, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
    return {status: r.status, body: await r.json()};
  };
  t.after(() => { server.close(); fs.rmSync(dir, {recursive: true, force: true}); });

  const formats = (await call('/own-teams/formats')).body;
  const byId = Object.fromEntries(formats.map(f => [f.id, f]));
  assert.equal(byId[REGG].practice, true);
  assert.equal(byId[MA].practice, true);
  assert.equal(byId[MA].teams, 200);
  assert.equal(byId[MA].label, 'Champions Reg. M-A');
  // 02c: M-D se edita con su simulador pero aún no tiene colección.
  assert.equal(byId.gen9championsvgc2026regmd.practice, false);
  assert.equal(byId.gen9championsvgc2026regmd.pending, undefined);

  const regg = (await call('/teams-local')).body;
  assert.deepEqual(regg, JSON.parse(fs.readFileSync(path.join(root, 'data/pool.json'), 'utf8')).teams, 'respuesta por defecto sin cambios');
  const ma = (await call('/teams-local?format=' + MA)).body;
  assert.equal(ma.length, 200);
  assert.notDeepEqual(ma[0], regg[0]);
  assert.equal((await call('/teams-local?format=gen9ou')).status, 400);
  assert.equal((await call('/teams-local?format=gen9championsvgc2026regmd')).status, 503);
  assert.equal((await call('/practice', {index: 0, format: 'gen9championsvgc2026regmd'})).status, 400);

  const saved = await call('/own-teams', {name: 'Champions', format: MA, text: TEAM});
  assert.equal(saved.body.valid, true);
  if (os.freemem() < 768 * 1048576) {
    t.diagnostic('Prácticas omitidas: menos de 768 MiB libres.');
    return;
  }
  const own = await call('/practice', {own: {id: saved.body.saved.id}});
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(own.body.format, MA);
  assert.equal((await call('/practice', {session: own.body.session, stop: true})).body.ended, true);
  if (os.freemem() < 768 * 1048576) {
    t.diagnostic('Práctica por índice de M-A omitida: menos de 768 MiB libres.');
    return;
  }
  const byIndex = await call('/practice', {index: 5, format: MA});
  assert.equal(byIndex.status, 200, JSON.stringify(byIndex.body));
  assert.equal(byIndex.body.format, MA);
  const turn = await call('/practice', {session: byIndex.body.session, selection: [0, 1, 2, 3]});
  assert.equal(turn.body.turn, 1);
  assert.equal((await call('/practice', {session: byIndex.body.session, stop: true})).body.ended, true);
});
