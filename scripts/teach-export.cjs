'use strict';
// Convierte el archivo de enseñanza (data/teaching.sqlite) en un JSONL `vgc-teach/1` por reglamento con red.
//   npm run teach:export -- [formato]
// Reproduce cada partida con su semilla. No modifica el archivo. Las notas del jugador no se exportan.
const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {formats} = require('../vgc_ai/resources/formats.json');
const {exportGame} = require('../sim/teach.cjs');

function run(only, file = process.env.VGC_TEACHING || 'data/teaching.sqlite', out = 'data/teaching') {
  if (only && !formats[only]) throw Error('Reglamento desconocido: ' + only);
  if (!fs.existsSync(file)) throw Error('Todavía no hay partidas archivadas. Juega una práctica desde el panel.');
  const db = new DatabaseSync(file, {readOnly: true});
  const report = [];
  try {
    const lessons = db.prepare('SELECT step,cmd,verdict,reason FROM lessons WHERE game=? ORDER BY step');
    for (const {format} of db.prepare('SELECT DISTINCT format FROM games ORDER BY format').all()) {
      if (only && format !== only) continue;
      const rule = formats[format];
      if (!rule?.ai && !rule?.train) { report.push({format, omitido: 'sin red que entrenar'}); continue; }
      fs.mkdirSync(out, {recursive: true});
      const target = path.join(out, `vgc-teach-1-${format}-${Date.now()}.jsonl`);
      const tmp = target + '.tmp';
      const row = {format, archivo: target, partidas: 0, correcciones: 0, buenas: 0, errores: []};
      const fd = fs.openSync(tmp, 'wx');
      try {
        for (const g of db.prepare('SELECT * FROM games WHERE format=? ORDER BY saved,id').iterate(format)) {
          const taught = lessons.all(g.id);
          if (!taught.length && !g.use_player) continue;
          try {
            fs.writeSync(fd, JSON.stringify(exportGame({id: g.id, group: g.grp, saved: g.saved, usePlayer: g.use_player,
              teams: JSON.parse(g.teams), record: JSON.parse(g.record), lessons: taught})) + '\n');
            row.partidas++;
            for (const l of taught) row[l.verdict === 'fix' ? 'correcciones' : 'buenas']++;
          } catch (err) { row.errores.push(g.id + ': ' + err.message); }
        }
      } finally { fs.closeSync(fd); }
      if (row.partidas) fs.renameSync(tmp, target);
      else { fs.unlinkSync(tmp); row.archivo = null; }
      report.push(row);
    }
  } finally { db.close(); }
  return report;
}
module.exports = {run};
if (require.main === module) {
  try {
    const report = run(process.argv[2]);
    console.log(JSON.stringify(report, null, 1));
    if (report.some(r => r.errores?.length)) process.exitCode = 1;
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
