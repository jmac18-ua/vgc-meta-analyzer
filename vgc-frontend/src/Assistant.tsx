import {useEffect,useState} from 'react'
import PokemonSprite from './PokemonSprite'
import TeamEditor,{type Draft} from './assistant/TeamEditor'
import TeamLibrary from './assistant/TeamLibrary'
import DamageCalc,{type CalcPreset} from './assistant/DamageCalc'
import TeamChat,{type ChatPreset} from './assistant/TeamChat'
import PracticeReview,{type ReviewPreset} from './assistant/PracticeReview'
import Battle,{type Game} from './assistant/Battle'
import PlaySetup from './assistant/PlaySetup'
import Robot from './assistant/Robot'
import type {Section} from './assistant/Home'
import Teach,{type TeachPreset} from './assistant/Teach'
import LivePanel from './assistant/LivePanel'

type Team=[string,string]
type Agent={id:string,label:string,available:boolean,reason?:string,runtime?:string,checked_ms?:number,rss_mb?:number}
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

export default function Assistant({api,inspect,section,lesson,go}:{api:string,inspect:(name:string)=>void,
  section:'play'|'teach'|'teams',lesson?:TeachPreset,go:(to:Section,id?:string)=>void}){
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
  const [calc,setCalc]=useState<CalcPreset>()
  const [chat,setChat]=useState<ChatPreset>()
  const [format,setFormat]=useState(REGG)
  const [rival,setRival]=useState<'heuristic'|'neural'>('heuristic')
  const [neural,setNeural]=useState<Agent|'checking'>()
  const [formats,setFormats]=useState<Format[]>([])
  const neuralSupported=format===REGG || !!formats.find(f=>f.id===format)?.ai
  const label=(id?:string)=>formats.find(f=>f.id===(id||REGG))?.label||'Reg. G'
  useEffect(()=>{
    fetch(api+'/own-teams/formats').then(r=>r.ok?r.json():[]).then(setFormats).catch(()=>{})
  },[api])
  useEffect(()=>{
    const controller=new AbortController()
    setPool([]);setError('')
    fetch(api+'/teams-local'+(format===REGG?'':'?format='+encodeURIComponent(format)),{signal:controller.signal}).then(async r=>{
      if(!r.ok) throw Error()
      setPool(await r.json())
    }).catch(()=>{if(!controller.signal.aborted)setError('No se pudo cargar la colección de equipos de '+label(format)+'.')})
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
  // Practicar desde un equipo lleva al apartado de juego. Una partida abierta nunca se sustituye sin avisar.
  function start(action:Record<string,unknown>){
    go('play')
    if(game && !game.ended){setError('Termina o abandona la partida en curso antes de empezar otra.');return}
    submit(rival==='neural'?{...action,rival}:action)
  }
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
      if(!game || next.step!==game.step || next.preview!==game.preview || next.session!==game.session) setPicks(next.preview?[]:next.acts.map((list:unknown[])=>list.length===1?0:-1))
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
  const leave=()=>{if(!game)return;if(game.ended){setRematch(game.session);setFinished(game.review||'');setGame(undefined);save()}else submit({stop:true})}
  const correct=()=>{if(!game)return;const id=game.review;leave();go('teach',id)}
  const tools=!draft && !calc && !chat && !live
  return <section className="vgc-app sd-work">
    {error && <p role="alert" className="sd-note">{error}</p>}
    {section==='play' && (game
      ? <Battle game={game} label={label(game.format)} picks={picks} busy={busy} copilot={(game.format??REGG)===REGG} onPicks={setPicks} onSubmit={submit} onMark={mark} onCorrect={correct} onLeave={leave}/>
      : <><div className="vgc-title vgc-page"><div><h1>Jugar contra la IA</h1><p>Elige con qué juegas. Durante la partida podrás marcar los fallos de la IA.</p></div></div>
        {(rematch||finished) && <div className="vgc-panel warm vgc-bar"><p><strong>{finished?'Partida guardada':'Partida terminada'}</strong>¿Qué quieres hacer con ella?</p><div className="vgc-actions">
          {finished && <button className="sd-button" onClick={()=>go('teach',finished)}>Corregir a la IA</button>}
          {rematch && <button className="vgc-second" disabled={busy} onClick={()=>submit({session:rematch,rematch:true})}>Revancha</button>}
          {finished && <button className="sd-link" onClick={()=>{setReview({key:Date.now(),id:finished});go('teach')}}>Revisar mis jugadas</button>}</div></div>}
        <PlaySetup api={api} busy={busy} onPlay={submit} onTeams={()=>go('teams')}/></>)}
    {section==='teach' && (review
      ? <div className="vgc-panel vgc-sheet"><PracticeReview api={api} preset={review} onClose={()=>setReview(undefined)}/></div>
      : <Teach api={api} preset={lesson} onPlay={()=>go('play')} onReview={()=>setReview({key:Date.now()})}/>)}
    {section==='teams' && <>
      <div className="vgc-title vgc-page"><div><h1>Mis equipos</h1><p>Guarda tus equipos, pide ideas a la IA o comprueba el daño.</p></div></div>
      {draft && <div className="vgc-panel vgc-sheet"><TeamEditor api={api} draft={draft} busy={busy} onPractice={own=>start({own})} onClose={()=>setDraft(undefined)}/></div>}
      {chat && !draft && <div className="vgc-panel vgc-sheet" hidden={!!calc}><TeamChat api={api} preset={chat} onClose={()=>setChat(undefined)} onEdit={(packed,f)=>setDraft({key:Date.now(),packed,format:f})}/></div>}
      {calc && !draft && <div className="vgc-panel vgc-sheet"><DamageCalc api={api} preset={calc} onClose={()=>setCalc(undefined)}/></div>}
      {live && <div className="vgc-panel vgc-sheet"><LivePanel api={api} onClose={()=>setLive(false)}/></div>}
      {tools && <>
        <div className="vgc-tools">
          <button onClick={()=>setChat({key:Date.now(),format})}><Robot size={56}/><span><strong>Crear equipo hablando</strong>Cuéntale a la IA qué buscas</span></button>
          <button onClick={()=>setDraft({key:Date.now()})}><span><strong>Importar o crear</strong>Pega un equipo de Showdown</span></button>
          <button onClick={()=>setCalc({key:Date.now(),format})}><span><strong>Calcular daño</strong>Comprueba si aguantas el golpe</span></button>
          <button onClick={()=>setLive(true)}><span><strong>Copiloto</strong>Sugerencias en partidas permitidas</span></button></div>
        <div className="vgc-panel vgc-sheet"><TeamLibrary api={api} busy={busy} onNew={()=>setDraft({key:Date.now()})} onOpen={(id,version)=>setDraft({key:Date.now(),own:{id,...(version===undefined?{}:{version})}})} onPractice={own=>start({own})}/></div>
        <div className="vgc-panel vgc-sheet"><h2>Ideas de la colección</h2><p>Elige una estrategia y fija los Pokémon que quieras conservar.</p>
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
        <div className="sd-grid">{members(team).map(p=><article key={p[0]}><PokemonSprite name={p[1]||p[0]}/>
          <button className="sd-link" onClick={()=>inspect(p[1]||p[0])}>{p[1]||p[0]}</button>
          <p>{p[2]} · {p[3]}</p><p>{p[5]}{tera(p)?' · Tera '+tera(p):''}</p>
          <p>{p[4].split(',').join(' · ')}</p>
        </article>)}</div>
        <details><summary>Ver EVs y copiar equipo para Showdown</summary>
          <textarea aria-label="Equipo para Showdown" readOnly rows={10} value={members(team).map(exportSet).join('\n\n')} onFocus={e=>e.target.select()}/></details>
        <button className="sd-link" onClick={()=>setDraft({key:Date.now(),packed:team[1],format})}>Editar este equipo</button> · <button className="sd-link" onClick={()=>setChat({key:Date.now(),packed:team[1],format})}>Mejorar conversando</button>
        <h3>Jugar con él</h3>
        <div className="sd-grid"><label>Rival<select value={rival} disabled={busy || neural==='checking'} onChange={e=>chooseRival(e.target.value as 'heuristic'|'neural')}>
          <option value="heuristic">IA por reglas (predeterminado)</option>
          <option value="neural" disabled={!neuralSupported || (!!neural && neural!=='checking' && !neural.available)}>{neural && neural!=='checking' && neural.available?neural.label:'Red neuronal'}{!neuralSupported?' · no disponible':format!==REGG?' · experimental':''}</option>
        </select></label></div>
        {neural==='checking' && <p className="vgc-hint">Comprobando el modelo neuronal (reglamento, huella de la observación y salidas de referencia)…</p>}
        {neural && neural!=='checking' && !neural.available && <p className="sd-note">Red neuronal no disponible: {neural.reason}</p>}
        <button className="sd-button" disabled={busy || neural==='checking'} onClick={()=>start(format===REGG?{index:pool.indexOf(team)}:{index:pool.indexOf(team),format})}>{busy?(rival==='neural'?'Cargando la red neuronal…':'Preparando…'):'Jugar con este equipo'}</button>
      </>}</div>
      </>}
    </>}
  </section>
}
