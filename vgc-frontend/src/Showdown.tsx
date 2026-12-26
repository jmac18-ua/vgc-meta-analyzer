import PokemonSprite from './PokemonSprite'
import { useEffect, useRef, useState } from 'react'
import Assistant from './Assistant'
import Home,{type Section} from './assistant/Home'
import type {TeachPreset} from './assistant/Teach'
import LivePanel from './assistant/LivePanel'
import Analysis, {type AnalysisData} from './Analysis'

const views = {
  usage: ['Pokémon','Equipos que incluyen al Pokémon entre los seis de la vista previa.'],
  pairs: ['Parejas','Equipos con ambos Pokémon en la vista previa, aunque no salieran juntos.'],
  trios: ['Tríos','Equipos con estas tres especies en la vista previa.'],
  sixes: ['Equipos de seis','Composiciones de vista previa. Los sets concretos son desconocidos.'],
  field: ['En combate','Equipos en los que se vio al Pokémon en el campo. Solo se cuentan equipos con actividad observada.'],
  leads: ['Salidas','Equipos que abrieron con esta pareja, en cualquier orden. Solo se cuentan salidas completas.'],
  moves: ['Movimientos','Equipos en los que se vio al Pokémon usar ese movimiento al menos una vez, sobre los equipos con actividad observada.']
}
type View = keyof typeof views
type Row = {name:string, count:number, wins:number, ties:number, base:number}
type Data = Record<View,Row[]> & AnalysisData & {
  formats:string[], format:string, battles:number, rated:number, meanElo:number|null,
  observedTeams:number, leadTeams:number, latest:string
}
const percent = (n:number,total:number) => (n/total).toLocaleString('es-ES',{style:'percent',minimumFractionDigits:1})
function title(id:string) {
  if(id==='gen9vgc2024regg') return 'Reg. G · 2024'
  const match = id.match(/^gen9championsvgc(\d+)regm([a-z])$/)
  return match ? 'Reg. M-'+match[2].toUpperCase()+' · Champions '+match[1] : id
}

type Reference={format:string,month:string,cutoff:number,battles:number,stats:Record<string,{name:string,weight:number}[]>}
function Profile({name,data,api,close,openTeam}:{name:string,data?:Data,api:string,close:()=>void,openTeam:(team:string)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [refs,setRefs]=useState<Reference[]>()
  const [failed,setFailed]=useState(false)
  // The assistant passes only the species. Request both supported references and label each.
  const format=data?.format || 'gen9championsvgc2026regma'
  useEffect(()=>{
    dialog.current?.showModal()
    const controller=new AbortController()
    fetch(api+'/reference?'+new URLSearchParams({species:name,format}),{signal:controller.signal})
      .then(r=>{if(!r.ok)throw Error();return r.json()}).then(setRefs)
      .catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    return ()=>controller.abort()
  },[api,format,name])
  const seen=data?.field.find(r=>r.name===name)
  const moves=data?.moves.filter(r=>r.name.startsWith(name+' · ')) || []
  const mates=data?.pairs.filter(r=>r.name.split(' + ').includes(name)).slice(0,5) || []
  return <dialog ref={dialog} onClose={close} className="sd-work sd-card" aria-label={name}>
    <div className="sd-tools"><h2><PokemonSprite name={name}/>{name}</h2><button className="sd-button" onClick={()=>dialog.current?.close()}>Cerrar</button></div>
    {data && <>
      <h3>Showdown · {title(format)} · Filtros del panel</h3>
      <p>{seen?.count || 0} apariciones en campo · Los EVs y la naturaleza no se conocen por la observación pública.</p>
      <h3>Movimientos observados</h3>
      {moves.length ? moves.map(m=><p key={m.name}>{m.name.split(' · ')[1]} · {m.count} veces en {seen?.count} apariciones</p>) : <p>Sin movimientos registrados.</p>}
      {!!mates.length && <><h3>Compañeros en vista previa</h3><p>{mates.map(m=>m.name.split(' + ').find(n=>n!==name)+' ('+m.count+')').join(' · ')}</p></>}
      <h3>Composiciones observadas</h3>
      {data.sixes.filter(row=>row.name.split(' + ').includes(name)).map(row=>
        <p key={row.name}><button className="sd-link" onClick={()=>openTeam(row.name)}>{row.name} ({row.count})</button></p>)}
    </>}
    <h3>Referencia de Smogon</h3>
    <p>Distribuciones independientes de la muestra local de Smogon. No identifican el set de un rival.</p>
    {failed?'Error al consultar Smogon local.':!refs?'Consultando…':!refs.length?'Sin datos para esta especie.':refs.map(ref=><section key={ref.format}>
      <h3>{ref.format==='gen9vgc2024regg'?'Reg. G':title(ref.format)} · {ref.month} · Corte {ref.cutoff} · {ref.battles} partidas</h3>
      {data && ref.format!==format && <p className="sd-note">Referencia histórica de otro reglamento. No se aplica al formato seleccionado.</p>}
      {Object.entries({spread:(ref.format.includes('champions')?'Naturaleza y puntos':'Naturaleza y EVs')+' · PS / Atq / Def / At. Esp. / Def. Esp. / Vel.',ability:'Habilidades',item:'Objetos',...(!ref.format.includes('champions') && {tera:'Teratipos'}),move:'Movimientos · Peso relativo entre movimientos'}).map(([k,label])=>
        <div key={k}><h3>{label}</h3>{ref.stats[k]?.length?ref.stats[k].map(r=><p key={r.name}>{r.name.replace(':',' · ')} · {percent(r.weight,1)}</p>):'Sin datos'}</div>)}
    </section>)}
  </dialog>
}

function wilson(row:Row){
  const p=row.wins/row.count,z=1.96,n=row.count
  const center=p+z*z/(2*n), radius=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)
  return [center-radius,center+radius].map(v=>Math.max(0,v)/(1+z*z/n))
}
const interval=(row:Row)=>wilson(row).map(v=>percent(v,1)).join(' - ')
function Rankings({data,inspect,team}:{data:Data,inspect:(name:string)=>void,team:string}) {
  const [view,setView] = useState<View>(team?'sixes':'usage')
  const [search,setSearch] = useState(team)
  const [limit,setLimit] = useState(15)
  const [weight,setWeight] = useState(0)
  const [conservative,setConservative]=useState(false)
  const reset=()=>{setWeight(0);setConservative(false)}
  const score=(r:Row)=>(100-weight)*r.count/r.base+weight*(conservative?wilson(r)[0]:r.wins/r.count)
  const rows = data[view].filter(r=>r.name.toLowerCase().includes(search.trim().toLowerCase()))
  if (weight) rows.sort((a,b)=>score(b)-score(a))
  const searchInput=useRef<HTMLInputElement>(null)
  useEffect(()=>{
    if(team) searchInput.current?.focus()
  },[team])
  return <section className="sd-card sd-rankings">
    <div className="sd-tabs">{(Object.keys(views) as View[]).map(key=>
      <button key={key} aria-pressed={key===view} onClick={()=>{setView(key);setLimit(15);setSearch('')}}>{views[key][0]}</button>)}</div>
    <div className="sd-tools">
      <p>{views[view][1]}</p>
      <input ref={searchInput} type="search" placeholder="Buscar en la tabla" aria-label="Buscar en la tabla" value={search}
        onChange={e=>{setSearch(e.target.value);setLimit(15)}}/>
    </div>
    <details className="sd-weight"><summary>Orden · Uso {100-weight} % y victorias {weight} % {weight>0 && conservative && '(límite inferior)'}</summary>
      <label>Peso de las victorias<input type="range" min="0" max="100" step="5" value={weight} onChange={e=>setWeight(Number(e.target.value))}/></label>
      <p>La puntuación suma las dos tasas multiplicadas por sus pesos. En empate se conserva el orden por uso.</p>
      <label className="sd-confidence"><input type="checkbox" checked={conservative} disabled={!weight} onChange={e=>setConservative(e.target.checked)}/>Usar el límite inferior del IC 95 % en lugar de la tasa de victorias para dar menos peso a muestras pequeñas</label>
      <button className="sd-link" onClick={reset}>Restablecer orden por uso</button>
    </details>
    {rows.length ? <>
      <div className="sd-scroll"><table>
        <thead><tr><th>#</th><th>{view==='moves'?'Pokémon · Movimiento':views[view][0]}</th>
          <th>Equipos</th><th><button onClick={reset}>Uso {!weight && '↓'}</button></th>
          <th>V / D / E</th><th><button onClick={()=>{setWeight(100);setConservative(false)}}>Victorias {weight===100 && !conservative && '↓'}</button></th>
          <th>IC 95 %</th>{weight>0 && <th>Puntos / 100</th>}
        </tr></thead>
        <tbody>{rows.slice(0,limit).map((row,i)=><tr key={row.name}>
          <td>{i+1}</td><td>{row.name.split(' · ')[0].split(' + ').map((name,j)=><span key={name}>{j?' + ':''}<button className="sd-link" onClick={()=>inspect(name)}><PokemonSprite name={name}/>{name}</button></span>)}{view==='moves'?' · '+row.name.split(' · ')[1]:''}</td><td>{row.count} / {row.base}</td>
          <td><div className="sd-rate"><span><i style={{width:row.count*100/row.base+'%'}}/></span>{percent(row.count,row.base)}</div></td>
          <td>{row.wins} / {row.count-row.wins-row.ties} / {row.ties}</td>
          <td>{percent(row.wins,row.count)}</td><td>{interval(row)}</td>{weight>0 && <td>{score(row).toFixed(1)}</td>}
        </tr>)}</tbody>
      </table></div>
      <div className="sd-tools"><span>{Math.min(limit,rows.length)} de {rows.length} resultados</span>
      {limit<rows.length && <button className="sd-button" onClick={()=>setLimit(limit+25)}>Ver más</button>}</div>
    </> : <p className="sd-message">{search?'Sin coincidencias.':'Sin observaciones para esta vista con los filtros actuales.'}</p>}
  </section>
}

// Cada apartado tiene su propia dirección para que funcionen recargar y volver atrás.
const SECTIONS:[Section,string,string][]=[['home','inicio','Inicio'],['play','jugar','Jugar'],['teach','ensenar','Enseñar a la IA'],['live','copiloto','Copiloto'],['teams','equipos','Mis equipos'],['meta','metajuego','Metajuego']]
const fromHash=():Section=>SECTIONS.find(s=>'#'+s[1]===location.hash)?.[0]||'home'
// Ventana estrecha para tener el copiloto al lado de Showdown.
const mini=new URLSearchParams(location.search).has('mini')

export default function Showdown({dev=false}:{dev?:boolean}) {
  const endpoint = dev ? 'http://127.0.0.1:3000/api/showdown' : '/api/showdown'
  const [data,setData] = useState<Data>()
  const [error,setError] = useState('')
  const [query,setQuery] = useState(new URLSearchParams())
  const [loading,setLoading] = useState(true)
  const [draft,setDraft] = useState('')
  const [dark,setDark]=useState(()=>localStorage.theme ? localStorage.theme==='dark' : matchMedia('(prefers-color-scheme: dark)').matches)
  const [tab,setTab]=useState<Section>(fromHash)
  const [lesson,setLesson]=useState<TeachPreset>()
  const go=(to:Section,id?:string)=>{
    setLesson(id?{key:Date.now(),id}:undefined)
    if(to!==tab) history.pushState(null,'','#'+SECTIONS.find(s=>s[0]===to)![1])
    setTab(to);scrollTo(0,0)
  }
  useEffect(()=>{
    const back=()=>{setLesson(undefined);setTab(fromHash())}
    addEventListener('popstate',back)
    return ()=>removeEventListener('popstate',back)
  },[])
  const meta=tab==='meta', app=tab==='play'||tab==='teach'||tab==='teams'
  const [selected,setSelected]=useState('')
  const [composition,setComposition]=useState({team:'',id:0})
  const api=endpoint.replace('/showdown','')
  useEffect(()=>{
    const controller = new AbortController()
    fetch(endpoint+'?'+query,{signal:controller.signal,cache:'no-store'}).then(async response=>{
      if (!response.ok) throw Error(response.status===400?'Revisa el reglamento, las fechas y el Elo.':'No se pudo consultar el historial.')
      const result:Data = await response.json()
      if (controller.signal.aborted) return
      setData(result)
      setDraft(result.format)
      setLoading(false)
    }).catch(err=>{
      if (controller.signal.aborted) return
      setError(err instanceof TypeError?'No se pudo conectar. Ejecuta npm run panel desde la carpeta VGC.':err.message)
      setLoading(false)
    })
    return ()=>controller.abort()
  },[query,endpoint])
  const filters = 'Elo mínimo '+(query.get('minElo') || '0')+' · '+(query.get('from') || 'Inicio')+' — '+(query.get('to') || 'Hoy')+' UTC'
  return <main className={'sd'+(dark?' sd-dark':'')+(mini?' sd-mini':'')}>
    {!mini && <header><div className="sd-wrap sd-top">
      <button className="sd-brand" onClick={()=>go('home')}><span className="sd-logo"/>VGC</button>
      <nav className="sd-tabs" aria-label="Principal">{SECTIONS.map(([id,,name])=><button key={id} aria-current={tab===id?'page':undefined} onClick={()=>go(id)}>{name}</button>)}</nav>
      <button className="sd-theme" onClick={()=>{localStorage.theme=dark?'light':'dark';setDark(!dark)}}>{dark?'Modo claro':'Modo oscuro'}</button>
    </div></header>}
    {tab==='home' && <Home api={api} usage={data?.usage} label={data?title(data.format):''} resume={!!localStorage.getItem('vgc-practice')} go={go}/>}
    <div className="sd-wrap">
      {selected && <Profile api={api} name={selected} data={meta?data:undefined} close={()=>setSelected('')}
        openTeam={team=>{setComposition({team,id:composition.id+1});setSelected('')}}/>}
      {app && <Assistant api={api} inspect={setSelected} section={tab as 'play'|'teach'|'teams'} lesson={lesson} go={go}/>}
      {tab==='live' && <div className="vgc-app sd-work"><LivePanel api={api} mini={mini}/></div>}
      <div hidden={!meta}>
      <div className="vgc-title vgc-page">
        <div><h1>Qué se está jugando</h1><p>Partidas públicas de Showdown guardadas en tu equipo.</p></div>
        {!loading && !error && data?.battles ? <span className="vgc-badge">Última captura · {new Date(data.latest).toLocaleString('es-ES')}</span> : null}
      </div>
      {loading ? <p role="status" className="sd-message">Consultando historial…</p> :
      error ? <p role="alert" className="sd-message">{error}</p> :
      data && (data.battles ? <>
        <div className="sd-caption"><h2>{title(data.format)} · {query.get('mode')==='bo1'?'BO1':query.get('mode')==='bo3'?'BO3':'BO1 y BO3'}</h2>
          <span>Última captura del filtro · {new Date(data.latest).toLocaleString('es-ES')}</span></div>
        <div className="sd-metrics">
          {[['Partidas',data.battles],['Equipos en vista previa',data.battles*2],['Equipos observados en campo',data.observedTeams],['Salidas completas',data.leadTeams]].map(([label,n])=>
            <div className="sd-card" key={label}><span>{label}</span><strong>{n}</strong></div>)}
        </div>
        {data.battles<30 && <p className="sd-note">Muestra pequeña · Compara los recuentos antes de interpretar los porcentajes.</p>}
        <Rankings key={composition.id} team={composition.team} data={data} inspect={setSelected}/>
        <p className="sd-summary">IC 95 % · Intervalo de Wilson para la proporción de victorias. Es orientativo, ya que las apariciones pueden estar relacionadas.</p>
      </> : <p role="status" className="sd-message">{data.formats.length?'No hay partidas con estos filtros.':'Historial vacío. Ejecuta npm run capture:auto y pulsa Actualizar cuando termine una partida.'}</p>)}
      <form className="sd-card sd-filters" onSubmit={e=>{
        e.preventDefault()
        const params = new URLSearchParams()
        new FormData(e.currentTarget).forEach((value,key)=>{if(value) params.set(key,String(value))})
        setComposition({team:'',id:0});setLoading(true);setError('');setQuery(params)
      }}>
        <label>Reglamento<select name="format" value={draft} onChange={e=>setDraft(e.target.value)}>
          {data?.formats.map(id=><option key={id} value={id}>{title(id)}</option>)}
        </select></label>
        <label>Modalidad<select name="mode"><option value="all">Todas</option><option value="bo1">BO1</option><option value="bo3">BO3</option></select></label>
        <label>Elo mínimo<input name="minElo" type="number" min="0" max="99999" placeholder="0"/></label>
        <label>Desde · UTC<input name="from" type="date"/></label>
        <label>Hasta · UTC<input name="to" type="date"/></label>
        <button className="sd-button" disabled={loading}>Actualizar</button>
      </form>
      {!loading && !error && data && <>
        <p className="sd-summary">{title(data.format)||'Sin reglamento'} · {query.get('mode')==='bo1'?'BO1':query.get('mode')==='bo3'?'BO3':'BO1 y BO3'} · {filters} · Elo medio por sala {data.meanElo===null?'desconocido':Math.round(data.meanElo)} ({data.rated} de {data.battles} salas con Elo)</p>
        <Analysis key={data.format} data={data} label={title(data.format)+' · '+(query.get('mode')||'all')+' · '+filters}/>
        {!!data.battles && <footer>V / D / E indica victorias, derrotas y empates. Las victorias se dividen entre todas las apariciones, incluidos los empates. Cada sala BO3 cuenta como una partida. El filtro usa la media de los Elo disponibles ({data.rated} de {data.battles} partidas con Elo) y la fecha de captura UTC. Imágenes de <a href="https://play.pokemonshowdown.com/sprites/gen5/">Pokémon Showdown</a> y <a href="https://www.smogon.com/forums/threads/smogon-sprite-project.3647722/">Smogon Sprite Project</a>.</footer>}
      </>}
      </div>
      {dev && <a href="/">Volver al panel clásico</a>}
    </div>
  </main>
}
