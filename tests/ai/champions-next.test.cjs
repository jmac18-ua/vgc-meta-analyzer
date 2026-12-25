// 02c · Champions M-C y M-D con el commit fijado de Showdown master, sin cambiar Reg. G ni M-A (0.11.11).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const rules = require('../../vgc_ai/resources/formats.json');
const showdown = require('../../sim/showdown.cjs');
const MC = 'gen9championsvgc2026regmc', MD = 'gen9championsvgc2026regmd', MA = 'gen9championsvgc2026regma', REGG = 'gen9vgc2024regg';
const next = showdown.installOf(MC);
const skipNext = fs.existsSync(path.join(next.dir, 'dist/sim/index.js')) ? false : `falta ${next.path} (node sim/install-showdown.cjs ${next.key})`;
const mcPool = path.join(root, rules.formats[MC].pool || 'data/pools/' + MC + '.json');
const skipPool = skipNext || (fs.existsSync(mcPool) ? false : 'falta la colección de M-C (python -m vgc_ai.data.etl --format ' + MC + ')');

const TEAM = `Charizard @ Charizardite Y
Ability: Solar Power
Level: 50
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

test('cada reglamento usa su simulador: Reg. G y M-A con 0.11.11, M-C y M-D con master', {skip: skipNext}, () => {
  const base = showdown.forFormat(REGG);
  assert.equal(showdown.forFormat(MA), base, 'M-A comparte instalación con Reg. G');
  assert.equal(base.version, '0.11.11');
  assert.equal(base.commit, null);
  const mc = showdown.forFormat(MC);
  assert.equal(showdown.forFormat(MD), mc);
  assert.notEqual(mc, base);
  assert.equal(mc.commit, rules.simulators.installs[next.key].commit);
  assert.ok(mc.Dex.formats.get(MC).exists && mc.Dex.formats.get(MD).exists);
  assert.ok(!mc.Dex.formats.get(MA).exists, 'master ya no trae M-A: por eso M-A sigue en 0.11.11');
  for (const id of [REGG, MA, MC, MD]) assert.ok(showdown.supports(id), id);
});

test('editor de M-C y M-D: reglas propias de cada uno (prohibiciones de M-C)', {skip: skipNext}, () => {
  const {parse} = require('../../sim/teams.cjs');
  const md = parse({format: MD, text: TEAM});
  assert.deepEqual(md.issues, []);
  assert.equal(md.practice, rules.formats[MD].practice);
  assert.ok(md.team.every(set => set.teraType === ''));
  const mc = parse({format: MC, text: TEAM});
  assert.deepEqual(mc.issues, [], 'el equipo de prueba es legal en M-C');
  // Objetos y especies prohibidos solo en M-C.
  const banned = parse({format: MC, text: TEAM.replace('Kasib Berry', 'Assault Vest').replace('Kingambit @ Black Glasses', 'Heatran @ Black Glasses')
    .replace('Ability: Defiant', 'Ability: Flash Fire').replace('- Kowtow Cleave', '- Heat Wave').replace('- Sucker Punch', '- Earth Power')}).issues;
  assert.ok(banned.some(x => x.member === 3 && /Assault Vest/.test(x.message)), JSON.stringify(banned));
  assert.ok(banned.some(x => x.member === 4 && /Heatran/.test(x.message)), JSON.stringify(banned));
  const same = parse({format: MD, text: TEAM.replace('Kasib Berry', 'Assault Vest')}).issues;
  assert.ok(!same.some(x => /Assault Vest/.test(x.message)), 'M-D no prohíbe el Chaleco Asalto');
});

test('importar en Champions: Floette se reconoce y lo prohibido se explica en español', {skip: skipNext}, () => {
  const {parse} = require('../../sim/teams.cjs');
  const set = (name, item) => `${name} @ ${item}\nAbility: Flower Veil\nLevel: 50\nTimid Nature\n- Moonblast\n- Protect\n- Calm Mind\n- Dazzling Gleam`;
  for (const name of ['Floette', 'Floette-Eternal', 'Floette-Mega']) {
    const out = parse({format: MC, text: set(name, 'Floettite')});
    assert.equal(out.team[0].species, 'Floette-Eternal', name);
    assert.ok(!out.issues.some(x => x.member === 0), JSON.stringify(out.issues));
  }
  const issues = parse({format: MC, text: set('Floette', 'Assault Vest')}).issues.filter(x => x.member === 0);
  assert.deepEqual(issues.map(x => [x.field, x.message]), [['item',
    'Floette no puede usar el objeto Assault Vest en Champions Reg. M-C. Sí se permite en Champions Reg. M-D.']]);
  const pokemon = parse({format: MC, text: TEAM.replace('Kingambit @ Black Glasses', 'Dondozo @ Black Glasses')}).issues;
  assert.ok(pokemon.some(x => x.member === 4 && /^Dondozo no está permitido en Champions Reg\. M-C\. Sí se permite/.test(x.message)), JSON.stringify(pokemon));
});

test('colección de M-C: 200 equipos válidos con su simulador, sin teratipo, ≤66 puntos', {skip: skipPool}, () => {
  const {Teams, TeamValidator, Dex} = showdown.forFormat(MC);
  const data = JSON.parse(fs.readFileSync(mcPool, 'utf8'));
  assert.equal(data.format, MC);
  assert.equal(data.month, rules.formats[MC].stats.month);
  assert.equal(data.cutoff, rules.formats[MC].stats.cutoff);
  assert.equal(data.teams.length, 200);
  const validator = TeamValidator.get(MC);
  const dex = Dex.forFormat(MC);
  const species = new Set();
  let megas = 0;
  for (const [, packed] of data.teams) {
    const team = Teams.unpack(packed);
    assert.equal(validator.validateTeam(team), null, packed.slice(0, 80));
    for (const set of team) {
      species.add(dex.species.get(set.species).baseSpecies);
      assert.ok(!set.teraType);
      assert.ok(Object.values(set.evs).every(v => v <= 32) && Object.values(set.evs).reduce((a, b) => a + b, 0) <= 66);
      if (dex.items.get(set.item).megaStone) megas++;
    }
  }
  assert.ok(megas > 0 && species.size >= 30, `${megas} megapiedras, ${species.size} especies`);
  // Ningún equipo de M-C vale en Reg. G (otro simulador, otras reglas).
  const regg = showdown.forFormat(REGG);
  assert.ok(regg.TeamValidator.get(REGG).validateTeam(regg.Teams.unpack(data.teams[0][1])));
});

const mdPool = path.join(root, rules.formats[MD].pool);
test('M-D provisional: equipos legales, con lo que M-C prohíbe, y red prestada con la misma Pokédex', {skip: skipNext || (fs.existsSync(mdPool) ? false : 'falta la colección local de M-D')}, () => {
  const {Teams, TeamValidator} = showdown.forFormat(MD);
  const data = JSON.parse(fs.readFileSync(mdPool, 'utf8'));
  assert.deepEqual([data.format, data.source, data.teams.length], [MD, 'provisional', 200]);
  assert.equal(new Set(data.teams.map(t => t[1].split(']').sort().join(']'))).size, 200, 'sin repetidos');
  const [md, mc] = [MD, MC].map(id => TeamValidator.get(id));
  let only = 0;
  for (const [, packed] of data.teams) {
    assert.equal(md.validateTeam(Teams.unpack(packed)), null, packed.slice(0, 80));
    if (mc.validateTeam(Teams.unpack(packed))) only++;
  }
  assert.ok(only > 50, `${only} equipos usan algo prohibido en M-C`);
  assert.equal(rules.formats[MD].modelFormat, MC);
  const dex = id => fs.readFileSync(path.join(root, `vgc_ai/resources/dex-${id}.json`), 'utf8');
  assert.equal(dex(MD), dex(MC), 'la red de M-C solo vale en M-D mientras la Pokédex sea la misma');
});

test('partidas completas de M-C con megaevolución; M-A y Reg. G siguen practicándose', {skip: skipPool}, () => {
  const {play} = require('../../sim/practice.cjs');
  const {Dex, Teams} = showdown.forFormat(MC);
  const mc = JSON.parse(fs.readFileSync(mcPool, 'utf8')).teams;
  const withMega = mc.findIndex(([, packed]) => Teams.unpack(packed).slice(0, 2).some(set => Dex.items.get(set.item).megaStone));
  assert.ok(withMega >= 0);
  const mega = list => Math.max(0, list.findIndex(o => o.includes('Megaevolución')));
  const run = (teams, format, chooser) => {
    let state = play({teams, format});
    assert.equal(state.format, format);
    state = play({selection: [0, 1, 2, 3]});
    let megas = 0;
    for (let n = 0; n < 300 && !state.ended; n++) {
      const tries = [state.options.map(list => chooser(list))];
      for (let x = 0; x < (state.options[0]?.length || 1); x++) for (let y = 0; y < (state.options[1]?.length || 1); y++) tries.push([x, y].slice(0, state.options.length));
      for (const selection of tries) { state = play({selection}); if (!state.error) break; }
      assert.equal(state.error, '');
      megas += state.log.filter(line => / megaevoluciona$/.test(line)).length;
    }
    assert.equal(state.ended, true);
    return megas;
  };
  assert.ok(run([mc[withMega][1], mc[(withMega + 1) % mc.length][1]], MC, mega) > 0, 'megaevoluciona en M-C');
  run([mc[5][1], mc[6][1]], MC, () => 0);
  const ma = JSON.parse(fs.readFileSync(path.join(root, rules.formats[MA].pool), 'utf8')).teams;
  run([ma[0][1], ma[1][1]], MA, () => 0);
  const regg = JSON.parse(fs.readFileSync(path.join(root, 'data/pool.json'), 'utf8')).teams;
  run([regg[0][1], regg[1][1]], REGG, () => 0);
  assert.throws(() => play({teams: [mc[0][1], mc[1][1]], format: MA}), /incompatible/);
});

test('nadie empieza con la habilidad de su megaevolución y la partida guardada se reproduce', {skip: skipPool}, () => {
  const {Game, play} = require('../../sim/practice.cjs');
  const {Teams, Dex} = showdown.forFormat(MC);
  const pool = JSON.parse(fs.readFileSync(mcPool, 'utf8')).teams.map(t => t[1]);
  const legal = set => Object.values(Dex.species.get(set.species).abilities).includes(Dex.abilities.get(set.ability).name);
  for (let i = 0; i < 40; i += 2) {
    const given = [pool[i], pool[i + 1]], {teams} = new Game({teams: given, format: MC, seed: [i + 1, 2, 3, 4]});
    teams.forEach((team, side) => {
      const before = Teams.unpack(given[side]), after = Teams.unpack(team);
      assert.ok(after.every(legal), team);
      assert.deepEqual(after.map(s => ({...s, ability: ''})), before.map(s => ({...s, ability: ''})), 'solo cambia la habilidad');
    });
  }
  // Charizard con Mega Y no trae el sol hasta megaevolucionar.
  const index = pool.findIndex(t => /Charizard\|[^|]*\|charizarditey\|/i.test(t));
  assert.ok(index >= 0);
  const team = Teams.unpack(pool[index]).map(s => s.species === 'Charizard' ? {...s, ability: 'Drought'} : s);
  const first = play({teams: [Teams.pack(team), pool[1]], format: MC});
  const at = team.findIndex(s => s.species === 'Charizard');
  let state = play({selection: [at, ...[0, 1, 2, 3, 4, 5].filter(i => i !== at)].slice(0, 4)});
  assert.ok(!state.log.some(l => /^Tú · Charizard.*(sol|Drought)/i.test(l)));
  assert.equal(require('../../sim/practice.cjs').current().battle.p1.active[0].ability, 'blaze');
  for (let n = 0; n < 4 && !state.ended; n++) state = play({selection: state.options.map(() => 0)});
  const game = require('../../sim/practice.cjs').current();
  assert.deepEqual(Game.replay(first.teams, state.record).log, game.log);
});

test('calculadora con el simulador de M-C', {skip: skipNext}, () => {
  const {calc} = require('../../sim/calc.cjs');
  const r = calc({format: MC, attacker: {text: TEAM.split('\n\n')[0]}, defender: {text: TEAM.split('\n\n')[1]}, move: 'Heat Wave', field: {spread: true}});
  assert.ok(r.percent[0] > 0 && r.percent[1] >= r.percent[0], JSON.stringify(r.percent));
});

test('las revisiones grabadas con 0.11.11 se reproducen igual con el registro por reglamento', {skip: skipNext || (fs.existsSync(path.join(root, 'data/sim-baseline-0.11.11.json')) ? false : 'falta data/sim-baseline-0.11.11.json')}, () => {
  const out = JSON.parse(execFileSync(process.execPath, ['--max-old-space-size=400', path.join(root, 'sim/check-sim.cjs'), '--compare', path.join(root, 'data/sim-baseline-0.11.11.json')], {encoding: 'utf8', cwd: root}));
  assert.deepEqual(out.compare.differing, []);
  assert.equal(out.compare.identical, out.compare.games);
  for (const id of [REGG, MA]) assert.equal(out.formats[id].invalid, 0, id);
});
