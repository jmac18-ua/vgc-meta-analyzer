import {useEffect,useRef,useState} from 'react'

// Construcción en conversación (10). El servidor (/api/build → sim/builder.cjs) interpreta cada petición y
// devuelve el estado actualizado y dos alternativas legales. Aquí se guarda la conversación y el historial
// para aceptar, rechazar y deshacer.
type Format={id:string,label:string,build:boolean,teams:number}
type BuildState={packed?:string,keep:string[],style:string,threats:string[],exclude:string[],avoid:string[],speed:string}
type Alternative={packed:string,text:string,added:string[],removed:string[],score:number,
  explanations:{synergy:string[],speed:string[],damage:string[],meta?:string[],weaknesses?:string[]},outside?:string[],changes?:string[]}
// Análisis del equipo frente al meta (sim/meta.cjs): debilidades de tipo, funciones que faltan y cruces calculados.
type Analysis={notes:string[],source:{month:string,cutoff:number,battles:number}|null}
type Turn={role:'user'|'assistant',text:string,alternatives?:Alternative[],understood?:string[],before?:number,analysis?:Analysis,decided?:Record<number,'accepted'|'rejected'>}
type Snapshot={state:BuildState,turns:Turn[]}
export type ChatPreset={key:number,format?:string,packed?:string}

const EMPTY:BuildState={keep:[],style:'',threats:[],exclude:[],avoid:[],speed:''}
const THREAT:Record<string,string>={rain:'lluvia',sun:'sol',sand:'arena',snow:'nieve','trick-room':'espacio raro',tailwind:'viento afín'}
const species=(packed?:string)=>packed?packed.split(']').map(p=>{const f=p.split('|');return f[1]||f[0]}):[]
const EXAMPLES=['Quiero un equipo de sol con Charizard','Añade Rillaboom','Me gana siempre Incineroar','Quiero Sorpresa y más velocidad','Mantén estos dos y mejora el cruce contra lluvia']

export default function TeamChat({api,preset,onEdit,onClose}:{api:string,preset?:ChatPreset,
  onEdit:(packed:string,format:string)=>void,onClose:()=>void}){
  const [formats,setFormats]=useState<Format[]>([])
  const [format,setFormat]=useState(preset?.format||'gen9vgc2024regg')
  const [state,setState]=useState<BuildState>({...EMPTY,packed:preset?.packed})
  const [turns,setTurns]=useState<Turn[]>([])
  const [history,setHistory]=useState<Snapshot[]>([])
  const [selected,setSelected]=useState<number[]>([])
  const [message,setMessage]=useState('')
  const [working,setWorking]=useState(false)
  const [error,setError]=useState('')
  const end=useRef<HTMLDivElement>(null)
  useEffect(()=>{fetch(api+'/own-teams/formats').then(r=>r.ok?r.json():[]).then(setFormats).catch(()=>{})},[api])
  useEffect(()=>{
    if(!preset) return
    setFormat(preset.format||'gen9vgc2024regg');setState({...EMPTY,packed:preset.packed});setTurns([]);setHistory([]);setSelected([])
  },[preset?.key])
  useEffect(()=>{end.current?.scrollIntoView?.({block:'nearest'})},[turns.length])
  const team=species(state.packed)
  const latest=[...turns].reverse().find(t=>t.alternatives?.length)
  const remember=()=>setHistory(h=>[...h.slice(-29),{state,turns}])
  const decide=(list:Turn[],n:number,how:'accepted'|'rejected')=>list.map(t=>t===latest?{...t,decided:{...t.decided,[n]:how}}:t)

  async function send(text:string){
    if(!text.trim()) return
    setWorking(true);setError('')
    try{
      const response=await fetch(api+'/build',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({format,state,message:text,selected})})
      const data=await response.json().catch(()=>({}))
      if(!response.ok || data.failure) throw Error(data.failure||'No se pudo proponer un equipo.')
      remember()
      setTurns(t=>[...t,{role:'user',text},{role:'assistant',text:data.reply||'',alternatives:data.alternatives,understood:data.understood,before:data.before,analysis:data.analysis}])
      setState(data.state);setMessage('');setSelected([])
    }catch(e){setError(e instanceof Error?e.message:'Error inesperado')}
    finally{setWorking(false)}
  }
  function accept(alt:Alternative,n:number){
    remember()
    setState({...state,packed:alt.packed})
    setTurns(t=>[...decide(t,n,'accepted'),{role:'user',text:`Acepto la alternativa ${n+1}.`},
      {role:'assistant',text:`Equipo actualizado: ${species(alt.packed).join(', ')}.`}])
  }
  function reject(alt:Alternative,n:number){
    remember()
    // Rechazar un cambio de set no veta al Pokémon que ya estaba.
    const fresh=alt.added.filter(name=>!team.includes(name))
    setState({...state,avoid:[...new Set([...state.avoid,...fresh])]})
    setTurns(t=>[...decide(t,n,'rejected'),{role:'user',text:`Rechazo la alternativa ${n+1}.`},
      {role:'assistant',text:`${fresh.length?`No volveré a proponer ${fresh.join(' ni ')} mientras no lo pidas. `:''}Escribe qué quieres cambiar o pide otra propuesta.`}])
  }
  function undo(){
    const last=history[history.length-1]
    if(!last) return
    setState(last.state);setTurns(last.turns);setHistory(history.slice(0,-1));setSelected([])
  }
  function toggleKeep(name:string){
    setState({...state,keep:state.keep.includes(name)?state.keep.filter(k=>k!==name):[...state.keep,name]})
  }
  function restart(){remember();setState({...EMPTY});setTurns([]);setSelected([])}
  const constraints=[...state.keep.map(k=>'Fijado: '+k),...state.threats.map(t=>'Contra '+(THREAT[t]||t.replace(/^species:/,''))),
    ...(state.style?['Estilo: '+(state.style==='balanced'?'equilibrado':THREAT[state.style]||state.style)]:[]),
    ...state.exclude.map(e=>'Sin '+e),...state.avoid.map(e=>'Evitar '+e),...(state.speed?[state.speed==='fast'?'Más rápido':'Más lento']:[])]

  return <div className="vgc-editor vgc-chat">
    <div className="sd-tools"><h2>Construir conversando</h2><button className="sd-link" onClick={onClose}>← Volver</button></div>
    <p>Describe lo que quieres. Se conservan el equipo, los fijados, el estilo, las amenazas y las exclusiones entre mensajes.</p>
    <div className="sd-grid">
      <label>Reglamento<select value={format} disabled={turns.length>0} onChange={e=>{setFormat(e.target.value);setState({...EMPTY})}}>
        {(formats.length?formats.filter(f=>f.build && f.teams>0):[{id:'gen9vgc2024regg',label:'Reg. G'}]).map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
      <div className="vgc-actions">
        <button className="sd-link" disabled={!history.length||working} onClick={undo}>↶ Deshacer</button>
        <button className="sd-link" disabled={working} onClick={restart}>Empezar de cero</button>
        {state.packed && <button className="sd-link" onClick={()=>onEdit(state.packed!,format)}>Abrir en el editor →</button>}
      </div>
    </div>
    <section aria-label="Equipo actual">
      <h3>Equipo actual {team.length?`(${team.length}/6)`:''}</h3>
      {team.length ? <><div className="vgc-chips">{team.map((name,i)=><button key={name+i} aria-pressed={selected.includes(i)}
        className={'vgc-chip'+(selected.includes(i)?' on':'')+(state.keep.includes(name)?' kept':'')}
        onClick={()=>setSelected(selected.includes(i)?selected.filter(x=>x!==i):[...selected,i])}
        onDoubleClick={()=>toggleKeep(name)}>{state.keep.includes(name)?'📌 ':''}{name}</button>)}</div>
        <p className="vgc-hint">Pulsa para marcar «estos»; doble pulsación para fijar o soltar.</p></>
        : <p>Sin equipo: el asistente parte de los Pokémon que nombres y de la colección del reglamento.</p>}
      {constraints.length>0 && <p className="vgc-hint">{constraints.join(' · ')}</p>}
    </section>
    <div className="vgc-turns">
      {turns.map((turn,i)=>turn.role==='user'
        ? <p key={i} className="vgc-turn user">{turn.text}</p>
        : <div key={i} className="vgc-turn">
          {turn.understood && turn.understood.length>0 && <p className="vgc-hint">Entendido: {turn.understood.join(' ')}</p>}
          {turn.text && <p>{turn.text}</p>}
          {turn.analysis && turn.analysis.notes.length>0 && <details className="vgc-alt"><summary>Debilidades del equipo actual frente al meta</summary>
            <ul>{turn.analysis.notes.map((x,k)=><li key={k}>{x}</li>)}</ul>
            {turn.analysis.source && <p className="vgc-hint">Smogon {turn.analysis.source.month}, corte {turn.analysis.source.cutoff}; sets habituales de cada amenaza y daño del simulador.</p>}
          </details>}
          {turn.alternatives?.map((alt,n)=><article key={n} className="vgc-alt">
            <h4>Alternativa {n+1}{turn.before||alt.score?` · cruce ${turn.before} → ${alt.score}`:''}</h4>
            <p><strong>{species(alt.packed).join(' · ')}</strong></p>
            <p>{alt.added.length&&alt.removed.length?'Entra: '+alt.added.join(', '):''}{alt.removed.length?' · Sale: '+alt.removed.join(', '):''}{alt.outside?.length?' · Fuera de la colección: '+alt.outside.join(', '):''}</p>
            {alt.changes && alt.changes.length>0 && <ul>{alt.changes.map((x,k)=><li key={k}>{x}</li>)}</ul>}
            <details open={n===0}><summary>Por qué</summary>
              <h5>Sinergia</h5><ul>{alt.explanations.synergy.map((x,k)=><li key={k}>{x}</li>)}</ul>
              <h5>Velocidad</h5><ul>{alt.explanations.speed.map((x,k)=><li key={k}>{x}</li>)}</ul>
              {alt.explanations.damage.length>0 && <><h5>Daño</h5><ul>{alt.explanations.damage.map((x,k)=><li key={k}>{x}</li>)}</ul></>}
              {alt.explanations.meta && alt.explanations.meta.length>0 && <><h5>Meta</h5><ul>{alt.explanations.meta.map((x,k)=><li key={k}>{x}</li>)}</ul></>}
              {alt.explanations.weaknesses && alt.explanations.weaknesses.length>0 && <><h5>Debilidades frente al meta</h5><ul>{alt.explanations.weaknesses.map((x,k)=><li key={k}>{x}</li>)}</ul></>}
            </details>
            <details><summary>Texto para Showdown</summary><textarea readOnly rows={8} value={alt.text} onFocus={e=>e.target.select()}/></details>
            {turn.decided?.[n] && <p className="vgc-hint">{turn.decided[n]==='accepted'?'✓ Aceptada':'✗ Rechazada'}</p>}
            {turn===latest && !turn.decided?.[n] && !Object.values(turn.decided||{}).includes('accepted') && <div className="vgc-actions">
              <button className="sd-button" disabled={working} onClick={()=>accept(alt,n)}>Aceptar</button>
              <button className="sd-link" disabled={working} onClick={()=>reject(alt,n)}>Rechazar</button>
              <button className="sd-link" onClick={()=>onEdit(alt.packed,format)}>Editar</button>
            </div>}
          </article>)}
        </div>)}
      <div ref={end}/>
    </div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    <form className="vgc-ask" onSubmit={e=>{e.preventDefault();send(message)}}>
      <input aria-label="Petición" value={message} maxLength={500} onChange={e=>setMessage(e.target.value)}
        placeholder="Ej.: mantén estos dos y mejora el cruce contra lluvia"/>
      <button className="sd-button" disabled={working||!message.trim()}>{working?'Pensando…':'Enviar'}</button>
    </form>
    {!turns.length && <p className="vgc-hint vgc-actions">Ejemplos: {EXAMPLES.map(x=><button key={x} className="sd-link" onClick={()=>setMessage(x)}>«{x}»</button>)}</p>}
  </div>
}
