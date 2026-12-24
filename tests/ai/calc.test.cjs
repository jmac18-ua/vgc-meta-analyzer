// 21 · Calculadora de daño: rangos y supuestos, contrastados con turnos reales del simulador.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const hasSim = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown'));
const skip = hasSim ? false : 'falta sim/node_modules';
const REGG = 'gen9vgc2024regg', MA = 'gen9championsvgc2026regma';

const SETS = {
  flutter: 'Flutter Mane @ Choice Specs\nAbility: Protosynthesis\nLevel: 50\nTera Type: Fairy\nEVs: 4 HP / 252 SpA / 252 Spe\nTimid Nature\n- Moonblast\n- Shadow Ball\n- Dazzling Gleam\n- Protect',
  amoonguss: 'Amoonguss\nAbility: Regenerator\nLevel: 50\nTera Type: Water\nEVs: 236 HP / 156 Def / 116 SpD\nRelaxed Nature\n- Splash',
  rillaboom: 'Rillaboom\nAbility: Overgrow\nLevel: 50\nTera Type: Water\nEVs: 252 HP / 4 Def / 252 SpD\nCareful Nature\n- Splash',
  urshifu: 'Urshifu-Rapid-Strike @ Mystic Water\nAbility: Unseen Fist\nLevel: 50\nTera Type: Water\nEVs: 4 HP / 252 Atk / 252 Spe\nAdamant Nature\n- Surging Strikes\n- Aqua Jet\n- Close Combat\n- Protect',
  gholdengo: 'Gholdengo\nAbility: Good as Gold\nLevel: 50\nTera Type: Steel\nEVs: 252 HP / 4 Def / 252 SpD\nCalm Nature\n- Splash',
  garchomp: 'Garchomp\nAbility: Rough Skin\nLevel: 50\nEVs: 2 HP / 32 Atk / 32 Spe\nJolly Nature\n- Splash',
  charizard: 'Charizard @ Charizardite Y\nAbility: Blaze\nLevel: 50\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Heat Wave\n- Solar Beam\n- Protect\n- Overheat',
  kingambit: 'Kingambit\nAbility: Defiant\nLevel: 50\nEVs: 32 HP / 32 Atk / 2 Def\nAdamant Nature\n- Splash',
};

/** Juega un turno real: p1a usa `move` (contra p2a si es de un objetivo); el resto usa Splash. */
function realDamage(format, attacker, defenders, move, seed, megaEvolve) {
  const {Teams} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
  const {Battle} = require(path.join(root, 'sim/node_modules/pokemon-showdown/dist/sim/battle'));
  const splash = 'Magikarp\nAbility: Swift Swim\nLevel: 50\n- Splash';
  const pack = texts => Teams.pack(texts.map(t => Teams.import(t)[0]));
  const battle = new Battle({formatid: format, seed});
  battle.setPlayer('p1', {team: pack([attacker, splash, splash, splash])});
  battle.setPlayer('p2', {team: pack([...defenders, splash, splash, splash].slice(0, 4))});
  if (battle.requestState === 'teampreview') { battle.choose('p1', 'team 1234'); battle.choose('p2', 'team 1234'); }
  const index = battle.p1.active[0].moves.indexOf(battle.dex.moves.get(move).id) + 1;
  const single = ['normal', 'any', 'adjacentFoe'].includes(battle.dex.moves.get(move).target);
  battle.choose('p1', `move ${index}${single ? ' 1' : ''}${megaEvolve ? ' mega' : ''}, move 1`);
  battle.choose('p2', 'move 1, move 1');
  // Daño del golpe leído del registro: primera línea -damage sin [from] (excluye quemaduras y otros residuales).
  return battle.p2.active.slice(0, defenders.length).map((p, i) => {
    const slot = 'p2' + 'ab'[i] + ': ';
    const line = battle.log.find(l => l.startsWith('|-damage|' + slot) && !l.includes('[from]') && !l.endsWith('/100') && !/\/100 /.test(l));
    if (!line) return 0;
    const hp = line.split('|')[3].split(' ')[0];
    return p.maxhp - (hp === '0' ? 0 : Number(hp.split('/')[0]));
  });
}

test('cada daño real del simulador está entre las tiradas calculadas', {skip}, () => {
  const {calc} = require('../../sim/calc.cjs');
  const cases = [
    {format: REGG, attacker: SETS.flutter, defenders: [SETS.amoonguss], move: 'Moonblast'},
    {format: REGG, attacker: SETS.flutter, defenders: [SETS.amoonguss, SETS.rillaboom], move: 'Dazzling Gleam'},
    {format: MA, attacker: SETS.charizard, defenders: [SETS.garchomp, SETS.kingambit], move: 'Heat Wave', mega: true},
  ];
  for (const c of cases) {
    const results = c.defenders.map(defender => calc({format: c.format, attacker: {text: c.attacker, mega: !!c.mega},
      defender: {text: defender}, move: c.move, field: {spread: c.defenders.length > 1}}));
    for (let seed = 1; seed <= 12; seed++) {
      const dealt = realDamage(c.format, c.attacker, c.defenders, c.move, [seed, 7, 11, 13], c.mega);
      dealt.forEach((damage, i) => {
        const r = results[i];
        // Si el defensor se debilita, el daño real queda limitado a sus PS.
        const ko = damage === r.maxhp && Math.max(...r.rolls, ...r.critRolls) >= damage;
        const {Dex} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
        const miss = damage === 0 && Dex.moves.get(c.move).accuracy !== true && Dex.moves.get(c.move).accuracy < 100;
        assert.ok(r.rolls.includes(damage) || r.critRolls.includes(damage) || ko || miss,
          `${c.move} → ${r.defender.species}: ${damage} fuera de ${r.rolls.join(',')} / ${r.critRolls.join(',')}`);
      });
    }
  }
});

test('modificadores, campo, inmunidades, megas, teracristal y probabilidad de derrota', {skip}, () => {
  const {calc, UserError} = require('../../sim/calc.cjs');
  const base = {format: REGG, attacker: {text: SETS.flutter}, defender: {text: SETS.amoonguss}, move: 'Moonblast'};
  const plain = calc(base);
  assert.equal(plain.rolls.length, 16);
  assert.ok(plain.rolls.every((r, i) => i === 0 || r >= plain.rolls[i - 1]), 'tiradas ordenadas');
  assert.ok(plain.critRolls[0] > plain.rolls[15] * 1.2, 'crítico ×1,5');
  assert.ok(plain.ko.every((k, i) => i === 0 || k.chance >= plain.ko[i - 1].chance));
  const boosted = calc({...base, attacker: {text: SETS.flutter, boosts: {spa: 1}}});
  assert.ok(boosted.rolls[15] > plain.rolls[15] * 1.4);
  const screen = calc({...base, field: {lightscreen: true}});
  assert.ok(screen.rolls[15] < plain.rolls[15] * 0.7, 'Pantalla de luz en dobles');
  const tera = calc({...base, attacker: {text: SETS.flutter, tera: true}});
  assert.equal(tera.attacker.tera, 'Fairy');
  assert.ok(tera.rolls[15] > plain.rolls[15], 'teracristal del mismo tipo aumenta el STAB');
  const halfHp = calc({...base, defender: {text: SETS.amoonguss, hp: 30}});
  assert.ok(halfHp.ko[0].chance > plain.ko[0].chance);
  assert.equal(calc({...base, defender: {text: SETS.gholdengo}, attacker: {text: SETS.urshifu}, move: 'Close Combat'}).immune, true);
  const rain = calc({format: REGG, attacker: {text: SETS.urshifu}, defender: {text: SETS.amoonguss}, move: 'Aqua Jet', field: {weather: 'rain'}});
  const dry = calc({format: REGG, attacker: {text: SETS.urshifu}, defender: {text: SETS.amoonguss}, move: 'Aqua Jet'});
  assert.ok(rain.rolls[15] > dry.rolls[15] * 1.4);
  assert.equal(rain.weather, 'raindance');

  const mega = calc({format: MA, attacker: {text: SETS.charizard, mega: true}, defender: {text: SETS.garchomp}, move: 'Heat Wave'});
  assert.equal(mega.attacker.species, 'Charizard-Mega-Y');
  assert.equal(mega.weather, 'sunnyday', 'Sequía de la mega');
  assert.ok(mega.assumptions.some(a => /megaevolución/.test(a)));
  assert.throws(() => calc({format: MA, attacker: {text: SETS.charizard, tera: true}, defender: {text: SETS.garchomp}}), UserError);
  // 02c: M-C usa Showdown master (sim/vendor) y ya calcula; un reglamento desconocido sigue siendo un error del usuario
  assert.throws(() => calc({format: 'gen9championsvgc2026regmz', attacker: {text: SETS.charizard}, defender: {text: SETS.garchomp}}), UserError);
  assert.throws(() => calc({...base, move: 'Movimiento Falso'}), UserError);
  assert.throws(() => calc({...base, attacker: {text: SETS.flutter, boosts: {spa: 9}}}), UserError);
});

test('la bonificación única de la Tera Astral se aplica a las 16 tiradas', {skip}, () => {
  const {calc} = require('../../sim/calc.cjs');
  const result = calc({format: REGG, attacker: {text: 'Flutter Mane\nAbility: Protosynthesis\nTera Type: Stellar\n- Moonblast', tera: true}, defender: {text: SETS.amoonguss}, move: 'Moonblast'});
  assert.deepEqual(result.rolls, [...result.rolls].sort((a, b) => a - b));
  assert.ok(result.percent[0] < result.percent[1]);
});

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('ruta POST /api/calc', {skip: skip || (fs.existsSync(path.join(root, 'node_modules/express')) ? false : 'falta express')}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-calc-'));
  process.env.VGC_OWN_TEAMS = path.join(dir, 'own-teams.json');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  const post = async body => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/calc`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return {status: r.status, body: await r.json()};
  };
  const ok = await post({format: REGG, attacker: {text: SETS.flutter}, defender: {text: SETS.amoonguss}, move: 'Moonblast'});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.rolls.length, 16);
  assert.equal((await post({format: REGG, attacker: {text: 'nada'}, defender: {text: SETS.amoonguss}})).status, 400);
  assert.equal((await post({format: 'gen9ou'})).status, 400);
});

test('tipo final, varios golpes, críticos seguros y habilidades que anulan un tipo', {skip}, () => {
  const {calc} = require('../../sim/calc.cjs');
  const text = (species, ability, move, item = '') => `${species}${item && ' @ ' + item}\nAbility: ${ability}\nLevel: 50\n- ${move}`;
  const run = (attacker, defender, move, field = {}) => calc({format: REGG, attacker: {text: attacker}, defender: {text: defender}, move, field});
  const dragonite = text('Dragonite', 'Inner Focus', 'Splash'), incineroar = text('Incineroar', 'Blaze', 'Splash');
  const pixie = run(text('Sylveon', 'Pixilate', 'Hyper Voice'), dragonite, 'Hyper Voice'), plain = run(text('Sylveon', 'Cute Charm', 'Hyper Voice'), dragonite, 'Hyper Voice');
  assert.deepEqual([pixie.type, plain.type], ['Fairy', 'Normal']);
  assert.ok(pixie.rolls[0] > plain.rolls[15] * 2, 'Piel Feérica: Hada, STAB y superefectivo');
  assert.equal(run(text('Pelipper', 'Drizzle', 'Weather Ball'), incineroar, 'Weather Ball', {weather: 'rain'}).type, 'Water');
  assert.equal(run(text('Ogerpon-Wellspring', 'Water Absorb', 'Ivy Cudgel', 'Wellspring Mask'), incineroar, 'Ivy Cudgel').type, 'Water');
  // Coincide con el total que quita en un turno real: tres golpes, siempre críticos.
  const surging = run(SETS.urshifu, SETS.amoonguss, 'Surging Strikes'), one = realDamage(REGG, SETS.urshifu, [SETS.amoonguss], 'Surging Strikes', [1, 7, 11, 13])[0];
  assert.deepEqual(surging.rolls, surging.critRolls);
  assert.ok(surging.rolls[0] <= one * 3 * 1.18 && surging.rolls[15] >= one * 3 * .85 && surging.assumptions.some(a => /Suma 3 golpes/.test(a)));
  for (const [move, user, foe, ability] of [['Thunderbolt', 'Raichu', 'Jolteon', 'Volt Absorb'], ['Surf', 'Pelipper', 'Gastrodon', 'Storm Drain'], ['Heat Wave', 'Charizard', 'Arcanine', 'Flash Fire'],
    ['Hyper Voice', 'Sylveon', 'Kommo-o', 'Soundproof'], ['Earthquake', 'Garchomp', 'Rotom-Wash', 'Levitate']]) {
    assert.equal(run(text(user, '', move), text(foe, ability, 'Splash'), move).immune, true, ability);
  }
  assert.equal(run(text('Raichu', '', 'Thunderbolt'), text('Jolteon', 'Quick Feet', 'Splash'), 'Thunderbolt').immune, false);
  assert.equal(run(text('Haxorus', 'Mold Breaker', 'Surf'), text('Gastrodon', 'Storm Drain', 'Splash'), 'Surf').immune, false, 'Rompemoldes');
});
