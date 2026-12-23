'use strict';
const {format, teams, names} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const {Dex, Teams, TeamValidator} = require('./showdown.cjs').forFormat(format);   // simulador del reglamento (02c)
if (!Dex.formats.get(format).exists) throw Error('Reglamento desconocido: ' + format);
const validator = TeamValidator.get(format);
const dex = Dex.forFormat(format); // Champions: megas y especies propias del mod
const output = names ? names.map(name => dex.species.get(name).baseSpecies) : teams.map(text => {
  const team = Teams.unpack(text);
  if (!team || team.length !== 6) return ['Se requieren seis Pokémon'];
  return validator.validateTeam(team) || [];
});
process.stdout.write(JSON.stringify(output));
