const fs=require('node:fs');
const os=require('node:os');
const {join,resolve,dirname,basename}=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const {DatabaseSync,backup}=require('node:sqlite');
const {spawnSync}=require('node:child_process');
const MiB=1048576;
const root=resolve(process.env.VGC_DATA_DIR||'data');
const lock=join(root,'.import');
const stop=join(lock,'stop');
const state=join(lock,'status.json');
const paused=join(root,'.downloads-paused');
function checkTraining(){
  if(fs.existsSync(join(root,'.training')))throw Error('Reserva de entrenamiento activa');
  const win=process.platform==='win32';
  const result=spawnSync(win?'powershell.exe':'ps',win?
    ['-NoProfile','-NonInteractive','-Command',
      'Get-Process -Name python*,wsl*,vmmem*,torchrun* -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessName;exit 0']:
    ['-A','-o','comm='],{encoding:'utf8',timeout:5000,windowsHide:true});
  if(result.status!==0)throw Error('No se pudo descartar un entrenamiento activo');
  if(/^(python|wsl|vmmem|torchrun)/im.test(result.stdout))throw Error('Python o WSL activo. Descarga suspendida.');
}
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
// On Windows a reader may briefly hold the status file without delete sharing.
function withFileRetry(action){
  for(let n=0;;n++){
    try{return action();}
    catch(e){
      if(n===5||process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*2**n);
    }
  }
}
function atomic(file,data) {
  const tmp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(data));
  withFileRetry(()=>fs.renameSync(tmp,file));
}
async function snapshot(file){
  if(!fs.existsSync(file)) return;
  const dir=join(dirname(file),'backups');
  fs.mkdirSync(dir,{recursive:true});
  const target=join(dir,basename(file)+'.'+Date.now()+'.sqlite');
  const db=new DatabaseSync(file,{readOnly:true});
  try {await backup(db,target,{rate:128});} finally {db.close();}
  const dest=new DatabaseSync(target);
  try {
    dest.exec('PRAGMA journal_mode=DELETE');
    if(dest.prepare('pragma integrity_check').get().integrity_check!=='ok'||dest.prepare('pragma foreign_key_check').get())
      throw Error('Copia no válida');
  } finally {dest.close();}
  console.log('Copia verificada',target);
  return target;
}
function number(value,fallback,max){
  const n=Number(value??fallback);
  if(!Number.isInteger(n)||n<1||n>max) throw Error('Se requiere un entero de 1 a '+max);
  return n;
}
function memory(){
  return {freeMiB:Math.floor(os.freemem()/MiB),rssMiB:Math.ceil(process.memoryUsage.rss()/MiB)};
}
async function job(task,work){
  fs.mkdirSync(root,{recursive:true});
  if(task==='pause'){
    fs.writeFileSync(paused,'Pausa de descargas durante el entrenamiento de B');
    return console.log('Descargas en pausa');
  }
  if(task==='resume'){
    checkTraining();
    fs.rmSync(paused,{force:true});
    return console.log('Pausa retirada. No se ha iniciado ninguna descarga.');
  }
  if(fs.existsSync(lock)){
    const info=read(state);
    try {process.kill(info.pid,0);}
    catch(e){
      if(e.code==='ESRCH') fs.renameSync(lock,lock+'.stale-'+Date.now());
      else if(e.code!=='EPERM') throw e;
    }
  }
  if(['stop','status'].includes(task)){
    if(fs.existsSync(paused))console.log('Descargas en pausa');
    if(!fs.existsSync(lock)) return console.log('Importador detenido');
    if(task==='stop') fs.writeFileSync(stop,'stop');
    return console.log(read(state));
  }
  fs.mkdirSync(lock);
  const control=new AbortController();
  const status={task,pid:process.pid,requests:0,bytes:0};
  const update=()=>atomic(state,{...status,...memory()});
  const cancel=()=>control.abort(Error('Parada solicitada'));
  function check(){
    if(fs.existsSync(stop)) cancel();
    if(['replays','smogon'].includes(task)&&(fs.existsSync(paused)||fs.existsSync(join(root,'.training'))))
      control.abort(Error('Descargas en pausa por entrenamiento'));
    const m=memory();
    const disk=fs.statfsSync(root);
    if(disk.bavail*disk.bsize<512*MiB)control.abort(Error('Parada preventiva por espacio en disco'));
    if(m.freeMiB<768||m.rssMiB>220) control.abort(Error('Parada preventiva por memoria'));
    control.signal.throwIfAborted();
  }
  const timer=setInterval(()=>{try{check();update()}catch(e){control.abort(e)}},1000);
  process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
  const cooldown=join(root,'.'+task+'-next');
  async function get(url,limit,file){
    check();
    const delay=(fs.existsSync(cooldown)?read(cooldown):0)-Date.now();
    if(delay>30000) throw Error('Reintentar después de '+new Date(Date.now()+delay).toISOString());
    if(delay>0) await sleep(delay,undefined,{signal:control.signal});
    if(task==='replays')checkTraining();
    check();
    if(status.requests>=60 || status.bytes+limit>256*MiB) throw Error('Límite del lote alcanzado');
    status.requests++;status.url=url;update();
    const pause=ms=>atomic(cooldown,Date.now()+ms);
    pause(3000);
    const response=await fetch(url,{signal:AbortSignal.any([control.signal,AbortSignal.timeout(90000)]),
      redirect:'error',headers:{'User-Agent':'VGC-local/1.0 (bounded public data import)'}});
    if(!response.ok){
      const retry=response.headers.get('retry-after');
      if(response.status===429||response.status>=500||retry){
        const wait=retry && /^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();
        pause(Math.max(60000,wait||0));
      }
      await response.body?.cancel();
      throw Object.assign(Error('HTTP '+response.status+' en '+url),{status:response.status});
    }
    const chunks=[];let size=0;
    const fd=file?fs.openSync(file,'w'):undefined;
    try {
      for await(const chunk of response.body){
        size+=chunk.length;status.bytes+=chunk.length;
        if(size>limit) throw Error('Respuesta demasiado grande');
        if(fd!==undefined) fs.writeFileSync(fd,chunk);
        else chunks.push(chunk);
      }
    } finally {if(fd!==undefined) fs.closeSync(fd);}
    pause(3000);
    return Buffer.concat(chunks);
  }
  try{update();check();await work({get,check,status});}
  finally{
    clearInterval(timer);process.off('SIGINT',cancel);process.off('SIGTERM',cancel);
    console.log({...status,...memory()});
    for(const f of [stop,state,state+'.'+process.pid+'.tmp'])withFileRetry(()=>fs.rmSync(f,{force:true}));
    fs.rmdirSync(lock);
  }
}
module.exports={root,job,number,snapshot,atomic,read,MiB};
if(require.main===module)job(process.argv[2],()=>{throw Error('Usa status o stop')}).catch(e=>{console.error(e.message);process.exitCode=1});
