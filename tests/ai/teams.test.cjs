// 09b · Importar, editar, exportar y validar equipos con sim/teams.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const poolFile = process.env.VGC_POOL || path.join(root, 'data/pool.json');
const hasSim = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown'));
const skipPool = !hasSim ? 'falta sim/node_modules' : !fs.existsSync(poolFile) ? 'falta data/pool.json' : false;
const REGG = 'gen9vgc2024regg';
const tools = () => require('../../sim/teams.cjs');

const TEXT = `Incineroar @ Rocky Helmet
Ability: Intimidate
Level: 50
Tera Type: Bug
EVs: 244 HP / 4 Atk / 100 Def / 124 SpD / 36 Spe
Careful Nature
- Parting Shot
- Flare Blitz
- Knock Off
- Fake Out

Rillaboom @ Assault Vest
Ability: Grassy Surge
Level: 50
Tera Type: Water
EVs: 252 HP / 36 Atk / 204 Def / 12 SpD / 4 Spe
Adamant Nature
- High Horsepower
- U-turn
- Wood Hammer
- Grassy Glide

Ogerpon-Wellspring @ Wellspring Mask
Ability: Water Absorb
Level: 50
Tera Type: Water
EVs: 252 Atk / 4 SpD / 252 Spe
IVs: 20 SpA
Jolly Nature
- Ivy Cudgel
- Follow Me
- Spiky Shield
- Horn Leech

Amoonguss @ Sitrus Berry
Ability: Regenerator
Level: 50
Tera Type: Water
EVs: 236 HP / 156 Def / 116 SpD
IVs: 0 Atk / 0 Spe
Relaxed Nature
- Spore
- Rage Powder
- Pollen Puff
- Protect`;

test('compatibilidad: los equipos existentes de Reg. G pasan sin avisos y conservan el empaquetado', {skip: skipPool}, () => {
  const {parse} = tools();
  const pool = JSON.parse(fs.readFileSync(poolFile, 'utf8')).teams;
  assert.ok(pool.length >= 2);
  for (const [, packed] of pool) {
    const result = parse({format: REGG, packed});
    assert.deepEqual(result.issues, [], packed.slice(0, 60));
    assert.equal(result.valid, true);
    assert.equal(result.practice, true);
    const again = parse({format: REGG, packed: result.packed});
    assert.equal(again.packed, result.packed);
  }
});

test('importar, editar, exportar y reimportar conserva los datos competitivos', {skip: hasSim ? false : 'falta sim/node_modules'}, () => {
  const {parse, competitive} = tools();
  const imported = parse({format: REGG, text: TEXT});
  assert.deepEqual(imported.issues, []);
  assert.equal(imported.team.length, 4);
  assert.equal(imported.practice, false, 'la práctica requiere seis');
  const team = imported.team;
  // Edita todos los campos competitivos de Incineroar.
  Object.assign(team[0], {
    item: 'Safety Goggles', ability: 'Blaze', nature: 'Impish', level: 50, teraType: 'Ghost',
    evs: {hp: 252, atk: 4, def: 252, spa: 0, spd: 0, spe: 0}, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 0},
    moves: ['Fake Out', 'Will-O-Wisp', 'Knock Off', 'Protect'],
  });
  team[3].level = 49;
  const edited = parse({format: REGG, team});
  assert.deepEqual(edited.issues, []);
  assert.match(edited.text, /Incineroar @ Safety Goggles\nAbility: Blaze\nLevel: 50\nTera Type: Ghost\nEVs: 252 HP \/ 4 Atk \/ 252 Def\nImpish Nature\nIVs: 0 Spe\n- Fake Out\n- Will-O-Wisp/);
  const reimported = parse({format: REGG, text: edited.text});
  assert.deepEqual(competitive(reimported.team), competitive(edited.team));
  assert.equal(reimported.packed, edited.packed);
  assert.equal(reimported.team[3].level, 49);
  assert.deepEqual(reimported.team[2].ivs, {hp: 31, atk: 31, def: 31, spa: 20, spd: 31, spe: 31});
  // El formato empaquetado (el que usa la práctica) da el mismo equipo.
  assert.deepEqual(competitive(parse({format: REGG, packed: edited.packed}).team), competitive(edited.team));
});

test('rechaza formas repetidas y señala la especie de cada miembro implicado', {skip: hasSim ? false : 'falta sim/node_modules'}, () => {
  const {parse} = tools();
  const text = TEXT.replace(/^Rillaboom @ Assault Vest\nAbility: Grassy Surge/m, 'Ogerpon @ Choice Band\nAbility: Defiant')
    .replace('- High Horsepower', '- Superpower').replace('Tera Type: Water\nEVs: 252 HP / 36 Atk', 'Tera Type: Grass\nEVs: 252 HP / 36 Atk');
  const result = parse({format: REGG, text});
  assert.equal(result.valid, false);
  const clause = result.issues.filter(x => /Species Clause/.test(x.message));
  assert.deepEqual(clause.map(x => [x.member, x.field]), [[1, 'species'], [2, 'species']]);
  assert.match(clause[0].message, /more than one Ogerpon/);
});

test('cada error se asocia al miembro y campo afectados', {skip: hasSim ? false : 'falta sim/node_modules'}, () => {
  const {parse} = tools();
  const team = parse({format: REGG, text: TEXT}).team;
  team[0].item = 'Objeto Inventado';
  team[1].moves[2] = 'Movimiento Falso';
  team[1].level = 0;
  team[3].teraType = 'Sound';
  team[3].ivs.spe = 40;
  const own = parse({format: REGG, team}).issues;
  const at = (member, field) => own.filter(x => x.member === member && x.field === field);
  assert.equal(at(0, 'item').length, 1);
  assert.deepEqual(at(1, 'moves').map(x => x.index), [2]);
  assert.equal(at(1, 'level').length, 1);
  assert.equal(at(3, 'teraType').length, 1);
  assert.deepEqual(at(3, 'ivs').map(x => x.stat), ['spe']);

  // Errores de legalidad del validador de Showdown.
  const legal = parse({format: REGG, text: TEXT}).team;
  legal[0].moves[1] = 'Splash';
  legal[0].evs = {hp: 252, atk: 252, def: 252, spa: 0, spd: 0, spe: 0};
  legal[1].ability = 'Levitate';
  legal[1].item = 'Assault Vest';
  legal[3].item = 'Assault Vest';
  const issues = parse({format: REGG, team: legal}).issues;
  const find = (member, field) => issues.filter(x => x.member === member && x.field === field);
  assert.deepEqual(find(0, 'moves').map(x => x.index), [1]);
  assert.ok(find(0, 'evs').some(x => /510/.test(x.message)));
  assert.equal(find(1, 'ability').length, 1);
  assert.ok(issues.every(x => x.member === null || typeof x.field === 'string'));
});

test('valida con el reglamento seleccionado y rechaza reglamentos desconocidos', {skip: hasSim ? false : 'falta sim/node_modules'}, () => {
  const {parse, UserError} = tools();
  assert.throws(() => parse({format: 'gen9ou', text: TEXT}), UserError);
  assert.throws(() => parse({format: REGG, text: '   '}), UserError);
  const garbage = parse({format: REGG, text: 'esto no es un equipo'});
  assert.equal(garbage.valid, false);
  assert.ok(garbage.issues.some(x => x.member === 0 && x.field === 'species'));
  const champions = parse({format: 'gen9championsvgc2026regma', text: TEXT});
  assert.equal(champions.valid, false, 'Reg. G no es válido en Champions');
  assert.equal(champions.practice, false);
  assert.ok(champions.issues.every(x => x.member === null || x.member < 4));
});
