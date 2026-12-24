'use strict';
const {format, teams, names} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const {Dex, Teams, TeamValidator} = require('./showdown.cjs').forFormat(format);   // simulador del reglamento (02c)
if (!Dex.formats.get(format).exists) throw Error('Reglamento desconocido: ' + format);
const validator = TeamValidator.get(format);
const dex = Dex.forFormat(format); // Champions: megas y especies propias del mod
const output = names ? names.map(name => dex.species.get(name).baseSpecies) : teams.map(text => {
  const team = Teams.unpack(text);
  if (!team || team.length !== 6) return ['Se requieren seis Pokémon'];
  const given = team.map(set => set.ability);
  const problems = validator.validateTeam(team) || [];
  // Showdown acepta la habilidad de la megaevolución y la cambia por la de la forma base. Aquí es un error de datos (35).
  team.forEach((set, i) => {
    if (dex.abilities.get(given[i]).id !== dex.abilities.get(set.ability).id)
      problems.push(`${set.species} no puede empezar con la habilidad ${given[i]}`);
  });
  return problems;
});
process.stdout.write(JSON.stringify(output));
