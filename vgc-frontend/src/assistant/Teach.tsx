import {useEffect,useState} from 'react'
import PokemonSprite from '../PokemonSprite'
import Actions,{describe,type Act} from './Actions'
import Robot from './Robot'

// Enseñar a la IA (34). Jugar contra ella, señalar sus fallos y guardar la jugada correcta con lo que ella sabía entonces.
type Mon={name:string,hp:number,status:string,active:boolean,item:string,ability:string,moves:string[]}
type Step={step:number,turn:number,preview:boolean,kind:'preview'|'move'|'switch',ai:Mon[],you:string[],acts:Act[][],chosen:string[],chosenIndex:number[],log:string[]}
type Lesson={step:number,turn:number,labels:string[],verdict:'fix'|'good',reason:string,note:string}
type Item={id:string,saved:string,format:string,label:string,trainable:boolean,reason:string,marks:number[],usePlayer:boolean,fixes:number,goods:number,
  summary:{turns:number,winner:string,ended:boolean,mine:string[],foes:string[],rival?:string}}
type Detail=Item&{steps:Step[],lessons:Lesson[]}
export type TeachPreset={key:number,id?:string}

const REASONS:[string,string][]=[['objetivo','Objetivo equivocado'],['proteccion','Protección o seguridad'],['cambio','Cambio de Pokémon'],['velocidad','Control de velocidad'],
  ['mecanica','Megaevolución o Tera'],['seleccion','Selección inicial'],['otro','Otro']]
const when=(iso:string)=>new Date(iso).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'})
const outcome=(s:Item['summary'])=>!s.ended?'Sin terminar':s.winner==='Tú'?'Ganaste':s.winner?'Ganó la IA':'Empate'
const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many)
const title=(s:Step)=>s.preview?'Vista previa':(s.kind==='switch'?'Sustitución · turno ':'Turno ')+s.turn

export default function Teach({api,preset,onPlay,onReview}:{api:string,preset?:TeachPreset,onPlay:()=>void,onReview:()=>void}){
  const [list,setList]=useState<Item[]>()
  const [detail,setDetail]=useState<Detail>()
  const [current,setCurrent]=useState(0)
  const [picks,setPicks]=useState<number[]>([])
  const [reason,setReason]=useState('otro')
  const [note,setNote]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [saved,setSaved]=useState('')

  async function call<T>(path:string,body?:object,method=body?'POST':'GET'):Promise<T>{
    const response=await fetch(api+path,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined})
    const data=await response.json().catch(()=>({failure:'Respuesta no válida.'}))
    if(!response.ok || data.failure) throw Error(data.failure||'No se pudo completar la operación.')
    return data
  }
  async function guard(task:()=>Promise<void>){setBusy(true);setError('');setSaved('');try{await task()}catch(e){setError(e instanceof Error?e.message:'Error inesperado')}finally{setBusy(false)}}
  const refresh=()=>guard(async()=>setList(await call<Item[]>('/teach')))
  function show(data:Detail,n:number){
    const s=data.steps[n], old=data.lessons.find(l=>l.step===n)
    setCurrent(n);setReason(old?.reason||(s?.preview?'seleccion':'otro'));setNote(old?.note||'');setSaved('')
    // Las acciones parten de lo que jugó la IA. La selección inicial empieza vacía porque el orden importa.
    setPicks(s?.preview?[]:s?.chosenIndex.map(i=>Math.max(0,i))||[])
  }
  const openGame=(id:string)=>guard(async()=>{
    const data=await call<Detail>('/teach/'+id)
    setDetail(data)
    const marked=data.steps.find(s=>data.marks.includes(s.turn) && (s.turn===0)===s.preview)
    show(data,marked?marked.step:Math.min(1,Math.max(0,data.steps.length-1)))
  })
  useEffect(()=>{refresh();if(preset?.id) openGame(preset.id);else setDetail(undefined)},[preset?.key])

  const step=detail?.steps[current]
  const lesson=detail?.lessons.find(l=>l.step===current)
  const teach=(selection:number[])=>detail && guard(async()=>{
    const lessons=await call<Lesson[]>(`/teach/${detail.id}/lessons`,{step:current,selection,reason,note})
    setDetail({...detail,lessons})
    setSaved(lessons.find(l=>l.step===current)?.verdict==='good'?'¡Anotado! Guardada como buena jugada.':'¡Apuntado! Lo aprenderé en el próximo entrenamiento.')
  })
  const forget=()=>detail && guard(async()=>setDetail({...detail,lessons:await call<Lesson[]>(`/teach/${detail.id}/lessons/${current}`,undefined,'DELETE')}))
  const remove=(id:string)=>window.confirm('Se borrarán la partida y sus correcciones del archivo de enseñanza. No se puede deshacer.') &&
    guard(async()=>{await call('/teach/'+id,undefined,'DELETE');setList(await call<Item[]>('/teach'))})
  const usePlayer=(on:boolean)=>detail && guard(async()=>{await call('/teach/'+detail.id,{usePlayer:on});setDetail({...detail,usePlayer:on})})
  const changed=step && (step.preview?picks.length===4:picks.some((p,i)=>p!==step.chosenIndex[i]))

  if(!detail || !step) {
    const fixes=list?.reduce((n,g)=>n+g.fixes,0)||0, goods=list?.reduce((n,g)=>n+g.goods,0)||0
    return <div className="vgc-teach">
      <div className="vgc-title vgc-page"><Robot size={96}/><div><h1>Enseñar a la IA</h1><p>Elige una partida y dime qué debería haber hecho.</p></div>
        <div className="vgc-actions"><button className="sd-button" onClick={onPlay}>Jugar otra partida</button><button className="sd-link" onClick={onReview}>Revisar mis jugadas</button></div></div>
      {error && <p role="alert" className="sd-note">{error}</p>}
      {list && list.length>0 && <p><strong>{plural(fixes,'corrección','correcciones')}</strong> y {plural(goods,'buena jugada','buenas jugadas')} en {plural(list.length,'partida','partidas')}. Las aprenderé en el próximo entrenamiento, no al instante.</p>}
      {!list ? <p>{error?'':'Cargando…'}</p> : !list.length ? <div className="vgc-panel"><p>Todavía no hay partidas. Aquí aparecerán todas las que juegues con al menos un turno.</p></div> :
        <ul className="vgc-games">{list.map(g=><li key={g.id} className="vgc-panel">
          <div className="vgc-title"><h3>{outcome(g.summary)}</h3><small>{when(g.saved)}</small></div>
          <div className="vgc-mini">{g.summary.mine.map((n,i)=><span key={i} title={n}><PokemonSprite name={n}/></span>)}</div>
          <p className="vgc-hint">{g.label} · {plural(g.summary.turns,'turno','turnos')} · {g.summary.rival==='neural'?'Red neuronal':'IA por reglas'}{g.trainable?'':' · Este reglamento no tiene red que entrenar'}</p>
          <p>{[g.marks.length&&plural(g.marks.length,'turno marcado','turnos marcados'),g.fixes&&plural(g.fixes,'corrección','correcciones'),
            g.goods&&plural(g.goods,'buena jugada','buenas jugadas')].filter(Boolean).join(' · ')||'Sin corregir'}</p>
          <div className="vgc-actions"><button className="vgc-second" disabled={busy} onClick={()=>openGame(g.id)}>Corregir</button>
            <button className="sd-link" disabled={busy} onClick={()=>remove(g.id)}>Borrar</button></div></li>)}</ul>}
    </div>
  }
  const names=step.ai.filter(m=>m.active).map(m=>m.name)
  const did=step.preview?step.chosen:step.acts.map((l,i)=>describe(l[step.chosenIndex[i]]))
  return <div className="vgc-teach">
    <div className="vgc-title vgc-page"><Robot size={96}/><div><h1>Enséñame la jugada buena</h1><p>{outcome(detail.summary)} · {detail.label} · {plural(detail.marks.length,'turno marcado','turnos marcados')} y {plural(detail.lessons.length,'jugada enseñada','jugadas enseñadas')}</p></div>
      <button className="sd-link" onClick={()=>{setDetail(undefined);refresh()}}>← Todas las partidas</button></div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    <div className="vgc-teach-body">
      <nav className="vgc-panel" aria-label="Decisiones de la IA"><ol>{detail.steps.map(s=>{
        const l=detail.lessons.find(x=>x.step===s.step)
        return <li key={s.step}><button aria-current={s.step===current?'step':undefined} disabled={busy} onClick={()=>show(detail,s.step)}>
          <span>{title(s)}</span>{l?<b className={l.verdict}>{l.verdict==='fix'?'Corregida':'Buena'}</b>:detail.marks.includes(s.turn)?<b className="mark">Marcado</b>:null}</button></li>})}</ol></nav>
      <section aria-label="Decisión de la IA">
        <div className="vgc-pair"><div className="vgc-panel warm"><h3>Lo que hizo la IA</h3><ul className="vgc-bench">{step.preview?<li>{did[0]}</li>:did.map((d,i)=><li key={i}>{names[i] && <PokemonSprite name={names[i]}/>}<span><strong>{names[i]||'Hueco '+(i+1)}</strong>{d}</span></li>)}</ul></div>
          <div className="vgc-panel"><h3>Lo que veía de ti</h3><ul className={'vgc-bench'+(step.preview?' six':'')}>{step.you.filter(y=>y!=='—').map((y,i)=>{const [name,...rest]=y.split(' · ');return <li key={i}><PokemonSprite name={name}/><span><strong>{name}</strong>{rest.join(' · ')}</span></li>})}</ul></div></div>
        <div className="vgc-panel vgc-more"><details open={step.preview}><summary>Equipo de la IA en ese momento</summary><ul className="vgc-bench">{step.ai.map((m,i)=><li key={i}><PokemonSprite name={m.name}/><span><strong>{m.name}{step.preview?'':` · ${m.hp} %${m.status?' '+m.status:''}${m.active?' · en el campo':''}`}</strong>{[m.item,m.ability].filter(Boolean).join(' · ')}<br/>{m.moves.join(', ')}</span></li>)}</ul></details>
          <details><summary>Qué pasó después</summary><ol className="vgc-log">{step.log.map((l,i)=><li key={i} className={/^Turno/.test(l)?'turn':l.startsWith('Rival')?'foe':''}>{l}</li>)}</ol></details></div>
        <h2>¿Qué debería haber hecho?</h2>
        {lesson && <p className="sd-note">{lesson.verdict==='fix'?'Tu corrección: ':'Marcada como buena: '}{lesson.labels.join(' · ')} <button className="sd-link" disabled={busy} onClick={forget}>Quitar</button></p>}
        {step.preview ? <><p>Elige cuatro en orden. Los dos primeros salen al campo.</p>
          <div className="vgc-cards">{step.ai.map((m,i)=>{const n=picks.indexOf(i);return <button key={i} aria-pressed={n>=0} disabled={busy} onClick={()=>setPicks(n>=0?picks.filter(x=>x!==i):picks.length<4?[...picks,i]:picks)}>
            <PokemonSprite name={m.name}/><span><strong>{m.name}</strong></span>{n>=0 && <b>{n+1}</b>}</button>})}</div></> :
          step.acts.map((acts,i)=>acts.length>1 && <fieldset key={current+'-'+i} className="vgc-panel"><legend>{names[i]||'Hueco '+(i+1)} de la IA</legend>
            <Actions acts={acts} value={picks[i]} other={step.acts[1-i]?.[picks[1-i]]} done={step.chosenIndex[i]} disabled={busy} onPick={n=>setPicks(picks.map((v,j)=>j===i?n:v))}/></fieldset>)}
        <div className="vgc-fields"><label>Tipo de fallo<select value={reason} onChange={e=>setReason(e.target.value)}>{REASONS.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <label>¿Por qué? (opcional)<input value={note} maxLength={500} placeholder="Se iba a proteger…" onChange={e=>setNote(e.target.value)}/></label></div>
        <div className="vgc-actions"><button className="sd-button" disabled={busy||!changed} onClick={()=>teach(picks)}>{busy?'Guardando…':'Guardar corrección'}</button>
          <button className="vgc-second" disabled={busy||step.chosenIndex.includes(-1)} onClick={()=>teach(step.chosenIndex)}>Fue una buena jugada</button><strong role="status">{saved}</strong></div>
        <p className="vgc-hint">Aprendo de la jugada que elijas. El tipo y la nota te sirven a ti para ver qué fallos se repiten.</p>
      </section>
    </div>
    <label className="vgc-check"><input type="checkbox" checked={detail.usePlayer} disabled={busy} onChange={e=>usePlayer(e.target.checked)}/>Usar también mis jugadas de esta partida como ejemplo</label>
    {!detail.trainable && <p className="vgc-hint">{detail.label} no tiene red propia. Las correcciones se guardan, pero no se pueden usar para entrenar.</p>}
  </div>
}
