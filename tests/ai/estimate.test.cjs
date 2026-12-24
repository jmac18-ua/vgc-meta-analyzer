// 14 · Daño estimado en la práctica: no usa datos ocultos del rival, no altera la partida y acierta el intervalo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const skip = fs.existsSync(path.join(root, 'sim/node_modules/pokemon-showdown')) ? false : 'falta sim/node_modules';
const REGG = 'gen9vgc2024regg';
const mon = (species, moves, extra = {}) => ({name: species, species, level: 50, nature: 'Serious', ability: '', item: '', evs: {}, ivs: {}, moves, ...extra});
const filler = ['Pelipper', 'Torkoal', 'Whimsicott', 'Dondozo'].map(s => mon(s, ['Protect']));

function start(mine, foes) {
  const {Game} = require('../../sim/practice.cjs');
  const {Teams} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
  const game = new Game({teams: [mine, foes].map(t => Teams.pack([...t, ...filler])), format: REGG, seed: [1, 2, 3, 4], validate: false});
  game.apply('p1', 'team 1234');
  game.apply('p2', 'team 1234');
  return game;
}
const attackers = [mon('Flutter Mane', ['Moonblast', 'Dazzling Gleam', 'Protect', 'Shadow Ball'], {ability: 'Protosynthesis', nature: 'Modest', evs: {spa: 252}}),
  mon('Urshifu-Rapid-Strike', ['Surging Strikes', 'Close Combat', 'Aqua Jet', 'Protect'], {ability: 'Unseen Fist', evs: {atk: 252}})];
const find = (state, slot, name, target = 0) => state.acts[slot].find(a => a.name === name && a.target === target && !a.mod);

test('la estimación no revela reparto, objeto ni habilidad ocultos', {skip}, () => {
  const foes = hidden => [mon('Dragonite', ['Protect'], hidden), mon('Snorlax', ['Protect'], {ability: 'Immunity'})];
  const seen = [{ability: 'Inner Focus'}, {ability: 'Multiscale', item: 'Assault Vest', nature: 'Careful', evs: {hp: 252, spd: 252}}]
    .map(h => start(attackers, foes(h)).state().acts.map(l => l.map(a => a.dmg)));
  assert.deepEqual(seen[0], seen[1]);
  assert.ok(find(start(attackers, foes({ability: 'Multiscale'})).state(), 0, 'Moonblast', 1).dmg[0].max > 0);
});

test('Ilusión se estima como el Pokémon que se ve', {skip}, () => {
  const {Teams} = require(path.join(root, 'sim/node_modules/pokemon-showdown'));
  const {Game} = require('../../sim/practice.cjs');
  const view = first => {
    const foes = [first, mon('Snorlax', ['Protect'], {ability: 'Immunity'}), mon('Pelipper', ['Protect']), mon('Dragonite', ['Protect'], {ability: 'Inner Focus'})];
    const game = new Game({teams: [Teams.pack([...attackers, ...filler]), Teams.pack(foes)], format: REGG, seed: [1, 2, 3, 4], validate: false});
    game.apply('p1', 'team 1234');
    game.apply('p2', 'team 1234');
    return game;
  };
  const zoroark = view(mon('Zoroark', ['Protect'], {ability: 'Illusion'}));
  assert.equal(zoroark.battle.p2.active[0].illusion.name, 'Dragonite');
  const real = start(attackers, [mon('Dragonite', ['Protect'], {ability: 'Inner Focus'}), mon('Snorlax', ['Protect'], {ability: 'Immunity'})]);
  assert.deepEqual(find(zoroark.state(), 0, 'Moonblast', 1).dmg, find(real.state(), 0, 'Moonblast', 1).dmg);
});

test('ataques de área, varios golpes, estado y compañero', {skip}, () => {
  const state = start(attackers, [mon('Dragonite', ['Protect'], {ability: 'Inner Focus'}), mon('Snorlax', ['Protect'], {ability: 'Immunity'})]).state();
  assert.deepEqual(find(state, 0, 'Dazzling Gleam').dmg.map(d => d.to), ['Dragonite', 'Snorlax']);
  assert.equal(find(state, 0, 'Protect').dmg, undefined);
  assert.equal(find(state, 0, 'Shadow Ball', 2).dmg[0].max, 0, 'inmune por tipo');
  assert.equal(state.acts[0].find(a => a.target < 0)?.dmg, undefined);
  const strikes = find(state, 1, 'Surging Strikes', 2).dmg[0], jet = find(state, 1, 'Aqua Jet', 2).dmg[0];
  assert.ok(strikes.max > jet.max * 2, 'suma los tres golpes');
  for (const l of state.acts) for (const a of l) for (const d of a.dmg || []) assert.ok(d.min <= d.max && d.hp === 100);
});

test('coincide con lo que ocurre y no cambia la partida', {skip}, () => {
  const play = estimate => {
    const game = start(attackers, [mon('Dragonite', ['Roost'], {ability: 'Inner Focus'}), mon('Snorlax', ['Curse'], {ability: 'Immunity'})]);
    if (estimate) for (let i = 0; i < 3; i++) game.state();
    const dmg = find(game.state(), 0, 'Moonblast', 2).dmg[0];
    game.apply('p1', 'move moonblast 2, move protect');
    game.apply('p2', 'move 1, move 1');
    return {game, dmg};
  };
  const a = play(false), b = play(true);
  assert.deepEqual(a.game.log, b.game.log);
  const saved = g => JSON.stringify(g.battle.toJSON()).replace(/\|t:\|\d+/g, ''); // sin la hora del registro
  assert.equal(saved(a.game), saved(b.game));
  const lost = Number(/Snorlax pierde (\d+) %/.exec(a.game.log.join('\n'))[1]);
  assert.ok(lost >= a.dmg.min && lost <= a.dmg.max, `${lost} fuera de ${a.dmg.min}–${a.dmg.max}`);
});

test('una habilidad que anula el ataque solo cuenta cuando ya se conoce', {skip}, () => {
  const mine = [mon('Raichu', ['Thunderbolt', 'Fake Out'], {ability: 'Static'}), mon('Pelipper', ['Surf'], {ability: 'Keen Eye'})];
  const foes = ability => [mon('Jolteon', ['Protect'], {ability}), mon('Snorlax', ['Protect'], {ability: 'Immunity'})];
  const hit = (game, name, slot = 0) => find(game.state(), slot, name, name === 'Surf' ? 0 : 1).dmg[0];
  const game = start(mine, foes('Volt Absorb')), other = start(mine, foes('Quick Feet'));
  assert.ok(hit(game, 'Thunderbolt').max > 0);
  assert.deepEqual(hit(game, 'Thunderbolt'), hit(other, 'Thunderbolt'), 'no la delata');
  game.revealed.Jolteon = {moves: [], ability: 'Volt Absorb'};
  const before = JSON.stringify(game.battle.toJSON());
  assert.deepEqual(hit(game, 'Thunderbolt'), {to: 'Jolteon', slot: 1, min: 0, max: 0, hp: 100, blocked: true});
  assert.ok(hit(game, 'Fake Out').max > 0, 'los demás tipos siguen igual');
  assert.equal(JSON.stringify(game.battle.toJSON()), before);
  // Campo Psíquico: es público y anula los ataques con prioridad contra quien pisa el suelo.
  game.battle.field.setTerrain('psychicterrain', game.battle.p1.active[0]);
  assert.equal(hit(game, 'Fake Out').blocked, true);
  assert.ok(hit(game, 'Surf', 1).max > 0);
});
