'use strict';
// Copiloto en la práctica (13–15): opciones legales para la petición pendiente, descarte por rqid, reconexión,
// estado no fiable y explicación con la calculadora (14).
const test = require('node:test');
const assert = require('node:assert/strict');
const {freemem} = require('node:os');

const REGG = 'gen9vgc2024regg', REGMA = 'gen9championsvgc2026regma';
const pool = require('../../data/pool.json').teams;
const TEAMS = [pool[2][1], pool[9][1]];

/**
 * Copiloto de prueba con la interfaz de NeuralRival: sigue el rqid de las peticiones que recibe y propone las tres
 * primeras combinaciones legales de la práctica. `mode` cambia la respuesta para probar los casos de fallo.
 */
function fake(state = {}) {
  return class {
    constructor() { this.seen = 0; this.resets = 0; this.rqid = null; this.info = {runtime: 'prueba', model: {source: {run: 'falso', version: 1}}}; state.agent = this; }
    async start() { return this.info; }
    async reset() { this.resets++; this.seen = 0; this.rqid = null; }
    async feed(lines) {
      this.seen += lines.length;
      for (const l of lines) if (l.startsWith('|request|')) { const r = JSON.parse(l.slice(9)); this.rqid = r.wait ? null : r.rqid; }
      if (state.mode === 'throw') throw Error('el modelo no respondió a tiempo');
      if (state.mode === 'unreliable') return {type: 'unreliable', reason: 'faltan líneas'};
      const g = require('../../sim/practice.cjs').current();
      if (this.rqid === null || g.battle.ended) return {type: 'idle'};
      const req = g.battle.p1.activeRequest;
      let choices;
      if (req.teamPreview) choices = ['team 1234', 'team 3412', 'team 2143'];
      else {
        const opts = g.choices(g.battle.p1);
        // Como la máscara real: los dos puestos no pueden cambiar al mismo Pokémon ni gastar la Tera a la vez.
        const clash = (a, b) => a.startsWith('switch') && a === b || a.includes('terastallize') && b.includes('terastallize');
        const pairs = opts[0].flatMap(a => (opts[1] || [null]).filter(b => !b || !clash(a.cmd, b.cmd)).map(b => b ? a.cmd + ', ' + b.cmd : a.cmd));
        choices = pairs.slice(0, 3);
      }
      const rqid = state.mode === 'stale' ? this.rqid - 1 : this.rqid;
      return {type: 'suggestion', rqid, turn: g.battle.turn, kind: req.teamPreview ? 'preview' : 'move', win_prob: 0.5, latency_ms: 1,
        options: [...new Set(choices)].map((choice, i) => ({choice, text: choice, prob: [0.6, 0.3, 0.1][i]}))};
    }
    stats() { return {decisions: 0}; }
    close() { this.closed = true; }
  };
}

test('opciones legales para la petición pendiente; las de una petición anterior se descartan', async () => {
  const {playAsync} = require('../../sim/practice.cjs');
  const Copilot = fake();
  let s = await playAsync({teams: TEAMS, format: REGG, copilot: true}, undefined, Copilot);
  const seen = new Set();
  for (let n = 0; n < 40 && !s.ended; n++) {
    const c = s.copilot.current;
    assert.equal(c.type, 'suggestion');
    assert.equal(c.rqid, s.rqid, 'la sugerencia es de la petición pendiente');
    assert.ok(!seen.has(c.rqid), 'cada petición tiene su propia sugerencia');
    seen.add(c.rqid);
    assert.ok(c.options.length >= 1 && c.options.length <= 3);
    for (const o of c.options) {
      assert.ok(Array.isArray(o.selection), 'cada opción se puede marcar en la práctica: ' + o.choice);
      assert.ok(o.explain && !o.explain.error, 'cada opción tiene explicación: ' + o.explain?.error);
    }
    if (!s.preview) assert.ok(c.options[0].explain.slots.length === 2);
    s = await playAsync({selection: c.options[0].selection, step: s.step});
    assert.equal(s.error || '', '', 'el simulador acepta la opción sugerida');
  }
  assert.ok(s.ended, 'la partida termina siguiendo al copiloto');
  assert.equal(s.copilot.current, null, 'con la partida terminada no hay sugerencias');
  await playAsync({copilot: false});
});

test('reconectar crea una sesión nueva con el registro completo', async () => {
  const {playAsync, current} = require('../../sim/practice.cjs');
  const box = {};
  let s = await playAsync({teams: TEAMS, format: REGG, copilot: true}, undefined, fake(box));
  s = await playAsync({selection: s.copilot.current.options[0].selection, step: s.step});
  const before = box.agent.resets;
  s = await playAsync({peek: true});
  assert.equal(box.agent.resets, before + 1);
  assert.equal(box.agent.seen, current().p1log.length, 'recibe de nuevo todo lo que ha visto el jugador');
  assert.equal(s.copilot.current.rqid, s.rqid);
  await playAsync({copilot: false});
});

test('sin estado fiable o sin respuesta del modelo no se aconseja y se dice por qué', async () => {
  const {playAsync} = require('../../sim/practice.cjs');
  const box = {mode: 'unreliable'};
  let s = await playAsync({teams: TEAMS, format: REGG, copilot: true}, undefined, fake(box));
  assert.equal(s.copilot.current.type, 'unreliable');
  assert.match(s.copilot.current.reason, /faltan/);
  box.mode = 'throw';
  s = await playAsync({selection: [0, 1, 2, 3], step: s.step});
  assert.equal(s.copilot.current.type, 'error');
  const resets = box.agent.resets;
  box.mode = 'stale';
  s = await playAsync({peek: true});
  assert.ok(box.agent.resets > resets, 'tras un fallo se reconstruye la sesión');
  assert.equal(s.copilot.current.type, 'pending', 'una sugerencia de otra petición no se muestra');
  box.mode = undefined;
  s = await playAsync({copilot: false});
  assert.equal(s.copilot, null);
  assert.ok(box.agent.closed);
});

test('el copiloto solo se ofrece en reglamentos con modelo', async () => {
  const {playAsync} = require('../../sim/practice.cjs');
  const ma = require('../../data/pools/gen9championsvgc2026regma.json').teams;
  const s = await playAsync({teams: [ma[0][1], ma[1][1]], format: REGMA, copilot: true}, undefined, fake());
  assert.equal(s.copilot, null);
  // Activarlo después tampoco: la partida sigue, sin copiloto y con el motivo.
  const t = await playAsync({copilot: true}, undefined, fake());
  assert.equal(t.copilot, null);
  assert.match(t.error, /no tiene red neuronal/);
});

test('cada reglamento con red arranca su propio copiloto', {skip: require('node:fs').existsSync(require('node:path').join(__dirname, '../../sim/vendor/pokemon-showdown-71f3f31')) ? false : 'falta el simulador de Champions'}, async () => {
  const {playAsync} = require('../../sim/practice.cjs');
  const MC = 'gen9championsvgc2026regmc', mc = require('../../data/pools/' + MC + '.json').teams, agents = [];
  const Base = fake();
  class Copilot extends Base { async start(format) { this.format = format; agents.push(this); return this.info; } }
  for (const [format, teams] of [[MC, [mc[0][1], mc[1][1]]], [REGG, TEAMS], [REGG, TEAMS]]) {
    const s = await playAsync({teams, format, copilot: true}, undefined, Copilot);
    assert.equal(s.copilot.current.type, 'suggestion', format);
  }
  assert.deepEqual(agents.map(a => [a.format, Boolean(a.closed)]), [[MC, true], [REGG, false]], 'la revancha conserva el proceso');
  await playAsync({copilot: false});
  assert.ok(agents[1].closed);
});

test('explicación: daño por objetivo, riesgo de un cambio y supuestos separados', () => {
  const {Game} = require('../../sim/practice.cjs');
  const {explain} = require('../../sim/copilot.cjs');
  const g = new Game({teams: TEAMS, format: REGG, seed: [1, 2, 3, 4]});
  g.apply('p1', 'team 1234');
  g.rival([]);
  g.state();
  const attack = g.options.map(list => list.find(o => /^move \d 1$/.test(o.cmd)) || list[0]).map(o => o.cmd).join(', ');
  const why = explain(g, attack);
  assert.equal(why.slots.length, 2);
  const hit = why.slots.find(sl => sl.targets?.some(t => t.range));
  assert.ok(hit, 'al menos un ataque con rango de daño');
  const t = hit.targets.find(x => x.range);
  assert.ok(t.range[0] <= t.range[1] && t.range[1] <= 100);
  assert.ok(why.basis.hypotheses.length >= 1, 'los sets del rival son hipótesis');
  assert.ok(why.basis.sheets.length === 0, 'la práctica no tiene hojas abiertas');
  const sw = g.options[0].find(o => o.cmd.startsWith('switch'));
  const swap = [sw.cmd, g.options[1][0].cmd].join(', ');
  const risk = explain(g, swap).slots[0];
  assert.equal(risk.kind, 'switch');
  assert.ok(risk.threats.length >= 1 && risk.threats.every(x => x.range && ['hecho', 'hipótesis'].includes(x.basis)));
  // Lo que el rival revela pasa a ser un hecho.
  g.revealed[g.battle.p2.active[0].name] = {moves: ['Protect'], item: 'Sitrus Berry'};
  const facts = explain(g, attack).basis.facts.join(' ');
  assert.match(facts, /Sitrus Berry/);
});

const real = process.env.VGC_TEST_NEURAL === '1';
const skip = !real ? 'solo con VGC_TEST_NEURAL=1 (arranca Python con el modelo real)' : freemem() < 1.1 * 2 ** 30 ? 'menos de 1,1 GiB libres' : false;

test('copiloto real: el jugador sigue la primera opción de run2 v252 durante una partida', {skip, timeout: 240000}, async () => {
  const {playAsync} = require('../../sim/practice.cjs');
  let s = await playAsync({teams: TEAMS, format: REGG, copilot: true});
  const kinds = new Set();
  for (let n = 0; n < 40 && !s.ended; n++) {
    const c = s.copilot.current;
    kinds.add(c.type);
    assert.equal(c.type, 'suggestion', c.reason || c.error);
    assert.equal(c.rqid, s.rqid);
    assert.ok(c.options.length >= 1 && c.options.length <= 3);
    assert.ok(c.options.every(o => o.prob > 0 && o.prob <= 1 && Array.isArray(o.selection)), JSON.stringify(c.options.map(o => o.choice)));
    s = await playAsync({selection: c.options[0].selection, step: s.step});
    assert.equal(s.error || '', '');
  }
  assert.ok(s.ended);
  assert.ok(s.copilot.decisions > 3 && s.copilot.model_p95_ms < 200);
  await playAsync({copilot: false});
});
