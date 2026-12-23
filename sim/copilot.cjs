'use strict';
// Copiloto (13–15). Hasta tres opciones legales del modelo verificado (11c) para la petición privada del jugador, con
// una explicación calculada solo con lo que el jugador ve (14). El copiloto no juega: el jugador elige y envía.
//
// Reglas de fiabilidad (15):
//  - cada sugerencia lleva el `rqid` de la petición para la que se calculó y solo se muestra mientras esa petición
//    siga pendiente; al cambiar el rqid se descarta;
//  - al reconectar (recargar la página) se crea una sesión nueva y se le vuelve a dar el registro completo;
//  - si el estado seguido no coincide con la petición del servidor, si el modelo falla o tarda, no se aconseja y se
//    dice por qué.
const {evaluate, chosen} = require('./review.cjs');
const {calc} = require('./calc.cjs');

const WEATHER = {sunnyday: 'sun', desolateland: 'sun', raindance: 'rain', primordialsea: 'rain', sandstorm: 'sand', snowscape: 'snow', snow: 'snow', hail: 'snow'};
const TERRAIN = {electricterrain: 'electric', grassyterrain: 'grassy', psychicterrain: 'psychic', mistyterrain: 'misty'};

/** Selección de la práctica (índices por hueco, o los cuatro de la vista previa) para un comando, o null. */
function selectionFor(game, choice) {
  if (choice.startsWith('team ')) return [...choice.slice(5)].map(n => Number(n) - 1);
  const parts = choice.split(',').map(x => x.trim());
  const index = game.options.map((list, i) => {
    const part = parts[i] ?? 'pass';
    return list.findIndex(o => o.cmd === part);
  });
  return index.every(i => i >= 0) ? index : null;
}

/**
 * Riesgo de un cambio: el daño que podría recibir quien entra con los movimientos de los rivales en el campo.
 * Los movimientos ya vistos son hechos; los del set supuesto, hipótesis.
 */
function switchRisk(game, slot, bench, assumedSet) {
  const battle = game.battle, dex = battle.dex, mon = battle.p1.pokemon[bench];
  if (!mon) return [];
  const field = {weather: WEATHER[battle.field.weather] || 'none', terrain: TERRAIN[battle.field.terrain] || 'none',
    reflect: Boolean(battle.p1.sideConditions.reflect), lightscreen: Boolean(battle.p1.sideConditions.lightscreen), auroraveil: Boolean(battle.p1.sideConditions.auroraveil)};
  const out = [];
  for (const foe of battle.p2.active) {
    if (!foe || foe.fainted) continue;
    const shown = foe.illusion || foe;
    const set = assumedSet(shown.species.name);
    if (!set) continue;
    const seen = game.revealed?.[shown.name] || {moves: []};
    const moves = [...new Set([...seen.moves, ...set.moves])].slice(0, 6);
    let worst = null;
    for (const name of moves) {
      const move = dex.moves.get(name);
      if (!move.exists || move.category === 'Status') continue;
      try {
        const r = calc({format: game.format, move: move.id,
          attacker: {set: {...set, ...(seen.item !== undefined ? {item: seen.item} : {}), ...(seen.ability ? {ability: seen.ability} : {})}, boosts: {...foe.boosts}, status: foe.status || '', tera: Boolean(foe.terastallized)},
          defender: {set: mon.set, boosts: {}, status: mon.status || '', tera: false, hp: Math.max(1, Math.round(100 * mon.hp / mon.maxhp))}, field});
        if (r.immune || !r.rolls.length) continue;
        const range = [Math.round(100 * r.rolls[0] / r.hp), Math.round(100 * r.rolls[15] / r.hp)].map(v => Math.min(v, 100));
        if (!worst || range[1] > worst.range[1]) {
          worst = {foe: shown.species.name, move: move.name, range, basis: seen.moves.includes(move.name) ? 'hecho' : 'hipótesis'};
        }
      } catch { /* movimiento que la calculadora no admite */ }
    }
    if (worst) out.push(worst);
  }
  return out;
}

/** Explicación de una opción: daño por objetivo, prioridad, riesgos y supuestos (hechos, hojas abiertas, hipótesis). */
function explain(game, choice) {
  const battle = game.battle;
  if (choice.startsWith('team ')) {
    const names = [...choice.slice(5)].map(n => battle.p1.pokemon[Number(n) - 1]?.name || '?');
    return {preview: true, slots: [], field: [],
      basis: {facts: ['Del rival solo se conocen sus seis especies (vista previa).'], sheets: [], hypotheses: []},
      summary: `Lleva ${names.join(', ')}; salen ${names.slice(0, 2).join(' y ')}.`};
  }
  const ev = evaluate(game, game.format, choice);
  const index = chosen(game, choice).index;
  const {loadPool, index: buildIndex} = require('./builder.cjs');
  let pool = null;
  const assumedSet = species => {
    pool ||= buildIndex(loadPool(game.format), battle.dex);
    const sets = pool.sets.get(species) || pool.sets.get(battle.dex.species.get(species).baseSpecies);
    return sets ? sets[0] : null;
  };
  const parts = choice.split(',').map(x => x.trim());
  const slots = ev.slots.map((slot, i) => {
    const entry = slot.options[index[i]];
    const out = {pokemon: slot.pokemon, action: slot.chosen, risks: slot.flags};
    if (entry) Object.assign(out, {kind: entry.kind, move: entry.move, priority: entry.priority, targets: entry.targets, expected: entry.expected, ko: entry.ko});
    const sw = /^switch (\d)/.exec(parts[i] || '');
    if (sw) {
      out.kind = 'switch';
      out.incoming = battle.p1.pokemon[Number(sw[1]) - 1]?.name;
      out.threats = switchRisk(game, i, Number(sw[1]) - 1, assumedSet);
    }
    return out;
  });
  return {slots, field: ev.field, basis: ev.basis};
}

class PracticeCopilot {
  /** `agent`: un NeuralRival (sim/neural.cjs) ya arrancado en modo copiloto, o un sustituto con la misma interfaz. */
  constructor(agent) {
    this.agent = agent;
    this.fed = 0;
    this.last = null;
    this.failures = 0;
  }

  /** Da al modelo las líneas nuevas del jugador. `fresh`: sesión nueva y registro completo (reconexión, partida nueva). */
  async update(game, {fresh = false} = {}) {
    const rqid = game.p1rqid;
    try {
      if (fresh || this.needsReset) {
        await this.agent.reset('p1');
        this.fed = 0;
        this.last = null;
        this.needsReset = false;
      }
      if (this.last && this.last.rqid !== rqid) this.last = null;      // petición nueva: lo anterior ya no vale
      const lines = game.p1log.slice(this.fed);
      this.fed = game.p1log.length;
      const out = await this.agent.feed(lines);
      if (out.type === 'suggestion') this.last = this.decorate(game, out);
      else if (out.type === 'rejected') this.last = out.retry ? this.decorate(game, out.retry) : {type: 'rejected', rqid, error: out.error};
      else if (out.type === 'unreliable') this.last = {type: 'unreliable', rqid, reason: out.reason};
      else if (out.type === 'end') this.last = {type: 'end', rqid};
    } catch (err) {
      this.failures++;
      // Sin respuesta del modelo el tracker puede haber perdido líneas: la próxima vez se reconstruye entero.
      this.needsReset = true;
      this.last = {type: 'error', rqid, reason: err.message};
    }
  }

  decorate(game, sug) {
    return {type: 'suggestion', rqid: sug.rqid ?? null, turn: sug.turn, kind: sug.kind, value: sug.win_prob, latency_ms: sug.latency_ms,
      options: sug.options.map(o => {
        let why = null;
        try { why = explain(game, o.choice); } catch (err) { why = {error: err.message}; }
        return {choice: o.choice, text: o.text, prob: o.prob, selection: selectionFor(game, o.choice), explain: why};
      })};
  }

  /** Lo que ve el panel: solo la sugerencia de la petición pendiente. */
  view(game) {
    const rqid = game.p1rqid;
    const waiting = !game.battle.ended && Boolean(game.battle.p1.activeRequest) && !game.battle.p1.activeRequest.wait;
    const current = this.last && waiting && this.last.rqid === rqid ? this.last : null;
    const src = this.agent.info?.model?.source || {};
    return {on: true, rqid, label: 'Red neuronal · ' + [src.run, src.version && 'v' + src.version].filter(Boolean).join(' '),
      runtime: this.agent.info?.runtime, ...this.agent.stats(), failures: this.failures,
      current: current || (waiting ? {type: 'pending', rqid} : null)};
  }
}

module.exports = {PracticeCopilot, explain, selectionFor, switchRisk};
