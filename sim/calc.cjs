'use strict';
// Calculadora de daño (21) sobre el propio simulador: usa battle.actions.getDamage con las 16 tiradas
// fijadas a mano, de modo que objetos, habilidades, clima, megas y teracristal se aplican como en combate.
//   stdin  -> {format, attacker:{set|text, boosts, status, tera, mega}, defender:{...,hp}, move, field:{...}}
//   stdout <- {rolls, critRolls, hp, maxhp, percent:[min,max], ko, assumptions, ...} | {failure}
const showdown = require('./showdown.cjs');           // simulador de cada reglamento (02c)
const rules = require('../vgc_ai/resources/formats.json');
const {prepare, blocked} = require('./estimate.cjs');

class UserError extends Error {}
const BOOSTS = ['atk', 'def', 'spa', 'spd', 'spe'];
const WEATHER = {sun: 'sunnyday', rain: 'raindance', sand: 'sandstorm', snow: 'snowscape'};
const TERRAIN = {electric: 'electricterrain', grassy: 'grassyterrain', psychic: 'psychicterrain', misty: 'mistyterrain'};
const LABEL = {sunnyday: 'sol', raindance: 'lluvia', sandstorm: 'tormenta de arena', snowscape: 'nieve',
  electricterrain: 'campo eléctrico', grassyterrain: 'campo de hierba', psychicterrain: 'campo psíquico', mistyterrain: 'campo de niebla'};

function readSet(side, label, Teams) {
  if (!side || typeof side !== 'object') throw new UserError(`Falta el ${label}.`);
  let set = side.set;
  if (typeof side.text === 'string') set = (Teams.import(side.text.slice(0, 4000)) || [])[0];
  if (typeof side.packed === 'string') set = (Teams.unpack(side.packed.slice(0, 4000)) || [])[0];
  if (!set || !set.species) throw new UserError(`No se reconoce el set del ${label}.`);
  return {...set, moves: Array.isArray(set.moves) && set.moves.length ? set.moves : ['Splash'], level: Number(set.level) || 50};
}

function setup(battle, pokemon, side, label) {
  const boosts = side.boosts && typeof side.boosts === 'object' ? side.boosts : {};
  for (const stat of BOOSTS) {
    const value = Number(boosts[stat] || 0);
    if (!Number.isInteger(value) || value < -6 || value > 6) throw new UserError(`Modificador de ${stat} del ${label} fuera de rango (-6 a 6).`);
    pokemon.boosts[stat] = value;
  }
  if (side.mega) {
    if (!battle.actions.canMegaEvo(pokemon)) throw new UserError(`El ${label} no puede megaevolucionar con ese objeto.`);
    battle.actions.runMegaEvo(pokemon);
  }
  if (side.tera) {
    if (!pokemon.canTerastallize) throw new UserError(`El ${label} no puede teracristalizar en este reglamento.`);
    battle.actions.terastallize(pokemon);
  }
  if (side.status) {
    if (!['brn', 'par', 'psn', 'tox', 'slp', 'frz'].includes(side.status)) throw new UserError('Estado desconocido.');
    pokemon.setStatus(side.status, pokemon, null, true);
  }
}

/** Crea un combate de dobles del reglamento con los dos sets frente a frente. */
function arena(format, attackerSet, defenderSet) {
  const {Battle, Teams} = showdown.forFormat(format);
  const battle = new Battle({formatid: format, seed: [1, 2, 3, 4]});
  // Relleno de cuatro para la vista previa; solo actúan los dos primeros.
  battle.setPlayer('p1', {name: 'Atacante', team: Teams.pack([attackerSet, defenderSet, attackerSet, defenderSet])});
  battle.setPlayer('p2', {name: 'Defensor', team: Teams.pack([defenderSet, attackerSet, defenderSet, attackerSet])});
  if (battle.requestState === 'teampreview') {
    battle.choose('p1', 'team 1234');
    battle.choose('p2', 'team 1234');
  }
  // Se parte de un campo neutro: sin efectos de entrada (Intimidación, climas automáticos).
  battle.field.clearWeather();
  battle.field.clearTerrain();
  for (const side of battle.sides) for (const p of side.pokemon) p.clearBoosts();
  return battle;
}

function koChance(rolls, hp, hits) {
  // Probabilidad exacta de derrotar en `hits` golpes sumando tiradas equiprobables.
  let dist = new Map([[0, 1]]);
  for (let h = 0; h < hits; h++) {
    const next = new Map();
    for (const [sum, p] of dist) for (const r of rolls) next.set(sum + r, (next.get(sum + r) || 0) + p / rolls.length);
    dist = next;
  }
  let chance = 0;
  for (const [sum, p] of dist) if (sum >= hp) chance += p;
  return chance;
}

function calc(input) {
  const format = input && input.format;
  const rule = typeof format === 'string' && Object.hasOwn(rules.formats, format) ? rules.formats[format] : null;
  if (!rule) throw new UserError('Reglamento desconocido: ' + String(format));
  if (rule.pending) throw new UserError(rule.pending);
  if (!showdown.supports(format)) throw new UserError('El simulador instalado no incluye ' + (rule.label || format));
  const {Teams} = showdown.forFormat(format);
  const attackerSet = readSet(input.attacker, 'atacante', Teams);
  const defenderSet = readSet(input.defender, 'defensor', Teams);
  const moveName = typeof input.move === 'string' ? input.move : attackerSet.moves[0];
  const field = input.field && typeof input.field === 'object' ? input.field : {};

  const battle = arena(format, attackerSet, defenderSet);
  const attacker = battle.p1.active[0], defender = battle.p2.active[0];
  const dexMove = battle.dex.moves.get(moveName);
  if (!dexMove.exists) throw new UserError(`El movimiento «${moveName}» no existe.`);
  setup(battle, attacker, input.attacker, 'atacante');
  setup(battle, defender, input.defender, 'defensor');

  if (field.weather && field.weather !== 'none') {
    if (!WEATHER[field.weather]) throw new UserError('Clima desconocido.');
    battle.field.setWeather(WEATHER[field.weather], attacker);
  }
  if (field.terrain && field.terrain !== 'none') {
    if (!TERRAIN[field.terrain]) throw new UserError('Campo desconocido.');
    battle.field.setTerrain(TERRAIN[field.terrain], attacker);
  }
  for (const condition of ['reflect', 'lightscreen', 'auroraveil']) if (field[condition]) battle.p2.addSideCondition(condition, defender);
  if (field.helpingHand) attacker.addVolatile('helpinghand');
  const hpPercent = input.defender.hp === undefined ? 100 : Number(input.defender.hp);
  if (!(hpPercent > 0 && hpPercent <= 100)) throw new UserError('PS del defensor fuera de rango (1–100 %).');
  defender.hp = Math.max(1, Math.round(defender.maxhp * hpPercent / 100));

  const spreadTargets = ['allAdjacentFoes', 'allAdjacent'].includes(dexMove.target);
  const saved = JSON.stringify(battle.toJSON());
  const stopped = dexMove.category !== 'Status' && blocked(battle, attacker, defender, dexMove.id, () => battle.constructor.fromJSON(saved));
  let used = dexMove, strikes = 1;
  // Daño de un uso completo: suma los golpes de los movimientos que dan varios.
  const roll = crit => {
    if (stopped) return {immune: true, rolls: []};
    const out = [];
    for (let r = 15; r >= 0; r--) {
      battle.randomizer = base => battle.trunc(battle.trunc(base * (100 - r)) / 100);
      let total = 0;
      for (let n = 1; n <= strikes; n++) {
        if (attacker.stellarBoostedTypes) attacker.stellarBoostedTypes = []; // bonificación única: igual en las 16 tiradas
        const move = used = prepare(battle, attacker, defender, dexMove.id);
        strikes = Array.isArray(move.multihit) ? Math.max(3, move.multihit[0]) : move.multihit || 1;
        move.hit = n;
        move.willCrit = crit || Boolean(dexMove.willCrit);
        move.spreadHit = Boolean(field.spread !== false && spreadTargets);
        const damage = battle.actions.getDamage(attacker, defender, move, true);
        if (typeof damage !== 'number') return {immune: damage === false, rolls: []};
        total += field.friendGuard ? battle.trunc(damage * 0.75) : damage; // Compañerismo del aliado del defensor
      }
      out.push(total);
    }
    return {immune: false, rolls: out};
  };
  const normal = roll(false), critical = roll(true);
  const hp = defender.hp, maxhp = defender.maxhp;
  const weather = battle.field.weather, terrain = battle.field.terrain;
  const pct = d => Math.round(1000 * d / maxhp) / 10;
  const rolls = normal.rolls;
  const assumptions = [
    `Nivel ${attacker.level} contra nivel ${defender.level}; estadísticas calculadas por el simulador (${rule.mechanics && rule.mechanics.statPoints ? 'puntos de estadística' : 'EVs e IVs'} del set).`,
    dexMove.willCrit ? 'Este movimiento siempre es crítico.' : 'Las 16 tiradas aleatorias del simulador son equiprobables; sin golpe crítico salvo en la fila de críticos.',
    ...(strikes > 1 ? [`Suma ${strikes} golpes con la misma tirada${Array.isArray(dexMove.multihit) ? ` (puede dar de ${dexMove.multihit[0]} a ${dexMove.multihit[1]})` : ''}. La probabilidad de derrota es aproximada.`] : []),
    weather ? `Clima: ${LABEL[weather] || weather}${field.weather && field.weather !== 'none' ? '' : ' (activado por la megaevolución o la habilidad)'}.` : 'Sin clima.',
    terrain ? `Campo: ${LABEL[terrain] || terrain}.` : 'Sin campo.',
    spreadTargets ? (field.spread === false ? 'Movimiento de área contra un solo objetivo (sin reducción).' : 'Movimiento de área contra dos objetivos (×0,75).') : 'Movimiento de un solo objetivo.',
    'Efectos de entrada (Intimidación, climas) ignorados salvo que se indiquen en los modificadores o el campo.',
  ];
  return {
    format, move: dexMove.name, category: used.category, type: used.type,
    attacker: {species: attacker.species.name, item: attacker.getItem().name, ability: attacker.getAbility().name,
      stats: attacker.storedStats, tera: attacker.terastallized || '', boosts: {...attacker.boosts}},
    defender: {species: defender.species.name, item: defender.getItem().name, ability: defender.getAbility().name,
      stats: defender.storedStats, tera: defender.terastallized || '', boosts: {...defender.boosts}},
    weather, terrain, immune: normal.immune, rolls, critRolls: critical.rolls, hp, maxhp,
    percent: rolls.length ? [pct(rolls[0]), pct(rolls[rolls.length - 1])] : [0, 0],
    ko: rolls.length ? [1, 2, 3, 4].map(hits => ({hits, chance: Math.round(1000 * koChance(rolls, hp, hits)) / 1000})) : [],
    assumptions,
  };
}

module.exports = {calc, UserError};

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { input += chunk; });
  process.stdin.on('end', () => {
    let out;
    try { out = calc(JSON.parse(input)); }
    catch (err) { out = {failure: err instanceof UserError || err instanceof SyntaxError ? err.message : 'Error de la calculadora: ' + err.message}; }
    process.stdout.write(JSON.stringify(out));
  });
}
