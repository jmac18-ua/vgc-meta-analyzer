'use strict';
// Construcción en conversación (10). Interpreta peticiones en español sobre el equipo, conserva el estado
// (equipo parcial, fijados, estilo, amenazas, exclusiones, rechazados) y propone dos alternativas legales
// con sets de la colección del reglamento, explicadas con sinergia, velocidad y daño (sim/calc.cjs).
//   stdin  -> {format, state:{team, keep, style, threats, exclude, avoid, speed}, message, selected}
//   stdout <- {state, understood, before, alternatives:[{team, packed, text, added, removed, score, explanations}]} | {failure}
const fs = require('node:fs');
const path = require('node:path');
const showdown = require('./showdown.cjs');           // simulador de cada reglamento (02c)
const {calc} = require('./calc.cjs');
const meta = require('./meta.cjs');                    // estadísticas reales de Smogon y análisis de debilidades
const rules = require('../vgc_ai/resources/formats.json');

class UserError extends Error {}
const ROOT = path.resolve(__dirname, '..');
const id = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const plain = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const THREATS = {
  rain: {label: 'lluvia', weather: 'rain', types: {Water: 1.5, Electric: 1}, abilities: ['drizzle', 'swiftswim'], moves: ['raindance'], words: ['lluvia', 'rain']},
  sun: {label: 'sol', weather: 'sun', types: {Fire: 1.5, Grass: 1}, abilities: ['drought', 'chlorophyll', 'orichalcumpulse'], moves: ['sunnyday'], words: ['sol', 'sun', 'soleado']},
  sand: {label: 'arena', weather: 'sand', types: {Rock: 1, Ground: 1, Steel: 1}, abilities: ['sandstream', 'sandrush'], moves: ['sandstorm'], words: ['arena', 'sand', 'tormenta de arena']},
  snow: {label: 'nieve', weather: 'snow', types: {Ice: 1.5}, abilities: ['snowwarning', 'slushrush'], moves: ['snowscape'], words: ['nieve', 'granizo', 'snow']},
  'trick-room': {label: 'espacio raro', types: {}, abilities: [], moves: ['trickroom'], words: ['espacio raro', 'trick room', 'trickroom']},
  tailwind: {label: 'viento afín', types: {}, abilities: [], moves: ['tailwind'], words: ['viento afin', 'tailwind', 'viento de cola']},
};
const STYLES = {balanced: ['equilibrado', 'equilibrio', 'balance'], rain: ['lluvia'], sun: ['sol'], sand: ['arena'],
  'trick-room': ['espacio raro', 'trick room'], tailwind: ['viento afin', 'tailwind']};
const ABSORB = {Water: ['waterabsorb', 'stormdrain', 'dryskin'], Electric: ['voltabsorb', 'lightningrod', 'motordrive'],
  Fire: ['flashfire', 'wellbakedbody'], Grass: ['sapsipper'], Ground: ['levitate', 'eartheater']};
const WEATHER_SETTERS = {drought: 'sun', drizzle: 'rain', sandstream: 'sand', snowwarning: 'snow', orichalcumpulse: 'sun'};
const PRIORITY = ['aquajet', 'grassyglide', 'suckerpunch', 'extremespeed', 'fakeout', 'machpunch', 'bulletpunch', 'iceshard', 'shadowsneak', 'vacuumwave', 'jetpunch'];
const SPEED_CONTROL = {trickroom: 'Espacio Raro', tailwind: 'Viento Afín', icywind: 'Viento Hielo', electroweb: 'Electrotela', thunderwave: 'Onda Trueno', scaryface: 'Cara Susto'};

function loadPool(format) {
  const rule = rules.formats[format];
  const file = path.join(ROOT, format === rules.default && process.env.VGC_POOL ? process.env.VGC_POOL : rule.pool || `data/pools/${format}.json`);
  if (!fs.existsSync(file)) throw new UserError(`No hay colección de ${rule.label || format} para proponer equipos.`);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.format !== format) throw new UserError('La colección no corresponde al reglamento.');
  const {Teams} = showdown.forFormat(format);
  return data.teams.map(([archetype, packed]) => ({archetype, sets: Teams.unpack(packed)}));
}

/** Índice de la colección: variantes de set por especie y apariciones conjuntas. */
function index(pool, dex) {
  const variants = new Map(), count = new Map(), pair = new Map(), byStyle = new Map();
  for (const {archetype, sets} of pool) {
    const names = sets.map(s => dex.species.get(s.species).name);
    names.forEach((name, i) => {
      count.set(name, (count.get(name) || 0) + 1);
      const key = JSON.stringify([id(sets[i].item), id(sets[i].ability), sets[i].moves.map(id).sort()]);
      const list = variants.get(name) || new Map();
      list.set(key, {set: sets[i], n: (list.get(key)?.n || 0) + 1});
      variants.set(name, list);
      byStyle.set(archetype + '|' + name, (byStyle.get(archetype + '|' + name) || 0) + 1);
      for (const other of names) if (other !== name) pair.set(name + '|' + other, (pair.get(name + '|' + other) || 0) + 1);
    });
  }
  const sets = new Map([...variants].map(([name, list]) => [name, [...list.values()].sort((a, b) => b.n - a.n).map(v => v.set)]));
  return {sets, count, pair, byStyle, total: pool.length};
}

// Funciones que se piden por su nombre en español o en inglés: basta con que las cubra un miembro.
const NEEDS = [
  {label: 'Sorpresa (Fake Out)', words: ['sorpresa', 'fake out'], moves: ['fakeout']},
  {label: 'redirección (Señuelo o Polvo Ira)', words: ['redireccion', 'senuelo', 'follow me', 'polvo ira', 'rage powder'], moves: ['followme', 'ragepowder']},
  {label: 'Intimidación', words: ['intimidacion', 'intimidate'], abilities: ['intimidate']},
  {label: 'Vastaguardia (Wide Guard)', words: ['vastaguardia', 'wide guard'], moves: ['wideguard']},
  {label: 'Viento Afín', words: ['viento afin', 'tailwind'], moves: ['tailwind']},
  {label: 'Espacio Raro', words: ['espacio raro', 'trick room'], moves: ['trickroom']},
  {label: 'control de velocidad', words: ['control de velocidad', 'controlar la velocidad'], moves: Object.keys(SPEED_CONTROL)},
  {label: 'prioridad', words: ['prioridad', 'ataques prioritarios'], moves: PRIORITY},
];
const TYPES = {normal: 'Normal', fuego: 'Fire', agua: 'Water', planta: 'Grass', electrico: 'Electric', hielo: 'Ice', lucha: 'Fighting', veneno: 'Poison', tierra: 'Ground',
  volador: 'Flying', psiquico: 'Psychic', bicho: 'Bug', roca: 'Rock', fantasma: 'Ghost', dragon: 'Dragon', siniestro: 'Dark', acero: 'Steel', hada: 'Fairy'};
const MEGAS = 'Megas';                 // exclusión especial: ningún objeto de megaevolución
const isMega = (dex, set) => Boolean(dex.items.get(set.item).megaStone);
const covers = (need, set) => (need.moves || []).some(m => set.moves.map(id).includes(m)) || (need.abilities || []).includes(id(set.ability));

/** Cambia cada Pokémon nombrado por una marca #n#. Entre varias formas gana la que se nombra, la del equipo y la más usada. */
function markNames(text, dex, team, weight) {
  const found = [], bases = new Map();
  for (const sp of dex.species.all()) {
    if (!sp.exists || sp.num <= 0 || sp.isMega || sp.battleOnly) continue;
    const base = plain(sp.baseSpecies).replace(/[^a-z0-9]+/g, ' ').trim();
    if (!bases.has(base)) bases.set(base, []);
    bases.get(base).push(sp);
  }
  let marked = ' ' + text.replace(/[^a-z0-9#]+/g, x => /[,;.]/.test(x) ? ' , ' : ' ') + ' ';
  const present = team.map(s => dex.species.get(s.species).name);
  for (const base of [...bases.keys()].sort((a, b) => b.length - a.length)) {
    if (base.length < 3 || !marked.includes(' ' + base + ' ')) continue;
    const forms = bases.get(base), named = forms.filter(sp => sp.forme && marked.includes(' ' + plain(sp.forme).replace(/[^a-z0-9]+/g, ' ') + ' '));
    const best = (named.length ? named : forms).map(sp => ({name: sp.name, v: (present.includes(sp.name) ? 1000 : 0) + weight(sp.name)})).sort((a, b) => b.v - a.v)[0].name;
    marked = marked.split(' ' + base + ' ').join(` #${found.length}# `);
    if (named.length) for (const sp of named) marked = marked.replace(new RegExp(`(#${found.length}#) (de )?${plain(sp.forme).replace(/[^a-z0-9]+/g, ' ')} `), '$1 ');
    found.push(best);
  }
  const megas = [...marked.matchAll(/ mega #(\d+)#/g)].map(m => found[m[1]]);
  return {megas, marked: marked.replace(/ mega (#\d+#)/g, ' $1').replace(/\s+/g, ' '), found};
}

/**
 * Interpreta la petición. `state` son las restricciones que se conservan entre mensajes. `ask` es lo que se pide solo
 * ahora: añadir, sustituir, otro set, funciones y resistencias. `clear` indica si se entendió algo.
 */
function parseMessage(message, state, dex, team, selected, weight = () => 0) {
  const text = plain(message);
  const {marked, found, megas} = markNames(text, dex, team, weight);
  const understood = [], present = [], ask = {add: [], swap: [], retune: [], needs: [], resist: [], bulk: false, megas, protect: []};
  const next = {...state, keep: [...(state.keep || [])], threats: [...(state.threats || [])], exclude: [...(state.exclude || [])], avoid: [...(state.avoid || [])]};
  const species = team.map(s => dex.species.get(s.species).name);
  const LIST = '((?:(?:a|al|un|una|el|la|mi|otro|y|e|o|ni|,) )*#\\d+#(?: (?:(?:a|al|un|una|el|la|mi|y|e|o|ni|,) )*#\\d+#)*)';
  const listed = part => [...part.matchAll(/#(\d+)#/g)].map(m => found[m[1]]);
  const after = verbs => [...marked.matchAll(new RegExp(` (?:${verbs}) ${LIST}`, 'g'))].flatMap(m => listed(m[1]));
  const merge = (list, names) => { for (const n of names) if (!list.includes(n)) list.push(n); };
  const free = names => { for (const key of ['exclude', 'avoid']) next[key] = next[key].filter(n => !names.includes(n)); };

  // Sustituir: «cambia A por B», «pon B en lugar de A».
  const one = '(?:(?:a|al|un|una|el|la|mi) )*#(\\d+)#';
  const swaps = [...marked.matchAll(new RegExp(` (?:cambia|cambiar|cambiame|sustituye|sustituir|reemplaza|reemplazar) ${one} por ${one}`, 'g'))].map(m => [found[m[1]], found[m[2]]])
    .concat([...marked.matchAll(new RegExp(` ${one} (?:en lugar de|en vez de) ${one}`, 'g'))].map(m => [found[m[2]], found[m[1]]]));
  for (const [out, into] of swaps) {
    free([into]);
    if (species.includes(into)) present.push(`${into} ya está en el equipo.`);
    else if (species.includes(out)) { ask.swap.push([out, into]); next.keep = next.keep.filter(k => k !== out); understood.push(`Cambiar ${out} por ${into}.`); }
    else { ask.add.push(into); understood.push(`${out} no está en el equipo. Añadir ${into}.`); }
  }
  const swapped = swaps.flat();

  // Mantener: «mantén/conserva/quédate con …», «estos dos», «los dos primeros».
  const KEEP = 'manten|mantener|mantengo|conserva|conservar|quedate con|deja|fija|fijar';
  if (new RegExp(` (?:${KEEP}) `).test(marked)) {
    let keep = after(KEEP);
    const n = / (estos|los|las) (dos|2) /.test(marked) ? 2 : / (estos|los|las) (tres|3) /.test(marked) ? 3 : / (estos|los|las) (cuatro|4) /.test(marked) ? 4 : 0;
    if (!keep.length && n) {
      const chosen = Array.isArray(selected) && selected.length === n ? selected : [...Array(n).keys()];
      keep = chosen.map(i => species[i]).filter(Boolean);
    }
    if (keep.length) { next.keep = [...new Set(keep)]; free(keep); understood.push('Mantener: ' + next.keep.join(', ') + '.'); }
  }
  // Exclusiones: «sin X», «quita X», «no quiero X».
  const out = after('sin|quita|quitar|quitame|saca|sacar|no quiero|no uses|no me gusta|elimina|eliminar|fuera').filter(n => !swapped.includes(n));
  for (const name of new Set(out)) {
    merge(next.exclude, [name]);
    next.keep = next.keep.filter(k => k !== name);
    understood.push('Excluir: ' + name + '.');
  }
  if (/ (sin|no quiero|quita|quitar) (las |la |ninguna )?(megas?|megaevolucion|megaevoluciones) /.test(marked)) { merge(next.exclude, [MEGAS]); understood.push('Sin megaevoluciones.'); }
  // Amenazas por arquetipo («contra lluvia») o por Pokémon («me gana X»).
  const AGAINST = 'contra|frente a|cruce con|cruce contra|counter|counter de|para ganar a|ganar a|frenar|parar|me gana|me ganan|me gana siempre|me ganan siempre|siempre me gana|me cuesta|me cuestan|pierdo con|sufro con|problemas con|miedo a';
  for (const [key, threat] of Object.entries(THREATS)) {
    if (!threat.words.some(w => new RegExp(` (?:${AGAINST}) (?:el |la |los |las |equipos de )?${w} `).test(marked))) continue;
    merge(next.threats, [key]);
    understood.push('Amenaza: ' + threat.label + '.');
  }
  for (const [key, words] of Object.entries(STYLES)) {
    if (words.some(w => new RegExp(` (estilo|equipo de|juega|jugar con|basado en|arquetipo) (el |la )?${w} `).test(marked))) {
      next.style = key; understood.push('Estilo: ' + (key === 'balanced' ? 'equilibrado' : THREATS[key].label) + '.');
    }
  }
  const rivals = after(AGAINST);
  for (const name of new Set(rivals)) { merge(next.threats, ['species:' + name]); understood.push('Amenaza: ' + name + '.'); }
  // Otro set para un miembro: «otro objeto para X», «cambia los ataques de X».
  const PART = 'objeto|item|ataques?|movimientos?|set|naturaleza|habilidad|reparto|evs';
  for (const m of marked.matchAll(new RegExp(` (?:otro|otra|otros|otras|cambia|cambiar|cambiale|mejora|mejorar|ajusta) (?:(?:el|la|los|las) )?(${PART}) (?:(?:de|del|a|al|para|en) )*#(\\d+)# `, 'g'))) {
    const name = found[m[2]], part = /objeto|item/.test(m[1]) ? 'objeto' : /ataque|movimiento/.test(m[1]) ? 'ataques' : 'set';
    if (species.includes(name)) { ask.retune.push({name, part}); understood.push(`Buscar ${part === 'ataques' ? 'otros ataques' : 'otro ' + part} para ${name}.`); }
    else present.push(`${name} no está en el equipo.`);
  }
  // Añadir: «añade X», «quiero un equipo de sol con X».
  const add = after('anade|anadir|anademe|agrega|agregar|mete|meter|incluye|incluir|pon|poner|ponme|usa|usar|quiero|quiero usar|quiero jugar con|me gustaria|me gustaria usar|me gustaria tener|tener|con|jugar con|juega con')
    .filter(n => !out.includes(n) && !rivals.includes(n) && !swapped.includes(n) && !next.keep.includes(n) && !ask.retune.some(r => r.name === n));
  for (const name of new Set(add)) {
    free([name]);
    if (species.includes(name)) { present.push(`${name} ya está en el equipo.`); ask.protect.push(name); }
    else { ask.add.push(name); understood.push(`Añadir ${name}.`); }
  }
  // Funciones, resistencias y ritmo.
  const styled = next.style !== (state.style || '');
  for (const need of NEEDS) {
    if (need.words.some(w => marked.includes(` ${w} `) && !new RegExp(` (?:${AGAINST}|sin|quita|no quiero) (?:el |la )?${w} `).test(marked)) && !(styled && need.label === 'Espacio Raro') && !(styled && need.label === 'Viento Afín')) {
      const owner = team.find(s => covers(need, s));
      if (owner) { const name = dex.species.get(owner.species).name; present.push(`${name} ya aporta ${need.label}.`); ask.protect.push(name); }
      else { ask.needs.push(need); understood.push('Buscar ' + need.label + '.'); }
    }
  }
  for (const m of marked.matchAll(/ (?:resista|resistan|resistente a|resistentes a|resistencia a|inmune a|aguante|aguanten|debil a|debilidad a|contra ataques de|contra el tipo|contra tipo) (?:(?:los|las|el|la|al|ataques|de|tipo) )*([a-z]+) /g)) {
    if (TYPES[m[1]]) { ask.resist.push(TYPES[m[1]]); understood.push(`Buscar resistencia al tipo ${m[1].replace('electrico', 'eléctrico').replace('psiquico', 'psíquico').replace('dragon', 'dragón')}.`); }
  }
  if (/ (mas defensivo|mas defensiva|mas resistente|mas aguante|que aguante mas|mas bulky) /.test(marked)) { ask.bulk = true; understood.push('Priorizar aguante.'); }
  if (/ (mas rapido|mas veloz|rapidez|mas velocidad|velocidad) /.test(marked) && !marked.includes(' control de velocidad ')) { next.speed = 'fast'; understood.push('Priorizar velocidad.'); }
  if (/ (mas lento|lento|espacio raro propio) /.test(marked) && !/ contra /.test(marked)) { next.speed = 'slow'; understood.push('Priorizar equipo lento.'); }
  if (/ (olvida|borra|reinicia|limpia) .*(amenazas|restricciones|todo) /.test(marked)) {
    Object.assign(next, {threats: [], exclude: [], avoid: [], style: '', speed: ''}); understood.push('Restricciones reiniciadas.');
  }
  const general = / (mejora|mejorar|mejoralo|mejores|completa|completalo|completar|propon|proponme|sugiere|sugerencia|sugerencias|otra|otras|otro|alternativa|alternativas|recomienda|recomiendame|ayudame|cambia algo|equipo) /.test(marked);
  const clear = understood.length > 0 || (general && !present.length);
  // Lo que ya se cumple se dice. Si no se pidió nada más, el equipo no se toca.
  const reply = present.length ? present.join(' ') : '';
  if (understood.length) understood.push(...present);
  if (!understood.length) understood.push('Mejoras generales con las restricciones actuales.');
  return {state: next, understood, ask, clear, reply};
}

/** Representantes de cada amenaza en la colección: especies con las habilidades o movimientos del arquetipo. */
function threatProfile(key, idx, dex) {
  if (key.startsWith('species:')) {
    const name = key.slice(8), set = idx.sets.get(name)?.[0];
    const types = {};
    for (const m of set?.moves || []) { const mv = dex.moves.get(m); if (mv.category !== 'Status') types[mv.type] = 1; }
    return {key, label: name, types, reps: set ? [set] : [], weather: ''};
  }
  const t = THREATS[key];
  const reps = [];
  const popular = [...idx.sets].sort((a, b) => (idx.count.get(b[0]) || 0) - (idx.count.get(a[0]) || 0));
  for (const byAbility of [true, false]) for (const [, sets] of popular) {
    const set = sets.find(s => byAbility ? t.abilities.includes(id(s.ability)) : s.moves.some(m => t.moves.includes(id(m))));
    if (set && reps.length < 4 && !reps.some(r => r.species === set.species)) reps.push(set);
  }
  const types = {...t.types};
  for (const s of reps) for (const m of s.moves) {
    const mv = dex.moves.get(m);
    if (mv.category !== 'Status' && mv.basePower >= 60) types[mv.type] = Math.max(types[mv.type] || 0, 0.7);
  }
  return {key, label: t.label, types, reps, weather: t.weather || ''};
}

function effectiveness(dex, type, species) {
  if (!dex.getImmunity(type, species)) return 0;
  return 2 ** dex.getEffectiveness(type, species);
}

/** Puntuación de un set frente a una amenaza: resistencias, presión ofensiva y control. */
function matchup(dex, set, threat) {
  const sp = dex.species.get(set.species), ability = id(set.ability), moves = set.moves.map(m => dex.moves.get(m));
  let defense = 0, weight = 0;
  for (const [type, w] of Object.entries(threat.types)) {
    const eff = (ABSORB[type] || []).includes(ability) ? 0 : effectiveness(dex, type, sp);
    defense += w * (eff === 0 ? 2 : -Math.log2(eff));
    weight += w;
  }
  defense = weight ? defense / weight : 0;
  let offense = 0;
  for (const rep of threat.reps) {
    const target = dex.species.get(rep.species);
    let best = 0;
    for (const mv of moves) {
      if (mv.category === 'Status' || !mv.basePower) continue;
      const stab = sp.types.includes(mv.type) ? 1.5 : 1;
      best = Math.max(best, effectiveness(dex, mv.type, target) * stab * Math.min(mv.basePower, 120) / 90);
    }
    offense += Math.log2(1 + best);
  }
  offense = threat.reps.length ? offense / threat.reps.length : 0;
  let extra = 0;
  const setter = WEATHER_SETTERS[ability];
  if (threat.weather && setter && setter !== threat.weather) extra += 1.5; // cambia el clima rival
  const ids = set.moves.map(id);
  if (threat.key === 'trick-room' && ids.some(m => ['taunt', 'imprison', 'trickroom'].includes(m))) extra += 1;
  if (threat.key === 'tailwind' && ids.some(m => ['tailwind', 'trickroom', 'icywind', 'electroweb'].includes(m))) extra += 1;
  if (['rain', 'sand', 'snow', 'tailwind'].includes(threat.key) && ids.some(m => PRIORITY.includes(m))) extra += 0.4;
  return defense + offense + extra;
}

const STYLE_FIT = {
  sun: {abilities: ['drought', 'chlorophyll', 'orichalcumpulse', 'solarpower', 'protosynthesis'], up: ['Fire'], down: ['Water'], moves: ['sunnyday', 'solarbeam', 'weatherball']},
  rain: {abilities: ['drizzle', 'swiftswim', 'raindish'], up: ['Water'], down: ['Fire'], moves: ['raindance', 'thunder', 'hurricane', 'weatherball']},
  sand: {abilities: ['sandstream', 'sandrush', 'sandforce'], up: ['Rock', 'Ground', 'Steel'], down: [], moves: ['sandstorm']},
  snow: {abilities: ['snowwarning', 'slushrush'], up: ['Ice'], down: [], moves: ['snowscape', 'blizzard', 'auroraveil']},
};
/** Encaje de un set con el estilo pedido (clima, Espacio Raro o Viento Afín). */
function styleFit(dex, set, style) {
  const ids = set.moves.map(id), sp = dex.species.get(set.species);
  if (style === 'trick-room') return (ids.includes('trickroom') ? 2 : 0) + (100 - sp.baseStats.spe) / 60;
  if (style === 'tailwind') return (ids.includes('tailwind') ? 2 : 0) + sp.baseStats.spe / 150;
  const fit = STYLE_FIT[style];
  if (!fit) return 0;
  let score = fit.abilities.includes(id(set.ability)) ? 2.5 : 0;
  if (ids.some(m => fit.moves.includes(m))) score += 0.7;
  for (const m of set.moves) {
    const mv = dex.moves.get(m);
    if (mv.category === 'Status') continue;
    if (fit.up.includes(mv.type)) score += 0.5;
    if (fit.down.includes(mv.type)) score -= 0.7;
  }
  return score;
}

function teamMatchup(dex, team, threats) {
  if (!threats.length) return 0;
  return team.reduce((sum, set) => sum + threats.reduce((s, t) => s + matchup(dex, set, t), 0) / threats.length, 0);
}

function synergy(idx, name, team, dex) {
  if (!team.length) return (idx.count.get(name) || 0) / idx.total;
  let s = 0;
  for (const set of team) {
    const other = dex.species.get(set.species).name;
    s += (idx.pair.get(name + '|' + other) || 0) / Math.max(1, idx.count.get(other) || 0);
  }
  return s / team.length;
}

/** Legal en conjunto (cláusulas, restringidos, objetos) ignorando el tamaño mínimo del equipo. */
function legal(validator, team) {
  const problems = validator.validateTeam(team.map(s => ({...s, evs: s.evs && {...s.evs}, ivs: s.ivs && {...s.ivs}, moves: [...s.moves]}))) || [];
  return problems.every(p => /^You must bring at least/.test(p));
}

/** Añade a la colección las especies más usadas del meta con su set habitual (si es legal): propuestas fuera de ella. */
function withStats(idx, stats, validator, dex, limit = 80) {
  const extra = new Set();
  if (!stats) return extra;
  for (const {name} of stats.species.slice(0, limit)) {
    const set = meta.standardSet(stats, name);
    if (!set || validator.validateSet({...set, evs: {...set.evs}, ivs: {...set.ivs}, moves: [...set.moves]}, {})) continue;
    const key = dex.species.get(set.species).name;
    const list = idx.sets.get(key);
    if (!list) { idx.sets.set(key, [set]); extra.add(key); continue; }
    const sig = s => JSON.stringify([id(s.item), id(s.ability), s.moves.map(id).sort()]);
    if (!list.some(s => sig(s) === sig(set))) list.splice(1, 0, set);   // variante del meta como segunda opción
  }
  return extra;
}

function fill(format, dex, idx, base, threats, state, banned, stats = null, ask = {}) {
  const team = base.map(s => ({...s}));
  const {needs = [], resist = [], bulk = false} = ask, noMegas = state.exclude.includes(MEGAS);
  const validator = showdown.forFormat(format).TeamValidator.get(format);
  while (team.length < 6) {
    const used = new Set(team.map(s => dex.species.get(s.species).baseSpecies));
    const candidates = [];
    const missing = needs.filter(n => !team.some(s => covers(n, s)));
    const soft = resist.filter(t => !team.slice(base.length).some(s => effectiveness(dex, t, dex.species.get(s.species)) < 1));
    for (const [name, sets] of idx.sets) {
      const sp = dex.species.get(name);
      if (used.has(sp.baseSpecies) || banned.includes(name) || state.exclude.includes(name) || state.avoid.includes(name)) continue;
      for (const set of sets.slice(0, missing.length ? 6 : 3)) {
        if (noMegas && isMega(dex, set)) continue;
        let score = 2.5 * synergy(idx, name, team, dex) + (threats.length ? 1.5 * threats.reduce((s, t) => s + matchup(dex, set, t), 0) / threats.length : 0);
        if (stats) {        // uso real y compañeros habituales según Smogon
          const usageName = meta.usage(stats, name) ? name : dex.species.get(name).name;
          score += 1.5 * meta.usage(stats, usageName);
          if (team.length) score += 1.5 * team.reduce((a, m) => a + meta.teammate(stats, dex.species.get(m.species).name, usageName), 0) / team.length;
        }
        if (state.style) score += 2 * (idx.byStyle.get(state.style + '|' + name) || 0) / Math.max(1, idx.count.get(name) || 1) + styleFit(dex, set, state.style);
        score += 4 * missing.filter(n => covers(n, set)).length;
        for (const t of soft) { const e = effectiveness(dex, t, sp); score += e < 1 ? 4 + (1 - e) : 0; }
        if (bulk) score += (sp.baseStats.hp + sp.baseStats.def + sp.baseStats.spd - 260) / 80;
        if (state.speed === 'fast') score += sp.baseStats.spe / 150;
        if (state.speed === 'slow') score += (100 - sp.baseStats.spe) / 150;
        // Evita acumular la misma debilidad frente a los tipos de la amenaza.
        for (const t of threats) for (const type of Object.keys(t.types)) {
          if (effectiveness(dex, type, sp) > 1 && team.filter(m => effectiveness(dex, type, dex.species.get(m.species)) > 1).length >= 2) score -= 0.6;
        }
        candidates.push({name, set, score});
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const pick = candidates.slice(0, 40).find(c => legal(validator, [...team, c.set]));
    if (!pick) return null;
    team.push({...pick.set});
  }
  return team;
}

function speeds(format, team) {
  const {Battle, Teams} = showdown.forFormat(format);
  const battle = new Battle({formatid: format, seed: [1, 2, 3, 4]});
  battle.setPlayer('p1', {team: Teams.pack(team)});
  return battle.p1.pokemon.map(p => ({species: p.species.name, spe: p.storedStats.spe, ability: p.getAbility().id}));
}

function metaNotes(dex, stats, extra, alt, kept) {
  if (!stats) return [];
  const keptNames = kept.map(s => dex.species.get(s.species).name);
  const notes = alt.added.map(set => {
    const name = dex.species.get(set.species).name;
    const mega = dex.items.get(set.item).megaStone;
    const shown = mega ? dex.species.get(typeof mega === 'string' ? mega : Object.values(mega)[0]).name : name;
    const use = meta.usage(stats, shown) || meta.usage(stats, name);
    const mate = keptNames.map(k => [k, meta.teammate(stats, shown, k) || meta.teammate(stats, name, k)]).sort((a, b) => b[1] - a[1])[0];
    return `${shown}: ${use ? `${(100 * use).toFixed(1)} % de uso` : 'sin datos de uso'}${extra.has(name) ? ', set habitual del meta (fuera de la colección)' : ''}`
      + (mate && mate[1] >= 0.05 ? `; con ${mate[0]} en el ${Math.round(100 * mate[1])} % de sus equipos` : '') + '.';
  });
  notes.push(`Fuente: Smogon ${stats.month}, corte ${stats.cutoff}, ${stats.battles.toLocaleString('es-ES')} combates.`);
  return notes;
}

function explain(format, dex, idx, alt, kept, threats, beforeScore, afterScore) {
  const mega = set => Boolean(rules.formats[format].mechanics?.mega && dex.items.get(set.item).megaStone);
  const synergyNotes = [], speedNotes = [], damageNotes = [];
  const keptNames = kept.map(s => dex.species.get(s.species).name);
  for (const set of alt.added) {
    const name = dex.species.get(set.species).name;
    const best = keptNames.map(k => [k, (idx.pair.get(name + '|' + k) || 0) / Math.max(1, idx.count.get(k) || 1)]).sort((a, b) => b[1] - a[1])[0];
    const roles = [];
    const setter = WEATHER_SETTERS[id(set.ability)];
    for (const t of threats) {
      if (t.weather && setter && setter !== t.weather) roles.push(`${set.ability} sustituye la ${t.label} por ${THREATS[setter].label}`);
      const resisted = Object.keys(t.types).filter(type => effectiveness(dex, type, dex.species.get(set.species)) < 1 || (ABSORB[type] || []).includes(id(set.ability)));
      if (resisted.length) roles.push('resiste o absorbe ' + resisted.join(' y '));
    }
    const ids = set.moves.map(id);
    const control = ids.filter(m => SPEED_CONTROL[m]).map(m => SPEED_CONTROL[m]);
    if (control.length) roles.push('controla la velocidad con ' + control.join(' y '));
    const prio = set.moves.filter(m => PRIORITY.includes(id(m)));
    if (prio.length) roles.push('tiene prioridad con ' + prio.join(' y '));
    const together = best && best[1] >= 0.1 ? `; acompaña a ${best[0]} en el ${Math.round(100 * best[1])} % de los equipos de la colección con ${best[0]}` : '';
    synergyNotes.push(`${name} (${set.item || 'sin objeto'}): ${roles.length ? [...new Set(roles)].join(', ') : 'aporta ' + set.moves.slice(0, 2).join(' y ')}${together}.`);
  }
  for (const t of threats) {
    for (const [type] of Object.entries(t.types).sort((a, b) => b[1] - a[1]).slice(0, 2)) {
      const resist = team => team.filter(s => effectiveness(dex, type, dex.species.get(s.species)) < 1 || (ABSORB[type] || []).includes(id(s.ability))).length;
      synergyNotes.push(`Contra ${t.label}: ${resist(alt.team)} de 6 resisten o absorben ${type} (antes ${resist(alt.before)}).`);
    }
  }
  if (threats.length) synergyNotes.push(`Puntuación de cruce: ${beforeScore.toFixed(1)} → ${afterScore.toFixed(1)} (resistencias, presión ofensiva y control frente a la amenaza).`);

  const mine = speeds(format, alt.team).sort((a, b) => b.spe - a.spe);
  speedNotes.push('Velocidad a nivel 50: ' + mine.map(m => `${m.species} ${m.spe}`).join(', ') + '.');
  const control = alt.team.flatMap(s => s.moves.map(id).filter(m => SPEED_CONTROL[m]).map(m => `${SPEED_CONTROL[m]} (${dex.species.get(s.species).name})`));
  const priority = alt.team.flatMap(s => s.moves.filter(m => PRIORITY.includes(id(m))).map(m => `${dex.moves.get(m).name} (${dex.species.get(s.species).name})`));
  if (control.length) speedNotes.push('Control de velocidad: ' + control.join(', ') + '.');
  if (priority.length) speedNotes.push('Prioridad: ' + priority.join(', ') + '.');
  for (const t of threats) {
    if (!t.reps.length) continue;
    const theirs = speeds(format, t.reps).map(r => ({...r, spe: r.ability === 'swiftswim' && t.weather === 'rain' || r.ability === 'chlorophyll' && t.weather === 'sun' || r.ability === 'sandrush' && t.weather === 'sand' || r.ability === 'slushrush' && t.weather === 'snow' ? r.spe * 2 : r.spe}));
    const fastest = theirs.sort((a, b) => b.spe - a.spe)[0];
    const faster = mine.filter(m => m.spe > fastest.spe).map(m => m.species);
    speedNotes.push(`${t.label[0].toUpperCase() + t.label.slice(1)}: ${fastest.species} alcanza ${fastest.spe}; ${faster.length ? 'lo superan ' + faster.join(', ') : 'ningún miembro lo supera sin control de velocidad'}.`);
  }

  // Daño: el mejor golpe de un miembro añadido contra el primer representante, y su ataque más fuerte contra el miembro añadido más expuesto.
  const threat = threats.find(t => t.reps.length);
  if (threat && alt.added.length) {
    const target = threat.reps[0];
    let bestHit = null;
    for (const set of alt.added) for (const move of set.moves) {
      const mv = dex.moves.get(move);
      if (mv.category === 'Status' || !mv.basePower) continue;
      try {
        const r = calc({format, attacker: {set, mega: mega(set)}, defender: {set: target, mega: mega(target)}, move, field: {weather: threat.weather || 'none', spread: true}});
        if (r.rolls.length && (!bestHit || r.percent[1] > bestHit.percent[1])) bestHit = r;
      } catch { /* movimiento sin cálculo directo */ }
    }
    if (bestHit) damageNotes.push(`${bestHit.move} de ${bestHit.attacker.species} a ${bestHit.defender.species}: ${bestHit.percent[0]}–${bestHit.percent[1]} %${threat.weather ? ' con ' + threat.label : ''}${bestHit.ko[0].chance > 0 ? ` (${Math.round(100 * bestHit.ko[0].chance)} % de derrotar de un golpe)` : ''}.`);
    let worst = null;
    for (const move of target.moves) {
      const mv = dex.moves.get(move);
      if (mv.category === 'Status' || !mv.basePower) continue;
      for (const set of alt.added) {
        try {
          const r = calc({format, attacker: {set: target, mega: mega(target)}, defender: {set, mega: mega(set)}, move, field: {weather: threat.weather || 'none', spread: true}});
          if (r.rolls.length && (!worst || r.percent[1] > worst.percent[1])) worst = r;
        } catch { /* sin cálculo */ }
      }
    }
    if (worst) damageNotes.push(`Golpe más fuerte que recibe un añadido: ${worst.move} de ${worst.attacker.species} a ${worst.defender.species}, ${worst.percent[0]}–${worst.percent[1]} %.`);
    damageNotes.push('Cálculos del simulador a nivel 50 con los sets de la colección; sin críticos ni modificadores.');
  }
  return {synergy: synergyNotes, speed: speedNotes, damage: damageNotes};
}

const HELP = 'No he entendido qué quieres cambiar, así que no he tocado el equipo. Prueba con «añade Rillaboom», «cambia a X por Y», «sin X», «me gana X», '
  + '«otro set para X», «quiero Sorpresa», «que resista hielo», «más rápido», «sin megas» o «mejora el equipo».';

/** Cambios pedidos por su nombre: solo se toca lo necesario. Dos opciones con distinto set o distinto miembro que sale. */
function directChanges(dex, idx, validator, team, state, ask, setsOf, threats, stats) {
  const nameOf = s => dex.species.get(s.species).name, sig = s => JSON.stringify([id(s.item), id(s.ability), s.moves.map(id).sort()]);
  let options = [{team, base: team}];
  const branch = make => { options = options.flatMap(make).filter(o => legal(validator, o.team)).slice(0, 12); };
  const replace = (o, i, set) => ({team: o.team.map((s, j) => j === i ? {...set} : s), base: o.base.filter(s => s !== o.team[i])});
  for (const [out, into] of ask.swap) branch(o => setsOf(into).slice(0, 10).map(set => replace(o, o.team.findIndex(s => nameOf(s) === out), set)));
  const parts = {objeto: s => id(s.item), ataques: s => s.moves.map(id).sort().join(), set: sig};
  for (const {name, part} of ask.retune) branch(o => {
    const i = o.team.findIndex(s => nameOf(s) === name);
    if (i < 0) return [];
    const listed = part !== 'set' && stats ? meta.variants(stats, o.team[i], part) : [];
    return [...listed, ...setsOf(name)].filter(s => parts[part](s) !== parts[part](o.team[i])).slice(0, 10).map(set => replace(o, i, set));
  });
  for (const name of ask.add) branch(o => {
    if (o.team.length < 6) return setsOf(name).slice(0, 10).map(set => ({team: [...o.team, {...set}], base: o.base}));
    // Sale quien peor cubre las amenazas o, sin ellas, quien menos aparece junto al resto.
    const fresh = [...ask.add, ...ask.swap.map(x => x[1])];
    return o.team.map((s, i) => ({i, name: nameOf(s), v: threats.length ? threats.reduce((a, t) => a + matchup(dex, s, t), 0) : synergy(idx, nameOf(s), o.team.filter(x => x !== s), dex)}))
      .filter(r => ![...state.keep, ...ask.protect].includes(r.name) && !fresh.includes(r.name)).sort((a, b) => a.v - b.v)
      .flatMap(r => setsOf(name).slice(0, 10).map(set => replace(o, r.i, set)).filter(x => legal(validator, x.team)).slice(0, 1));
  });
  return options.slice(0, 2);
}

/** Diferencias legibles entre dos sets de la misma especie. */
function setChanges(dex, old, now) {
  const name = dex.species.get(now.species).name, out = [];
  if (id(old.item) !== id(now.item)) out.push(`${name}: ${dex.items.get(old.item).name || 'sin objeto'} → ${dex.items.get(now.item).name || 'sin objeto'}.`);
  if (id(old.ability) !== id(now.ability)) out.push(`${name}: ${dex.abilities.get(old.ability).name} → ${dex.abilities.get(now.ability).name}.`);
  const gone = old.moves.filter(m => !now.moves.map(id).includes(id(m))), fresh = now.moves.filter(m => !old.moves.map(id).includes(id(m)));
  if (fresh.length) out.push(`${name}: ${gone.map(m => dex.moves.get(m).name).join(', ')} → ${fresh.map(m => dex.moves.get(m).name).join(', ')}.`);
  if (!out.length && JSON.stringify([old.evs, old.nature]) !== JSON.stringify([now.evs, now.nature])) out.push(`${name}: otro reparto de estadísticas.`);
  return out;
}

function build(input) {
  const format = input && input.format;
  const rule = typeof format === 'string' && Object.hasOwn(rules.formats, format) ? rules.formats[format] : null;
  if (!rule) throw new UserError('Reglamento desconocido: ' + String(format));
  if (!rule.build || rule.pending) throw new UserError(rule.pending || 'La construcción no está habilitada en ' + format);
  const {Dex: BaseDex, Teams, TeamValidator} = showdown.forFormat(format);
  const dex = BaseDex.forFormat(format);
  const idx = index(loadPool(format), dex);
  const stats = meta.load(format);
  const extra = withStats(idx, stats, TeamValidator.get(format), dex);
  const raw = input.state && typeof input.state === 'object' ? input.state : {};
  const names = list => (Array.isArray(list) ? list : []).filter(x => typeof x === 'string' && x.length <= 60).slice(0, 24);
  const state = {keep: names(raw.keep), threats: names(raw.threats).filter(t => THREATS[t] || t.startsWith('species:')),
    exclude: names(raw.exclude), avoid: names(raw.avoid), style: STYLES[raw.style] ? raw.style : '', speed: ['fast', 'slow'].includes(raw.speed) ? raw.speed : ''};
  let team = [];
  if (typeof raw.packed === 'string' && raw.packed.length <= 6000 && raw.packed) {
    try { team = (Teams.unpack(raw.packed) || []).slice(0, 6); } catch { throw new UserError('El equipo actual no se puede leer.'); }
    if (!team.length || team.some(m => !dex.species.get(m.species).exists)) throw new UserError('El equipo actual no se puede leer.');
  }
  const validator = TeamValidator.get(format);
  if (team.length && !legal(validator, team)) {
    const problems = (validator.validateTeam(team.map(m => ({...m, evs: m.evs && {...m.evs}, ivs: m.ivs && {...m.ivs}, moves: [...m.moves]}))) || [])
      .filter(p => !/^You must bring at least/.test(p));
    throw new UserError(`El equipo actual no es legal en ${rule.label || format}: ${problems.slice(0, 2).join(' ')}`);
  }
  const message = typeof input.message === 'string' ? input.message.slice(0, 500) : '';
  const parsed = parseMessage(message, state, dex, team, input.selected,
    name => (idx.count.get(name) || 0) / idx.total + (stats ? 5 * meta.usage(stats, name) : 0));
  const next = parsed.state, ask = parsed.ask;
  if (team.length && !parsed.clear) {
    // Sin una petición reconocible no se toca el equipo.
    return {format, state: {...next, packed: Teams.pack(team)}, understood: [], before: 0, alternatives: [], reply: parsed.reply ? parsed.reply + ' No he cambiado nada.' : HELP};
  }
  /** Sets legales de una especie: colección primero y set habitual del meta después. */
  const setsOf = name => {
    const list = [...(idx.sets.get(name) || [])];
    if (!list.length && stats) {
      const set = meta.standardSet(stats, name);
      if (set && !TeamValidator.get(format).validateSet({...set, evs: {...set.evs}, ivs: {...set.ivs}, moves: [...set.moves]}, {})) { list.push(set); extra.add(name); }
    }
    if (ask.megas.includes(name)) return list.filter(s => isMega(dex, s));
    return next.exclude.includes(MEGAS) ? list.filter(s => !isMega(dex, s)) : list;
  };
  for (const name of [...ask.add, ...ask.swap.map(x => x[1])]) if (!setsOf(name).length) throw new UserError(`No tengo ningún set legal de ${ask.megas.includes(name) ? 'Mega ' : ''}${name} en ${rule.label || format}. Puedes añadirlo a mano en el editor.`);
  // Si no hay equipo, se parte de los Pokémon fijados con su set más habitual.
  const present = team.map(s => dex.species.get(s.species).name);
  for (const k of next.keep) if (!present.includes(k) && present.length < 6) { const set = setsOf(k)[0]; if (set) { team.push({...set}); present.push(k); } }
  const original = team;
  if (ask.add.length + team.length <= 6 && !ask.swap.length) {      // hay hueco: entra directamente
    team = [...team, ...ask.add.map(n => ({...setsOf(n)[0]}))];
    if (legal(validator, team)) ask.add = []; else team = original;
  }
  team = team.filter(s => !next.exclude.includes(dex.species.get(s.species).name) && !(next.exclude.includes(MEGAS) && isMega(dex, s)));
  const threats = next.threats.map(t => threatProfile(t, idx, dex));
  // Con equipo completo se cambian dos miembros no fijados: los que peor cubren la amenaza (o los dos últimos).
  // Con equipo parcial se completa a partir de lo que hay.
  let base = team;
  const direct = ask.add.length || ask.swap.length || ask.retune.length ? directChanges(dex, idx, validator, team, next, ask, setsOf, threats, stats) : null;
  if (direct && !direct.length) throw new UserError(ask.retune.length ? `No tengo otro set legal con ese cambio para ${ask.retune.map(r => r.name).join(' ni ')}. Puedes ajustarlo a mano en el editor.`
    : 'Ese cambio no da un equipo legal: puede repetir objeto, especie o superar el límite de restringidos. Prueba a quitar otro miembro.');
  if (!direct && team.length === 6) {
    const free = team.map((s, i) => ({s, i, v: threats.length ? threats.reduce((a, t) => a + matchup(dex, s, t), 0) : -i}))
      .filter(r => ![...next.keep, ...ask.protect].includes(dex.species.get(r.s.species).name)).sort((a, b) => b.v - a.v);
    // Una función o una resistencia se cubre cambiando un solo miembro.
    const single = (ask.needs.length || ask.resist.length) && !threats.length;
    const drop = new Set(free.slice(single ? -1 : -2).map(r => r.i));
    base = team.filter((_, i) => !drop.has(i));
  }
  if (!direct && base.length >= 6 && original.length === 6) throw new UserError('Los seis miembros están fijados: libera alguno para proponer cambios.');
  const beforeScore = teamMatchup(dex, original.length === 6 ? original : base, threats);
  const completed = d => d.team.length === 6 ? d.team : fill(format, dex, idx, d.team, threats, next, [], stats, ask);
  const alternatives = [];
  const dropped = original.filter(s => !base.includes(s)).map(s => dex.species.get(s.species).name);
  const banned = [...dropped];
  for (let k = 0; k < 2; k++) {
    if (direct) { if (!direct[k]) break; base = direct[k].base; }
    const result = direct ? completed(direct[k]) : fill(format, dex, idx, base, threats, next, banned, stats, ask);
    if (!result) break;
    const added = result.filter(s => !base.includes(s) && !base.some(b => Teams.pack([b]) === Teams.pack([s])));
    if (!added.length) added.push(...result.filter(s => !original.some(o => dex.species.get(o.species).name === dex.species.get(s.species).name)));
    const keyNames = added.map(s => dex.species.get(s.species).name);
    if (keyNames[0]) banned.push(keyNames[0]); // la segunda alternativa prescinde del primer añadido de la anterior
    if (alternatives.some(a => a.packed === Teams.pack(result))) continue;
    const afterScore = teamMatchup(dex, result, threats);
    const alt = {team: result, added, before: original.length === 6 ? original : base};
    const analysis = meta.analyze(format, result, {threats: stats ? 5 : 0});
    const explanations = explain(format, dex, idx, alt, base, threats, beforeScore, afterScore);
    explanations.meta = metaNotes(dex, stats, extra, alt, base);
    explanations.weaknesses = analysis.notes.length ? analysis.notes : ['Sin debilidades destacadas frente a los más usados.'];
    alternatives.push({
      team: result, packed: Teams.pack(result), text: Teams.export(result).replace(/ +$/gm, '').trim(),
      added: keyNames, removed: original.map(s => dex.species.get(s.species).name).filter(n => !result.some(s => dex.species.get(s.species).name === n)),
      score: Math.round(afterScore * 10) / 10, explanations, analysis,
      changes: result.flatMap(s => {
        const old = original.find(o => dex.species.get(o.species).name === dex.species.get(s.species).name);
        return old ? setChanges(dex, old, s) : [];
      }),
      outside: added.map(s => dex.species.get(s.species).name).filter(n => extra.has(n)),
    });
  }
  if (!alternatives.length) throw new UserError('No encontré combinaciones legales con estas restricciones. Quita alguna exclusión o fijado.');
  return {format, state: {...next, team: undefined, packed: Teams.pack(original)}, understood: parsed.understood,
    before: Math.round(beforeScore * 10) / 10, alternatives,
    analysis: original.length === 6 ? meta.analyze(format, original, {threats: stats ? 5 : 0}) : undefined};
}

module.exports = {build, parseMessage, loadPool, index, withStats, UserError};

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { input += chunk; });
  process.stdin.on('end', () => {
    let out;
    try { out = build(JSON.parse(input)); }
    catch (err) { out = {failure: err instanceof UserError || err instanceof SyntaxError ? err.message : 'Error del constructor: ' + err.message}; }
    process.stdout.write(JSON.stringify(out));
  });
}
