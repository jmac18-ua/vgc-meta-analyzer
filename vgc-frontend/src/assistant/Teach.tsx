import {useEffect,useState} from 'react'

// Enseñar a la IA (34). Jugar contra ella, señalar sus fallos y guardar la jugada correcta con lo que ella sabía entonces.
type Mon={name:string,hp:number,status:string,active:boolean,item:string,ability:string,moves:string[]}
type Step={step:number,turn:number,preview:boolean,kind:'preview'|'move'|'switch',ai:Mon[],you:string[],options:string[][],chosen:string[],chosenIndex:number[],log:string[]}
type Lesson={step:number,turn:number,labels:string[],verdict:'fix'|'good',reason:string,note:string}
type Item={id:string,saved:string,format:string,label:string,trainable:boolean,reason:string,marks:number[],usePlayer:boolean,fixes:number,goods:number,
  summary:{turns:number,winner:string,ended:boolean,mine:string[],foes:string[],rival?:string}}
type Detail=Item&{steps:Step[],lessons:Lesson[]}
type Format={id:string,label:string,practice:boolean,ai:boolean,teams:number}
export type TeachPreset={key:number,id?:string}

const REASONS:[string,string][]=[['objetivo','Objetivo equivocado'],['proteccion','Protección o seguridad'],['cambio','Cambio de Pokémon'],['velocidad','Control de velocidad'],
  ['mecanica','Megaevolución o Tera'],['seleccion','Selección inicial'],['otro','Otro']]
const when=(iso:string)=>new Date(iso).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'})
const outcome=(s:Item['summary'])=>!s.ended?'Sin terminar':s.winner==='Tú'?'Ganaste':s.winner?'Ganó la IA':'Empate'
const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many)
const title=(s:Step)=>s.preview?'Vista previa':(s.kind==='switch'?'Sustitución · turno ':'Turno ')+s.turn

export default function Teach({api,preset,playing,error:outer,onPlay}:{api:string,preset?:TeachPreset,playing:boolean,error:string,onPlay:(action:Record<string,unknown>)=>void}){
  const [list,setList]=useState<Item[]>()
  const [formats,setFormats]=useState<Format[]>([])
  const [format,setFormat]=useState('')
  const [pool,setPool]=useState<[string,string][]>([])
  const [team,setTeam]=useState('')
  const [rival,setRival]=useState<'neural'|'heuristic'>('neural')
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
  useEffect(()=>{
    call<Format[]>('/own-teams/formats').then(all=>{
      const usable=all.filter(f=>f.practice)
      setFormats(usable)
      setFormat(f=>f||[...usable].reverse().find(x=>x.ai)?.id||usable[0]?.id||'')
    }).catch(()=>setError('No se pudieron cargar los reglamentos.'))
  },[api])
  useEffect(()=>{if(playing) return; refresh(); if(preset?.id) openGame(preset.id); else setDetail(undefined)},[preset?.key,playing])
  useEffect(()=>{
    if(!format) return
    let live=true
    setPool([]);setTeam('')
    call<[string,string][]>('/teams-local?format='+encodeURIComponent(format)).then(p=>{if(live)setPool(p)}).catch(()=>{if(live)setError('No hay equipos disponibles de ese reglamento.')})
    return ()=>{live=false}
  },[format])
  const info=formats.find(f=>f.id===format)
  const opponent=info?.ai?rival:'heuristic'
  const play=()=>onPlay({index:team===''?Math.floor(Math.random()*pool.length):Number(team),format,...(opponent==='neural'?{rival:'neural'}:{})})

  const step=detail?.steps[current]
  const lesson=detail?.lessons.find(l=>l.step===current)
  const teach=(selection:number[])=>detail && guard(async()=>{
    const lessons=await call<Lesson[]>(`/teach/${detail.id}/lessons`,{step:current,selection,reason,note})
    setDetail({...detail,lessons})
    setSaved(lessons.find(l=>l.step===current)?.verdict==='good'?'Guardada como buena jugada.':'Corrección guardada.')
  })
  const forget=()=>detail && guard(async()=>setDetail({...detail,lessons:await call<Lesson[]>(`/teach/${detail.id}/lessons/${current}`,undefined,'DELETE')}))
  const remove=(id:string)=>window.confirm('Se borrarán la partida y sus correcciones del archivo de enseñanza. No se puede deshacer.') &&
    guard(async()=>{await call('/teach/'+id,undefined,'DELETE');setList(await call<Item[]>('/teach'))})
  const usePlayer=(on:boolean)=>detail && guard(async()=>{await call('/teach/'+detail.id,{usePlayer:on});setDetail({...detail,usePlayer:on})})
  const changed=step && (step.preview?picks.length===4:picks.some((p,i)=>p!==step.chosenIndex[i]))

  if(!detail || !step) {
    const fixes=list?.reduce((n,g)=>n+g.fixes,0)||0, goods=list?.reduce((n,g)=>n+g.goods,0)||0
    return <div className="vgc-editor vgc-teach">
      <h2>Juega contra la IA y corrígela</h2>
      <p>Durante la partida puedes marcar los turnos en los que la IA falle. Al terminar, eliges qué debería haber hecho.</p>
      {(error||outer) && <p role="alert" className="sd-note">{error||outer}</p>}
      <div className="sd-grid">
        <label>Reglamento<select value={format} disabled={playing} onChange={e=>setFormat(e.target.value)}>{formats.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
        <label>Rival<select value={opponent} disabled={playing} onChange={e=>setRival(e.target.value as 'neural'|'heuristic')}>
          <option value="neural" disabled={!info?.ai}>Red neuronal{info && !info.ai?' · no disponible':''}</option><option value="heuristic">IA por reglas</option></select></label>
        <label>Tu equipo<select value={team} disabled={playing} onChange={e=>setTeam(e.target.value)}><option value="">Al azar</option>
          {pool.map(([,packed],i)=><option key={i} value={i}>{packed.split(']').map(p=>p.split('|')).map(p=>p[1]||p[0]).join(', ')}</option>)}</select></label>
      </div>
      <button className="sd-button" disabled={playing||!pool.length} onClick={play}>{playing?'Preparando la partida…':'Jugar contra la IA'}</button>
      <h3>Partidas para enseñar</h3>
      {list && list.length>0 && <p><strong>{plural(fixes,'corrección','correcciones')}</strong> y {plural(goods,'buena jugada','buenas jugadas')} en {plural(list.length,'partida','partidas')}. La IA las aprende en el siguiente entrenamiento, no al instante.</p>}
      {!list ? <p>Cargando…</p> : !list.length ? <p>Todavía no hay partidas. Aquí aparecerán todas tus prácticas con al menos un turno jugado.</p> :
        <ul className="vgc-library">{list.map(g=><li key={g.id}>
          <div><strong>{outcome(g.summary)}</strong> · {g.label} · {plural(g.summary.turns,'turno','turnos')} · {when(g.saved)} · {g.summary.rival==='neural'?'Red neuronal':'IA por reglas'}</div>
          <div className="vgc-hint">{g.summary.mine.join(', ')} contra {g.summary.foes.join(', ')}</div>
          <div className="vgc-hint">{[g.marks.length&&plural(g.marks.length,'turno marcado','turnos marcados'),g.fixes&&plural(g.fixes,'corrección','correcciones'),
            g.goods&&plural(g.goods,'buena jugada','buenas jugadas')].filter(Boolean).join(' · ')||'Sin corregir'}{g.trainable?'':' · Este reglamento no tiene red que entrenar'}</div>
          <p className="vgc-actions"><button className="sd-link" disabled={busy} onClick={()=>openGame(g.id)}>Corregir jugadas</button>
            <button className="sd-link" disabled={busy} onClick={()=>remove(g.id)}>Borrar</button></p></li>)}</ul>}
    </div>
  }
  return <div className="vgc-editor vgc-teach">
    <div className="sd-tools"><h2>{outcome(detail.summary)} · {detail.label}</h2><button className="sd-link" onClick={()=>{setDetail(undefined);refresh()}}>← Todas las partidas</button></div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    <div className="vgc-teach-body">
      <nav aria-label="Decisiones de la IA"><ol>{detail.steps.map(s=>{
        const l=detail.lessons.find(x=>x.step===s.step)
        return <li key={s.step}><button aria-current={s.step===current?'step':undefined} disabled={busy} onClick={()=>show(detail,s.step)}>
          <span>{title(s)}</span>{l?<b className={l.verdict}>{l.verdict==='fix'?'Corregida':'Buena'}</b>:detail.marks.includes(s.turn)?<b className="mark">Marcado</b>:null}</button></li>})}</ol></nav>
      <section aria-label="Decisión de la IA">
        <h3>{title(step)}</h3>
        <p><strong>La IA eligió:</strong> {step.chosen.join(' · ')}</p>
        <p><strong>Veía de ti:</strong> {step.you.join(' / ')}</p>
        <details open={step.preview}><summary>Equipo de la IA en ese momento</summary><ul>{step.ai.map((m,i)=><li key={i}><strong>{m.name}</strong>{step.preview?'':` · ${m.hp} %${m.status?' '+m.status:''}${m.active?' · en el campo':''}`} · {[m.item,m.ability].filter(Boolean).join(' · ')}<br/><span className="vgc-hint">{m.moves.join(' · ')}</span></li>)}</ul></details>
        <details open={!step.preview}><summary>Qué pasó después</summary><ol>{step.log.map((l,i)=><li key={i}>{l}</li>)}</ol></details>
        <h4>¿Qué debería haber hecho?</h4>
        {lesson && <p className="sd-note">{lesson.verdict==='fix'?'Tu corrección: ':'Marcada como buena: '}{lesson.labels.join(' · ')} <button className="sd-link" disabled={busy} onClick={forget}>Quitar</button></p>}
        {step.preview ? <><p className="vgc-hint">Elige cuatro en orden. Los dos primeros salen al campo.</p>
          <div className="sd-grid">{step.ai.map((m,i)=><button key={i} aria-pressed={picks.includes(i)} onClick={()=>setPicks(picks.includes(i)?picks.filter(n=>n!==i):picks.length<4?[...picks,i]:picks)}>
            {picks.includes(i)?(picks.indexOf(i)+1)+' · ':''}{m.name}</button>)}</div></> :
          <div className="sd-grid">{step.options.map((opts,i)=><label key={i}>{step.ai[i]?.name||'Hueco '+(i+1)}<select value={picks[i]??0} disabled={opts.length<2} onChange={e=>setPicks(picks.map((v,j)=>j===i?Number(e.target.value):v))}>
            {opts.map((o,k)=><option key={k} value={k}>{o}{k===step.chosenIndex[i]?' (lo que hizo)':''}</option>)}</select></label>)}</div>}
        <div className="sd-grid"><label>Tipo de fallo<select value={reason} onChange={e=>setReason(e.target.value)}>{REASONS.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <label>Por qué (opcional)<input value={note} maxLength={500} placeholder="Se iba a proteger…" onChange={e=>setNote(e.target.value)}/></label></div>
        <p className="vgc-hint">La IA aprende de la jugada que elijas. El tipo y la nota te sirven a ti para ver qué fallos se repiten.</p>
        <div className="vgc-actions"><button className="sd-button" disabled={busy||!changed} onClick={()=>teach(picks)}>{busy?'Guardando…':'Guardar corrección'}</button>
          <button className="sd-link" disabled={busy||step.chosenIndex.includes(-1)} onClick={()=>teach(step.chosenIndex)}>Fue una buena jugada</button><span role="status">{saved}</span></div>
      </section>
    </div>
    <label className="vgc-check"><input type="checkbox" checked={detail.usePlayer} disabled={busy} onChange={e=>usePlayer(e.target.checked)}/>Usar también mis jugadas de esta partida como ejemplo</label>
    {!detail.trainable && <p className="vgc-hint">{detail.label} no tiene red propia. Las correcciones se guardan, pero no se pueden usar para entrenar.</p>}
  </div>
}
