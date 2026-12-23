'use strict';
// Estadísticas reales del meta en el constructor (sim/meta.cjs): sets habituales, uso, compañeros y debilidades.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const MC = 'gen9championsvgc2026regmc';
const rules = require(path.join(root, 'vgc_ai/resources/formats.json'));
const st = rules.formats[MC].stats;
const file = path.join(root, 'data/smogon', `${MC}-${st.cutoff}-${st.month}.json`);
const sim = path.join(root, rules.simulators.installs[rules.formats[MC].sim].path, 'dist/sim/index.js');
const skip = !fs.existsSync(file) ? `faltan las estadísticas de M-C (${path.relative(root, file)})` : !fs.existsSync(sim) ? 'falta el simulador de M-C' : false;

test('estadísticas de M-C: uso ordenado y sets habituales legales', {skip}, () => {
  const meta = require('../../sim/meta.cjs');
  const {TeamValidator} = require('../../sim/showdown.cjs').forFormat(MC);
  const m = meta.load(MC);
  assert.equal(m.month, st.month);
  assert.ok(m.species.length > 50 && m.battles > 0);
  assert.ok(m.species[0].d.usage >= m.species[1].d.usage);
  const v = TeamValidator.get(MC);
  const sets = m.species.slice(0, 60).map(s => meta.standardSet(m, s.name));
  const legal = sets.filter(s => !v.validateSet({...s, evs: {...s.evs}, ivs: {...s.ivs}, moves: [...s.moves]}, {}));
  assert.ok(legal.length >= 58, `${legal.length}/60 legales`);
  const mega = sets.find(s => /ite( [XYZ])?$/.test(s.item));
  assert.ok(mega && !/-Mega/.test(mega.species), 'las Mega se proponen con la especie base y su megapiedra');
  assert.ok(meta.teammate(m, m.species[0].name, m.species[1].name) >= 0);
});

test('análisis de debilidades: tipos, funciones y cruces calculados con los más usados', {skip}, () => {
  const meta = require('../../sim/meta.cjs');
  const {Teams} = require('../../sim/showdown.cjs').forFormat(MC);
  const pool = JSON.parse(fs.readFileSync(path.join(root, rules.formats[MC].pool), 'utf8')).teams;
  const a = meta.analyze(MC, Teams.unpack(pool[0][1]), {threats: 3});
  assert.equal(a.threats.length, 3);
  for (const t of a.threats) {
    assert.ok(t.usage > 0 && t.set.moves.length);
    assert.ok(!t.best || (t.best.percent[0] <= t.best.percent[1] && t.best.move));
  }
  assert.ok(Array.isArray(a.notes) && a.source.battles > 0);
  assert.ok(typeof a.roles.protect === 'number' && Array.isArray(a.roles.megas));
});

test('el constructor explica con el meta real y analiza cada alternativa', {skip}, () => {
  const {build} = require('../../sim/builder.cjs');
  const r = build({format: MC, state: {}, message: 'equipo de viento afin'});
  assert.ok(r.alternatives.length >= 1);
  for (const alt of r.alternatives) {
    assert.ok(alt.explanations.meta.some(x => /% de uso/.test(x)));
    assert.ok(alt.explanations.meta.some(x => /Fuente: Smogon/.test(x)));
    assert.ok(alt.explanations.weaknesses.length >= 1);
    assert.ok(Array.isArray(alt.outside) && alt.analysis.threats.length <= 5);
  }
  const again = build({format: MC, state: {packed: r.alternatives[0].packed}, message: 'contra lluvia'});
  assert.ok(again.analysis && Array.isArray(again.analysis.notes), 'con equipo completo se analiza el actual');
});
