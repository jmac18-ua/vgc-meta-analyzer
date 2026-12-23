// One public battle, no AWS services and no LocalStack credentials.
const {fork} = require('node:child_process');
const {freemem} = require('node:os');
const {join} = require('node:path');
const {checkShowdown} = require('./live-check.cjs');
const {showdownUrl} = require('../vgc_ai/resources/formats.json');
const {History,historyFile} = require('../dist/src/history');

async function captureOne(room, url) {
  const env = {...process.env, VGC_SINGLE_ROOM:'1', VGC_OBSERVE_ONLY:'1', VGC_DRAIN_ONLY:'0',
    VGC_RECOVERY:'0', VGC_PROBE_ROOM:room, SHOWDOWN_WS_URL:url};
  delete env.LOCALSTACK_AUTH_TOKEN;
  const child = fork(join(__dirname,'../dist/src/ingestor.js'),['--save-one'],
    {env,windowsHide:true,execArgv:['--max-old-space-size=96']});
  const deadline = Date.now()+600000;
  await new Promise((resolve,reject)=>{
    const timer = setInterval(()=>{
      if (freemem() < 512*1048576) finish(Error('Quedan menos de 512 MiB libres'));
      else if (Date.now() >= deadline) finish(Error('No se recibió el resultado en diez minutos'));
    },1000);
    const cancel = ()=>finish(Error('Captura interrumpida'));
    let done = false;
    function finish(error) {
      if (done) return;
      done = true;
      clearInterval(timer);
      process.off('SIGINT',cancel);
      process.off('SIGTERM',cancel);
      if (child.exitCode===null && !child.signalCode) child.kill();
      if (error) reject(error);
      else resolve();
    }
    process.once('SIGINT',cancel);
    process.once('SIGTERM',cancel);
    child.once('error',finish);
    child.once('exit',()=>finish(Error('El capturador terminó sin confirmar el guardado')));
    child.on('message',msg=>{
      if (msg==='captured') finish();
      if (msg?.type==='showdown-error') finish(Error(msg.message));
    });
  });
  const db = new History();
  try {
    if (!db.has(room)) throw Error('La sala no aparece al reabrir el historial');
    console.log('OK. Partida guardada y verificada en',historyFile);
    console.table(db.summary());
  } finally { db.close(); }
}

if (require.main === module) {
  if (freemem() < 768*1048576) {
    console.error('Captura cancelada. Se requieren 768 MiB libres para iniciar.');
    process.exitCode = 1;
  } else {
    checkShowdown().then(room=>captureOne(room,showdownUrl)).catch(error=>{
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
module.exports = {captureOne};
