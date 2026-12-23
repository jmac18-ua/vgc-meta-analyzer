'use strict';
// Servidor privado de Showdown para las pruebas del copiloto en directo (15). Usa el paquete de sim/ sin tocar su
// configuración: los ajustes de desarrollo (sin servidor de cuentas, sin subprocesos, solo en 127.0.0.1) se aplican
// en memoria antes de arrancar.   node tests/ai/helpers/ps-server.cjs <puerto>
const path = require('node:path');
const PS = path.resolve(__dirname, '../../../sim/node_modules/pokemon-showdown');
process.chdir(PS);
const Config = require(path.join(PS, 'dist/server/config-loader')).load();
for (const key of Object.keys(Config.subprocessescache || {})) Config.subprocessescache[key] = 0;
Object.assign(Config, {
  port: Number(process.argv[2]) || 8100, bindaddress: '127.0.0.1', subprocesses: 0,
  noguestsecurity: true, loginserver: null, crashguardemail: null, reportbattles: false, logchat: false,
  nofswriting: true, autolockdown: false, emergency: false, backdoor: false, debugsimprocesses: false,
});
require(path.join(PS, 'dist/server/index'));
setTimeout(() => process.send?.({ready: Config.port}), 1500);
