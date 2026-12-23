// Shared VGC format discovery for the automatic collector and isolated tests.
const {formats} = require('../vgc_ai/resources/formats.json');
const preferred = formats.gen9championsvgc2026regmd.rooms;
const isVgc = id => /^gen\d+(?:champions)?vgc\d{4}[a-z0-9]*$/.test(id);

function advertised(line) {
  const ids = [];
  for (const entry of line.split('|').slice(2)) {
    const match = /^(.+),([a-f0-9]+)$/i.exec(entry);
    if (!match || !(parseInt(match[2],16) & 2)) continue;
    const id = match[1].toLowerCase().replace(/[^a-z0-9]/g,'');
    if (isVgc(id)) ids.push(id);
  }
  return [...new Set(ids)];
}

function discoverRoom(url, Socket) {
  return new Promise((resolve,reject)=>{
    if (new URL(url).protocol !== 'wss:') throw Error('Se requiere una conexión segura a Showdown');
    const ws = new Socket(url,{handshakeTimeout:10000,rejectUnauthorized:true});
    const counts = {};
    let active = [], filter = '', done = false, queries;
    const timeout = setTimeout(()=>finish(Error('Showdown no completó la consulta de salas en 15 segundos.')),15000);
    let next;
    function finish(error,room) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearTimeout(next);
      ws.close();
      if (error) reject(error);
      else resolve({room,formats:active,counts});
    }
    function choose(rooms) {
      // Showdown returns recent rooms first. Older games may finish sooner.
      const ids = rooms.filter(id=>{
        const m = /^battle-([a-z0-9]+)-\d+$/.exec(id);
        return m && isVgc(m[1]) && (!filter || filter===m[1]);
      }).reverse();
      return ids.find(id=>preferred.includes(id.split('-')[1])) ||
        ids.find(id=>id.includes('championsvgc')) || ids[0];
    }
    function queryNext() {
      if (done) return;
      queries ??= [...new Set([...active,...preferred])].slice(0,6);
      if (!queries.length) return finish();
      filter = queries.shift();
      ws.send('|/cmd roomlist '+filter);
    }
    ws.once('error', err => finish(Error('Showdown ['+(err.code || 'WS_ERROR')+'] '+
      err.message.split('\n')[0].slice(0,200))));
    ws.once('close',()=>finish(Error('Showdown cerró la conexión durante la consulta.')));
    ws.once('open',()=>{
      console.log('Conexión WebSocket segura verificada',new URL(url).hostname);
      ws.send('|/cmd roomlist');
    });
    ws.on('message', data=>{
      const lines = data.toString().split(/\r?\n/);
      const formatsLine = lines.find(line=>line.startsWith('|formats|'));
      if (formatsLine) active = advertised(formatsLine);
      const prefix = '|queryresponse|roomlist|';
      for (const line of lines) {
        if (done || !line.startsWith(prefix)) continue;
        let reply;
        try {reply = JSON.parse(line.slice(prefix.length));}
        catch {return finish(Error('Showdown devolvió una lista de salas ilegible.'));}
        if (!reply?.rooms || typeof reply.rooms !== 'object') {
          return finish(Error('Showdown no permitió consultar las salas públicas.'));
        }
        const rooms = Object.keys(reply.rooms);
        counts[filter || 'muestraGeneral'] = rooms.length;
        const room = choose(rooms);
        if (room) return finish(null,room);
        // roomlist replies do not echo the filter. Keep only one request outstanding.
        next = setTimeout(queryNext,500);
      }
    });
  });
}
module.exports = {advertised,discoverRoom,isVgc};
