'use strict';
// Daño estimado de los ataques propios durante una práctica (14). Trabaja sobre una copia del combate, así que no
// gasta azar ni cambia la partida. Del rival solo usa lo visible: especie, vida en %, estado, modificadores y lo que
// ya ha revelado. Su reparto de puntos es desconocido: el intervalo va del más defensivo al que no invierte nada.
const rules = require('../vgc_ai/resources/formats.json');

const AREA = ['allAdjacentFoes', 'allAdjacent'];
// Suben un nivel el Ataque Especial antes de golpear, también cuando atacan en el mismo turno.
const CHARGE_BOOST = ['electroshot', 'meteorbeam'];
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const all = value => Object.fromEntries(STATS.map(s => [s, value]));

/** Sustituye en la copia todo lo que el jugador no ha visto del rival. */
function conceal(battle, foe, revealed) {
  const dex = battle.dex, shown = foe.illusion || foe, known = revealed[shown.name] || {};
  // Con Ilusión todo sale del Pokémon que se ve, también el nombre.
  if (foe.illusion) { foe.name = shown.name; foe.species = shown.species; foe.types = [...shown.species.types]; foe.addedType = ''; foe.illusion = null; }
  const own = [...new Set(Object.values(foe.species.abilities))];
  const ability = dex.abilities.get(foe.species.isMega ? foe.species.abilities[0] : known.ability || (own.length === 1 ? own[0] : '')).id;
  foe.ability = ability;
  foe.abilityState = {id: ability, target: foe};
  const item = dex.items.get(known.item || '').id;
  foe.item = item;
  foe.itemState = {id: item, target: foe};
}

/** Estadísticas del rival en cada extremo. El ataque solo importa en movimientos que usan el suyo, como Juego Sucio. */
function spreads(battle, foe, format) {
  const max = rules.formats[format].mechanics?.statPoints ? 32 : 252;
  const stats = (evs, nature) => battle.spreadModify(foe.species.baseStats, {...foe.set, level: foe.level, ivs: all(31), evs: {...all(0), ...evs}, nature});
  const none = stats({}, 'Serious');
  return {
    bulky: {...none, hp: stats({hp: max}, 'Serious').hp, def: stats({def: max}, 'Bold').def, spd: stats({spd: max}, 'Calm').spd},
    frail: {...none, atk: stats({atk: max}, 'Adamant').atk},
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

const stops = result => result === false || result === null || result === 0;

/**
 * ¿Lo anula la habilidad del objetivo (Absorbe Electricidad, Herbívoro, Insonorizar…) o el Campo Psíquico? `clone` da una
 * copia del combate, porque comprobarlo tiene efectos: cura, sube estadísticas o activa Absorbe Fuego.
 */
function blocked(battle, user, foe, id, clone) {
  if (!foe.getAbility().onTryHit && !battle.field.isTerrain('psychicterrain')) return false;
  const probe = clone(), [a, b] = [user, foe].map(p => probe[p.side.id].active[p.position]);
  const move = prepare(probe, a, b, id);
  move.priority = probe.runEvent('ModifyPriority', a, b, move, move.priority);
  return stops(probe.runEvent('TryHit', b, a, move));
}

/** Tipo con el que sale el ataque, con el clima, la habilidad y la mecánica ya aplicados. */
function typed(battle, user, foe, id) {
  const move = battle.dex.getActiveMove(id);
  battle.setActiveMove(move, user, foe);
  battle.singleEvent('ModifyType', move, null, user, foe, move, move);
  battle.runEvent('ModifyType', user, foe, move, move);
  return move.type;
}

/** PS que quita un ataque con una tirada (85 a 100) y número de golpes. `damage` es null si no se puede calcular. */
function strike(battle, user, foe, id, roll, most) {
  const base = battle.dex.moves.get(id), spa = user.boosts.spa, stellar = [...user.stellarBoostedTypes || []];
  // Calcular no debe gastar nada: ni la mejora de carga ni la bonificación única por tipo de la Tera Estelar.
  const restore = () => { user.boosts.spa = spa; if (user.stellarBoostedTypes) user.stellarBoostedTypes = stellar; };
  if (CHARGE_BOOST.includes(id) && !user.volatiles[id]) user.boosts.spa = Math.min(6, spa + 1);
  battle.randomizer = damage => battle.trunc(battle.trunc(damage * roll) / 100);
  const one = n => {
    const move = battle.dex.getActiveMove(id);
    battle.setActiveMove(move, user, foe);
    battle.singleEvent('ModifyType', move, null, user, foe, move, move);
    battle.singleEvent('ModifyMove', move, null, user, foe, move, move);
    battle.runEvent('ModifyType', user, foe, move, move);
    battle.runEvent('ModifyMove', user, foe, move, move);
    move.hit = n;
    move.willCrit = Boolean(base.willCrit);
    const near = [...user.side.foe.active, ...(base.target === 'allAdjacent' ? user.side.active.filter(p => p !== user) : [])];
    move.spreadHit = AREA.includes(move.target) && near.filter(p => p && !p.fainted).length > 1;
    const damage = battle.actions.getDamage(user, foe, move, true);
    return {damage: damage === false ? 0 : damage, hits: move.multihit};
  };
  const first = one(1);
  if (typeof first.damage !== 'number') { restore(); return {damage: null, hits: 1}; }
  const hits = Array.isArray(first.hits) ? first.hits[most ? 1 : 0] : first.hits || 1;
  let total = first.damage;
  for (let n = 2; n <= hits; n++) total += one(n).damage || 0;
  restore();
  return {damage: total, hits};
}
strike.type = typed;

/** Lo mismo en porcentaje de los PS totales. Null si no se puede estimar. */
function hit(battle, user, foe, id, roll, most) {
  const {damage} = strike(battle, user, foe, id, roll, most);
  return damage === null ? null : 100 * damage / foe.maxhp;
}

/**
 * Intervalos para las opciones de `game.choices(p1)`, con la misma forma: por opción, null o una lista
 * [{to, slot, min, max, hp}] con un elemento por rival alcanzado.
 */
function estimates(game, options) {
  const live = game.battle, Battle = live.constructor;
  if (live.ended || live.requestState !== 'move') return options.map(l => l.map(() => null));
  const text = JSON.stringify(live.toJSON());
  return options.map((list, i) => {
    const memo = new Map();
    // Una copia por mecánica: megaevolucionar o teracristalizar cambia el combate.
    const copies = {};
    const copy = mod => copies[mod] ||= (() => {
      const battle = Battle.fromJSON(text), user = battle.p1.active[i];
      for (const foe of battle.p2.active) if (foe) conceal(battle, foe, game.revealed);
      if (mod === 'mega') battle.actions.runMegaEvo(user);
      if (mod === 'tera') battle.actions.terastallize(user);
      const saved = JSON.stringify(battle.toJSON());
      return {battle, user, clone: () => Battle.fromJSON(saved)};
    })();
    return list.map(o => {
      if (o.kind !== 'move' || o.status || o.target < 0) return null;
      const move = live.dex.moves.get(o.name);
      if (move.ohko || !o.target && !AREA.includes(move.target)) return null;
      const key = [o.name, o.target, o.mod].join('|');
      if (memo.has(key)) return memo.get(key);
      const {battle, user, clone} = copy(o.mod);
      const out = battle.p2.active.flatMap((foe, k) => {
        if (!foe || foe.fainted || o.target && k !== o.target - 1) return [];
        const hp = Number.parseInt(live.p2.active[k].getHealth().shared, 10);
        // Solo cuenta la habilidad que ya se conoce: `conceal` ha borrado la que el jugador no ha visto.
        if (blocked(battle, user, foe, move.id, clone)) return [{to: foe.name, slot: k + 1, min: 0, max: 0, hp, blocked: true}];
        const ends = spreads(battle, foe, game.format);
        const [min, max] = [['bulky', 85, false], ['frail', 100, true]].map(([kind, roll, most]) => {
          const {hp: maxhp, ...stored} = ends[kind];
          foe.baseMaxhp = foe.maxhp = maxhp;
          foe.hp = Math.max(1, Math.round(maxhp * hp / 100));
          foe.storedStats = stored;
          return hit(battle, user, foe, move.id, roll, most);
        });
        return min === null || max === null ? [] : [{to: foe.name, slot: k + 1, min: Math.floor(min), max: Math.ceil(max), hp}];
      });
      memo.set(key, out.length ? out : null);
      return memo.get(key);
    });
  });
}

module.exports = {estimates, strike, prepare, blocked, conceal};
