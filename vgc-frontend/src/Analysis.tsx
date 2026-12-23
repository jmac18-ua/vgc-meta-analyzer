import PokemonSprite from './PokemonSprite'
import {useState} from 'react'

type Usage={name:string,count:number}
type Team={team:string[],date:string,room:string,elo:number|null,bo3:boolean}
type Saved={label:string,teams:Team[]}
export type AnalysisData={
  battles:number,missing:number,unknownFour:number,bo3Rooms:number,usage:Usage[],
  linkedRooms:number,series:{id:string,rooms:number,score:string|null,winner:string|null}[],
  best:Team[],bestBo3:Team[],
  previous:null|{from:string,to:string,battles:number,usage:Usage[]},
  smogonError?:boolean,smogonFormat?:string,
  smogon:{month:string,cutoff:number,battles:number,rows:{species:string,usage:number}[]}[]
}
const rate=(n:number)=> (100*n).toFixed(1).replace('.',',')
const policy='Elo individual descendente, desconocidos al final. Desempate por fecha más reciente, sala y composición en orden alfabético. Una entrada por composición.'

function Collection({teams,label,kind}:{teams:Team[],label:string,kind:string}){
  const key='vgc.observed.'+kind
  const [saved,setSaved]=useState<Saved|null>(()=>{
    try {
      const value=JSON.parse(localStorage.getItem(key) || 'null')
      return typeof value?.label==='string' && Array.isArray(value.teams) &&
        value.teams.every((t:Team)=>Array.isArray(t?.team) && t.team.every(n=>typeof n==='string') &&
          typeof t.date==='string' && typeof t.room==='string' && (t.elo===null || Number.isFinite(t.elo))) ? value : null
    } catch {return null}
  })
  const [limit,setLimit]=useState('10')
  const [error,setError]=useState(false)
  const list=teams.slice(0,Number(limit))
  const render=(rows:Team[])=><ol>{rows.map(t=><li key={t.team.join('|')}>
    <strong>{t.team.map((name,i)=><span key={name}>{i>0 && " · "}<PokemonSprite name={name}/>{name}</span>)}</strong><br/>Elo {t.elo??'desconocido'} · {t.date.slice(0,10)} UTC · {t.bo3?'BO3':'BO1'} · {t.room}
  </li>)}</ol>
  return <details>
    <summary>{kind}</summary>
    <form onSubmit={e=>{
      e.preventDefault()
      const value={label:label+' · '+kind+' · Top '+limit+' · Guardado '+new Date().toISOString(),teams:list}
      try {localStorage.setItem(key,JSON.stringify(value));setSaved(value);setError(false)} catch {setError(true)}
    }}>
      <label>Primeros equipos (1–100)<input type="number" value={limit} min="1" max="100" required onChange={e=>setLimit(e.target.value)}/></label>
      <button className="sd-button" disabled={!list.length}>{saved?'Sustituir selección local':'Guardar selección local'}</button>
    </form>
    {error && <p role="alert">No se pudo guardar en el navegador.</p>}
    {list.length?render(list):<p>Sin equipos seleccionados.</p>}
    {saved && <details><summary>Selección guardada · {saved.label}</summary>{render(saved.teams)}</details>}
  </details>
}

export default function Analysis({data,label}:{data:AnalysisData,label:string}){
  const [period,setPeriod]=useState('')
  const ref=data.smogon.find(r=>r.month+'-'+r.cutoff===period)??data.smogon[0]
  const prior=data.previous
  const current=new Map(data.usage.map(r=>[r.name,r.count]))
  const before=new Map(prior?.usage.map(r=>[r.name,r.count]))
  const names=[...new Set([...current.keys(),...before.keys()])]
  return <section className="sd-card sd-analysis">
    <details><summary>Cobertura y tendencias</summary>
      <p>{data.missing} de {data.battles} salas sin especies observadas en campo. Selección de cuatro desconocida en {data.unknownFour} de {2*data.battles} equipos. Salas BO3 sin vínculo de serie confirmado · {data.bo3Rooms-data.linkedRooms} de {data.bo3Rooms}.</p>
      {!!data.series.length && <>
        <h3>Series BO3 · {data.series.filter(s=>s.winner).length} resueltas de {data.series.length}</h3>
        <p>Solo cuentan las salas del filtro. El marcador sigue el orden de los equipos en la primera partida. Las tablas de uso y victorias siguen contando salas.</p>
        <ul>{data.series.map(s=><li key={s.id}>{s.id} · {s.rooms} partidas · {s.winner?s.score+' · Gana '+s.winner:'Resultado sin confirmar'}</li>)}</ul>
      </>}
      {!prior?<p>Elige ambas fechas para comparar con el periodo anterior de igual duración.</p>:
        <><p>Periodo anterior · {prior.from} — {prior.to} UTC · {prior.battles} salas con los mismos filtros de modalidad, reglamento y Elo.</p>
        {!prior.battles || !data.battles?<p>Faltan partidas para comparar.</p>:
          <div className="sd-scroll"><table><thead><tr><th>Especie</th><th>Anterior</th><th>Actual</th><th>Cambio de uso</th></tr></thead>
            <tbody>{names.map(name=>{
              const a=before.get(name)??0,b=current.get(name)??0
              return <tr key={name}><td><PokemonSprite name={name}/>{name}</td><td>{a} / {prior.battles*2}</td><td>{b} / {data.battles*2}</td><td>{rate(b/(2*data.battles)-a/(2*prior.battles))} pp</td></tr>
            })}</tbody></table></div>}
        </>}
    </details>
    <details><summary>Uso ponderado de Smogon y uso observado</summary>
      {data.smogonFormat && <p>Referencia · {data.smogonFormat} · {data.smogonFormat.endsWith('bo3')?'BO3':'BO1'}. Las modalidades de Smogon se consultan por separado.</p>}
      {ref?<><label>Mes y corte de Smogon, independientes del Elo del panel
        <select value={ref.month+'-'+ref.cutoff} onChange={e=>setPeriod(e.target.value)}>
          {data.smogon.map(r=><option key={r.month+'-'+r.cutoff} value={r.month+'-'+r.cutoff}>{r.month} · Corte {r.cutoff} · {r.battles} partidas</option>)}
        </select></label>
        <p>Showdown · {data.battles*2} equipos con los filtros aplicados. El mes de Smogon puede diferir de las fechas de captura.</p>
        {ref.rows.length?<div className="sd-scroll"><table><thead><tr><th>#</th><th>Especie</th><th>Smogon</th><th>Showdown</th></tr></thead>
          <tbody>{ref.rows.map((r,i)=><tr key={r.species}><td>{i+1}</td><td><PokemonSprite name={r.species}/>{r.species}</td><td>{rate(r.usage)} %</td><td>{data.battles?rate((current.get(r.species)??0)/(2*data.battles))+' %':'—'}</td></tr>)}</tbody>
        </table></div>:<p>Sin clasificación para este periodo.</p>}
      </>:<p>{data.smogonError?'No se pudo leer la base de Smogon.':'Sin muestra local de Smogon para este reglamento.'}</p>}
    </details>
    <details><summary>Equipos destacados por Elo</summary>
      <p>{policy} Cada sala BO3 cuenta por separado. Solo se conocen las especies de la vista previa.</p>
      <Collection teams={data.best} label={label} kind="Todos los equipos filtrados"/>
      <Collection teams={data.bestBo3} label={label} kind="Solo salas BO3"/>
    </details>
  </section>
}
