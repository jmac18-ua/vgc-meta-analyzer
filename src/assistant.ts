import type { Express,Response } from 'express';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { existsSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { execFileSync,fork,type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { freemem } from 'node:os';
import { dirname } from 'node:path';
import { buildTool,calcTool,formats,simTool,TeamInputError,TeamStore,teamTool } from './ai/teams';
import { DEFAULT_FORMAT,mechanics,pool,rule } from './ai/formats';
import { ReviewStore,reviewTool,type PracticeRecord } from './ai/reviews';
import { REASONS,TeachStore,teachTool } from './ai/teach';
import { connectorScript } from './ai/connector';

export function assistant(app:Express) {
  app.get('/api/reference',(req,res)=>{
    const species=req.query.species;
    if(typeof species!=='string' || species.length>100) return res.sendStatus(400);
    if(!existsSync('data/vgc.db')) return res.json([]);
    const db=new DatabaseSync('data/vgc.db',{readOnly:true});
    try {
      const snapshots=db.prepare(`SELECT id,format,month,cutoff,battles FROM snapshots
        WHERE format IN (?,?) AND cutoff=? ORDER BY month DESC,id DESC`)
        .all(String(req.query.format),'gen9vgc2024regg',Number(process.env.VGC_STATS_CUTOFF || 1760));
      const stmt=db.prepare('SELECT name,weight FROM distributions WHERE snapshot_id=? AND species=? AND kind=? ORDER BY weight DESC LIMIT 6');
      const seen=new Set();
      const result=[];
      for(const s of snapshots) {
        if(seen.has(s.format) || (process.env.VGC_MONTH && s.month!==process.env.VGC_MONTH)) continue;
        seen.add(s.format);
        const stats=Object.fromEntries(['ability','item','move','tera','spread'].map(k=>[k,stmt.all(s.id!,species,k)]));
        if(stats.move?.length || stats.spread?.length) result.push({...s,stats});
      }
      return res.json(result);
    } finally {db.close();}
  });
  // Sin ?format se mantiene la respuesta de Reg. G. Con ?format=<id> devuelve la colección de ese reglamento.
  app.get('/api/teams-local',(req,res)=>{
    const format=req.query.format ?? DEFAULT_FORMAT;
    if(typeof format!=='string' || !rule(format)) return res.status(400).json({error:'Reglamento desconocido.'});
    try {res.json(pool(format));}
    catch {res.status(503).json({error:'No hay equipos disponibles de '+(rule(format)?.label ?? format)+'.'});}
  });

  // Editor de equipos propios (09b). Las versiones se guardan fuera del historial público.
  const store=new TeamStore();
  const teamBody=express.json({limit:'32kb'});
  function teamFailure(res:Response,e:unknown) {
    if(e instanceof TeamInputError) return res.status(400).json({failure:e.message});
    return res.status(503).json({failure:e instanceof Error ? e.message : 'Error del validador'});
  }
  app.get('/api/own-teams/formats',(_req,res)=>{
    try {res.json(formats());} catch(e) {teamFailure(res,e);}
  });
  app.post('/api/own-teams/parse',teamBody,async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    const {format,text,packed,team}=req.body;
    try {res.json(await teamTool({format,text,packed,team}));} catch(e) {teamFailure(res,e);}
  });
  app.get('/api/own-teams',(_req,res)=>{
    try {res.json(store.list());} catch(e) {teamFailure(res,e);}
  });
  app.get('/api/own-teams/:id',(req,res)=>{
    try {
      const team=store.get(req.params.id);
      if(team) res.json(team); else res.status(404).json({failure:'El equipo guardado no existe.'});
    } catch(e) {teamFailure(res,e);}
  });
  app.post('/api/own-teams/:id/duplicate',teamBody,(req,res)=>{
    const version=req.body?.version;
    if(version!==undefined && !Number.isInteger(version)) return res.status(400).json({failure:'Versión inválida.'});
    try {res.json(store.duplicate(req.params.id,version));} catch(e) {teamFailure(res,e);}
  });
  app.post('/api/own-teams',teamBody,async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    const {id,name,format,text,team}=req.body;
    try {
      const parsed=await teamTool({format,text,team});
      res.json({...parsed,saved:store.save(parsed,name,id)});
    } catch(e) {teamFailure(res,e);}
  });

  // Calculadora de daño (21): {format, attacker, defender, move, field}. Ver sim/calc.cjs.
  app.post('/api/calc',express.json({limit:'16kb'}),async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    const {format,attacker,defender,move,field}=req.body;
    try {res.json(await calcTool({format,attacker,defender,move,field}));} catch(e) {teamFailure(res,e);}
  });

  // Construcción en conversación (10): {format, state, message, selected}. Ver sim/builder.cjs.
  app.post('/api/build',express.json({limit:'32kb'}),async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    const {format,state,message,selected}=req.body;
    if(typeof message!=='string' || message.length>500) return res.status(400).json({failure:'Escribe una petición de hasta 500 caracteres.'});
    try {res.json(await buildTool({format,state,message,selected}));} catch(e) {teamFailure(res,e);}
  });

  // Práctica local (09a, 11b). Una partida a la vez en un proceso corto. El cliente guarda la sesión para
  // recuperarla tras recargar; `step` evita aplicar dos veces una acción reenviada tras perder la respuesta.
  const idleMs=Math.max(50,Number(process.env.VGC_PRACTICE_IDLE_MS)||600000);
  let child:ChildProcess|undefined, token='', busy=false, idle:NodeJS.Timeout|undefined;
  let last:{session:string,teams:string[],format:string,rival:Rival,copilot:boolean}|undefined;
  let gone:{session:string,reason:string,review?:string}|undefined;
  // Revisión posterior (12): registro (semilla y comandos) y último estado visible de la práctica activa.
  const reviews=new ReviewStore();
  // Enseñar a la IA (34): archivo sin límite de partidas y turnos señalados en la práctica activa.
  const lessons=new TeachStore(()=>reviews.all());
  const marks=new Set<number>();
  let record:PracticeRecord|undefined, seen:Record<string,unknown>|undefined, rivals:string[]=[];
  const species=(list:unknown)=>Array.isArray(list) ? list.map(x=>String(x).split(' · ')[0]!) : [];
  function archive(reason:string) {
    if(!record || !last) return undefined;
    try {
      const id=reviews.save({format:last.format,reason,teams:last.teams,record,summary:{turns:Number(seen?.turn)||0,
        winner:String(seen?.winner??''),ended:Boolean(seen?.ended),mine:species(seen?.mine),foes:rivals,rival:last.rival}});
      const review=id ? reviews.get(id) : undefined;
      try { if(review) lessons.save(review,marks); } catch(e) { console.error('No se pudo archivar la práctica para enseñar a la IA:',e); }
      return id;
    } catch(e) { console.error('No se pudo guardar la práctica para revisarla:',e); return undefined; }
    finally { record=undefined; marks.clear(); }
  }
  function close(reason='') {
    clearTimeout(idle);
    const review=token ? archive(reason || 'Partida sustituida por otra práctica.') : undefined;
    if(token && reason) gone={session:token,reason,...(review ? {review} : {})};
    const worker=child;
    child=undefined;
    token='';
    worker?.kill();
    return review;
  }
  process.once('exit',()=>close());
  const lost=(session:unknown)=>({
    failure:typeof session==='string' && session===gone?.session ? gone.reason : 'La partida ha caducado. Inicia otra práctica.',
    rematch:typeof session==='string' && session===last?.session,
    ...(typeof session==='string' && session===gone?.session && gone.review ? {review:gone.review} : {}),
  });
  // Rival de la práctica (11c). La IA por reglas es la predeterminada hasta que la evaluación (16) diga otra cosa;
  // la red solo se ofrece si su modelo pasa la comprobación de compatibilidad (sim/neural.cjs, vgc_ai/serve/compat.py).
  type Rival='heuristic'|'neural';
  const agentChecks=new Map<string,{at:number,report:Record<string,unknown>}>();
  async function neuralReport(format:string) {
    const cached=agentChecks.get(format);
    if(cached && Date.now()-cached.at<600000) return cached.report;
    let report:Record<string,unknown>;
    try { report=await simTool<Record<string,unknown>>('sim/neural.cjs',{format}); }
    catch(e) { report={ok:false,checks:[{name:'comprobación',ok:false,detail:e instanceof Error ? e.message : String(e)}]}; }
    agentChecks.set(format,{at:Date.now(),report});
    return report;
  }
  // En Windows sin Python nativo con onnxruntime se usa WSL: arrancar la distribución resta ~1,45 GB (medido el
  // 17/12/2026; el proceso del modelo solo ocupa ~60 MB). Si la VM ya está en marcha, ese coste ya está pagado.
  function wslHeldMiB() {
    if(process.platform!=='win32') return 0;
    try {
      const out=execFileSync('tasklist',['/FI','IMAGENAME eq vmmemWSL','/FO','CSV','/NH'],{encoding:'utf8',windowsHide:true,timeout:5000});
      return Number(out.split('","')[4]?.replace(/\D/g,'') || 0)/1024;
    } catch { return 0; }
  }
  // Python nativo (venv-win u otro): el proceso del modelo ocupa ~65 MB; se pide margen para ONNX Runtime y picos.
  const neuralNeedMiB=(runtime:unknown)=>String(runtime).startsWith('wsl') ? Math.max(512,2300-wslHeldMiB()) : 256;

  // Comprobación del modelo y de la memoria para la red (rival o copiloto); devuelve el motivo si no se puede.
  async function neuralReady(fmt:string):Promise<string|undefined> {
    const report=await neuralReport(fmt);
    if(report.ok!==true) return 'La red neuronal no está disponible: '+
      ((report.checks as {ok:boolean,name:string,detail:string}[]|undefined)?.filter(c=>!c.ok).map(c=>c.name+': '+c.detail).join('; ') || 'no se pudo comprobar el modelo.');
    const need=Math.round(neuralNeedMiB(report.runtime));
    if(freemem()<need*1048576) return `Se necesitan ${need} MiB libres para cargar la red neuronal.`;
    return undefined;
  }

  app.get('/api/practice/agents',async(req,res)=>{
    const format=typeof req.query.format==='string' ? req.query.format : DEFAULT_FORMAT;
    if(!rule(format)?.practice) return res.status(400).json({failure:'La práctica no está disponible en ese reglamento.'});
    const heuristic={id:'heuristic',label:'IA por reglas',available:true,default:true};
    if(!rule(format)?.ai) return res.json([heuristic,{id:'neural',label:'Red neuronal',available:false,
      reason:'Este reglamento no tiene rival neuronal.'}]);
    const report=await neuralReport(format);
    const failed=Array.isArray(report.checks) ? (report.checks as {ok:boolean,name:string,detail:string}[]).filter(c=>!c.ok) : [];
    const source=(report.model as {source?:{run?:string,version?:number}}|null)?.source;
    res.json([heuristic,{id:'neural',label:'Red neuronal'+(source ? ` · ${source.run} v${source.version}` : ''),available:report.ok===true,
      needMiB:Math.round(neuralNeedMiB(report.runtime)),
      reason:report.ok===true ? undefined : failed.map(c=>c.name+': '+c.detail).join('; ') || 'No se pudo comprobar el modelo.',
      runtime:report.runtime,checked_ms:report.wall_ms,rss_mb:report.rss_mb,checks:Array.isArray(report.checks) ? report.checks.length : 0}]);
  });

  // Señalar un fallo sin interrumpir la partida ni revelar nada: solo se guarda el turno (34).
  app.post('/api/practice/mark',express.json({limit:'1kb'}),(req,res)=>{
    const {session,turn,on}=req.body ?? {};
    if(!child || session!==token) return res.status(410).json(lost(session));
    if(!Number.isInteger(turn) || turn<0 || turn>Number(seen?.turn) || typeof on!=='boolean') return res.status(400).json({failure:'Turno inválido.'});
    if(on) marks.add(turn); else marks.delete(turn);
    return res.json({marks:[...marks]});
  });

  app.post('/api/practice',express.json({limit:'2kb'}),async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    if(busy) return res.status(409).json({failure:'Turno en curso.'});
    const {index,own,selection,session,stop,resume,rematch,step}=req.body;
    let format:string=req.body.format ?? DEFAULT_FORMAT;
    let rival:Rival=req.body.rival==='neural' ? 'neural' : 'heuristic';
    if(req.body.rival!==undefined && req.body.rival!=='neural' && req.body.rival!=='heuristic') return res.status(400).json({failure:'Rival desconocido.'});
    if(req.body.copilot!==undefined && typeof req.body.copilot!=='boolean') return res.status(400).json({failure:'Copiloto inválido.'});
    let copilot=req.body.copilot===true;
    // Encender o apagar el copiloto (13) en la práctica activa, sin jugar.
    const toggle=typeof req.body.copilot==='boolean' && index===undefined && own===undefined && !rematch && selection===undefined && !stop && !resume;
    busy=true;
    try {
      let teams:string[]|undefined;
      if(toggle) {
        if(!child || session!==token || !last) return res.status(410).json(lost(session));
        if(copilot && !last.copilot) {
          if(!rule(last.format)?.ai) return res.status(400).json({failure:'Este reglamento no tiene red neuronal para el copiloto.'});
          const why=await neuralReady(last.format);
          if(why) return res.status(503).json({failure:why});
        }
        last.copilot=copilot;
      } else if(index!==undefined || own!==undefined || rematch) {
        // Una práctica nueva sustituye a la activa solo si la pide quien tiene su sesión.
        if(child && session!==token) return res.status(409).json({failure:'Ya hay una práctica activa. Ciérrala antes de iniciar otra.'});
        if(rematch) {
          if(!last || session!==last.session) return res.status(410).json({failure:'No hay una partida anterior para la revancha.'});
          teams=last.teams;
          format=last.format;
          rival=last.rival;
          copilot=last.copilot;
        } else if(index!==undefined) {
          if(typeof format!=='string' || !rule(format)?.practice) return res.status(400).json({failure:'La práctica no está disponible en ese reglamento.'});
          const list=pool(format);
          if(!Number.isInteger(index)||!list[index]) return res.sendStatus(400);
          const rival=(index+1+Math.floor(Math.random()*(list.length-1)))%list.length;
          teams=[list[index]![1],list[rival]![1]];
        } else {
          // Versión guardada por el editor: se practica solo si superó la validación de su reglamento.
          const saved=typeof own?.id==='string' ? store.version(own.id,own.version===undefined ? undefined : Number(own.version)) : undefined;
          if(!saved) return res.status(404).json({failure:'No se encuentra la versión guardada.'});
          format=saved.format;
          if(!rule(format)?.practice) return res.status(400).json({failure:'La práctica no está disponible en '+(rule(format)?.label ?? format)+'.'});
          if(!saved.valid) return res.status(400).json({failure:'Corrige los errores de validación antes de practicar.'});
          const size=mechanics(format).teamSize;
          if(saved.packed.split(']').length!==size) return res.status(400).json({failure:`La práctica necesita ${size} Pokémon.`});
          const list=pool(format);
          teams=[saved.packed,list[Math.floor(Math.random()*list.length)]![1]];
        }
        if(rival==='neural' && !rule(format)?.ai) return res.status(400).json({failure:'Este reglamento no tiene rival neuronal.'});
        if(copilot && !rule(format)?.ai) copilot=false;
        if(rival==='neural' || copilot) {
          const why=await neuralReady(format);
          if(why) return res.status(503).json({failure:why});
        } else if(freemem()<768*1048576) throw Error('Se necesitan 768 MiB libres para practicar.');
        close();
        token=randomUUID();
        last={session:token,teams,format,rival,copilot};
        const worker=fork('sim/practice.cjs',[],{execArgv:['--max-old-space-size=160']});
        child=worker;
        worker.once('exit',()=>{if(child===worker) close('La partida se interrumpió porque el simulador local se cerró. Puedes pedir la revancha.');});
      } else if(!child || session!==token) {
        if(stop) return res.json({ended:true});
        return res.status(410).json(lost(session));
      }
      if(stop) {const review=close('Abandonaste la partida.');return res.json({ended:true,rematch:true,...(review ? {review} : {})});}
      clearTimeout(idle);
      const worker=child!;
      const result=await new Promise<Record<string,unknown>>((resolve,reject)=>{
        // Arrancar la red puede tardar (WSL en frío); cada turno, hasta dos decisiones del rival y una del copiloto.
        const neural=last?.rival==='neural' || last?.copilot;
        const timeout=setTimeout(()=>fail(),neural ? (teams || toggle ? 100000 : 30000) : 15000);
        function cleanup(){
          clearTimeout(timeout);
          worker.off('exit',fail).off('error',fail).off('message',receive);
        }
        function fail(){cleanup();reject(Error('El simulador local no responde.'));}
        function receive(msg:Record<string,unknown>){cleanup();resolve(msg);}
        worker.once('exit',fail).once('error',fail).once('message',receive);
        worker.send(teams ? {teams,format,rival,copilot} : toggle ? {copilot} : resume ? {peek:true} : {selection,step:Number.isInteger(step) ? step : undefined});
      });
      // El registro (con los comandos del rival) se queda en el servidor.
      const {record:kept,teams:mounted,...visible}=result;
      // Se guardan los equipos tal como los montó el simulador, para poder reproducir la partida.
      if(teams && last && Array.isArray(mounted)) last.teams=mounted as string[];
      if(kept) record=kept as PracticeRecord;
      if(last && !visible.failure) last.copilot=Boolean(visible.copilot);
      if(teams) rivals=species(visible.foes);
      if(!visible.failure) seen=visible;
      const current=token;
      if(visible.ended) {
        const flagged=[...marks];                 // cerrar la práctica las archiva y las borra
        const review=close('La partida terminó.');
        return res.json({...visible,session:current,rematch:true,marks:flagged,...(review ? {review} : {})});
      }
      if(visible.failure) {close();return res.json({...visible,session:current});}
      res.json({...visible,session:current,marks:[...marks]});
      idle=setTimeout(()=>close('La partida caducó por inactividad. Puedes pedir la revancha.'),idleMs);
    } catch(e) {
      close('La partida se interrumpió por un error del simulador.');
      res.status(503).json({failure:e instanceof Error ? e.message : 'Error del simulador'});
    } finally {busy=false;}
  });

  // Revisión posterior (12). La partida guardada no cambia: cada consulta la reproduce con su semilla.
  const reviewBody=express.json({limit:'8kb'});
  const findReview=(id:string,res:Response)=>{
    const review=reviews.get(id);
    if(!review) res.status(404).json({failure:'La partida guardada no existe.'});
    return review;
  };
  app.get('/api/reviews',(_req,res)=>{
    try {res.json(reviews.list());} catch(e) {teamFailure(res,e);}
  });
  app.get('/api/reviews/:id',async(req,res)=>{
    try {
      const review=findReview(req.params.id,res);
      if(!review) return;
      const {teams:_teams,record:_record,...meta}=review;
      res.json({...meta,...await reviewTool(review,{op:'timeline'})});
    } catch(e) {teamFailure(res,e);}
  });
  app.post('/api/reviews/:id/analyze',reviewBody,async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    try {
      const review=findReview(req.params.id,res);
      if(review) res.json(await reviewTool(review,{op:'analyze',step:req.body.step}));
    } catch(e) {teamFailure(res,e);}
  });
  app.post('/api/reviews/:id/branch',reviewBody,async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    const {step,selections,rival}=req.body;
    try {
      const review=findReview(req.params.id,res);
      if(review) res.json(await reviewTool(review,{op:'branch',step,selections,rival}));
    } catch(e) {teamFailure(res,e);}
  });
  app.delete('/api/reviews/:id',(req,res)=>{
    try {res.json({removed:reviews.remove(req.params.id)});} catch(e) {teamFailure(res,e);}
  });

  // Enseñar a la IA (34). Solo prácticas ya cerradas: aquí sí se muestra el equipo de la IA.
  const findGame=(id:string,res:Response)=>{
    const game=lessons.game(id);
    if(!game) res.status(404).json({failure:'La partida no está en el archivo.'});
    return game;
  };
  app.get('/api/teach',(_req,res)=>{
    try {res.json(lessons.list());} catch(e) {teamFailure(res,e);}
  });
  app.get('/api/teach/summary',(_req,res)=>{
    try { res.json(lessons.summary()); } catch { res.status(500).json({failure:'No se pudo leer el archivo de enseñanza.'}); }
  });
  app.get('/api/teach/:id',async(req,res)=>{
    try {
      const game=findGame(req.params.id,res);
      if(!game) return;
      const meta=lessons.list().find(g=>g.id===req.params.id);
      res.json({...meta,...await teachTool(game,{op:'timeline'}),lessons:lessons.lessons(req.params.id)});
    } catch(e) {teamFailure(res,e);}
  });
  app.post('/api/teach/:id',reviewBody,(req,res)=>{
    if(typeof req.body?.usePlayer!=='boolean') return res.sendStatus(400);
    try {
      if(!lessons.usePlayer(req.params.id,req.body.usePlayer)) return res.status(404).json({failure:'La partida no está en el archivo.'});
      return res.json({usePlayer:req.body.usePlayer});
    } catch(e) {return teamFailure(res,e);}
  });
  app.post('/api/teach/:id/lessons',reviewBody,async(req,res)=>{
    if(!req.is('application/json') || !req.body) return res.sendStatus(400);
    const {step,selection,reason='otro',note=''}=req.body;
    if(!REASONS.includes(reason) || typeof note!=='string' || note.length>500) return res.status(400).json({failure:'Motivo o nota no válidos (hasta 500 caracteres).'});
    try {
      const game=findGame(req.params.id,res);
      if(!game) return;
      const out=await teachTool(game,{op:'check',step,selection}) as {step:number,turn:number,cmd:string,labels:string[],same:boolean};
      lessons.teach(req.params.id,{step:out.step,turn:out.turn,cmd:out.cmd,labels:out.labels,verdict:out.same?'good':'fix',reason,note:note.trim()});
      res.json(lessons.lessons(req.params.id));
    } catch(e) {teamFailure(res,e);}
  });
  // Equipos completos y daño de cada ataque en una decisión. Solo partidas terminadas: las que están en el archivo.
  app.get('/api/teach/:id/steps/:step/teams',async(req,res)=>{
    const slot=(value:unknown)=>value===undefined?undefined:Number(value);
    try {
      const game=findGame(req.params.id,res);
      if(!game) return;
      const {you,ai}=req.query;
      res.json(await teachTool(game,{op:'teams',step:Number(req.params.step),
        use:{...(you!==undefined && {you:slot(you)}),...(ai!==undefined && {ai:slot(ai)})}}));
    } catch(e) {teamFailure(res,e);}
  });
  app.delete('/api/teach/:id/lessons/:step',(req,res)=>{
    try {lessons.forget(req.params.id,Number(req.params.step));res.json(lessons.lessons(req.params.id));} catch(e) {teamFailure(res,e);}
  });
  app.delete('/api/teach/:id',(req,res)=>{
    try {res.json({removed:lessons.remove(req.params.id)});} catch(e) {teamFailure(res,e);}
  });

  // Copiloto en directo (13, 15). El conector del navegador del jugador envía sus salas de combate con su petición
  // privada; un proceso aparte (sim/live.cjs) sigue cada sala, aplica las reglas de asistencia y consulta el modelo.
  // El conector se autentica con un token local; nada sale de este equipo.
  const tokenFile=process.env.VGC_COPILOT_TOKEN ?? 'data/copilot-token';
  let copilotToken='';
  function liveToken() {
    if(copilotToken) return copilotToken;
    try { const saved=readFileSync(tokenFile,'utf8').trim(); if(saved.length>=32) return copilotToken=saved; } catch { /* se crea */ }
    mkdirSync(dirname(tokenFile),{recursive:true});
    writeFileSync(tokenFile,copilotToken=randomUUID()+randomUUID(),{mode:0o600});
    return copilotToken;
  }
  let live:ChildProcess|undefined, liveIdle:NodeJS.Timeout|undefined, liveQueue:Promise<unknown>=Promise.resolve();
  let liveLoaded='';          // reglamento cuya red tiene ya cargada el proceso en directo: no hace falta más memoria
  process.once('exit',()=>live?.kill());
  function liveCall(msg:Record<string,unknown>):Promise<Record<string,unknown>> {
    const run=()=>new Promise<Record<string,unknown>>((resolve,reject)=>{
      if(!live) {
        const started=fork('sim/live.cjs',[],{execArgv:['--max-old-space-size=200']});
        started.once('exit',()=>{if(live===started){live=undefined;liveLoaded='';}});
        // Proceso auxiliar: no mantiene vivo al servidor por sí solo (lo mantiene el puerto HTTP).
        started.unref();
        started.channel?.unref();
        live=started;
      }
      const worker=live;
      worker.channel?.ref();
      const timer=setTimeout(()=>{cleanup();reject(Error('El copiloto en directo no responde.'));},msg.op==='review' ? 120000 : 20000);
      function cleanup(){clearTimeout(timer);worker.off('message',receive).off('exit',gone);worker.channel?.unref();}
      function gone(){cleanup();reject(Error('El copiloto en directo se cerró.'));}
      function receive(m:Record<string,unknown>){cleanup();liveLoaded=typeof m.loaded==='string' ? m.loaded : '';resolve(m);}
      worker.once('message',receive).once('exit',gone);
      worker.send(msg);
    });
    const next=liveQueue.then(run,run);
    liveQueue=next.catch(()=>undefined);
    clearTimeout(liveIdle);
    liveIdle=setTimeout(()=>{live?.kill();live=undefined;liveLoaded='';},30*60000);
    liveIdle.unref();
    return next;
  }
  /** Motivo por el que no se puede cargar la red del reglamento de una sala. */
  async function liveReady(room:string) {
    if(!live) return 'Esa sala ya no está abierta en el copiloto.';
    const seen=(await liveCall({op:'view'})).rooms as {room:string,format:string}[]|undefined;
    const format=seen?.find(r=>r.room===room)?.format;
    if(!format || !rule(format)?.ai) return 'No hay red neuronal para esa sala.';
    return liveLoaded===format ? undefined : neuralReady(format);
  }
  const loopback=(ip?:string)=>ip==='127.0.0.1' || ip==='::1' || ip==='::ffff:127.0.0.1';
  const liveFailure=(res:Response,e:unknown)=>res.status(503).json({failure:e instanceof Error ? e.message : 'Error del copiloto en directo'});
  // Solo desde este equipo: el conector y el panel hablan con 127.0.0.1.
  app.use('/api/copilot',(req,res,next)=>loopback(req.socket.remoteAddress) ? next() : res.sendStatus(403));
  app.get('/api/copilot/connector.user.js',(req,res)=>{
    res.type('application/javascript').set('Cache-Control','no-store')
      .send(connectorScript(`http://127.0.0.1:${req.socket.localPort}`,liveToken()));
  });
  app.post('/api/copilot/live',express.json({limit:'2mb'}),async(req,res)=>{
    if(req.get('x-vgc-token')!==liveToken()) return res.sendStatus(403);
    const messages=req.body?.messages;
    if(!Array.isArray(messages) || messages.length>500 || !messages.every((m:unknown)=>typeof m==='string')) return res.sendStatus(400);
    try { await liveCall({op:'ingest',host:String(req.body.host ?? '').slice(0,100),messages}); res.json({ok:true}); }
    catch(e) { liveFailure(res,e); }
  });
  app.get('/api/copilot/live',async(_req,res)=>{
    if(!live) return res.json({connected:false,rooms:[]});
    try { const out=await liveCall({op:'view'}); res.json({connected:true,rooms:out.rooms ?? []}); }
    catch(e) { liveFailure(res,e); }
  });
  app.post('/api/copilot/live/allow',express.json({limit:'2kb'}),async(req,res)=>{
    const {room,ok}=req.body ?? {};
    if(typeof room!=='string' || typeof ok!=='boolean') return res.sendStatus(400);
    try {
      if(ok) { const why=await liveReady(room); if(why) return res.status(503).json({failure:why}); }
      const out=await liveCall({op:'allow',room,ok});
      if(out.failure) return res.status(409).json(out);
      res.json({connected:true,rooms:out.rooms ?? []});
    } catch(e) { liveFailure(res,e); }
  });
  app.post('/api/copilot/live/review',express.json({limit:'2kb'}),async(req,res)=>{
    const {room}=req.body ?? {};
    if(typeof room!=='string') return res.sendStatus(400);
    try {
      const why=await liveReady(room);
      if(why) return res.status(503).json({failure:why});
      const out=await liveCall({op:'review',room});
      if(out.failure) return res.status(409).json(out);
      res.json(out.review);
    } catch(e) { liveFailure(res,e); }
  });
}
