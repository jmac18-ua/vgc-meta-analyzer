'use strict';
// Explicación de las partidas reales (14): se monta solo con lo que ve el jugador y debe dar lo mismo que la práctica.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {LiveCopilot} = require('../../sim/live.cjs');

const root = path.resolve(__dirname, '../..');
const MC = 'gen9championsvgc2026regmc', REGG = 'gen9vgc2024regg';
const install = path.join(root, 'sim/vendor/pokemon-showdown-71f3f31');
const skip = fs.existsSync(install) ? false : 'falta el simulador de Champions';
const side = (active, mons, conditions = []) => ({active, conditions, mons: Object.fromEntries(mons.map(m => [m.name, {
  species: m.name, level: 50, hp: 1, status: '', types: [], boosts: {}, tera: '', paradox: '', item: '', ability: '', moves: [], ...m}]))});
const mon = (name, item, ability, moves, stats, hp, active) => ({ident: 'p1: ' + name, details: name + ', L50', condition: `${hp}/${hp}`, active, item, ability, baseAbility: ability, moves, stats});
const act = (...moves) => ({moves: moves.map(([move, id, target]) => ({move, id, pp: 8, maxpp: 8, target}))});

function room(foes = {}) {
  const request = {rqid: 5, active: [act(['Dragon Claw', 'dragonclaw', 'normal'], ['Earthquake', 'earthquake', 'allAdjacent'], ['Protect', 'protect', 'self']), act(['Sludge Bomb', 'sludgebomb', 'normal'], ['Fake Out', 'fakeout', 'normal'])],
    side: {id: 'p1', name: 'x', pokemon: [
      mon('Garchomp', 'lifeorb', 'roughskin', ['dragonclaw', 'earthquake', 'protect'], {atk: 182, def: 115, spa: 90, spd: 105, spe: 169}, 185, true),
      mon('Sneasler', 'focussash', 'unburden', ['sludgebomb', 'fakeout'], {atk: 182, def: 80, spa: 60, spd: 100, spe: 189}, 157, true),
      mon('Incineroar', 'sitrusberry', 'intimidate', ['flareblitz'], {atk: 135, def: 110, spa: 100, spd: 110, spe: 80}, 202, false),
      mon('Rillaboom', 'miracleseed', 'grassysurge', ['fakeout'], {atk: 177, def: 110, spa: 80, spd: 90, spe: 105}, 207, false)]}};
  const state = {weather: '', terrain: '', trick_room: false, mine: side(['Garchomp', 'Sneasler'], request.side.pokemon.map(p => ({name: p.ident.slice(4)}))),
    foes: side(['Kingambit', 'Salamence'], [{name: 'Kingambit'}, {name: 'Salamence'}]), ...foes};
  return {format: MC, request, state};
}

test('daño, inmunidad, aliado y Banda Focus, con las estadísticas de la petición', {skip}, () => {
  const {briefing} = require('../../sim/briefing.cjs');
  const usual = name => ({Kingambit: {moves: ['Low Kick', 'Kowtow Cleave']}, Salamence: {moves: ['Draco Meteor']}})[name];
  const {options, threats} = briefing({...room(), usual, choices: ['move 1 2, move 1 1', 'move 2, move 2 1', 'switch 3, move 2 1']});
  const [claw, bomb] = options[0];
  assert.deepEqual([claw.pokemon, claw.slot, claw.damage[0].to], ['Garchomp', 0, 'Salamence']);
  assert.ok(claw.damage[0].min > 40 && claw.damage[0].max > claw.damage[0].min);
  assert.deepEqual([bomb.damage[0].to, bomb.damage[0].max, bomb.damage[0].ko], ['Kingambit', 0, ''], 'Veneno contra Acero');
  // Terremoto: a los dos rivales (Salamence vuela) y también al aliado, que lo aguanta con su Banda Focus.
  const quake = options[1][0];
  assert.deepEqual(quake.damage.map(d => [d.to, d.max > 0]), [['Kingambit', true], ['Salamence', false]]);
  assert.equal(quake.ally.to, 'Sneasler');
  assert.ok(quake.ally.max >= 100 && quake.ally.holds && !quake.ally.ko);
  assert.deepEqual([options[2][0].kind, options[2][0].pokemon], ['switch', 'Incineroar']);
  assert.ok(options[2][0].threats.length === 2, 'quien entra recibe de los dos');
  const mine = threats.find(t => t.pokemon === 'Garchomp').from.find(h => h.from === 'Salamence');
  assert.deepEqual([mine.move, mine.basis], ['Draco Meteor', 'guess']);
});

test('lo visto manda sobre la hoja y la hoja sobre lo supuesto', {skip}, () => {
  const {briefing} = require('../../sim/briefing.cjs');
  const usual = () => ({moves: ['Draco Meteor']});
  const from = extra => briefing({...room(extra.foes), usual, choices: ['move 3, move 2 1'], sheet: extra.sheet}).threats[0].from.find(h => h.from === 'Salamence');
  assert.equal(from({}).basis, 'guess');
  const sheet = [{species: 'Salamence', item: 'Salamencite', ability: 'Intimidate', moves: ['Hyper Voice', 'Flamethrower']}];
  assert.deepEqual([from({sheet}).move, from({sheet}).basis], ['Hyper Voice', 'sheet']);
  const foes = {foes: side(['Kingambit', 'Salamence'], [{name: 'Kingambit'}, {name: 'Salamence', moves: ['hypervoice']}])};
  assert.equal(from({sheet, foes}).basis, 'seen');
});

test('un ataque con turno de carga no tapa la amenaza inmediata', {skip}, () => {
  const {briefing} = require('../../sim/briefing.cjs');
  const usual = name => name === 'Salamence' ? {moves: ['Solar Beam', 'Dragon Claw']} : null;
  const hits = weather => briefing({...room({weather, mine: undefined}), state: {...room().state, weather}, usual, choices: ['move 3, move 2 1']})
    .threats.find(t => t.pokemon === 'Sneasler').from.filter(h => h.from === 'Salamence');
  for (const h of hits('')) assert.equal(Boolean(h.charge), h.move === 'Solar Beam');
  assert.ok(hits('').some(h => h.move === 'Dragon Claw'), 'siempre aparece lo que puede hacer este turno');
  assert.ok(hits('sunnyday').every(h => !h.charge));
});

test('velocidad: Viento Afín, Espacio Raro y lo que no se puede saber', {skip}, () => {
  const {briefing} = require('../../sim/briefing.cjs');
  const order = extra => Object.fromEntries(briefing({...room(extra), choices: ['move 3, move 2 1']}).speeds.map(s => [s.mon + '-' + s.foe, s.first]));
  assert.equal(order({})['Garchomp-Kingambit'], 'me');
  assert.equal(order({})['Garchomp-Salamence'], 'me', '169 supera el máximo de Salamence, 167');
  const slow = room();
  slow.request.side.pokemon[0].stats.spe = 140;
  assert.equal(briefing({...slow, choices: ['move 3, move 2 1']}).speeds.find(s => s.mon === 'Garchomp' && s.foe === 'Salamence').first, 'unsure');
  assert.equal(order({trick_room: true})['Garchomp-Kingambit'], 'foe');
  const wind = side(['Kingambit', 'Salamence'], [{name: 'Kingambit'}, {name: 'Salamence'}], ['tailwind']);
  assert.equal(order({foes: wind})['Garchomp-Salamence'], 'foe');
});

test('huecos vacíos, cambio obligado y vista previa', {skip}, () => {
  const {briefing} = require('../../sim/briefing.cjs');
  const base = room({foes: side([null, 'Salamence'], [{name: 'Kingambit', hp: 0}, {name: 'Salamence', hp: 0.4}])});
  const alone = briefing({...base, choices: ['move 2, move 2 2']});
  assert.deepEqual(alone.options[0][0].damage.map(d => d.to), ['Salamence']);
  assert.equal(alone.options[0][1].damage[0].hp, 40);
  const forced = briefing({...base, request: {...base.request, active: undefined, forceSwitch: [true, false]}, choices: ['switch 3, pass']});
  assert.deepEqual([forced.options[0].length, forced.speeds, forced.threats], [1, [], []]);
  assert.equal(briefing({...base, request: {...base.request, teamPreview: true}, choices: ['team 1234']}), null);
});

test('sala: la explicación acompaña a la sugerencia y cada reglamento arranca su red', {skip}, async () => {
  const started = [], {request, state} = room();
  class Agent {
    async start(format) { this.format = format; started.push(format); }
    async reset() {}
    async feed() { return {type: 'suggestion', rqid: 5, turn: 1, kind: 'move', win_prob: 0.5, state: this.format === MC ? state : undefined, options: [{choice: 'move 1 2, move 1 1', text: 'a | b', prob: 0.7}]}; }
    close() { this.closed = true; }
  }
  const live = new LiveCopilot({Agent, settleMs: 5});
  const open = async (id, extra = '') => {
    live.ingest(`>${id}\n|init|battle\n${extra}|request|${JSON.stringify(request)}`);
    live.allow(id, true);
    await new Promise(r => setTimeout(r, 30)); await live.queue;
    return live.view().find(r => r.room === id).current;
  };
  const sheet = '|showteam|p2|Salamence||Salamencite|Intimidate|HyperVoice,Flamethrower|Modest|||||50|\n';
  const mc = await open(`battle-${MC}bo3-1`, sheet);
  assert.equal(mc.options[0].slots.length, 2);
  assert.ok(mc.sheet && mc.threats[0].from.some(h => h.basis === 'sheet'));
  const g = await open(`battle-${REGG}-2`);
  assert.equal(g.options[0].slots, undefined, 'sin estado, la sugerencia se da igual');
  await open(`battle-${MC}-3`);
  assert.deepEqual(started, [MC, REGG, MC]);
  live.close();
});
