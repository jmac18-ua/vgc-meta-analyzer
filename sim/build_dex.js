'use strict';
// Vuelca el Dex de Showdown a JSON para vocabularios y estimación de daño en Python.
//   node sim/build_dex.js            -> gen9 (vgc_ai/resources/dex.json, vocabulario del modelo de Reg. G)
//   node sim/build_dex.js <formato>  -> Dex del mod del reglamento (p. ej. Champions, con megas)
// En los reglamentos con megas, cada forma Mega guarda `item` (megapiedra) y `base` (especie de equipo).
const format = process.argv[2];
const {Dex} = require('./showdown.cjs').forFormat(format || null);      // simulador del reglamento (02c)
if (format && !Dex.formats.get(format).exists) throw Error('Reglamento desconocido para el simulador: ' + format);
const d = format ? Dex.forFormat(format) : Dex.mod('gen9');
const species = {}, moves = {}, items = [], abilities = [];
for (const s of d.species.all()) {
  if (s.isNonstandard) continue;
  species[s.id] = {types: s.types, base: Object.values(s.baseStats), abilities: Object.values(s.abilities)};
  if (format && s.isMega && s.requiredItem) Object.assign(species[s.id], {item: d.items.get(s.requiredItem).id, team: s.changesFrom || s.baseSpecies});
}
for (const m of d.moves.all()) if (!m.isNonstandard) moves[m.id] = {type: m.type, cat: m.category, bp: m.basePower, acc: m.accuracy === true ? 101 : m.accuracy, prio: m.priority, target: m.target, spread: ['allAdjacent', 'allAdjacentFoes'].includes(m.target), protect: !!m.flags.protect, contact: !!m.flags.contact};
for (const i of d.items.all()) if (!i.isNonstandard) items.push(i.id);
for (const a of d.abilities.all()) if (!a.isNonstandard) abilities.push(a.id);
const types = d.types.names();
const chart = {};
for (const atk of types) { chart[atk] = {}; for (const def of types) { const dm = d.types.get(def).damageTaken[atk]; chart[atk][def] = dm === 1 ? 2 : dm === 2 ? 0.5 : dm === 3 ? 0 : 1; } }
process.stdout.write(JSON.stringify({species, moves, items, abilities, types, chart}));
