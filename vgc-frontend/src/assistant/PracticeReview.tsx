import {useEffect,useState} from 'react'

// Revisión posterior de prácticas (12). La partida guardada no cambia: el servidor la reproduce con su semilla
// para mostrar cada decisión, evaluarla con lo que se sabía y probar otras líneas.
type Summary={id:string,saved:string,format:string,reason:string,summary:{turns:number,winner:string,ended:boolean,mine:string[],foes:string[],rival?:string}}
type View={turn:number,preview:boolean,ended:boolean,winner:string,mine:string[],foes:string[]}
type Step=View&{step:number,options:string[][],chosen:string[],chosenIndex:number[],log:string[]}
type Detail=Summary&{steps:Step[],result:View}
type Flag={severity:'error'|'posible',basis:'hecho'|'hipótesis',message:string}
type Option={label:string,kind:string,expected?:number,ko?:number,targets?:{target:string,immune?:boolean,range?:number[],ko?:number}[]}
type Analysis={step:number,preview?:boolean,slots:{pokemon:string,chosen:string,options:Option[],flags:Flag[]}[],assumptions:string[]}
type Branch={original:{chosen:string[],log:string[],after:View},turns:(View&{chosen:string[],log:string[],rival:string})[],options:string[][],preview:boolean,note:string}
export type ReviewPreset={key:number,id?:string}

const when=(iso:string)=>new Date(iso).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'})
const outcome=(s:Summary['summary'])=>!s.ended?'Sin terminar':s.winner==='Tú'?'Victoria':s.winner?'Derrota':'Empate'

export default function PracticeReview({api,preset,onClose}:{api:string,preset?:ReviewPreset,onClose:()=>void}){
  const [list,setList]=useState<Summary[]>([])
  const [detail,setDetail]=useState<Detail>()
  const [current,setCurrent]=useState(0)
  const [analysis,setAnalysis]=useState<Analysis>()
  const [line,setLine]=useState<number[][]>([])
  const [draft,setDraft]=useState<number[]>([])
  const [rival,setRival]=useState<'same'|'ai'>('same')
  const [branch,setBranch]=useState<Branch>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')

  async function call<T>(path:string,body?:object,method=body?'POST':'GET'):Promise<T>{
    const response=await fetch(api+path,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined})
    const data=await response.json().catch(()=>({failure:'Respuesta no válida.'}))
    if(!response.ok || data.failure) throw Error(data.failure||'No se pudo completar la revisión.')
    return data
  }
  async function guard(task:()=>Promise<void>){setBusy(true);setError('');try{await task()}catch(e){setError(e instanceof Error?e.message:'Error inesperado')}finally{setBusy(false)}}
  const refresh=()=>guard(async()=>setList(await call<Summary[]>('/reviews')))
  const open=(id:string)=>guard(async()=>{
    const data=await call<Detail>('/reviews/'+id)
    setDetail(data);pick(data,Math.min(1,data.steps.length-1))
  })
  function pick(data:Detail,n:number){
    setCurrent(n);setAnalysis(undefined);setBranch(undefined);setLine([])
    setDraft([...data.steps[n].chosenIndex])
  }
  useEffect(()=>{refresh();if(preset?.id) open(preset.id)},[preset?.key])

  const step=detail?.steps[current]
  const choices=branch?branch.options:step?.options||[]
  const previewChoice=branch?branch.preview:step?.preview
  const analyze=()=>detail && guard(async()=>setAnalysis(await call<Analysis>(`/reviews/${detail.id}/analyze`,{step:current})))
  const simulate=(next:number[][])=>detail && guard(async()=>{
    const data=await call<Branch>(`/reviews/${detail.id}/branch`,{step:current,selections:next,rival})
    setLine(next);setBranch(data);setDraft(data.preview?[0,1,2,3]:data.options.map(()=>0))
  })
  const remove=(id:string)=>guard(async()=>{await call(`/reviews/${id}`,undefined,'DELETE');setDetail(undefined);setList(await call<Summary[]>('/reviews'))})

  if(!detail) return <div className="vgc-editor vgc-review">
    <div className="sd-tools"><h2>Revisar prácticas</h2><button className="sd-link" onClick={onClose}>← Volver</button></div>
    <p>Las prácticas con al menos un turno se guardan al terminar, abandonar o caducar (las 30 más recientes), fuera del historial público.</p>
    {error && <p role="alert" className="sd-note">{error}</p>}
    {!list.length ? <p>{busy?'Cargando…':'Todavía no hay prácticas guardadas.'}</p> :
      <ul className="vgc-library">{list.map(r=><li key={r.id}>
        <div><strong>{outcome(r.summary)}</strong> · {r.summary.turns} turnos · {when(r.saved)}</div>
        <div className="vgc-hint">{r.summary.mine.join(', ')} contra {r.summary.foes.join(', ')}{r.summary.rival==='neural'?' · rival: red neuronal':''}</div>
        <div className="vgc-hint">{r.reason}</div>
        <span className="vgc-actions"><button className="sd-link" disabled={busy} onClick={()=>open(r.id)}>Revisar</button>
          <button className="sd-link" disabled={busy} onClick={()=>remove(r.id)}>Borrar</button></span>
      </li>)}</ul>}
  </div>

  return <div className="vgc-editor vgc-review">
    <div className="sd-tools"><h2>Revisión · {outcome(detail.summary)} en {detail.summary.turns} turnos</h2>
      <button className="sd-link" onClick={()=>{setDetail(undefined);refresh()}}>← Prácticas guardadas</button></div>
    <p className="vgc-hint">Partida guardada el {when(detail.saved)}. Ninguna consulta la modifica: se reproduce con la misma semilla.</p>
    {error && <p role="alert" className="sd-note">{error}</p>}
    <ol className="vgc-steps">{detail.steps.map(s=><li key={s.step}>
      <button className={'sd-link'+(s.step===current?' on':'')} aria-current={s.step===current} onClick={()=>pick(detail,s.step)}>
        {s.preview?'Vista previa':'Turno '+s.turn}: {s.chosen.join(' · ')}</button></li>)}</ol>
    {step && <section aria-label="Decisión seleccionada">
      <h3>{step.preview?'Vista previa':'Turno '+step.turn} · lo que veías</h3>
      <p><strong>Tus Pokémon:</strong> {step.mine.join(' / ')}</p>
      <p><strong>Rival:</strong> {step.foes.join(' / ')}</p>
      <p><strong>Elegiste:</strong> {step.chosen.join(' · ')}</p>
      <details open><summary>Qué pasó</summary><ol>{step.log.map((l,i)=><li key={i}>{l}</li>)}</ol></details>

      {!step.preview && <>
        <h3>Análisis con lo que sabías</h3>
        {!analysis ? <button className="sd-link" disabled={busy} onClick={analyze}>Analizar esta decisión</button> : <>
          {analysis.slots.map((slot,i)=><div key={i} className="vgc-alt">
            <h4>{slot.pokemon} · {slot.chosen}</h4>
            {slot.flags.length ? <ul>{slot.flags.map((f,k)=><li key={k} className={'vgc-flag '+f.severity}>
              {f.severity==='error'?'Error':'Posible error'} ({f.basis}): {f.message}</li>)}</ul> : <p className="vgc-hint">Sin errores detectados con la información disponible.</p>}
            <details><summary>Opciones evaluadas</summary><table className="vgc-table"><thead><tr><th>Opción</th><th>Daño esperado</th><th>Derrota</th></tr></thead>
              <tbody>{slot.options.map((o,k)=><tr key={k} className={o.label===slot.chosen?'on':''}><td>{o.label}</td>
                <td>{o.kind==='move'?(o.targets||[]).map(t=>t.immune?t.target+': inmune':`${t.target}: ${t.range?.[0]}–${t.range?.[1]} %`).join('; ')||'—':o.kind==='status'?'Estado':o.kind==='switch'?'Cambio':o.kind==='ally'?'Aliado':'—'}</td>
                <td>{o.kind==='move' && o.ko!==undefined?Math.round(100*o.ko)+' %':''}</td></tr>)}</tbody></table></details>
          </div>)}
          <ul className="vgc-hint">{analysis.assumptions.map((a,i)=><li key={i}>{a}</li>)}</ul>
        </>}
      </>}

      <h3>Probar otra línea</h3>
      <p className="vgc-hint">Repite este turno con la misma semilla y otra elección. Con la elección original se obtiene exactamente lo que pasó.</p>
      {branch && <div className="vgc-compare">
        <div><h4>Partida original</h4><p>{branch.original.chosen.join(' · ')}</p><ol>{branch.original.log.map((l,i)=><li key={i}>{l}</li>)}</ol>
          <p className="vgc-hint">Después: {branch.original.after.mine.join(' / ')} · Rival: {branch.original.after.foes.join(' / ')}</p></div>
        <div><h4>Tu línea</h4>{branch.turns.map((t,k)=><div key={k}><p><strong>{t.chosen.join(' · ')}</strong> <span className="vgc-hint">· Rival: {t.rival}</span></p>
          <ol>{t.log.map((l,i)=><li key={i}>{l}</li>)}</ol>
          <p className="vgc-hint">Después: {t.mine.join(' / ')} · Rival: {t.foes.join(' / ')}{t.ended?` · ${t.winner==='Tú'?'Ganas':t.winner?'Pierdes':'Empate'}`:''}</p></div>)}</div>
        <p className="vgc-hint">{branch.note}</p>
      </div>}
      {!(branch?.turns.at(-1)?.ended) && <div className="vgc-actions">
        {previewChoice ? <span className="vgc-hint">Usa la misma vista previa o elige otra línea desde un turno.</span> :
          choices.map((opts,i)=><label key={i}>{branch?'Siguiente acción':'Acción'} {i+1}
            <select value={draft[i]??0} onChange={e=>setDraft(draft.map((v,j)=>j===i?Number(e.target.value):v))}>
              {opts.map((o,k)=><option key={k} value={k}>{o}</option>)}</select></label>)}
        <label>Rival<select value={rival} disabled={!!branch} onChange={e=>setRival(e.target.value as 'same'|'ai')}>
          <option value="same">Repite su acción si es legal</option><option value="ai">IA por reglas</option></select></label>
        <button className="sd-button" disabled={busy || (previewChoice && !step.preview)} onClick={()=>simulate([...line,draft])}>{busy?'Simulando…':branch?'Jugar el siguiente turno':'Simular este turno'}</button>
        {branch && <button className="sd-link" disabled={busy} onClick={()=>{setBranch(undefined);setLine([]);setDraft([...step.chosenIndex])}}>Reiniciar línea</button>}
      </div>}
    </section>}
  </div>
}
