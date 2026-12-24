'use strict';
// Editor de equipos (09b): importa texto o formato empaquetado de Showdown, normaliza los sets,
// valida con el reglamento elegido y asocia cada error al miembro y campo afectados.
//   stdin  -> {"format":"gen9vgc2024regg","text":"..."} | {"packed":"..."} | {"team":[sets]}
//   stdout <- {format,team,text,packed,issues,valid,practice} | {failure}
// Se ejecuta como proceso corto para no cargar el Dex en la API (≈100 MiB).
const showdown = require('./showdown.cjs');
const rules = require('../vgc_ai/resources/formats.json');

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const MAX_MEMBERS = 24;
const MAX_TEXT = 20000;

class UserError extends Error {}

function str(value, max = 60) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function stats(value, fill) {
  const out = {};
  for (const stat of STATS) {
    const raw = value && typeof value === 'object' ? value[stat] : undefined;
    out[stat] = raw === undefined || raw === null || raw === '' ? fill : Number(raw);
  }
  return out;
}
function canonical(table, value) {
  const entry = value && table.get(value);
  return entry && entry.exists ? entry.name : value;
}

/**
 * Nombre de la especie tal como entra en combate. Resuelve dos casos frecuentes al importar:
 * la forma base no existe en el reglamento y solo hay otra posible (Floette → Floette-Eternal en Champions),
 * o el texto trae la megaevolución en lugar de la forma que lleva la megapiedra.
 */
function speciesName(Dex, value, item) {
  const entry = value && Dex.species.get(value);
  if (!entry || !entry.exists) return value;
  if (entry.isMega) {
    const stones = Object.entries(Dex.items.get(item).megaStone || {});
    return stones.find(([, mega]) => mega === entry.name)?.[0] || entry.name;
  }
  if (entry.isNonstandard && !entry.forme && entry.otherFormes) {
    const legal = entry.otherFormes.map(name => Dex.species.get(name)).filter(x => !x.isNonstandard && !x.isMega && !x.battleOnly);
    if (legal.length === 1) return legal[0].name;
  }
  return entry.name;
}

/** Copia solo los campos competitivos conocidos y usa los nombres oficiales del reglamento. */
function normalize(set, Dex = showdown.base().Dex, mechanics = {tera: true}) {
  if (!set || typeof set !== 'object') set = {};
  const moves = Array.isArray(set.moves) ? set.moves.slice(0, 8).map(m => canonical(Dex.moves, str(m))) : [];
  const level = set.level === undefined || set.level === '' ? 50 : Number(set.level);
  const out = {
    name: str(set.name, 18),
    species: speciesName(Dex, str(set.species), str(set.item)),
    item: canonical(Dex.items, str(set.item)),
    ability: canonical(Dex.abilities, str(set.ability)),
    nature: canonical(Dex.natures, str(set.nature)),
    gender: set.gender === 'M' || set.gender === 'F' ? set.gender : '',
    level,
    teraType: mechanics.tera ? canonical(Dex.types, str(set.teraType)) : '',
    evs: stats(set.evs, 0),
    ivs: stats(set.ivs, 31),
    moves: moves.filter(Boolean),
  };
  if (set.shiny === true) out.shiny = true;
  return out;
}

/** Comprobaciones propias de existencia y rango: indican el campo exacto. */
function ownChecks(set, member, Dex, mechanics) {
  const maxEv = mechanics.statPoints ? 32 : 255;
  const evName = mechanics.statPoints ? 'Puntos' : 'EVs';
  const issues = [];
  const add = (field, message, extra) => issues.push({member, field, message, ...extra});
  if (!set.species) add('species', 'Falta la especie.');
  else if (!Dex.species.get(set.species).exists) add('species', `La especie «${set.species}» no existe.`);
  if (set.item && !Dex.items.get(set.item).exists) add('item', `El objeto «${set.item}» no existe.`);
  if (set.ability && !Dex.abilities.get(set.ability).exists) add('ability', `La habilidad «${set.ability}» no existe.`);
  if (set.nature && !Dex.natures.get(set.nature).exists) add('nature', `La naturaleza «${set.nature}» no existe.`);
  if (set.teraType && !Dex.types.get(set.teraType).exists) add('teraType', `El teratipo «${set.teraType}» no existe.`);
  if (!Number.isInteger(set.level) || set.level < 1 || set.level > 100) add('level', 'El nivel debe ser un entero entre 1 y 100.');
  for (const stat of STATS) {
    const ev = set.evs[stat], iv = set.ivs[stat];
    if (!Number.isInteger(ev) || ev < 0 || ev > maxEv) add('evs', `${evName} de ${stat.toUpperCase()} fuera de rango (0–${mechanics.statPoints ? 32 : 252}).`, {stat});
    if (!Number.isInteger(iv) || iv < 0 || iv > 31) add('ivs', `IVs de ${stat.toUpperCase()} fuera de rango (0–31).`, {stat});
  }
  if (!set.moves.length) add('moves', 'Añade al menos un movimiento.');
  if (set.moves.length > 4) add('moves', 'Un Pokémon solo puede llevar cuatro movimientos.', {index: 4});
  set.moves.forEach((move, index) => {
    if (!Dex.moves.get(move).exists) add('moves', `El movimiento «${move}» no existe.`, {index});
  });
  return issues;
}

/** Une las líneas de continuación de Showdown («…:» seguido de detalle, «(…)»). */
function group(messages) {
  const out = [];
  for (const msg of messages || []) {
    const last = out[out.length - 1];
    if (last !== undefined && (msg.startsWith('(') || msg.startsWith('-') || last.endsWith(':'))) {
      out[out.length - 1] = last + ' ' + msg.trim();
    } else out.push(msg);
  }
  return out;
}
function mentions(msg, name) {
  if (!name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^A-Za-z])' + escaped + '($|[^A-Za-z])').test(msg);
}

/** Relaciona un mensaje del validador con el campo del set. */
function classify(msg, set) {
  if (/\bEVs?\b|Stat Points?/.test(msg)) return {field: 'evs'};
  if (/\bIVs?\b|Hidden Power/.test(msg)) return {field: 'ivs'};
  if (/Tera(stal)? ?[Tt]ype|Terastal/.test(msg)) return {field: 'teraType'};
  const index = set.moves.findIndex(move => mentions(msg, move));
  if (index >= 0) return {field: 'moves', index};
  if (/\bmoves?\b|\blearn\b/i.test(msg)) return {field: 'moves'};
  if (mentions(msg, set.ability) || /\babilit(y|ies)\b/i.test(msg)) return {field: 'ability'};
  if (mentions(msg, set.item) || /\bitems?\b|\bhold(s|ing)?\b/i.test(msg)) return {field: 'item'};
  if (/\bnature\b/i.test(msg)) return {field: 'nature'};
  if (/\blevel\b/i.test(msg)) return {field: 'level'};
  return {field: 'species'};
}

/** Traduce los avisos más comunes de Showdown. El resto se muestra tal cual. */
function spanish(message, set, format) {
  let m;
  if ((m = /^(.+?)'s (item|ability|move) (.+) is banned\.$/.exec(message))) {
    const what = {item: 'el objeto', ability: 'la habilidad', move: 'el movimiento'}[m[2]];
    return `${m[1]} no puede usar ${what} ${m[3]} en ${label(format)}.${allowedIn(message, set, format)}`;
  }
  if ((m = /^(.+) is banned\.$/.exec(message))) return `${m[1]} no está permitido en ${label(format)}.${allowedIn(message, set, format)}`;
  if ((m = /^(.+) does not exist in Gen \d+\.$/.exec(message))) return `${m[1]} no está disponible en ${label(format)}.`;
  if ((m = /^(.+) can't learn (.+?)\.$/.exec(message))) return `${m[1]} no puede aprender ${m[2]} en ${label(format)}.`;
  if ((m = /^You must bring at least (\d+) Pokémon \(your team has (\d+)\)\.$/.exec(message))) return `El equipo necesita ${m[1]} Pokémon y tiene ${m[2]}.`;
  return message;
}
function label(format) { return rules.formats[format].label || format; }
/** Indica en qué otro reglamento del mismo simulador se admite lo prohibido, para detectar equipos de otra temporada. */
function allowedIn(message, set, format) {
  if (!set) return '';
  const {sim} = rules.formats[format];
  const names = Object.keys(rules.formats).filter(id => id !== format && rules.formats[id].sim === sim && !rules.formats[id].pending
    && showdown.supports(id) && !(showdown.forFormat(id).TeamValidator.get(id).validateSet(clone(set), {}) || []).includes(message)).map(label);
  return names.length ? ` Sí se permite en ${names.join(' y ')}.` : '';
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function validate(team, format, Dex, mechanics) {
  const validator = showdown.forFormat(format).TeamValidator.get(format);
  const issues = [];
  const perSet = [];
  team.forEach((set, member) => {
    const own = ownChecks(set, member, Dex, mechanics);
    issues.push(...own);
    const problems = group(validator.validateSet(clone(set), {}) || []);
    perSet.push(...problems);
    if (own.length) return; // primero hay que corregir nombres y rangos
    for (const message of problems) issues.push({member, message, ...classify(message, set)});
  });
  // Lo que queda de validateTeam son reglas de equipo: tamaño, Species Clause, Item Clause…
  const remaining = [...perSet];
  for (const message of group(validator.validateTeam(clone(team)) || [])) {
    const at = remaining.indexOf(message);
    if (at >= 0) { remaining.splice(at, 1); continue; }
    issues.push(...teamIssue(message, team, Dex));
  }
  return issues;
}

function repeated(team, key) {
  const seen = new Map();
  team.forEach((set, i) => {
    const k = key(set);
    if (k) seen.set(k, [...(seen.get(k) || []), i]);
  });
  return [...seen.values()].filter(list => list.length > 1).flat();
}

function teamIssue(message, team, Dex) {
  if (/Species Clause/i.test(message)) {
    const members = repeated(team, set => Dex.species.get(set.species).baseSpecies);
    if (members.length) return members.map(member => ({member, field: 'species', message}));
  }
  if (/Item Clause/i.test(message)) {
    const members = repeated(team, set => Dex.items.get(set.item).id);
    if (members.length) return members.map(member => ({member, field: 'item', message}));
  }
  return [{member: null, field: 'team', message}];
}

function source({text, packed, team}, Teams) {
  // Teams.import/unpack solo leen el texto; los nombres se resuelven después con el Dex del reglamento.
  if (typeof text === 'string') {
    if (text.length > MAX_TEXT) throw new UserError('El texto del equipo es demasiado largo.');
    if (!text.trim()) throw new UserError('Pega el texto del equipo exportado de Showdown.');
    const sets = Teams.import(text);
    if (!sets || !sets.length) throw new UserError('No se reconoce el texto como equipo de Showdown.');
    return sets;
  }
  if (typeof packed === 'string') {
    if (packed.length > MAX_TEXT) throw new UserError('El equipo es demasiado largo.');
    const sets = Teams.unpack(packed);
    if (!sets) throw new UserError('Formato empaquetado no válido.');
    return sets;
  }
  if (Array.isArray(team)) return team;
  throw new UserError('Falta el equipo: envía text, packed o team.');
}

function mechanicsOf(rule) {
  return {tera: true, mega: false, statPoints: false, teamSize: 6, ...(rule.mechanics || {})};
}

function parse(input) {
  const format = input && input.format;
  if (typeof format !== 'string' || !Object.hasOwn(rules.formats, format)) {
    throw new UserError('Reglamento desconocido: ' + String(format));
  }
  const rule = rules.formats[format];
  if (rule.pending) throw new UserError(rule.pending);
  let sim;
  try { sim = showdown.forFormat(format); } catch (err) { throw new UserError(err.message); }
  if (!sim.Dex.formats.get(format).exists) throw new UserError('El simulador no incluye ' + format);
  const {Teams} = sim;
  const Dex = sim.Dex.forFormat(format);
  const mechanics = mechanicsOf(rule);
  const sets = source(input, Teams);
  if (sets.length > MAX_MEMBERS) throw new UserError('Demasiados Pokémon en el equipo.');
  const team = sets.map(set => normalize(set, Dex, mechanics));
  const issues = validate(team, format, Dex, mechanics)
    .map(x => ({...x, message: spanish(x.message, team[x.member], format)}));
  return {
    format, team, issues, valid: issues.length === 0, mechanics,
    practice: Boolean(rule.practice) && team.length === mechanics.teamSize,
    text: Teams.export(team).replace(/ +$/gm, '').trim(),
    packed: Teams.pack(team),
  };
}

/** Datos competitivos comparables entre importaciones (nombres en id). */
function competitive(team) {
  const id = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return team.map(set => ({
    species: id(set.species), item: id(set.item), ability: id(set.ability), nature: id(set.nature),
    teraType: id(set.teraType), level: set.level || 100, moves: (set.moves || []).map(id),
    evs: stats(set.evs, 0), ivs: stats(set.ivs, 31),
  }));
}

module.exports = {parse, competitive, normalize, mechanicsOf, UserError};

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { input += chunk; });
  process.stdin.on('end', () => {
    let out;
    try { out = parse(JSON.parse(input)); }
    catch (err) { out = {failure: err instanceof UserError || err instanceof SyntaxError ? err.message : 'Error del validador: ' + err.message}; }
    process.stdout.write(JSON.stringify(out));
  });
}
