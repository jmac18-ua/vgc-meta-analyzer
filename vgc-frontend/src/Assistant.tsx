import {useEffect,useState} from 'react'
import TeamEditor,{type Draft} from './assistant/TeamEditor'
import TeamLibrary from './assistant/TeamLibrary'
import DamageCalc,{type CalcPreset} from './assistant/DamageCalc'
import TeamChat,{type ChatPreset} from './assistant/TeamChat'
import PracticeReview,{type ReviewPreset} from './assistant/PracticeReview'
import Copilot,{type CopilotInfo} from './assistant/Copilot'
import Teach,{type TeachPreset} from './assistant/Teach'
import LivePanel from './assistant/LivePanel'

type Team=[string,string]
// Rival activo (11c): por reglas o la red neuronal verificada, con su latencia y memoria.
type RivalInfo={agent:string,label:string,runtime?:string,decisions?:number,model_p50_ms?:number|null,model_p95_ms?:number|null,
  rss_mb?:number|null,start_ms?:number,fallback?:number,rejected?:number,errors?:number,lastError?:string}
type Agent={id:string,label:string,available:boolean,reason?:string,runtime?:string,checked_ms?:number,rss_mb?:number}
type Game={session:string,turn:number,step:number,preview:boolean,ended:boolean,winner:string,rival?:RivalInfo,
  mine:string[],foes:string[],options:string[][],log:string[],error:string,format?:string,stale?:boolean,review?:string,
  aiTurn?:number|null,marks?:number[],rqid?:number|null,copilot?:CopilotInfo|null}
const ms=(n?:number|null)=>n==null?'—':n<10?n.toFixed(1).replace('.',',')+' ms':Math.round(n)+' ms'
// Sesión de práctica guardada para recuperarla tras recargar (11b). El servidor la invalida al caducar.
const SAVED='vgc-practice'
const saved=()=>{try{return localStorage.getItem(SAVED)||''}catch{return ''}}
const save=(session?:string)=>{try{session?localStorage.setItem(SAVED,session):localStorage.removeItem(SAVED)}catch{/* sin almacenamiento */}}
type Format={id:string,label:string,build:boolean,practice:boolean,ai:boolean,teams:number,pending?:string}
const REGG='gen9vgc2024regg'
const styles:Record<string,string>={balanced:'Equilibrio',sun:'Sol',rain:'Lluvia',sand:'Arena','trick-room':'Espacio raro',tailwind:'Viento afín'}
const tera=(p:string[])=>(p[11]||'').split(',')[5]||''
function members(team:Team){return team[1].split(']').map(p=>p.split('|'))}
function names(team:Team){return members(team).map(p=>p[1]||p[0])}
const stats=['HP','Atk','Def','SpA','SpD','Spe']
function exportSet(p:string[]){
  const [name,species,item,ability,moves,nature,evs,,,,level]=p
  return [ (species||name)+' @ '+item,'Ability: '+ability,'Level: '+(level||100),
    ...(tera(p)?['Tera Type: '+tera(p)]:[]),
    'EVs: '+evs.split(',').map((v,i)=>Number(v)?v+' '+stats[i]:'').filter(Boolean).join(' / '),
    nature+' Nature',...moves.split(',').map(m=>'- '+m)].join('\n')
}

export default function Assistant({api,inspect,teaching=false,onTeach}:{api:string,inspect:(name:string)=>void,teaching?:boolean,onTeach?:()=>void}){
  const [lesson,setLesson]=useState<TeachPreset>()
  const [pool,setPool]=useState<Team[]>([])
  const [style,setStyle]=useState('')
  const [core,setCore]=useState<string[]>([])
  const [offset,setOffset]=useState(0)
  const [game,setGame]=useState<Game>()
  const [rematch,setRematch]=useState('')
  const [finished,setFinished]=useState('')
  const [review,setReview]=useState<ReviewPreset>()
  const [live,setLive]=useState(false)
  const [picks,setPicks]=useState<number[]>([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [draft,setDraft]=useState<Draft>()
  const [library,setLibrary]=useState(false)
  const [calc,setCalc]=useState<CalcPreset>()
  const [chat,setChat]=useState<ChatPreset>()
  const [format,setFormat]=useState(REGG)
  const [rival,setRival]=useState<'heuristic'|'neural'>('heuristic')
  const [neural,setNeural]=useState<Agent|'checking'>()
  const [formats,setFormats]=useState<Format[]>([])
  const neuralSupported=format===REGG || !!formats.find(f=>f.id===format)?.ai
  const label=formats.find(f=>f.id===format)?.label || 'Reg. G'
  useEffect(()=>{
    fetch(api+'/own-teams/formats').then(r=>r.ok?r.json():[]).then(setFormats).catch(()=>{})
  },[api])
  useEffect(()=>{
    const controller=new AbortController()
    setPool([]);setError('')
    fetch(api+'/teams-local'+(format===REGG?'':'?format='+encodeURIComponent(format)),{signal:controller.signal}).then(async r=>{
      if(!r.ok) throw Error()
      setPool(await r.json())
    }).catch(()=>{if(!controller.signal.aborted)setError('No se pudo cargar la colección de equipos de '+label+'.')})
    return ()=>controller.abort()
  },[api,format])
  useEffect(()=>{const session=saved(); if(session) submit({session,resume:true})},[api])
  const matches=pool.filter(t=>(!style || style===t[0]) && core.every(n=>names(t).includes(n)))
  const team=matches[offset%matches.length]
  const available=[...new Set(matches.flatMap(names))].filter(n=>!core.includes(n)).sort()
  // La comprobación del modelo arranca Python (y WSL en Windows): solo se hace si se elige la red.
  async function chooseRival(next:'heuristic'|'neural'){
    setRival(next)
    if(next!=='neural' || (neural && neural!=='checking' && neural.available)) return
    setNeural('checking')
    try{
      const list:Agent[]=await fetch(api+'/practice/agents?format='+encodeURIComponent(format)).then(r=>r.ok?r.json():[])
      const found=list.find(a=>a.id==='neural')
      setNeural(found||{id:'neural',label:'Red neuronal',available:false,reason:'No se pudo comprobar el modelo.'})
      if(!found?.available) setRival('heuristic')
    }catch{setNeural({id:'neural',label:'Red neuronal',available:false,reason:'No se pudo comprobar el modelo.'});setRival('heuristic')}
  }
  const start=(action:Record<string,unknown>)=>submit(rival==='neural'?{...action,rival}:action)
  async function submit(action:{session?:string}&Record<string,unknown>){
    const session=action.session ?? game?.session
    setBusy(true);setError('')
    let response:Response
    try{
      response=await fetch(api+'/practice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,...action})})
    }catch{
      // Sin respuesta: la partida sigue en el servidor. Reenviar es seguro porque cada acción lleva su paso.
      setError('Se perdió la conexión con el simulador local. Vuelve a intentarlo: la acción no se aplicará dos veces.')
      setBusy(false);return
    }
    try{
      const next=await response.json().catch(()=>({failure:'Respuesta no válida del simulador.'}))
      if(response.status===410 || next.failure && response.ok){
        setGame(undefined);save()
        setRematch(next.rematch && session?session:'');setFinished(next.review||'')
      }
      if(!response.ok || next.failure) throw Error(next.failure || 'Acción inválida')
      if(!next.mine){setGame(undefined);save();setRematch(next.rematch && session?session:'');setFinished(next.review||'');return}
      setGame(next);setRematch('');setFinished('')
      save(next.ended?undefined:next.session)
      if(!game || next.step!==game.step || next.preview!==game.preview || next.session!==game.session) setPicks(next.preview?[]:[0,0])
    }catch(e){setError(e instanceof Error?e.message:'No se pudo conectar al simulador.')}
    finally{setBusy(false)}
  }
  // Señalar un fallo no revela nada ni gasta el turno: la corrección se hace al terminar (34).
  async function mark(turn:number,on:boolean){
    if(!game) return
    setError('')
    try{
      const response=await fetch(api+'/practice/mark',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:game.session,turn,on})})
      const data=await response.json()
      if(!response.ok) throw Error(data.failure)
      setGame(g=>g && {...g,marks:data.marks})
    }catch{setError('No se pudo marcar el turno. Puedes corregirlo igualmente al terminar la partida.')}
  }
  const correct=()=>{if(!game)return;setLesson({key:Date.now(),id:game.review});setRematch(game.session);setFinished(game.review||'');setGame(undefined);save();onTeach?.()}
  const aiTurn=game?.aiTurn
  const marked=aiTurn!=null && !!game?.marks?.includes(aiTurn)
  return <section className="sd-card sd-work">
    {error && (game || !teaching) && <p role="alert" className="sd-note">{error}</p>}
    {game ? <>
      <div className="sd-tools"><h2>{game.ended?(game.winner?'Victoria de '+game.winner:'Empate'):game.preview?'Elige cuatro Pokémon':'Turno '+game.turn}</h2>
      <div className="vgc-actions">
        {game.ended && <button className="sd-button" disabled={busy} onClick={()=>submit({rematch:true})}>Revancha con el mismo equipo</button>}
        {game.ended && game.review && <button className={teaching?'sd-button':'sd-link'} onClick={correct}>Corregir a la IA</button>}
        {game.ended && game.review && !teaching && <button className="sd-link" onClick={()=>{setReview({key:Date.now(),id:game.review});setRematch(game.session);setGame(undefined);save()}}>Revisar esta partida</button>}
        <button className={game.ended?'sd-link':'sd-button'} disabled={busy} onClick={()=>{if(game.ended){setRematch(game.session);setGame(undefined);save()}else submit({stop:true})}}>{game.ended?'Volver a equipos':'Abandonar práctica'}</button>
      </div></div>
      <h3>Rival · {game.rival?.label||'IA por reglas'}{game.format && game.format!==REGG?' · '+(formats.find(f=>f.id===game.format)?.label||game.format):''}</h3><p>{game.foes.join('  /  ')}</p>
      {game.rival?.agent==='neural' && <p className="vgc-hint">Modelo verificado antes de cargarlo{game.rival.runtime?' · '+game.rival.runtime:''} · {game.rival.decisions??0} {game.rival.decisions===1?'decisión':'decisiones'} · {ms(game.rival.model_p50_ms)} por decisión (p95 {ms(game.rival.model_p95_ms)}) · {game.rival.rss_mb==null?'—':String(game.rival.rss_mb).replace('.',',')} MB
        {(game.rival.fallback??0)>0 && <> · {game.rival.fallback} {game.rival.fallback===1?'turno':'turnos'} por reglas ({game.rival.rejected} rechazadas, {game.rival.errors} sin respuesta{game.rival.lastError?': '+game.rival.lastError:''})</>}</p>}
      {!game.ended && (game.format??REGG)===REGG && (game.copilot?.on
        ? <Copilot info={game.copilot} rqid={game.rqid} busy={busy} onMark={selection=>setPicks(selection)} onOff={()=>submit({copilot:false})}/>
        : <p className="vgc-hint"><button className="sd-link" disabled={busy} onClick={()=>submit({copilot:true})}>{busy?'Cargando…':'Activar el copiloto'}</button> · Sugerencias de la red neuronal verificada para tus turnos (necesita memoria libre para cargar el modelo).</p>)}
      {game.preview ? <>
        <h3>Tu equipo · Los dos primeros salen al campo</h3>
        <div className="sd-grid">{game.mine.map((name,i)=><button key={i} aria-pressed={picks.includes(i)}
          onClick={()=>setPicks(picks.includes(i)?picks.filter(n=>n!==i):picks.length<4?[...picks,i]:picks)}>
          {picks.includes(i)?(picks.indexOf(i)+1)+' · ':''}{name.split(' · ')[0]}</button>)}</div>
      </> : <>
        <h3>Tu equipo</h3>
        <div className="sd-grid">{game.mine.map((name,i)=><label key={i}>{i>=2?'Reserva · ':''}{name}
          {game.options[i] && <select value={picks[i]} onChange={e=>setPicks(picks.map((v,j)=>j===i?Number(e.target.value):v))}>
            {game.options[i].map((o,j)=><option key={j} value={j}>{o}</option>)}</select>}</label>)}</div>
      </>}
      {game.error && <p role="alert" className="sd-note">{game.error}</p>}
      {!game.ended && <button className="sd-button" disabled={busy || (game.preview && picks.length!==4)} onClick={()=>submit({selection:picks,step:game.step})}>{game.preview?'Empezar combate':'Confirmar acciones'}</button>}
      {!game.ended && aiTurn!=null && <p className="vgc-hint"><button className="sd-link" aria-pressed={marked} disabled={busy} onClick={()=>mark(aiTurn,!marked)}>
        {marked?'✓ Fallo marcado':'Marcar fallo de la IA'} · {aiTurn?'turno '+aiTurn:'selección inicial'}</button>{marked?' · Podrás corregirlo al terminar.':''}</p>}
      <ol>{game.log.map((line,i)=><li key={i}>{line}</li>)}</ol>
    </> : !teaching && !draft && !library && !calc && !chat && !review && !live && <>
      {rematch && <p className="sd-note">¿Otra vez contra el mismo rival? <button className="sd-link" disabled={busy} onClick={()=>submit({session:rematch,rematch:true})}>Revancha con el mismo equipo</button>
        {finished && <> · <button className="sd-link" onClick={()=>setReview({key:Date.now(),id:finished})}>Revisar la partida</button></>}</p>}
      <h2>Crear equipo · {label}</h2>
      <p>Elige una estrategia y fija los Pokémon que quieras conservar. El asistente completa los seis puestos con propuestas de la colección local.</p>
      <p><button className="sd-link" onClick={()=>setDraft({key:Date.now()})}>Importar o crear un equipo propio →</button> · <button className="sd-link" onClick={()=>setLibrary(true)}>Mis equipos guardados →</button> · <button className="sd-link" onClick={()=>setChat({key:Date.now(),format})}>Construir conversando →</button> · <button className="sd-link" onClick={()=>setCalc({key:Date.now(),format})}>Calculadora de daño →</button> · <button className="sd-link" onClick={()=>setReview({key:Date.now()})}>Revisar prácticas →</button></p>
      <div className="sd-grid">
        <label>Reglamento<select value={format} disabled={busy || neural==='checking'} onChange={e=>{setFormat(e.target.value);setCore([]);setStyle('');setOffset(0);setNeural(undefined);setRival('heuristic')}}>
          {(formats.length?formats.filter(f=>f.build && f.teams>0):[{id:REGG,label:'Reg. G'}]).map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
        <label>Estrategia<select value={style} onChange={e=>{setStyle(e.target.value);setOffset(0)}}>
          <option value="">Cualquiera</option>{Object.entries(styles).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
        <label>Fijar Pokémon<select value="" onChange={e=>{if(e.target.value)setCore([...core,e.target.value]);setOffset(0)}}>
          <option value="">Selecciona una especie</option>{available.map(n=><option key={n}>{n}</option>)}</select></label>
      </div>
      {core.map(n=><button className="sd-link" key={n} onClick={()=>{setCore(core.filter(x=>x!==n));setOffset(0)}}>{n} × </button>)}
      {!team ? <p>{pool.length?'Sin coincidencias. Quita un Pokémon o cambia la estrategia.':error?'':'Cargando equipos…'}</p> : <>
        <div className="sd-tools"><h2>{styles[team[0]]} · {offset%matches.length+1} de {matches.length}</h2>
        <button disabled={matches.length<2} className="sd-link" onClick={()=>setOffset(offset+1)}>Otra propuesta →</button></div>
        <div className="sd-grid">{members(team).map(p=><article key={p[0]}>
          <button className="sd-link" onClick={()=>inspect(p[1]||p[0])}>{p[1]||p[0]}</button>
          <p>{p[2]} · {p[3]}</p><p>{p[5]}{tera(p)?' · Tera '+tera(p):''}</p>
          <p>{p[4].split(',').join(' · ')}</p>
        </article>)}</div>
        <details><summary>Ver EVs y copiar equipo para Showdown</summary>
          <textarea aria-label="Equipo para Showdown" readOnly rows={10} value={members(team).map(exportSet).join('\n\n')} onFocus={e=>e.target.select()}/></details>
        <button className="sd-link" onClick={()=>setDraft({key:Date.now(),packed:team[1],format})}>Editar este equipo</button> · <button className="sd-link" onClick={()=>setChat({key:Date.now(),packed:team[1],format})}>Mejorar conversando</button>
        <h3>Partida de prueba</h3>
        <div className="sd-grid"><label>Rival<select value={rival} disabled={busy || neural==='checking'} onChange={e=>chooseRival(e.target.value as 'heuristic'|'neural')}>
          <option value="heuristic">IA por reglas (predeterminado)</option>
          <option value="neural" disabled={!neuralSupported || (!!neural && neural!=='checking' && !neural.available)}>{neural && neural!=='checking' && neural.available?neural.label:'Red neuronal'}{!neuralSupported?' · no disponible':format!==REGG?' · experimental':''}</option>
        </select></label></div>
        {neural==='checking' && <p className="vgc-hint">Comprobando el modelo neuronal (reglamento, huella de la observación y salidas de referencia)…</p>}
        {neural && neural!=='checking' && !neural.available && <p className="sd-note">Red neuronal no disponible: {neural.reason}</p>}
        <p>{rival==='neural'?'Simulador local de dobles contra la red neuronal entrenada en '+label+', comprobada antes de cargarla. Si no responde o Showdown rechaza su jugada, ese turno decide la IA por reglas y se indica.':'Simulador local de dobles contra una IA por reglas que prioriza potencia y eficacia de tipos.'} La práctica caduca tras 10 minutos sin actuar.</p>
        <button className="sd-button" disabled={busy || neural==='checking'} onClick={()=>start(format===REGG?{index:pool.indexOf(team)}:{index:pool.indexOf(team),format})}>{busy?(rival==='neural'?'Cargando la red neuronal…':'Preparando…'):'Practicar con este equipo'}</button>
      </>}
    </>}
    {teaching && <div hidden={!!game}><Teach api={api} preset={lesson} playing={busy||!!game} error={error} onPlay={action=>{setLesson(undefined);submit(action)}}/></div>}
    <div hidden={teaching}>
    {draft && <div hidden={!!game}><TeamEditor api={api} draft={draft} busy={busy}
      onPractice={own=>start({own})} onClose={()=>setDraft(undefined)}/></div>}
    {review && !draft && <div hidden={!!game}><PracticeReview api={api} preset={review} onClose={()=>setReview(undefined)}/></div>}
    {chat && !draft && !review && <div hidden={!!game || !!calc}><TeamChat api={api} preset={chat} onClose={()=>setChat(undefined)}
      onEdit={(packed,f)=>setDraft({key:Date.now(),packed,format:f})}/></div>}
    {calc && !draft && !review && <div hidden={!!game}><DamageCalc api={api} preset={calc} onClose={()=>setCalc(undefined)}/></div>}
    {library && !draft && !calc && !chat && !review && <div hidden={!!game}><TeamLibrary api={api} busy={busy} onClose={()=>setLibrary(false)}
      onNew={()=>setDraft({key:Date.now()})} onOpen={(id,version)=>setDraft({key:Date.now(),own:{id,...(version===undefined?{}:{version})}})}
      onPractice={own=>start({own})}/></div>}
    </div>
    {live && !game && !teaching && <LivePanel api={api} onClose={()=>setLive(false)}/>}
    {!teaching && <footer>{live ? 'Copiloto en partidas reales de Showdown' : <button className="sd-link" onClick={()=>setLive(true)}>Copiloto en partidas reales de Showdown →</button>}</footer>}
  </section>
}
