import {useEffect,useState} from 'react'
import PokemonSprite from '../PokemonSprite'

// Preparar una partida: reglamento, rival y equipo propio o de la colección.
type Format={id:string,label:string,practice:boolean,ai:boolean,teams:number,provisional?:string}
type Own={id:string,name:string,format:string,latest?:{version:number,valid:boolean,species:string[]}}
type Option={key:string,name:string,species:string[],action:Record<string,unknown>}
const packedSpecies=(packed:string)=>packed.split(']').map(p=>p.split('|')).map(p=>p[1]||p[0])
const LAST_TEAM='vgc-last-team'
const norm=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
function loadLastTeam(format:string){
  try{
    const raw=localStorage.getItem(LAST_TEAM)
    const map=raw?JSON.parse(raw) as Record<string,string>:{}
    return typeof map[format]==='string'?map[format]:''
  }catch{return ''}
}
function saveLastTeam(format:string,key:string){
  try{
    const raw=localStorage.getItem(LAST_TEAM)
    const map=raw?JSON.parse(raw) as Record<string,string>:{}
    if(key) map[format]=key; else delete map[format]
    localStorage.setItem(LAST_TEAM,JSON.stringify(map))
  }catch{/* sin almacenamiento */}
}

export default function PlaySetup({api,busy,onPlay,onTeams}:{api:string,busy:boolean,onPlay:(action:Record<string,unknown>)=>void,onTeams:()=>void}){
  const [formats,setFormats]=useState<Format[]>([])
  const [format,setFormat]=useState('')
  const [own,setOwn]=useState<Own[]>([])
  const [pool,setPool]=useState<[string,string][]>([])
  const [team,setTeam]=useState('')
  const [lastTeam,setLastTeam]=useState('')
  const [query,setQuery]=useState('')
  const [rival,setRival]=useState<'neural'|'heuristic'>('neural')
  const [error,setError]=useState('')
  async function read<T>(path:string):Promise<T>{const r=await fetch(api+path);if(!r.ok) throw Error();return r.json()}
  useEffect(()=>{
    read<Format[]>('/own-teams/formats').then(all=>{
      const usable=all.filter(f=>f.practice)
      setFormats(usable);setFormat([...usable].reverse().find(f=>f.ai && f.teams>0)?.id||usable[0]?.id||'')
    }).catch(()=>setError('No se pudieron cargar los reglamentos.'))
    read<Own[]>('/own-teams').then(setOwn).catch(()=>{})
  },[api])
  useEffect(()=>{
    if(!format) return
    let live=true
    const saved=loadLastTeam(format)
    setPool([]);setTeam(saved);setLastTeam(saved);setQuery('');setError('')
    read<[string,string][]>('/teams-local?format='+encodeURIComponent(format)).then(p=>{if(live) setPool(p)}).catch(()=>{if(live) setError('No hay equipos de la colección para este reglamento.')})
    return ()=>{live=false}
  },[api,format])
  const info=formats.find(f=>f.id===format)
  const mine:Option[]=own.filter(t=>t.format===format && t.latest?.valid).map(t=>({key:'own-'+t.id,name:t.name,species:t.latest!.species,action:{own:{id:t.id,version:t.latest!.version}}}))
  const local:Option[]=pool.map(([,packed],index)=>({key:'pack-'+packed,name:packedSpecies(packed).join(', '),species:packedSpecies(packed),action:{index,format}}))
  const chosen=[...mine,...local].find(o=>o.key===team)
  const terms=norm(query).trim().split(/\s+/).filter(Boolean)
  const matches=(o:Option)=>!terms.length || terms.every(t=>norm(o.name+' '+o.species.join(' ')).includes(t))
  const filteredMine=mine.filter(matches)
  const filteredLocal=local.filter(matches)
  const agent=info?.ai?rival:'heuristic'
  const play=()=>{
    const pick=chosen||local[Math.floor(Math.random()*local.length)]
    if(!pick) return
    saveLastTeam(format,chosen?chosen.key:'')
    setLastTeam(chosen?chosen.key:'')
    onPlay({...pick.action,...(agent==='neural'?{rival:'neural'}:{})})
  }
  const renderOption=(o:Option)=><li key={o.key}>
    <button type="button" className="vgc-team-opt" aria-pressed={team===o.key} disabled={busy} onClick={()=>setTeam(o.key)}>
      <span className="vgc-team-head">
        <strong>{o.name}</strong>
        {lastTeam===o.key && <span className="vgc-tag">Último usado</span>}
      </span>
      <span className="vgc-team-icons">{o.species.map((n,i)=><PokemonSprite key={i} name={n}/>)}</span>
    </button>
  </li>
  return <div className="vgc-panel vgc-setup">
    {error && <p role="alert" className="sd-note">{error}</p>}
    <div className="vgc-fields">
      <label>Reglamento<select value={format} disabled={busy} onChange={e=>setFormat(e.target.value)}>{formats.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
      <div className="vgc-field">
        <label htmlFor="vgc-rival">Rival</label>
        <select id="vgc-rival" aria-describedby="vgc-rival-hint" value={agent} disabled={busy} onChange={e=>setRival(e.target.value as 'neural'|'heuristic')}>
          <option value="neural" disabled={!info?.ai}>Red neuronal{info && !info.ai?' (no disponible)':''}</option>
          <option value="heuristic">IA por reglas</option>
        </select>
        <p id="vgc-rival-hint" className="vgc-hint">La IA por reglas es más fuerte; la red neuronal sirve para enseñarle.</p>
      </div>
    </div>
    <div className="vgc-picker">
      <label htmlFor="vgc-team-search">Tu equipo</label>
      <div className="vgc-picker-top">
        <input id="vgc-team-search" type="search" value={query} disabled={busy}
          placeholder="Buscar por nombre o Pokémon…"
          onChange={e=>setQuery(e.target.value)}
          onKeyDown={e=>{if(e.key==='Escape' && query){e.preventDefault();setQuery('')}}}/>
        <button type="button" className="vgc-rand" aria-pressed={!chosen} disabled={busy} onClick={()=>setTeam('')}>Uno al azar</button>
      </div>
      {(filteredMine.length>0 || filteredLocal.length>0) && <div className="vgc-team-scroll" role="region" aria-label="Equipos disponibles">
        {filteredMine.length>0 && <>
          <p className="vgc-group">Mis equipos ({filteredMine.length})</p>
          <ul className="vgc-team-list">{filteredMine.map(renderOption)}</ul>
        </>}
        {filteredLocal.length>0 && <>
          <p className="vgc-group">Colección ({filteredLocal.length})</p>
          <ul className="vgc-team-list">{filteredLocal.map(renderOption)}</ul>
        </>}
      </div>}
      {terms.length>0 && !filteredMine.length && !filteredLocal.length && <p className="vgc-hint">Ningún equipo coincide con «{query.trim()}».</p>}
    </div>
    {chosen
      ? <div className="vgc-chosen"><p className="vgc-group">Equipo elegido: {chosen.name}</p><ul className="vgc-team">{chosen.species.map((n,i)=><li key={i}><PokemonSprite name={n}/>{n}</li>)}</ul></div>
      : local.length>0 && <p className="vgc-hint">Equipo elegido: uno al azar de la colección.</p>}
    <div className="vgc-actions"><button className="sd-button big" disabled={busy || !(chosen || local.length)} onClick={play}>{busy?'Preparando la partida…':'Jugar contra la IA'}</button>
      <button className="sd-link" onClick={onTeams}>Crear o editar equipos</button></div>
    {info?.provisional && <p className="sd-note">{info.provisional}</p>}
    <p className="vgc-hint">La partida se cierra tras 10 minutos sin jugar. {agent==='neural'?'La red se comprueba antes de cargarla.':'La IA por reglas prioriza la potencia y los tipos.'}</p>
  </div>
}
