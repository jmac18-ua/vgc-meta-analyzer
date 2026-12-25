import {useEffect,useState} from 'react'
import PokemonSprite from '../PokemonSprite'

// Preparar una partida: reglamento, rival y equipo propio o de la colección.
type Format={id:string,label:string,practice:boolean,ai:boolean,teams:number,provisional?:string}
type Own={id:string,name:string,format:string,latest?:{version:number,valid:boolean,species:string[]}}
type Option={key:string,name:string,species:string[],action:Record<string,unknown>}
const packedSpecies=(packed:string)=>packed.split(']').map(p=>p.split('|')).map(p=>p[1]||p[0])

export default function PlaySetup({api,busy,onPlay,onTeams}:{api:string,busy:boolean,onPlay:(action:Record<string,unknown>)=>void,onTeams:()=>void}){
  const [formats,setFormats]=useState<Format[]>([])
  const [format,setFormat]=useState('')
  const [own,setOwn]=useState<Own[]>([])
  const [pool,setPool]=useState<[string,string][]>([])
  const [team,setTeam]=useState('')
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
    setPool([]);setTeam('');setError('')
    read<[string,string][]>('/teams-local?format='+encodeURIComponent(format)).then(p=>{if(live) setPool(p)}).catch(()=>{if(live) setError('No hay equipos de la colección para este reglamento.')})
    return ()=>{live=false}
  },[api,format])
  const info=formats.find(f=>f.id===format)
  const mine:Option[]=own.filter(t=>t.format===format && t.latest?.valid).map(t=>({key:'own-'+t.id,name:t.name,species:t.latest!.species,action:{own:{id:t.id,version:t.latest!.version}}}))
  const local:Option[]=pool.map(([,packed],index)=>({key:'pool-'+index,name:packedSpecies(packed).join(', '),species:packedSpecies(packed),action:{index,format}}))
  const chosen=[...mine,...local].find(o=>o.key===team)
  const agent=info?.ai?rival:'heuristic'
  const play=()=>{const pick=chosen||local[Math.floor(Math.random()*local.length)];if(pick) onPlay({...pick.action,...(agent==='neural'?{rival:'neural'}:{})})}
  return <div className="vgc-panel vgc-setup">
    {error && <p role="alert" className="sd-note">{error}</p>}
    <div className="vgc-fields">
      <label>Reglamento<select value={format} disabled={busy} onChange={e=>setFormat(e.target.value)}>{formats.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
      <label>Rival<select value={agent} disabled={busy} onChange={e=>setRival(e.target.value as 'neural'|'heuristic')}>
        <option value="neural" disabled={!info?.ai}>Red neuronal{info && !info.ai?' (no disponible)':''}</option><option value="heuristic">IA por reglas</option></select></label>
      <label>Tu equipo<select value={team} disabled={busy} onChange={e=>setTeam(e.target.value)}><option value="">Uno al azar de la colección</option>
        {mine.length>0 && <optgroup label="Mis equipos">{mine.map(o=><option key={o.key} value={o.key}>{o.name}</option>)}</optgroup>}
        <optgroup label="Colección">{local.map(o=><option key={o.key} value={o.key}>{o.name}</option>)}</optgroup></select></label>
    </div>
    {chosen && <ul className="vgc-team">{chosen.species.map((n,i)=><li key={i}><PokemonSprite name={n}/>{n}</li>)}</ul>}
    <div className="vgc-actions"><button className="sd-button big" disabled={busy || !(chosen || local.length)} onClick={play}>{busy?'Preparando la partida…':'Jugar contra la IA'}</button>
      <button className="sd-link" onClick={onTeams}>Crear o editar equipos</button></div>
    {info?.provisional && <p className="sd-note">{info.provisional}</p>}
    <p className="vgc-hint">La partida se cierra tras 10 minutos sin jugar. {agent==='neural'?'La red se comprueba antes de cargarla.':'La IA por reglas prioriza la potencia y los tipos.'}</p>
  </div>
}
