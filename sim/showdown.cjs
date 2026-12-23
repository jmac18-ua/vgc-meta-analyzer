'use strict';
// Instalación de Showdown de cada reglamento (02c).
// Reg. G y M-A siguen con pokemon-showdown 0.11.11 (npm): sus partidas y revisiones guardadas se reproducen igual.
// M-C y M-D necesitan un commit fijo de master, instalado aparte en sim/vendor/ con `node sim/install-showdown.cjs`.
// Master ya no trae M-A y reproduce distinto las partidas de Reg. G, así que no sustituye a 0.11.11.
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../vgc_ai/resources/formats.json');

const ROOT = path.resolve(__dirname, '..');
const loaded = new Map();

function installOf(format) {
  const sims = rules.simulators;
  const key = rules.formats[format]?.sim || sims.default;
  const install = sims.installs[key];
  if (!install) throw Error(`Instalación de Showdown desconocida: ${key}`);
  return {key, ...install, dir: path.resolve(ROOT, install.path)};
}

/** Módulos del simulador de una instalación; se cargan una sola vez por proceso y solo si se usan. */
function load(install) {
  let sim = loaded.get(install.dir);
  if (sim) return sim;
  if (!fs.existsSync(path.join(install.dir, 'dist/sim/index.js'))) {
    const err = Error(`Falta el simulador ${install.key}. Instálalo con: node sim/install-showdown.cjs ${install.key}`);
    err.missing = true;
    throw err;
  }
  const req = m => require(path.join(install.dir, 'dist/sim', m));
  const {Battle, extractChannelMessages} = req('battle');
  sim = {
    key: install.key, dir: install.dir,
    version: JSON.parse(fs.readFileSync(path.join(install.dir, 'package.json'), 'utf8')).version,
    commit: install.commit || null,
    Dex: req('dex').Dex, Teams: req('teams').Teams, TeamValidator: req('team-validator').TeamValidator,
    Battle, extractChannelMessages,
  };
  loaded.set(install.dir, sim);
  return sim;
}

/** Simulador del reglamento (el predeterminado si el reglamento no indica otro). */
function forFormat(format) { return load(installOf(format)); }
/** Simulador predeterminado (0.11.11), para lo que no depende del reglamento. */
function base() { return load(installOf(null)); }
/** ¿Está instalado el simulador del reglamento y lo conoce? */
function supports(format) {
  try { return forFormat(format).Dex.formats.get(format).exists; } catch { return false; }
}

module.exports = {forFormat, base, supports, installOf};
