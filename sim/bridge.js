'use strict';
// Puente headless: un proceso Node aloja N batallas de Showdown y habla JSON-lines por stdio.
// Usa la clase Battle directamente (síncrona): ~5x más rápido que BattleStream (sin streams async).
//   -> {"cmd":"new","id":"b1","p1":"<packed>","p2":"<packed>","seed":[1,2,3,4]}
//   -> {"cmd":"choose","id":"b1","side":"p1","choice":"move 1 1, move 2 -2"}
//   -> {"cmd":"close","id":"b1"}
//   <- {"id":"b1","ev":"chunk","side":"p1","lines":[...]}   (log visible por el jugador + |request|/|error|)
//   <- {"id":"b1","ev":"end","winner":"p1"|null}
//   -> {"cmd":"truth","id":"b1"}   (solo diagnóstico, 22: estado real del simulador para contrastar el tracker)
//   <- {"id":"b1","ev":"truth","turn":3,"weather":"","terrain":"","pseudo":[],"p1":{...},"p2":{...}}
process.on('uncaughtException', (e) => process.stdout.write(JSON.stringify({ev: 'error', msg: String(e && e.stack || e)}) + '\n'));
const readline = require('readline');
const rules = require('../vgc_ai/resources/formats.json');
const FORMAT = process.env.VGC_FORMAT || process.env.VGC_STATS_FORMAT || rules.default;
// Simulador del reglamento (02c): 0.11.11 para Reg. G y M-A, el commit fijado de master para M-C y M-D.
const {Battle, extractChannelMessages} = require('./showdown.cjs').forFormat(FORMAT);
const battles = new Map();
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');

function newBattle(m) {
  const id = m.id;
  const st = {buf: {p1: [], p2: []}, ended: false, winner: null, battle: null};
  const send = (type, data) => {
    if (Array.isArray(data)) data = data.join('\n');
    if (type === 'update') {
      const ch = extractChannelMessages(data, [1, 2]);
      st.buf.p1.push(...ch[1]); st.buf.p2.push(...ch[2]);
      for (const l of ch[1]) {
        if (l.startsWith('|win|')) { st.ended = true; st.winner = l.slice(5); }
        else if (l === '|tie') { st.ended = true; st.winner = null; }
      }
    } else if (type === 'sideupdate') {
      const i = data.indexOf('\n');
      st.buf[data.slice(0, i)].push(...data.slice(i + 1).split('\n'));
    }
  };
  const rule = rules.formats[FORMAT];
  if (!(rule?.ai || rule?.train) || (m.format && m.format !== FORMAT)) throw Error('Formato incompatible: ' + FORMAT);
  st.battle = new Battle({formatid: FORMAT, seed: m.seed || [1, 2, 3, 4], send});
  battles.set(id, st);
  st.battle.setPlayer('p1', {name: 'p1', team: m.p1});
  st.battle.setPlayer('p2', {name: 'p2', team: m.p2});
  st.battle.sendUpdates();
  flush(id);
}

function flush(id) {
  const st = battles.get(id);
  for (const side of ['p1', 'p2']) {
    const lines = st.buf[side].filter(Boolean);
    st.buf[side] = [];
    if (lines.length) out({id, ev: 'chunk', side, lines});
  }
  if (st.ended && !st.reported) { st.reported = true; out({id, ev: 'end', winner: st.winner}); }
}

const handlers = {
  new: newBattle,
  choose(m) {
    const st = battles.get(m.id);
    if (!st || st.ended) return;
    st.battle.choose(m.side, m.choice);
    st.battle.sendUpdates();
    flush(m.id);
  },
  close(m) { battles.delete(m.id); },
  truth(m) {
    const st = battles.get(m.id);
    if (!st) return out({id: m.id, ev: 'truth', missing: true});
    const b = st.battle;
    const mon = p => p && !p.fainted ? {name: p.name, species: p.species.name, hp: p.hp, maxhp: p.maxhp, status: p.status || '',
      boosts: {...p.boosts}, tera: p.terastallized || '', volatiles: Object.keys(p.volatiles),
      illusion: p.illusion ? {name: p.illusion.name, species: p.illusion.species.name} : null} : null;
    // Turnos que faltan de cada efecto con duración (36).
    const left = o => Object.fromEntries(Object.entries(o).filter(([, s]) => s.duration).map(([id, s]) => [id, s.duration]));
    const side = s => ({active: s.active.map(mon), conditions: Object.keys(s.sideConditions), left: left(s.sideConditions),
      effects: s.active.map(p => p && !p.fainted ? left(p.volatiles) : null)});
    out({id: m.id, ev: 'truth', turn: b.turn, weather: b.field.weather, terrain: b.field.terrain,
      pseudo: Object.keys(b.field.pseudoWeather), left: {weather: b.field.weatherState.duration || 0,
        terrain: b.field.terrainState.duration || 0, ...left(b.field.pseudoWeather)}, p1: side(b.p1), p2: side(b.p2)});
  },
  ping() { out({ev: 'pong'}); },
};

const rl = readline.createInterface({input: process.stdin});
rl.on('line', (line) => {
  if (!line.trim()) return;
  try { const m = JSON.parse(line); (handlers[m.cmd] || (() => out({ev: 'error', msg: 'cmd?'})))(m); }
  catch (e) { out({ev: 'error', msg: String(e && e.stack || e)}); }
});
rl.on('close', () => process.exit(0));
