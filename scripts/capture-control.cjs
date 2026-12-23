const net = require('node:net');
const {createHash} = require('node:crypto');
const {resolve} = require('node:path');
const os = require('node:os');

// Local IPC only. The operating system releases the endpoint when this process exits.
const file = resolve(process.env.VGC_HISTORY_DB || 'data/showdown.sqlite');
const identity = process.platform==='win32' ? file.toLowerCase() : file;
const id = createHash('sha256').update(os.homedir()+'\n'+identity).digest('hex').slice(0,24);
const pipe = process.platform==='win32' ? '\\\\.\\pipe\\vgc-'+id :
  process.platform==='linux' ? '\0vgc-'+id : resolve(os.tmpdir(),'vgc-'+id+'.sock');

function request(command) {
  const socket = net.createConnection(pipe);
  socket.setTimeout(4000,()=>socket.destroy(Error('Sin respuesta del capturador')));
  socket.once('connect',()=>socket.write(command+'\n'));
  socket.on('data',data=>process.stdout.write(data));
  socket.on('error',error=>{
    if (['ENOENT','ECONNREFUSED'].includes(error.code)) console.log('Capturador detenido.');
    else { console.error(error.message); process.exitCode = 1; }
  });
}

function start() {
  let collector;
  const clients = new Set();
  const server = net.createServer(socket=>{
    clients.add(socket);
    socket.setTimeout(3000,()=>socket.destroy());
    socket.on('close',()=>clients.delete(socket));
    socket.on('error',()=>socket.destroy());
    let command = '';
    socket.on('data',data=>{
      command += data.toString();
      if (command.length>16) return socket.destroy();
      if (!command.includes('\n')) return;
      if (command.trim()==='stop') {
        clients.delete(socket);
        collector.stop();
      }
      socket.end(collector.status()+'\n');
    });
  });
  function close(failed) {
    if (failed) process.exitCode=1;
    process.stdin.pause();
    for (const client of clients) client.destroy();
    if (server.listening) server.close();
  }
  server.on('error',err=>{
    console.error(err.code==='EADDRINUSE' ? 'Ya hay un capturador activo para este historial.' : err.message);
    if (collector) collector.stop('Control local no disponible',true);
    else close(true);
  });
  server.listen(pipe,()=>{
    try {
      const {Collector} = require('./auto-collector.cjs');
      collector = new Collector({onStop:close});
      for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal,()=>collector.stop());
      console.log('Captura automática · Ctrl+C o q e Intro para detener · s e Intro para ver el estado');
      console.log('Historial',file);
      collector.start();
      if (process.stdin.isTTY) {
        process.stdin.on('data',chunk=>{
          const command = chunk.toString().trim().toLowerCase();
          if (['q','salir','stop'].includes(command)) collector.stop();
          else console.log(collector.status());
        });
      }
    } catch (error) {
      if (collector) collector.stop(error.message,true);
      else {console.error(error.message); close(true);}
    }
  });
}

const command = process.argv[2];
if (command==='status' || command==='stop') request(command);
else if (command==='start') start();
else throw Error('Usa start, status o stop');
