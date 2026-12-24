'use strict';
// Los dos equipos y lo que hace cada ataque en un momento de una práctica TERMINADA (34). Usa los datos reales de
// ambos lados, también los que la IA no conocía: es para que el jugador juzgue la jugada y nunca pasa al entrenamiento.
const {strike} = require('./estimate.cjs');
const rules = require('../vgc_ai/resources/formats.json');

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const SIDES = {p1: 'you', p2: 'ai'};
// Dependen del daño recibido este turno, y Final Gambit debilita al usuario al calcularlo: sin estimación.
const UNKNOWN = ['counter', 'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'finalgambit'];
// Fallan si el objetivo no va a atacar. Antes de jugar no se sabe, así que se avisa.
const NEEDS_ATTACK = ['suckerpunch', 'thunderclap', 'upperhand'];
const INSTANT = {solarbeam: ['sunnyday', 'desolateland'], solarblade: ['sunnyday', 'desolateland'], electroshot: ['raindance', 'primordialsea']};
const TARGETS = {foe: ['normal', 'any', 'adjacentFoe', 'randomNormal', 'allAdjacentFoes', 'allAdjacent', 'scripted'], ally: ['allAdjacent']};

function mon(battle, p, preview) {
  const dex = battle.dex, active = !preview && p.isActive && !p.fainted;
  const mechanic = !active ? '' : battle.actions.canMegaEvo(p) ? 'mega' : p.canTerastallize ? 'tera' : '';
  return {
    name: p.name, species: p.species.name, types: p.getTypes(), tera: p.terastallized || '', active, fainted: p.fainted, status: p.status || '',
    hp: p.hp, maxhp: p.maxhp, item: dex.items.get(p.item).name || '', ability: dex.abilities.get(p.ability).name || '', nature: p.set.nature || '',
    points: Object.fromEntries(STATS.map(s => [s, p.set.evs?.[s] || 0])),
    stats: {hp: p.maxhp, ...p.storedStats}, now: {hp: p.maxhp, ...Object.fromEntries(STATS.slice(1).map(s => [s, p.getStat(s, false, true)]))}, boosts: Object.fromEntries(STATS.slice(1).map(s => [s, p.boosts[s] || 0])),
    // Velocidad con la que actúa: cuenta modificadores, objeto, parálisis, clima y Viento Afín.
    speed: active ? p.getStat('spe') : null, moves: p.moveSlots.map(m => m.move), mechanic, slot: active ? p.position : null,
  };
}

/** El movimiento con los cambios de tipo, habilidad y objeto que lleva al ejecutarse. */
function prepare(battle, user, foe, id) {
  const move = battle.dex.getActiveMove(id);
  battle.setActiveMove(move, user, foe);
  battle.singleEvent('ModifyType', move, null, user, foe, move, move);
  battle.runEvent('ModifyType', user, foe, move, move);
  battle.singleEvent('ModifyMove', move, null, user, foe, move, move);
  move.stopped = !battle.runEvent('ModifyMove', user, foe, move, move);      // p. ej. Anticura con un ataque que cura
  return move;
}

/** Un ataque de dos turnos que este turno solo cargaría. */
const charges = (user, move) => Boolean(move.flags.charge) && !user.volatiles[move.id] && !user.hasItem('powerherb') &&
  !INSTANT[move.id]?.includes(user.effectiveWeather());

/** ¿Falla o lo impide una habilidad o el campo? Tiene efectos secundarios, así que recibe una copia propia. */
function attempt(battle, user, foe, id) {
  const move = prepare(battle, user, foe, id);
  move.priority = battle.runEvent('ModifyPriority', user, foe, move, move.priority);
  const stops = result => result === false || result === null || result === 0;
  user.activeMoveActions++;                             // Fake Out y First Impression solo funcionan en la primera acción
  const fails = move.stopped || !NEEDS_ATTACK.includes(id) && stops(battle.singleEvent('Try', move, null, user, foe, move));
  const result = fails ? 'fails' : stops(battle.runEvent('TryMove', user, foe, move)) || stops(battle.runEvent('TryHit', foe, user, move)) ? 'immune' : '';
  return {result, accuracy: move.accuracy === true ? 100 : move.accuracy};
}

/** Banda Focus, Robustez y similares: PS que perdería de verdad con un golpe que lo derrotaría. */
function survives(battle, user, foe, id, damage) {
  const move = prepare(battle, user, foe, id);
  if (foe.hasItem('focusband')) foe.item = '';          // solo aguanta un 10 % de las veces
  const left = battle.runEvent('Damage', foe, user, move, damage);
  return typeof left === 'number' && left < foe.hp;
}

function attack(battle, clone, user, foe, move) {
  const same = b => [b[user.side.id].active[user.position], b[foe.side.id].active[foe.position]];
  const out = {to: foe.side.id === 'p1' ? 'you' : 'ai', slot: foe.position, name: foe.name, hp: foe.hp};
  let probe = clone();
  const {result, accuracy} = attempt(probe, ...same(probe), move.id);
  if (result) return {...out, result};
  if (accuracy < 100) out.accuracy = accuracy;
  // Las bayas que reducen el daño actúan en cada tirada, solo en el primer golpe, y no se gastan al calcular.
  foe.eatItem = () => (battle.activeMove?.hit || 1) <= 1;
  const rolls = [];
  for (let roll = 85; roll <= 100; roll++) {
    const damage = strike(battle, user, foe, move.id, roll, roll === 100).damage;
    if (damage === null) return null;
    rolls.push(damage);
  }
  const min = rolls[0], max = rolls[15];
  if (!max) return {...out, result: 'immune'};
  const pct = n => Math.round(1000 * n / foe.maxhp) / 10;
  Object.assign(out, {min, max, percent: [pct(min), pct(max)]});
  if (foe.volatiles.substitute) return {...out, result: 'substitute'};
  if (max < foe.hp) return {...out, result: 'no'};
  const several = strike(battle, user, foe, move.id, 100, true).hits > 1;
  probe = clone();
  if (!several && survives(probe, ...same(probe), move.id, max)) return {...out, result: 'survives'};
  // Entre golpe y golpe puede comerse una baya y aguantar.
  if (min >= foe.hp && !(several && foe.getItem().isBerry)) return {...out, result: 'ko'};
  return {...out, result: 'chance', ...(several ? {} : {chance: rolls.filter(n => n >= foe.hp).length})};
}

/** `use` = {you, ai}: hueco (0 o 1) que megaevoluciona o teracristaliza antes de atacar, si puede. */
function matchup(game, use = {}) {
  const live = game.battle, Battle = live.constructor, preview = live.requestState === 'teampreview';
  // Se leen antes de aplicar la mecánica: la pantalla debe seguir ofreciendo quitarla.
  const mechanics = Object.fromEntries(Object.entries(SIDES).map(([id, key]) => [key, live[id].pokemon.map(p => mon(live, p, preview).mechanic)]));
  const changing = Object.entries(SIDES).flatMap(([id, key]) => {
    const p = live[id].active[use[key]];
    return p && !p.fainted && mechanics[key][live[id].pokemon.indexOf(p)] ? [p] : [];
  }).sort((a, b) => b.getStat('spe') - a.getStat('spe'));
  for (const p of changing) {
    if (live.actions.canMegaEvo(p)) live.actions.runMegaEvo(p); else live.actions.terastallize(p);
  }
  const teams = Object.fromEntries(Object.entries(SIDES).map(([id, key]) => [key, live[id].pokemon.map((p, i) =>
    ({...mon(live, p, preview), mechanic: mechanics[key][i], used: changing.includes(p)}))]));
  const attacks = [];
  if (!preview && !live.ended) {
    const text = JSON.stringify(live.toJSON()), clone = () => Battle.fromJSON(text);
    const battle = clone();
    for (const [id, key] of Object.entries(SIDES)) for (const user of battle[id].active) {
      if (!user || user.fainted) continue;
      for (const slot of user.moveSlots) {
        const move = battle.dex.moves.get(slot.id);
        if (move.category === 'Status') continue;
        const known = !move.ohko && !UNKNOWN.includes(move.id);
        const targets = [...(TARGETS.foe.includes(move.target) ? user.side.foe.active : []),
          ...(TARGETS.ally.includes(move.target) ? user.side.active.filter(p => p !== user) : [])].filter(p => p && !p.fainted);
        const hits = known ? targets.map(foe => attack(battle, clone, user, foe, move)).filter(Boolean) : [];
        attacks.push({side: key, slot: user.position, move: move.name, type: strike.type(battle, user, targets[0] || user, move.id),
          note: slot.disabled || !slot.pp ? 'disabled' : NEEDS_ATTACK.includes(move.id) ? 'attack' : charges(user, move) ? 'charge' : '', hits});
      }
    }
  }
  return {turn: live.turn, preview, points: Boolean(rules.formats[game.format]?.mechanics?.statPoints), teams, attacks};
}

module.exports = {matchup};
