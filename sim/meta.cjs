'use strict';
// Estadísticas reales del meta (Smogon, `data/smogon/<formato>-<corte>-<mes>.json`) para el constructor:
// uso, set más habitual de cada especie, compañeros y análisis de debilidades de un equipo con la calculadora.
// El mes y el corte son los de `stats` en vgc_ai/resources/formats.json (los mismos de la colección).
const fs = require('node:fs');
const path = require('node:path');
const showdown = require('./showdown.cjs');
const {calc} = require('./calc.cjs');
const rules = require('../vgc_ai/resources/formats.json');

const ROOT = path.resolve(__dirname, '..');
const id = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const SPEED_CONTROL = ['tailwind', 'trickroom', 'icywind', 'electroweb', 'thunderwave', 'scaryface', 'bleakwindstorm'];
const REDIRECT = ['followme', 'ragepowder'];
const cache = new Map();

/** Estadísticas del reglamento o null si no hay archivo. */
function load(format) {
  if (cache.has(format)) return cache.get(format);
  const rule = rules.formats[format];
  const st = rule?.stats;
  const file = st && path.join(ROOT, 'data/smogon', `${format}-${st.cutoff}-${st.month}.json`);
  let out = null;
  if (file && fs.existsSync(file)) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const {Dex} = showdown.forFormat(format);
    const dex = Dex.forFormat(format);
    const species = Object.entries(raw.data).map(([name, d]) => ({name: dex.species.get(name).name || name, d}))
      .filter(s => dex.species.get(s.name).exists).sort((a, b) => b.d.usage - a.d.usage);
    out = {format, month: st.month, cutoff: st.cutoff, battles: raw.info['number of battles'], species, dex,
      byName: new Map(species.map(s => [s.name, s.d])), file: path.relative(ROOT, file).replace(/\\/g, '/')};
  }
  cache.set(format, out);
  return out;
}

const top = (obj, n, skip = []) => Object.entries(obj || {}).filter(([k]) => k && !skip.includes(k)).sort((a, b) => b[1] - a[1]).slice(0, n);

/** Set más habitual de una especie según las estadísticas (objeto, habilidad, 4 movimientos y reparto). */
function standardSet(meta, name) {
  const d = meta.byName.get(name);
  if (!d) return null;
  const dex = meta.dex;
  const sp = dex.species.get(name);
  const item = top(d.Items, 1, ['nothing', ''])[0]?.[0];
  const ability = top(d.Abilities, 1)[0]?.[0];
  const moves = top(d.Moves, 4, ['', 'nothing']).map(([m]) => dex.moves.get(m).name).filter(Boolean);
  const [nature, spread] = (top(d.Spreads, 1)[0]?.[0] || 'Serious:').split(':');
  const evs = {};
  (spread || '').split('/').forEach((v, i) => { if (Number(v)) evs[STATS[i]] = Number(v); });
  // Las Mega se registran con su forma: el set lleva la especie base y la megapiedra.
  const base = sp.isMega ? dex.species.get(sp.changesFrom || sp.baseSpecies) : sp;
  return {name: '', species: sp.isMega ? base.name : sp.name, item: item ? dex.items.get(item).name : '',
    ability: dex.abilities.get(sp.isMega ? (top(meta.byName.get(base.name)?.Abilities, 1)[0]?.[0] || base.abilities[0]) : ability).name || '',
    moves, nature: nature || 'Serious', evs, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 50, gender: '', teraType: ''};
}

/** Variantes de un set con los objetos o ataques más usados de su especie. En los ataques sale el menos usado. */
function variants(meta, set, part) {
  const dex = meta.dex, d = meta.byName.get(dex.species.get(set.species).name);
  if (!d) return [];
  const share = (table, key) => (Object.entries(table).find(([k]) => id(k) === id(key))?.[1] || 0) / Math.max(1, Object.values(d.Abilities || {}).reduce((a, b) => a + b, 0));
  if (part === 'objeto') {
    return top(d.Items, 10, ['nothing', '']).filter(([k]) => id(k) !== id(set.item) && share(d.Items, k) >= 0.02).map(([k]) => ({...set, item: dex.items.get(k).name}));
  }
  const weakest = [...set.moves].sort((a, b) => share(d.Moves, a) - share(d.Moves, b))[0];
  return top(d.Moves, 10, ['nothing', '']).filter(([k]) => !set.moves.some(m => id(m) === id(k)) && share(d.Moves, k) >= 0.05)
    .map(([k]) => ({...set, moves: set.moves.map(m => m === weakest ? dex.moves.get(k).name : m)}));
}

function usage(meta, name) {
  const d = meta?.byName.get(name);
  return d ? d.usage : 0;
}

/** Peso de compañero (0..1): frecuencia con la que `b` acompaña a `a` en las estadísticas. */
function teammate(meta, a, b) {
  const d = meta?.byName.get(a);
  if (!d || !d.Teammates) return 0;
  const raw = d.Teammates[b];
  return raw ? Math.min(1, raw / Math.max(1, d['Raw count'])) : 0;
}

const pct = x => Math.round(x * 1000) / 10;

/** Efectividad de un tipo de ataque contra una especie. */
function eff(dex, type, species) {
  if (!dex.getImmunity(type, species.types)) return 0;
  return 2 ** dex.getEffectiveness(type, species.types);
}

function bestHit(format, attacker, defender) {
  let best = null;
  for (const move of attacker.moves) {
    let r;
    try { r = calc({format, attacker: {set: attacker}, defender: {set: defender}, move}); } catch { continue; }
    if (!r.rolls?.length) continue;
    if (!best || r.percent[1] > best.percent[1]) best = {move: r.move, percent: r.percent, ko: r.ko?.find(k => k.chance > 0)?.hits || null};
  }
  return best;
}

/**
 * Debilidades de un equipo: tabla de tipos, funciones que faltan y cruces con las especies más usadas.
 * Cada amenaza lleva el mejor daño del equipo sobre ella y el suyo sobre cada miembro (calculadora real).
 */
function analyze(format, team, {threats = 6} = {}) {
  const meta = load(format);
  const {Dex} = showdown.forFormat(format);
  const dex = Dex.forFormat(format);
  const mons = team.map(s => ({set: s, sp: dex.species.get(s.species)}));
  const types = [];
  for (const t of dex.types.names()) {
    if (t === 'Stellar') continue;
    const e = mons.map(m => eff(dex, t, m.sp));
    const weak = e.filter(x => x > 1).length, resist = e.filter(x => x < 1).length;
    if (weak >= 3 && resist <= 1) types.push({type: t, weak, resist, immune: e.filter(x => x === 0).length});
  }
  const moves = new Set(team.flatMap(s => s.moves.map(id)));
  const abilities = new Set(team.map(s => id(s.ability)));
  const roles = {
    speedControl: SPEED_CONTROL.filter(m => moves.has(m)),
    fakeOut: team.filter(s => s.moves.map(id).includes('fakeout')).map(s => s.species),
    redirection: team.filter(s => s.moves.map(id).some(m => REDIRECT.includes(m))).map(s => s.species),
    intimidate: abilities.has('intimidate'),
    protect: team.filter(s => s.moves.map(id).some(m => ['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark'].includes(m))).length,
    megas: team.filter(s => dex.items.get(s.item).megaStone).map(s => s.species),
  };
  const notes = [];
  if (types.length) notes.push('Debilidad compartida: ' + types.map(t => `${t.type} (${t.weak} débiles, ${t.resist} resisten)`).join(', ') + '.');
  if (!roles.speedControl.length) notes.push('Sin control de velocidad (Viento Afín, Espacio Raro, Viento Hielo…).');
  if (!roles.fakeOut.length && !roles.redirection.length) notes.push('Sin Sorpresa ni redirección para proteger a un compañero.');
  if (roles.protect < 4) notes.push(`Solo ${roles.protect} miembros con Protección.`);
  if (roles.megas.length > 2) notes.push(`${roles.megas.length} megapiedras: solo una puede megaevolucionar por combate.`);
  const found = [];
  if (meta && threats > 0) {
    const names = new Set(mons.map(m => m.sp.name));
    for (const {name} of meta.species) {
      if (found.length >= threats) break;
      const sp = dex.species.get(name);
      if (names.has(name) || names.has(sp.baseSpecies)) continue;
      const set = standardSet(meta, name);
      if (!set) continue;
      const ours = mons.map(m => ({species: m.sp.name, hit: bestHit(format, m.set, set)})).filter(x => x.hit)
        .sort((a, b) => b.hit.percent[1] - a.hit.percent[1]);
      const theirs = mons.map(m => ({species: m.sp.name, hit: bestHit(format, set, m.set)})).filter(x => x.hit);
      const ohko = theirs.filter(x => x.hit.percent[0] >= 100).map(x => x.species);
      const twohko = theirs.filter(x => x.hit.percent[0] >= 50).map(x => x.species);
      const best = ours[0];
      const danger = twohko.length >= 3 || (best && best.hit.percent[1] < 50);
      found.push({species: name, usage: pct(usage(meta, name)), set: {item: set.item, ability: set.ability, moves: set.moves},
        best: best ? {by: best.species, move: best.hit.move, percent: best.hit.percent} : null,
        ohko, twohko, danger});
    }
    for (const t of found.filter(t => t.danger)) {
      notes.push(`${t.species} (${t.usage} % de uso): ` + (t.best ? `el mejor golpe es ${t.best.move} de ${t.best.by} (${t.best.percent[0]}–${t.best.percent[1]} %)` : 'no le hacemos daño')
        + (t.twohko.length ? `; deja a dos golpes o menos a ${t.twohko.join(', ')}` : '') + '.');
    }
  }
  return {types, roles, threats: found, notes, source: meta ? {file: meta.file, month: meta.month, cutoff: meta.cutoff, battles: meta.battles} : null};
}

module.exports = {load, standardSet, variants, usage, teammate, analyze};
