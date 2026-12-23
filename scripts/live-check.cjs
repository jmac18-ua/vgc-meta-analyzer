// Isolated smoke test. Never use the normal queue, table, or outbox.
const {execFileSync, fork, spawnSync} = require('node:child_process');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const free = () => Math.floor(os.freemem()/1048576);
const docker = (...args) => execFileSync('docker',args,{encoding:'utf8',timeout:15000,windowsHide:true}).trim();
const image = 'localstack/localstack:latest';
const {showdownUrl} = require('../vgc_ai/resources/formats.json');

const {discoverRoom} = require('./showdown-rooms.cjs');

async function checkShowdown(Socket = require('ws')) {
  const result = await discoverRoom(showdownUrl, Socket);
  console.log('Formatos VGC anunciados para búsqueda:',result.formats.join(', ') || 'ninguno');
  console.log('Salas públicas consultadas por formato:',result.counts);
  if (!result.room) {
    throw Error('Sin salas públicas VGC en la muestra y los formatos consultados. LocalStack no se ha iniciado.');
  }
  console.log('Sala VGC disponible',result.room);
  return result.room;
}

async function getToken(value, input = process.stdin, output = process.stderr) {
  if (value?.trim()) return value.trim();
  if (!input.isTTY) throw Error('Configura LOCALSTACK_AUTH_TOKEN antes de ejecutar la prueba sin terminal.');
  const {createInterface} = require('node:readline');
  const {Writable} = require('node:stream');
  const silent = new Writable({write(_chunk, _encoding, done) { done(); }});
  const rl = createInterface({input, output:silent, terminal:true, historySize:0});
  try {
    output.write('Pega tu Developer Token de LocalStack y pulsa Intro (entrada oculta): ');
    const token = await new Promise(resolve => {
      rl.once('line', line => resolve(line.trim()));
      rl.once('SIGINT', () => resolve(''));
      rl.once('close', () => resolve(''));
    });
    if (!token) throw Error('Prueba cancelada sin iniciar LocalStack.');
    return token;
  } finally {
    rl.close();
    input.pause();
    output.write('\n');
  }
}

function diagnostic(state, logs, token) {
  const text = (token ? logs.replaceAll(token, '[oculto]') : logs)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\bls-[a-z0-9_-]+/gi, '[oculto]')
    .replace(/((?:token|password|secret|authorization)["']?\s*[:=]\s*).*/gi, '$1[oculto]');
  const status = 'LocalStack: estado=' + state.Status + ', salida=' + state.ExitCode +
    ', OOMKilled=' + state.OOMKilled;
  if (state.OOMKilled) return status + '\nDocker confirmó un cierre por falta de memoria.';
  if (/LOCALSTACK_AUTH_TOKEN|auth[ _-]?token|license activation failed|license.*(?:invalid|missing)/i.test(text)) {
    return status + (token
      ? '\nRevisa la validez del token y la conectividad de LocalStack con el servicio de licencias.'
      : '\nLocalStack indica un problema de autenticación. Configura LOCALSTACK_AUTH_TOKEN en PowerShell.');
  }
  return status + '\n' + text.trim().split(/\r?\n/).slice(-12).join('\n').slice(-1800);
}

function report(id, token) {
  const state = JSON.parse(docker('inspect','--format','{{json .State}}',id));
  const logs = spawnSync('docker',['logs','--tail','40',id],
    {encoding:'utf8',timeout:5000,windowsHide:true});
  console.error(diagnostic(state, [state.Error,logs.stdout,logs.stderr].filter(Boolean).join('\n'),
    token));
}

function ensureRunning(id) {
  if (docker('inspect','--format','{{.State.Running}}',id)!=='true') throw Error('LocalStack se ha detenido');
}

async function capture() {
  const {setup} = require('../dist/src/setup');
  console.log('Validando captura aislada',process.env.VGC_PROBE_ROOM);
  await setup();
  require('../dist/src/worker');
  require('../dist/src/ingestor');
}

async function main() {
  const ttl = process.argv[2] === '--ttl';
  const recovery = process.argv[2] === '--recovery';
  let interruptedOnce = false, rejoined = false;
  const available = free();
  console.log('Memoria libre (MiB)', available);
  if (available < 1536) throw Error('Se requieren 1536 MiB libres para esta prueba. No se inició ningún servicio.');
  docker('info','--format','{{.ServerVersion}}');
  const imageId = docker('image','inspect',image,'--format','{{.Id}}');
  console.log('Imagen', image, imageId.slice(0,19));
  const preset = process.env.LOCALSTACK_AUTH_TOKEN;
  delete process.env.LOCALSTACK_AUTH_TOKEN;
  execFileSync(process.execPath,['--max-old-space-size=192','node_modules/typescript/bin/tsc'],
    {stdio:'inherit',timeout:45000,windowsHide:true});
  if (free() < 1536) throw Error('Memoria insuficiente después de compilar');
  const room = ttl ? '' : await checkShowdown();
  const token = await getToken(preset);
  let id, child, folder, failure, interrupted = false, stored = false, captured = false;
  process.on('SIGINT',()=>{interrupted = true;});
  process.on('SIGTERM',()=>{interrupted = true;});
  let deadline = Date.now()+600000;
  async function stopChild() {
    if (!child || child.exitCode!==null || child.signalCode) return;
    const stopped = new Promise(resolve=>child.once('exit',resolve));
    child.kill();
    await Promise.race([stopped,sleep(1500,undefined,{ref:false})]);
  }
  function check() {
    if (interrupted) throw Error('Prueba interrumpida');
    if (free() < 512) throw Error('Quedan menos de 512 MiB libres');
    if (failure) throw failure;
    if (Date.now() >= deadline && recovery) {
      throw Error(rejoined ? 'Se recuperó la sala, pero falta confirmar la partida completa en tres minutos.' :
        'No se confirmó la reconexión en tres minutos.');
    }
    if (Date.now() >= deadline) throw Error(captured ?
      'La escritura y lectura en LocalStack no se confirmaron en tres minutos.' :
      'No se recibió el resultado en diez minutos. LocalStack no se inició.');
  }
  try {
    folder = fs.mkdtempSync(path.join(os.tmpdir(),'vgc-live-'));
    const env = {...process.env,VGC_PROBE_ROOM:room,VGC_SINGLE_ROOM:'1',
      VGC_OUTBOX:folder,SHOWDOWN_WS_URL:showdownUrl};
    if (ttl) {
      captured=true;
    } else if (recovery) {
      console.log('Captura durante la partida. Una sala, una desconexión y hasta tres minutos de LocalStack.');
    } else {
      console.log('Observando una partida sin iniciar LocalStack. Límite de espera 10 minutos.');
      child = fork(path.join(__dirname,'../dist/src/ingestor.js'),[],{
        execArgv:['--max-old-space-size=96'],windowsHide:true,
        env:{...env,VGC_OBSERVE_ONLY:'1',VGC_DRAIN_ONLY:'0',VGC_RECOVERY:'0'}});
      child.on('message',msg=>{
        if (msg==='captured') captured=true;
        if (msg?.type==='showdown-error') failure=Error(msg.message);
      });
      let reminder = Date.now()+60000;
      while (!captured) {
        check();
        if (child.exitCode!==null || child.signalCode) throw Error('Se interrumpió la observación de Showdown.');
        if (Date.now() >= reminder) {
          console.log('Esperando victoria o empate. LocalStack sigue apagado.');
          reminder = Date.now()+60000;
        }
        await sleep(500);
      }
      await stopChild();
    }
    deadline = Date.now()+180000;
    check();
    if (free() < 1536) throw Error('Falta memoria para iniciar LocalStack.');
    id = execFileSync('docker',['create','--pull=never','--cpus=0.5','--memory=512m','--memory-swap=512m',
      '-p','127.0.0.1::4566','-e','SERVICES=sqs,dynamodb','-e','DEBUG=0',
      ...(ttl?['-e','DYNAMODB_REMOVE_EXPIRED_ITEMS=1']:[]),
      '-e','JAVA_TOOL_OPTIONS=-Xmx160m','-e','SQS_ENDPOINT_STRATEGY=off',
      '-e','LOCALSTACK_AUTH_TOKEN',imageId],{encoding:'utf8',timeout:15000,windowsHide:true,
        env:{...process.env,LOCALSTACK_AUTH_TOKEN:token}}).trim();
    docker('start',id);
    const endpoint = 'http://'+docker('port',id,'4566/tcp');
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('Puerto local inesperado');
    console.log('LocalStack temporal',endpoint);
    for (;;) {
      check();
      const health = await fetch(endpoint+'/_localstack/health',{signal:AbortSignal.timeout(1500)})
        .then(r=>r.json()).catch(()=>null);
      if (health?.services) break;
      ensureRunning(id);
      await sleep(2000);
    }
    if (ttl) {
      process.env.LOCALSTACK_URL=endpoint;
      process.env.VGC_QUEUE=endpoint+'/000000000000/battle-logs';
      await require('../dist/src/setup').setup();
      const {aws,table}=require('../dist/src/config');
      const {DynamoDBClient}=require('@aws-sdk/client-dynamodb');
      const {DynamoDBDocumentClient,PutCommand,GetCommand}=require('@aws-sdk/lib-dynamodb');
      const db=DynamoDBDocumentClient.from(new DynamoDBClient(aws));
      const expiry=Math.floor(Date.now()/1000)+8;
      const get=async roomId=>(await db.send(new GetCommand({TableName:table,Key:{roomId},ConsistentRead:true}))).Item;
      try {
        const teams={p1:['A','B','C','D','E','F'],p2:['G','H','I','J','K','L']};
        const finished={roomId:'ttl-finished',teams,players:{p1:'a',p2:'b'},winner:'a'};
        for(const Item of [finished,{roomId:'ttl-open',teams,expiresAt:expiry}])
          await db.send(new PutCommand({TableName:table,Item}));
        if((await get('ttl-open'))?.expiresAt!==expiry || Date.now()>=expiry*1000)
          throw Error('No se pudo verificar el registro antes de vencer');
        for (;;) {
          check();
          const now=Date.now();
          const open=await get('ttl-open');
          require('node:assert/strict').deepEqual(await get('ttl-finished'),finished);
          if(!open) {
            if(now<expiry*1000) throw Error('Borrado prematuro');
            console.log('OK. Caducidad comprobada y partida terminada intacta.');
            return;
          }
          await sleep(2000);
        }
      } finally { db.destroy(); }
    }
    child = fork(__filename,['capture'],{execArgv:['--max-old-space-size=96'],windowsHide:true,
      env:{...env,VGC_OBSERVE_ONLY:'0',VGC_DRAIN_ONLY:recovery?'0':'1',
        VGC_RECOVERY:recovery?'1':'0',LOCALSTACK_URL:endpoint,
        VGC_QUEUE:endpoint+'/000000000000/battle-logs'}});
    child.on('message',msg=>{
      if (msg?.type==='storage-error' || msg?.type==='showdown-error') failure=Error(msg.message);
      if (recovery && msg==='preview-stored' && !interruptedOnce) {
        console.log('Vista previa 6+6 guardada con caducidad y confirmada en SQS.');
        interruptedOnce = true;
        child.send('interrupt-probe');
      }
      if (msg==='rejoined' && interruptedOnce) {
        rejoined = true;
        console.log('Reconexión confirmada. Vista previa recibida de nuevo en la misma sala.');
      }
      if (msg==='stored') {
        if (recovery && !rejoined) failure=Error('Resultado recibido antes de verificar la reconexión.');
        else stored=true;
      }
    });
    let nextCheck = Date.now()+10000;
    while (!stored) {
      check();
      if (Date.now() >= nextCheck) {
        ensureRunning(id);
        nextCheck = Date.now()+10000;
      }
      if (child.exitCode!==null || child.signalCode) throw Error('Falló la captura');
      await sleep(1000);
    }
    if (recovery) console.log('OK. Captura continua recuperada sin duplicar la partida.');
    else console.log('OK. Partida con dos equipos de seis y resultado guardada en DynamoDB y confirmada en SQS.');
  } catch (error) {
    if (id) {
      try { report(id, token); }
      catch { console.error('No se pudo consultar el diagnóstico de Docker.'); }
    }
    throw error;
  } finally {
    await stopChild();
    if (id) docker('rm','-f','-v',id);
    if (folder) {
      for (const name of fs.readdirSync(folder)) {
        if (/^\d+-[a-f0-9-]+\.(msg|tmp)$/.test(name)) fs.unlinkSync(path.join(folder,name));
      }
      fs.rmdirSync(folder);
    }
  }
}

module.exports = {diagnostic,getToken,checkShowdown};
if (require.main === module) (process.argv[2]==='--showdown' ? checkShowdown() :
  process.argv[2]==='capture' && process.send ? capture() : main()).catch(err=>{
  console.error(err.message);
  process.exitCode = 1;
});
