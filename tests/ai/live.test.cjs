'use strict';
// Copiloto en directo (13, 15): reglas de asistencia, rqid, reconexión, temporizador, rechazos, BO3 y ambos lados.
// Las pruebas con servidor privado de Showdown (unos 150 MB) son opcionales: VGC_TEST_SHOWDOWN=1.
const test = require('node:test');
const assert = require('node:assert/strict');
const {freemem} = require('node:os');
const {LiveCopilot, formatOf, clean} = require('../../sim/live.cjs');

const REGG = 'gen9vgc2024regg', REGMA = 'gen9championsvgc2026regma';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Agente falso con la interfaz de NeuralRival: sigue el rqid y propone `default`. */
function fake(box = {}) {
  return class {
    constructor() { this.resets = 0; this.seen = 0; this.rqid = null; this.info = {runtime: 'prueba'}; box.agent = this; }
    async start(format, side) { this.side = side; return this.info; }
    async reset(side) { this.resets++; this.seen = 0; this.side = side; }
    async feed(lines) {
      this.seen += lines.length;
      let turn = 0;
      for (const l of lines) {
        if (l.startsWith('|request|')) { const r = JSON.parse(l.slice(9)); this.rqid = r.wait ? null : r.rqid; }
        if (l.startsWith('|turn|')) turn = Number(l.split('|')[2]);
      }
      if (lines.some(l => l.startsWith('|win|'))) return {type: 'end'};          // como la sesión real
      if (box.mode === 'unreliable') return {type: 'unreliable', reason: 'faltan líneas', turn};
      return {type: 'suggestion', rqid: this.rqid, turn, kind: 'move', win_prob: 0.5, latency_ms: 1,
        options: [{choice: 'default', text: 'lo primero legal', prob: 0.7}, {choice: 'default', text: 'otra', prob: 0.2}]};
    }
    stats() { return {}; }
    close() { this.closed = true; }
  };
}

const req = (side, rqid, extra = {}) => '|request|' + JSON.stringify({active: [{moves: []}], side: {id: side, pokemon: []}, rqid, ...extra});
const start = (room, side = 'p1') => `>${room}\n|init|battle\n|title|a vs. b\n|j|☆a\n|player|p1|alguien|101|1500\n|gametype|doubles\n|poke|p2|Incineroar, L50|\n|teampreview|4\n${req(side, 1, {teamPreview: true, active: undefined})}`;

test('sala: reglamento por id (también BO3), sin chat ni nombres', () => {
  assert.equal(formatOf('battle-gen9vgc2024regg-12'), REGG);
  assert.equal(formatOf('battle-gen9championsvgc2026regmabo3-13'), REGMA);
  assert.equal(formatOf('game-bestof3-x-1'), null);
  assert.equal(clean('|c|☆a|hola'), null);
  assert.equal(clean('|j|☆a'), null);
  assert.equal(clean('|player|p1|alguien|101|1500'), '|player|p1|');
  assert.equal(clean('|move|p1a: Incineroar|Fake Out|p2a: X'), '|move|p1a: Incineroar|Fake Out|p2a: X');
});

test('reglas de asistencia: puntuada bloqueada, el resto solo con confirmación, solo reglamentos con modelo', async () => {
  const live = new LiveCopilot({Agent: fake(), settleMs: 5});
  live.ingest(start('battle-gen9vgc2024regg-1'));
  live.ingest(start('battle-gen9vgc2024regg-2') + '\n|rated|');
  live.ingest(start('battle-gen9championsvgc2026regma-3'));
  const by = id => live.view().find(r => r.room === id);
  assert.match(by('battle-gen9vgc2024regg-1').blocked, /Confirma/);
  assert.match(by('battle-gen9vgc2024regg-2').blocked, /puntuada/);
  assert.match(by('battle-gen9championsvgc2026regma-3').blocked, /Reg\. G/);
  assert.equal(live.allow('battle-gen9vgc2024regg-2', true), false, 'una partida puntuada no se puede habilitar');
  assert.equal(by('battle-gen9vgc2024regg-1').current, null, 'sin confirmación no hay sugerencias');
  assert.ok(live.allow('battle-gen9vgc2024regg-1', true));
  await sleep(20); await live.queue;
  const room = by('battle-gen9vgc2024regg-1');
  assert.equal(room.blocked, '');
  assert.equal(room.current.type, 'suggestion');
  assert.equal(room.current.rqid, 1);
  live.close();
});

test('cambio de rqid, temporizador, rechazo, desconexión y reconexión', async () => {
  let now = 1000;
  const box = {};
  const live = new LiveCopilot({Agent: fake(box), settleMs: 5, staleMs: 30000, now: () => now});
  const id = 'battle-gen9vgc2024regg-7';
  live.ingest(start(id));
  live.allow(id, true);
  await sleep(20); await live.queue;
  // Llega la petición siguiente: la sugerencia anterior deja de mostrarse hasta que se calcula la nueva.
  live.ingest(`>${id}\n${req('p1', 2)}`);
  assert.equal(live.view()[0].current.type, 'pending');
  live.ingest(`>${id}\n|start\n|switch|p1a: A|A, L50|100/100\n|turn|1\n|inactive|Time left: 140 sec this turn`);
  await sleep(20); await live.queue;
  let v = live.view()[0];
  assert.equal(v.current.type, 'suggestion');
  assert.equal(v.current.rqid, 2);
  assert.match(v.timer, /140 sec/);
  live.ingest(`>${id}\n|error|[Invalid choice] Can't move: Incineroar's Fake Out only works on your first turn.`);
  v = live.view()[0];
  assert.equal(v.rejected, 1);
  assert.equal(v.current.rqid, 2, 'tras un rechazo sigue la sugerencia de la petición pendiente');
  // Sin noticias del navegador: se deja de aconsejar.
  now += 31000;
  assert.equal(live.view()[0].current.type, 'stale');
  // Reconexión: Showdown reenvía el registro completo y se rehace la sesión del modelo.
  const resets = box.agent.resets;
  live.ingest(start(id).replace('"rqid":1', '"rqid":3'));
  assert.ok(live.view()[0].allowed, 'la confirmación se conserva al reconectar');
  await sleep(20); await live.queue;
  v = live.view()[0];
  assert.equal(box.agent.resets, resets + 1);
  assert.equal(v.current.rqid, 3);
  live.close();
});

test('estado no fiable: no se aconseja y se dice por qué; revisión posterior al terminar', async () => {
  const box = {mode: 'unreliable'};
  const live = new LiveCopilot({Agent: fake(box), settleMs: 5});
  const id = 'battle-gen9vgc2024regg-9';
  live.ingest(start(id) + '\n|rated|');
  await sleep(20);
  assert.match(live.view()[0].blocked, /puntuada/);
  live.ingest(`>${id}\n|start\n|switch|p1a: A|A, L50|100/100\n|turn|1\n${req('p1', 2)}\n|move|p1a: A|Protect|p1a: A\n|turn|2\n|win|alguien`);
  const room = live.view()[0];
  assert.ok(room.ended && room.reviewable, 'una partida puntuada se puede revisar al terminar');
  box.mode = undefined;
  const review = await live.reviewRoom(id);
  assert.ok(review.steps.length >= 2);
  assert.ok(review.steps.some(s => s.played.includes('A: Protect')));
  assert.match(review.note, /no la de ganar/);
  const ok = new LiveCopilot({Agent: fake({mode: 'unreliable'}), settleMs: 5});
  ok.ingest(start('battle-gen9vgc2024regg-10'));
  ok.allow('battle-gen9vgc2024regg-10', true);
  await sleep(20); await ok.queue;
  assert.equal(ok.view()[0].current.type, 'unreliable');
  live.close(); ok.close();
});

test('revisión: una decisión por petición, llegue la petición antes o después del registro del turno', async () => {
  const body = [
    '|start', '|switch|p1a: A|A, L50|100/100', '|switch|p2a: B|B, L50|100/100', '|turn|1',
    '|move|p1a: A|Protect|p1a: A', '|move|p2a: B|Tackle|p1a: A', '|upkeep', '|turn|2',
    '|move|p2a: B|Tackle|p1a: A', '|faint|p1a: A', '|upkeep',
    '|switch|p1a: C|C, L50|100/100', '|turn|3', '|move|p1a: C|Tackle|p2a: B', '|win|alguien',
  ];
  // Peticiones (rqid → tras qué línea del registro llegan si van después).
  const reqs = {'|turn|1': req('p1', 2), '|turn|2': req('p1', 3), '|faint|p1a: A': req('p1', 4, {active: undefined, forceSwitch: [true]}), '|turn|3': req('p1', 5)};
  const anchors = {'|turn|1': '|start', '|turn|2': '|move|p1a: A|Protect|p1a: A', '|faint|p1a: A': '|upkeep', '|turn|3': '|switch|p1a: C|C, L50|100/100'};
  for (const order of ['después', 'antes']) {
    const lines = [];
    for (const l of body) {
      const r = Object.entries(anchors).find(([, at]) => at === l)?.[0];
      if (order === 'antes' && r && !(r === '|faint|p1a: A')) lines.push(reqs[r]);
      lines.push(l);
      if (order === 'después' && reqs[l]) lines.push(reqs[l]);
      if (order === 'antes' && l === '|upkeep' && lines.filter(x => x === '|upkeep').length === 2) lines.push(reqs['|faint|p1a: A']);
    }
    const box = {};
    const live = new LiveCopilot({Agent: fake(box), settleMs: 5});
    const id = 'battle-gen9vgc2024regg-' + (order === 'antes' ? 31 : 30);
    live.ingest(start(id) + '\n' + lines.join('\n'));
    const review = await live.reviewRoom(id);
    assert.deepEqual(review.steps.map(x => x.turn), [0, 1, 2, 0, 3], order + ': vista previa, turnos 1 y 2, cambio forzoso y turno 3');
    assert.deepEqual(review.steps.map(x => x.played), [['entra A'], ['A: Protect'], [], ['entra C'], ['C: Tackle']], order);
    live.close();
  }
});

// ---- Servidor privado de Showdown -------------------------------------------------------------------------------
const server = process.env.VGC_TEST_SHOWDOWN === '1';
const skipServer = !server ? 'solo con VGC_TEST_SHOWDOWN=1 (arranca un servidor privado de Showdown)' : freemem() < 700 * 2 ** 20 ? 'menos de 700 MiB libres' : false;

async function pair(port, names, teams, format) {
  const {Client} = require('./helpers/ps-client.cjs');
  const a = await new Client(port, names[0]).connect(), b = await new Client(port, names[1]).connect();
  a.send('', '/utm ' + teams[0]); b.send('', '/utm ' + teams[1]);
  a.send('', `/challenge ${names[1]}, ${format}`);
  await b.wait(t => t.includes('/challenge'), 8000);
  b.send('', '/accept ' + names[0]);
  return [a, b];
}

/** Juega una partida: cada jugador, en cada petición, espera la sugerencia de su copiloto y elige `pick(sugerencia)`. */
async function playGame(players, lives, room, hooks = {}) {
  const {lastRequest} = require('./helpers/ps-client.cjs');
  const done = {};
  for (let step = 0; step < 120; step++) {
    if (players.every(p => p.frames.some(f => f.startsWith('>' + room) && /\n\|(win|tie)\|/.test(f)))) return done;
    let acted = false;
    for (const [i, p] of players.entries()) {
      const r = lastRequest(p, room);
      if (!r || r.wait || done[i + ':' + r.rqid]) continue;
      // Se espera a que llegue el registro del turno y el copiloto conteste (o diga por qué no).
      let v;
      for (let k = 0; k < 60; k++) {
        await sleep(k ? 50 : lives[i].settleMs + 30); await lives[i].queue;
        v = lives[i].view().find(x => x.room === room);
        if (v?.current?.type !== 'pending') break;
      }
      if (hooks.before) await hooks.before(i, p, v, r);
      const choice = hooks.pick ? hooks.pick(i, v, r) : 'default';
      players[i].send(room, `/choose ${choice}|${r.rqid}`);       // el gancho puede haber reconectado al jugador
      done[i + ':' + r.rqid] = v;
      acted = true;
    }
    await sleep(acted ? 150 : 100);
  }
  throw Error('la partida no terminó');
}

test('servidor privado: ambos lados, temporizador, rechazo, desconexión y reconexión', {skip: skipServer, timeout: 120000}, async () => {
  const {startServer, Client} = require('./helpers/ps-client.cjs');
  const pool = require('../../data/pool.json').teams;
  const port = 8130;
  const srv = await startServer(port);
  const lives = [new LiveCopilot({Agent: fake(), settleMs: 60}), new LiveCopilot({Agent: fake(), settleMs: 60})];
  try {
    let [a, b] = await pair(port, ['copia', 'copib'], [pool[2][1], pool[9][1]], REGG);
    const players = [a, b];
    const hook = (p, i) => p.listeners.add(t => lives[i].ingest(t, {host: '127.0.0.1'}));
    hook(a, 0); hook(b, 1);
    const init = await a.wait(t => t.startsWith('>battle-') && t.includes('|init|battle'));
    const room = init.split('\n')[0].slice(1);
    for (const f of a.frames.filter(t => t.startsWith('>' + room))) lives[0].ingest(f);      // lo llegado antes de enganchar
    for (const f of b.frames.filter(t => t.startsWith('>' + room))) lives[1].ingest(f);
    await sleep(300);
    assert.match(lives[0].view()[0].blocked, /Confirma/, 'sin confirmación no se aconseja');
    lives.forEach(l => l.allow(room, true));
    a.send(room, '/timer on');
    let rejected = false, reconnected = false;
    const seen = await playGame(players, lives, room, {
      async before(i, p, v, r) {
        assert.equal(v.current?.type, 'suggestion', `jugador ${i + 1}: ${JSON.stringify(v.current)}`);
        assert.equal(v.current.rqid, r.rqid, 'la sugerencia es de la petición pendiente');
        assert.equal(v.side, i === 0 ? 'p1' : 'p2');
        if (i === 0 && !rejected && r.active) {
          rejected = true;
          const n = p.frames.length;
          p.send(room, `/choose move 9|${r.rqid}`);
          await p.wait(t => t.includes('|error|[Invalid choice]'), 5000, n);
          await sleep(50);
          assert.ok(lives[0].view()[0].rejected >= 1);
        }
        if (i === 0 && rejected && !reconnected && r.active && v.current.turn >= 2) {
          reconnected = true;
          p.close();
          const again = await new Client(port, 'copia').connect();
          players[0] = again;
          hook(again, 0);
          const n = again.frames.length;
          again.send('', '/join ' + room);
          await again.wait(t => t.startsWith('>' + room) && t.includes('|init|battle'), 8000, n);
          await sleep(lives[0].settleMs + 80); await lives[0].queue;
          const after = lives[0].view().find(x => x.room === room);
          assert.equal(after.current?.type, 'suggestion', 'tras reconectar vuelve a aconsejar');
          assert.equal(after.current.rqid, r.rqid);
        }
      },
    });
    assert.ok(rejected && reconnected, 'se probaron el rechazo y la reconexión');
    assert.ok(Object.keys(seen).some(k => k.startsWith('1:')), 'también se aconsejó al jugador 2');
    assert.ok(lives[0].view()[0].ended && lives[0].view()[0].reviewable);
    assert.ok(players[0].frames.some(f => f.startsWith('>' + room) && f.includes('|inactive|')), 'el temporizador estuvo activo');
    players.forEach(p => p.close());
  } finally { lives.forEach(l => l.close()); srv.kill(); }
});

test('servidor privado: BO3, una sala y una sesión nueva por partida', {skip: skipServer, timeout: 120000}, async () => {
  const {startServer} = require('./helpers/ps-client.cjs');
  const pool = require('../../data/pools/gen9championsvgc2026regma.json').teams;
  const port = 8131;
  const srv = await startServer(port);
  const box = {};
  // M-A no tiene modelo: el agente falso permite probar la mecánica del BO3.
  const lives = [new LiveCopilot({Agent: fake(box), settleMs: 60, models: [REGMA]}), new LiveCopilot({Agent: fake(), settleMs: 60, models: [REGMA]})];
  try {
    const [a, b] = await pair(port, ['bo3a', 'bo3b'], [pool[0][1], pool[1][1]], REGMA + 'bo3');
    a.listeners.add(t => lives[0].ingest(t)); b.listeners.add(t => lives[1].ingest(t));
    const rooms = [];
    for (let g = 0; g < 2; g++) {
      const init = await a.wait(t => t.startsWith('>battle-') && t.includes('|init|battle') && !rooms.includes(t.split('\n')[0].slice(1)), 15000);
      const room = init.split('\n')[0].slice(1);
      rooms.push(room);
      for (const f of a.frames.filter(t => t.startsWith('>' + room) && t !== init)) lives[0].ingest(f);
      lives[0].ingest(init);
      for (const f of b.frames.filter(t => t.startsWith('>' + room))) lives[1].ingest(f);
      lives.forEach(l => l.allow(room, true));
      a.send(room, '/forfeit');
      await a.wait(t => t.startsWith('>' + room) && /\|win\|/.test(t), 10000);
      const game = a.frames.map(t => t.split('\n')[0]).find(h => h.startsWith('>game-bestof3-')).slice(1);
      if (g === 0) { a.send(game, '/confirmready'); b.send(game, '/confirmready'); }
    }
    assert.equal(new Set(rooms).size, 2, 'cada partida del BO3 es una sala distinta');
    assert.ok(rooms.every(r => formatOf(r) === REGMA));
    assert.equal(lives[0].view().length, 2);
    assert.ok(lives[0].view().every(r => r.ended));
    a.close(); b.close();
  } finally { lives.forEach(l => l.close()); srv.kill(); }
});

const real = process.env.VGC_TEST_NEURAL === '1' && server;
test('servidor privado con el modelo real: los dos jugadores siguen la primera opción de run2 v252', {skip: !real ? 'con VGC_TEST_SHOWDOWN=1 y VGC_TEST_NEURAL=1' : freemem() < 1.1 * 2 ** 30 ? 'menos de 1,1 GiB libres' : false, timeout: 240000}, async () => {
  const {startServer} = require('./helpers/ps-client.cjs');
  const pool = require('../../data/pool.json').teams;
  const port = 8132;
  const srv = await startServer(port);
  const lives = [new LiveCopilot({settleMs: 150}), new LiveCopilot({settleMs: 150})];
  try {
    const [a, b] = await pair(port, ['reala', 'realb'], [pool[4][1], pool[11][1]], REGG);
    const init = await a.wait(t => t.startsWith('>battle-') && t.includes('|init|battle'));
    const room = init.split('\n')[0].slice(1);
    await b.wait(t => t.startsWith('>' + room) && t.includes('|init|battle'));
    // Lo recibido hasta ahora una vez, y lo siguiente según llega.
    [a, b].forEach((p, i) => { for (const f of p.frames.filter(t => t.startsWith('>' + room))) lives[i].ingest(f); p.listeners.add(t => lives[i].ingest(t)); });
    lives.forEach(l => assert.ok(l.allow(room, true)));
    const seen = await playGame([a, b], lives, room, {
      async before(i, p, v, r) {
        for (let k = 0; k < 40 && v.current?.type === 'pending'; k++) { await sleep(250); await lives[i].queue; v = lives[i].view().find(x => x.room === room); }
        assert.equal(v.current?.type, 'suggestion', JSON.stringify(v));
        assert.equal(v.current.rqid, r.rqid);
        assert.ok(v.current.options.length >= 1 && v.current.options.length <= 3);
        p.choice = v.current.options[0].choice;
      },
      pick: (i, v) => [a, b][i].choice,
    });
    const errors = [a, b].flatMap(p => p.frames.filter(f => f.startsWith('>' + room) && f.includes('|error|')));
    assert.deepEqual(errors, [], 'Showdown acepta todas las opciones sugeridas');
    assert.ok(Object.keys(seen).length > 6);
    // Revisión posterior con el mismo modelo: un paso por decisión, con lo que hizo el jugador.
    await sleep(300);
    const review = await lives[0].reviewRoom(room);
    assert.equal(review.side, 'p1');
    const advised = review.steps.filter(x => x.options);
    assert.ok(advised.length > 3, JSON.stringify(review.steps.slice(0, 3)));
    assert.ok(advised.every(x => x.options.length <= 3 && x.options.every(o => o.prob > 0 && o.prob <= 1)));
    assert.ok(review.steps.some(x => x.played.length), 'recoge las acciones del jugador');
    assert.match(review.note, /no la de ganar/);
    a.close(); b.close();
  } finally { lives.forEach(l => l.close()); srv.kill(); }
});

// ---- Conector del navegador y API ---------------------------------------------------------------------------------
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');

function loadTs(file) {
  const ts = require(path.join(root, 'node_modules/typescript'));
  const previous = require.extensions['.ts'];
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}, fileName: filename,
  }).outputText, filename);
  try { delete require.cache[file]; return require(file); } finally { require.extensions['.ts'] = previous; }
}

test('conector: solo salas propias, sin chat, con el registro previo y tras reconectar', async () => {
  const {connectorCore, connectorScript} = loadTs(path.join(root, 'src/ai/connector.ts'));
  const sent = [];
  const ctx = vm.createContext({setTimeout, JSON, String});
  const c = vm.runInContext(`(${connectorCore.trim()})`, ctx)(body => sent.push(body), 'play.pokemonshowdown.com');
  // Sala de espectador: nunca llega una petición privada, no se envía nada.
  c.frame('>battle-gen9vgc2024regg-50\n|init|battle\n|j|☆x\n|poke|p1|A, L50|');
  c.frame('>battle-gen9vgc2024regg-50\n|move|p1a: A|Protect|');
  // Sala propia: el registro previo se envía al llegar la petición; el chat no.
  c.frame('>battle-gen9vgc2024regg-51\n|init|battle\n|title|yo vs. otro\n|c|☆otro|hola\n|poke|p1|A, L50|');
  c.frame('a' + JSON.stringify(['>battle-gen9vgc2024regg-51\n|request|{"rqid":3,"side":{"id":"p1"}}', '|updateuser| yo|1|1|{}']));   // SockJS
  c.frame('>battle-gen9vgc2024regg-51\n|c|☆otro|suerte\n|turn|1');
  await sleep(150);
  const all = sent.flatMap(b => b.messages);
  assert.ok(sent.every(b => b.host === 'play.pokemonshowdown.com'));
  assert.ok(all.every(m => m.startsWith('>battle-gen9vgc2024regg-51')), 'nada de la sala de espectador');
  assert.ok(!all.join('\n').includes('|c|') && !all.join('\n').includes('|title|'), 'sin chat ni nombres');
  assert.deepEqual(all.map(m => m.split('\n')[1]), ['|init|battle', '|request|{"rqid":3,"side":{"id":"p1"}}', '|turn|1']);
  // Reconexión: el registro completo vuelve a enviarse con la petición.
  sent.length = 0;
  c.frame('>battle-gen9vgc2024regg-51\n|init|battle\n|poke|p1|A, L50|');
  c.frame('>battle-gen9vgc2024regg-51\n|request|{"rqid":4,"side":{"id":"p1"}}');
  await sleep(150);
  assert.deepEqual(sent.flatMap(b => b.messages).map(m => m.split('\n')[1]), ['|init|battle', '|request|{"rqid":4,"side":{"id":"p1"}}']);
  const script = connectorScript('http://127.0.0.1:3000', 'x'.repeat(40));
  assert.match(script, /@connect +127\.0\.0\.1/);
  assert.match(script, /X-VGC-Token/);
  const code = script.split('\n').filter(l => !l.startsWith('//')).join('\n');
  assert.doesNotMatch(code, /document\.cookie|localStorage|sessionStorage|password|\/choose|\/trn|ws\.send/i, 'no lee credenciales ni juega');
});

test('API en directo: token, solo este equipo y salas bloqueadas hasta confirmar', {skip: fs.existsSync(path.join(root, 'node_modules/express')) ? false : 'falta express'}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-live-'));
  process.env.VGC_COPILOT_TOKEN = path.join(dir, 'token');
  process.chdir(root);
  const express = require(path.join(root, 'node_modules/express'));
  const {assistant} = loadTs(path.join(root, 'src/assistant.ts'));
  const app = express();
  assistant(app);
  const listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  const base = `http://127.0.0.1:${listener.address().port}/api/copilot`;
  t.after(() => { listener.close(); fs.rmSync(dir, {recursive: true, force: true}); delete process.env.VGC_COPILOT_TOKEN; });
  const script = await (await fetch(base + '/connector.user.js')).text();
  const token = /TOKEN = "([^"]+)"/.exec(script)[1];
  assert.equal(token, fs.readFileSync(process.env.VGC_COPILOT_TOKEN, 'utf8'));
  const post = (headers, body) => fetch(base + '/live', {method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body)});
  const room = 'battle-gen9vgc2024regg-77';
  assert.equal((await post({}, {messages: [start(room)]})).status, 403, 'sin token no se acepta nada');
  assert.equal((await post({'X-VGC-Token': token}, {messages: 'x'})).status, 400);
  assert.equal((await post({'X-VGC-Token': token}, {host: 'play.pokemonshowdown.com', messages: [start(room)]})).status, 200);
  const view = await (await fetch(base + '/live')).json();
  assert.equal(view.connected, true);
  assert.equal(view.rooms[0].room, room);
  assert.match(view.rooms[0].blocked, /Confirma/);
  assert.equal(view.rooms[0].current, null);
  assert.equal((await fetch(base + '/live/allow', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({room: 1})})).status, 400);
});
