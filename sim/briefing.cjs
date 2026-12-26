'use strict';
// Explicación de las sugerencias en partidas reales (14). La sala no trae un combate del simulador, solo lo que ve el
// jugador, así que se monta uno con ese estado (`snapshot` en vgc_ai/serve/session.py y su petición privada) y se
// calcula con las mismas funciones que la práctica (sim/estimate.cjs).
//
// Lo propio es exacto. Del rival se desconoce el reparto de puntos: cada cifra es un intervalo entre los dos extremos.
// Sus ataques llevan de dónde salen: `seen` (ya usado), `sheet` (hoja abierta) o `guess` (lo habitual en la colección).
const showdown = require('./showdown.cjs');
const rules = require('../vgc_ai/resources/formats.json');
const {estimates, strike, blocked} = require('./estimate.cjs');

const STATS = ['atk', 'def', 'spa', 'spd', 'spe'];
const WEATHER = {snow: 'snowscape'};
const id = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const species = details => details.split(',')[0];
// No tiene sentido estimarlos antes de jugar: dependen de lo que ocurra en el turno.
const UNKNOWN = ['counter', 'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'finalgambit'];
const ALL_NEAR = 'allAdjacent';

/**
 * Un reparto que da exactamente las estadísticas de la petición. Hace falta porque al megaevolucionar o cambiar de forma
 * el simulador las recalcula desde el set, que la petición no incluye. Null si ninguno cuadra.
 */
function spreadOf(battle, base, level, wanted, points) {
  const steps = points ? Array.from({length: 33}, (_, i) => i) : Array.from({length: 64}, (_, i) => i * 4), keys = ['hp', ...STATS];
  const flat = v => Object.fromEntries(keys.map(s => [s, v]));
  const limit = points ? 66 : 510;
  for (const nature of battle.dex.natures.all()) {
    const evs = {}, ivs = {}, missing = new Set(keys);
    for (const iv of points ? [31] : [31, 0]) for (const ev of steps) {
      if (!missing.size) break;
      const stats = battle.spreadModify(base, {level, nature: nature.name, evs: flat(ev), ivs: flat(iv)});
      for (const s of missing) if (stats[s] === wanted[s]) { evs[s] = ev; ivs[s] = iv; missing.delete(s); }
    }
    if (!missing.size && Object.values(evs).reduce((a, b) => a + b) <= limit) return {nature: nature.name, evs, ivs};
  }
  return null;
}

/** Combate del reglamento con el estado de la sala. El jugador es siempre p1. */
function board({format, state, request, sheet}) {
  const {Battle, Teams} = showdown.forFormat(format), points = rules.formats[format].mechanics?.statPoints;
  const battle = new Battle({formatid: format, seed: [1, 2, 3, 4]}), dex = battle.dex;
  const fill = list => { while (list.length < 4) list.push(list.at(-1)); return list; };
  const mine = request.side.pokemon.map(p => ({name: p.ident.split(': ')[1], species: species(p.details), level: Number(/, L(\d+)/.exec(p.details)?.[1] || 100),
    item: p.item, ability: p.ability || p.baseAbility, moves: p.moves, teraType: p.teraType || '', gender: /, ([MF])\b/.exec(p.details)?.[1] || '', evs: {}, ivs: {}, nature: 'Serious'}));
  // Primero los del campo, cada uno en su hueco; un hueco vacío lo ocupa un relleno debilitado.
  const on = state.foes.active, rest = Object.keys(state.foes.mons).filter(n => !on.includes(n));
  const order = [0, 1].map(k => on[k] ?? null).concat(rest.slice(0, 2));
  const some = on.find(Boolean) || rest[0];
  const theirs = order.map(name => {
    const m = state.foes.mons[name ?? some], open = sheetOf(sheet, m.species, dex);
    return {name: name ?? some, species: m.species.replace(/-\*$/, ''), level: m.level, item: '', ability: open?.ability || m.ability || dex.species.get(m.species).abilities[0], moves: ['splash'],
      evs: {}, ivs: {}, nature: 'Serious'};
  });
  battle.setPlayer('p1', {name: 'Tú', team: Teams.pack(fill([...mine]))});
  battle.setPlayer('p2', {name: 'Rival', team: Teams.pack(fill([...theirs]))});
  if (battle.requestState === 'teampreview') { battle.choose('p1', 'team 1234'); battle.choose('p2', 'team 1234'); }

  battle.field.clearWeather();
  battle.field.clearTerrain();
  if (state.weather) battle.field.setWeather(WEATHER[state.weather] || state.weather, battle.p1.active[0]);
  if (state.terrain) battle.field.setTerrain(state.terrain, battle.p1.active[0]);
  if (state.trick_room) battle.field.addPseudoWeather('trickroom', battle.p1.active[0]);
  for (const [side, conditions] of [[battle.p1, state.mine.conditions], [battle.p2, state.foes.conditions]]) {
    for (const c of conditions) if (dex.conditions.get(c).exists) side.addSideCondition(c, side.active[0]);
  }
  // Se deshace lo que ocurre al entrar (semillas, Intimidación, formas) y se pone lo que se ve en la sala.
  const place = (p, {item, ability, hp, status, boosts, types, tera, paradox}) => {
    p.volatiles = {};
    const [, effect, bestStat] = /^(protosynthesis|quarkdrive)(\w{3})$/.exec(paradox) || [];
    if (effect) p.volatiles[effect] = {id: effect, target: p, bestStat, fromBooster: true};
    p.item = id(item); p.itemState = {id: p.item, target: p};
    p.ability = id(ability); p.abilityState = {id: p.ability, target: p};
    p.hp = hp; p.fainted = hp <= 0;
    p.status = status; p.statusState = {id: status, target: p};
    p.clearBoosts(); Object.assign(p.boosts, boosts);
    // Con Tera, `types` sigue guardando los originales: de ahí sale la bonificación doble.
    if (tera) p.terastallized = tera; else if (types?.length && types.every(t => dex.types.get(t).exists)) p.types = [...types];
  };
  request.side.pokemon.forEach((raw, i) => {
    const p = battle.p1.pokemon[i], m = state.mine.mons[raw.ident.split(': ')[1]] || {};
    if (!p) return;
    const [hp, status = ''] = raw.condition.split(' '), [now, max] = hp.split('/').map(n => Number.parseInt(n, 10));
    p.baseMaxhp = p.maxhp = max || p.maxhp;
    p.baseStoredStats = {...p.baseStoredStats, ...raw.stats};
    Object.assign(p.set, spreadOf(battle, p.species.baseStats, p.level, {hp: max, ...raw.stats}, points));
    p.storedStats = {...raw.stats};
    place(p, {item: raw.item, ability: raw.ability || raw.baseAbility, hp: now || 0, status: status === 'fnt' ? '' : status, boosts: m.boosts, types: m.types, tera: raw.terastallized, paradox: m.paradox});
  });
  const revealed = {};
  // El porcentaje que se ve está redondeado: hacia abajo en Champions y hacia arriba en los demás.
  order.forEach((name, i) => {
    const p = battle.p2.pokemon[i];
    if (name === null) return place(p, {hp: 0, status: ''});
    const m = state.foes.mons[name], open = sheetOf(sheet, m.species, dex), item = m.item === 'none' ? '' : m.item || open?.item || '';
    const ability = m.ability === 'none' ? '' : m.ability || (p.species.isMega ? '' : open?.ability) || '';
    revealed[p.name] = {moves: m.moves, item, ability};
    place(p, {item, ability: ability || p.ability, hp: m.hp > 0 ? Math.max(1, points ? Math.ceil(p.maxhp * m.hp - 1e-6) : Math.floor(p.maxhp * m.hp + 1e-6)) : 0, status: m.status, boosts: m.boosts, types: m.types, tera: m.tera, paradox: m.paradox});
  });
  // Homenaje Póstumo y General Supremo cuentan los compañeros caídos.
  for (const [side, mons] of [[battle.p1, state.mine.mons], [battle.p2, state.foes.mons]]) {
    side.totalFainted = Object.values(mons).filter(m => m.hp <= 0).length;
    for (const p of side.active) if (p.ability === 'supremeoverlord') p.abilityState.fallen = Math.min(side.totalFainted, 5);
  }
  return {battle, revealed, format};
}

/** Set de la hoja abierta de una especie, aunque ya haya cambiado de forma. */
function sheetOf(sheet, name, dex) {
  const base = n => dex.species.get(n).baseSpecies;
  return sheet?.find(s => id(s.species) === id(name)) || sheet?.find(s => base(s.species) === base(name));
}

/** Comando sugerido -> opción por hueco con la forma que espera `estimates`. */
function parse(choice, request, dex) {
  return choice.split(',').map((part, slot) => {
    const [kind, value, ...more] = part.trim().split(/\s+/);
    if (kind === 'switch') return {kind, index: Number(value) - 1};
    if (kind !== 'move') return {kind: 'pass'};
    const entry = request.active?.[slot]?.moves?.[Number(value) - 1], move = dex.moves.get(entry?.id || entry?.move || value);
    const target = Number(more.find(x => /^[+-]?\d$/.test(x)) || 0);
    return {kind, name: move.id, label: move.name, status: move.category === 'Status' || UNKNOWN.includes(move.id), target, mod: more.find(x => x === 'mega' || x.startsWith('tera'))?.replace(/^tera.*/, 'tera') || ''};
  });
}

/** Extremos de las estadísticas ofensivas y la velocidad de un rival. */
function reach(battle, foe, format) {
  const points = rules.formats[format].mechanics?.statPoints, max = points ? 32 : 252;
  const ivs = low => Object.fromEntries(['hp', ...STATS].map(s => [s, low && !points ? 0 : 31]));
  const stats = (evs, nature, low) => battle.spreadModify(foe.species.baseStats, {...foe.set, level: foe.level, ivs: ivs(low), evs: {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0, ...evs}, nature});
  const none = stats({}, 'Serious'), top = {atk: stats({atk: max}, 'Adamant').atk, spa: stats({spa: max}, 'Modest').spa};
  return {none, strong: {...none, ...top}, speed: [stats({}, 'Brave', true).spe, stats({spe: max}, 'Jolly').spe]};
}

/** Ataques que gastan un turno en cargar, salvo con el clima que los adelanta o Hierba Única. */
const charges = (battle, user, move) => Boolean(move.flags.charge) && user.item !== 'powerherb' &&
  !(['solarbeam', 'solarblade'].includes(move.id) && ['sunnyday', 'desolateland'].includes(battle.field.weather)) &&
  !(move.id === 'electroshot' && ['raindance', 'primordialsea'].includes(battle.field.weather));

/** El ataque de cada rival que más quitaría a `mon`, en porcentaje de sus PS totales. */
function threats({battle, revealed, format}, mon, slot, sheet, usual) {
  const text = JSON.stringify(battle.toJSON()), clone = () => battle.constructor.fromJSON(text);
  const index = battle.p1.pokemon.indexOf(mon), out = [];
  const stage = () => {
    const b = clone(), target = b.p1.pokemon[index], old = b.p1.active[slot];
    if (old !== target) { old.isActive = false; b.p1.active[slot] = target; target.position = slot; target.isActive = true; }
    return b;
  };
  for (const [k, foe] of battle.p2.active.entries()) {
    if (!foe || foe.fainted) continue;
    const known = revealed[foe.name], open = sheetOf(sheet, foe.species.name, battle.dex);
    const moves = new Map((open ? open.moves : usual(foe.species.name)?.moves || []).map(m => [id(m), open ? 'sheet' : 'guess']));
    // Con cuatro ataques ya vistos no queda nada que suponer.
    if (!open && known.moves.length >= 4) moves.clear();
    for (const m of known.moves) moves.set(id(m), 'seen');
    const b = stage(), saved = JSON.stringify(b.toJSON()), user = b.p2.active[k], target = b.p1.active[slot], ends = reach(b, user, format);
    let worst = null, slow = null;
    for (const [name, basis] of moves) {
      const move = b.dex.moves.get(name);
      if (!move.exists || move.category === 'Status' || move.ohko || UNKNOWN.includes(move.id)) continue;
      if (blocked(b, user, target, move.id, () => b.constructor.fromJSON(saved))) continue;
      const [min, max] = [['none', 85, false], ['strong', 100, true]].map(([kind, roll, most]) => {
        const {hp, ...stored} = ends[kind];
        user.storedStats = {...stored};
        const {damage} = strike(b, user, target, move.id, roll, most);
        return damage === null ? null : 100 * damage / target.maxhp;
      });
      if (!max) continue;
      const hit = {from: foe.name, move: move.name, min: Math.floor(min), max: Math.ceil(max), basis};
      if (charges(b, user, move)) { if (!slow || max > slow.max) slow = {...hit, charge: true}; }
      else if (!worst || max > worst.max) worst = hit;
    }
    // Un ataque con carga no llega este turno, pero se avisa si haría más daño: el rival puede traer el clima.
    if (slow && slow.max > (worst?.max || 0)) out.push({...slow, ko: verdict(slow, 100 * mon.hp / mon.maxhp) && 'maybe'});
    if (worst) out.push(judge(worst, mon, battle.dex.moves.get(worst.move), 100 * mon.hp / mon.maxhp));
  }
  return out;
}
const verdict = ({min, max}, hp) => min >= hp ? 'sure' : max >= hp ? 'maybe' : '';
/** Con la vida llena, Banda Focus y Robustez aguantan un golpe que derrotaría. No valen contra ataques de varios golpes. */
const holds = (p, move) => p.hp === p.maxhp && !move.multihit && (p.item === 'focussash' || p.ability === 'sturdy');
/** Rango con su veredicto; `holds` avisa de que lo aguantaría con un PS. */
function judge(hit, p, move, hp) {
  const ko = hit.blocked ? '' : verdict(hit, hp);
  return ko && holds(p, move) ? {...hit, ko: '', holds: true} : {...hit, ko};
}

/** Extremos con los efectos del campo. Usar solo sobre una copia con los datos ocultos ya retirados. */
function speedRange(battle, foe, format) {
  const before = foe.storedStats.spe;
  try {
    return reach(battle, foe, format).speed.map(spe => {
      foe.storedStats.spe = spe;
      return foe.getStat('spe');
    });
  } finally { foe.storedStats.spe = before; }
}

/** Quién actúa antes a igual prioridad. `unsure`: depende del reparto del rival. */
function speeds({battle, format}) {
  const trick = Boolean(battle.field.getPseudoWeather('trickroom')), out = [];
  for (const mon of battle.p1.active) {
    if (!mon || mon.fainted) continue;
    const mine = mon.getStat('spe');
    for (const foe of battle.p2.active) {
      if (!foe || foe.fainted) continue;
      const [low, high] = speedRange(battle, foe, format);
      const first = mine > high ? !trick : mine < low ? trick : null;
      out.push({mon: mon.name, foe: foe.name, mine, range: [low, high], first: first === null ? 'unsure' : first ? 'me' : 'foe'});
    }
  }
  return out;
}

/** Daño que un ataque de área haría al propio aliado. */
function friendly(battle, slot, option) {
  const move = battle.dex.moves.get(option.name), ally = battle.p1.active[1 - slot];
  if (move.target !== ALL_NEAR || option.status || !ally || ally.fainted) return null;
  const text = JSON.stringify(battle.toJSON()), b = battle.constructor.fromJSON(text);
  const user = b.p1.active[slot], target = b.p1.active[1 - slot];
  if (blocked(b, user, target, move.id, () => b.constructor.fromJSON(text))) return null;
  const [min, max] = [85, 100].map(roll => strike(b, user, target, move.id, roll, roll === 100).damage).map(d => 100 * (d || 0) / target.maxhp);
  if (!max) return null;
  const range = {min: Math.floor(min), max: Math.ceil(max)};
  return judge({to: ally.name, ...range}, ally, move, 100 * ally.hp / ally.maxhp);
}

/**
 * `usual(especie)` da el set más habitual de la colección, o nada. Devuelve la situación (amenazas y velocidad) y, por
 * opción, lo que hace cada Pokémon. Nulo en la vista previa: aún no hay nada en el campo.
 */
function briefing({format, state, request, sheet, choices, usual = () => null}) {
  if (!state || request.teamPreview) return null;
  const game = board({format, state, request, sheet}), {battle} = game;
  const moving = !request.forceSwitch;
  const memo = new Map();
  const danger = (mon, slot) => {
    const key = mon.name + slot;
    if (!memo.has(key)) memo.set(key, threats(game, mon, slot, sheet, usual));
    return memo.get(key);
  };
  const options = choices.map(choice => {
    const parts = parse(choice, request, battle.dex);
    const damage = moving ? estimates(game, parts.map(o => [o])) : parts.map(() => [null]);
    return parts.flatMap((o, slot) => {
      const mon = battle.p1.active[slot];
      if (o.kind === 'switch') {
        const next = battle.p1.pokemon[o.index];
        return next ? [{slot, kind: 'switch', pokemon: next.name, threats: danger(next, slot)}] : [];
      }
      if (o.kind !== 'move' || !mon) return [];
      const move = battle.dex.moves.get(o.name), charge = charges(battle, mon, move) ? {charge: true} : {};
      return [{slot, kind: 'move', pokemon: mon.name, move: o.label, damage: (damage[slot][0] || []).map(d => ({...judge(d, battle.p2.active[d.slot - 1], move, d.hp), ...charge})), ally: friendly(battle, slot, o)}];
    });
  });
  return {options, speeds: moving ? speeds(game) : [],
    threats: moving ? battle.p1.active.flatMap((mon, slot) => !mon || mon.fainted ? [] : [{pokemon: mon.name, hp: Math.ceil(100 * mon.hp / mon.maxhp), from: danger(mon, slot)}]) : []};
}

module.exports = {briefing, board, parse, speedRange};
