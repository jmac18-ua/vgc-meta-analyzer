import {useEffect,useState} from 'react'
import type {Issue} from './TeamEditor'
import PokemonSprite from '../PokemonSprite'

// Biblioteca de equipos propios (20): lista, versiones, abrir, duplicar y practicar.
// Los equipos se leen de /api/own-teams, que persiste en un archivo propio fuera del historial.
type Version={version:number,saved:string,format:string,packed:string,valid:boolean,issues:Issue[]}
type Summary={id:string,name:string,format:string,updated:string,versions:number,latest?:{version:number,saved:string,valid:boolean,species:string[]}}
type Detail={id:string,name:string,format:string,versions:Version[]}

const formatNames:Record<string,string>={gen9vgc2024regg:'Reg. G',gen9championsvgc2026regma:'Champions Reg. M-A',
  gen9championsvgc2026regmc:'Champions Reg. M-C',gen9championsvgc2026regmd:'Champions Reg. M-D'}
const when=(iso:string)=>new Date(iso).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'})
const species=(packed:string)=>packed.split(']').map(p=>{const [name,form]=p.split('|');return form||name||'?'})

export default function TeamLibrary({api,busy,onOpen,onNew,onPractice}:{api:string,busy:boolean,
  onOpen:(id:string,version?:number)=>void,onNew:()=>void,onPractice:(own:{id:string,version:number})=>void}){
  const [list,setList]=useState<Summary[]>()
  const [detail,setDetail]=useState<Detail>()
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [working,setWorking]=useState(false)
  const [practice,setPractice]=useState<Record<string,string>>({gen9vgc2024regg:'Reg. G'})

  async function call<T>(path:string,body?:object):Promise<T>{
    const response=await fetch(api+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    const data=await response.json().catch(()=>({}))
    if(!response.ok || data.failure) throw Error(data.failure || 'No se pudo leer la biblioteca local.')
    return data
  }
  async function run(task:()=>Promise<void>){
    setWorking(true);setError('');setNotice('')
    try{await task()}catch(e){setError(e instanceof Error?e.message:'Error inesperado')}
    finally{setWorking(false)}
  }
  const load=()=>call<Summary[]>('/own-teams').then(setList)
  useEffect(()=>{
    run(load)
    call<{id:string,label:string,practice:boolean}[]>('/own-teams/formats')
      .then(list=>setPractice(Object.fromEntries(list.filter(f=>f.practice).map(f=>[f.id,f.label])))).catch(()=>{})
  },[api])

  const show=(id:string)=>run(async()=>{
    setDetail(detail?.id===id?undefined:await call<Detail>('/own-teams/'+encodeURIComponent(id)))
  })
  const duplicate=(id:string,version?:number)=>run(async()=>{
    const copy=await call<{id:string,name:string}>('/own-teams/'+encodeURIComponent(id)+'/duplicate',version===undefined?{}:{version})
    await load();setDetail(undefined);setNotice('Creado «'+copy.name+'».')
  })
  const playable=(format:string,valid?:boolean)=>format in practice && !!valid

  return <div className="vgc-editor">
    <div className="vgc-title"><h2>Equipos guardados</h2><button className="vgc-second" onClick={onNew}>Nuevo equipo</button></div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!list ? <p>{error?'':'Cargando equipos guardados…'}</p> : !list.length ? <p>Aún no hay equipos guardados. Importa uno o edita una propuesta y guárdalo.</p> :
    <ul className="vgc-library">{list.map(team=><li key={team.id}>
      <div className="sd-tools">
        <div><h3>{team.name}</h3>
          <p>{formatNames[team.format]||team.format} · {team.versions} {team.versions===1?'versión':'versiones'} · {when(team.updated)} · {team.latest?.valid?'Válido':'Con errores'}</p>
          <div className="vgc-mini">{team.latest?.species.map((n,i)=><span key={i} title={n}><PokemonSprite name={n}/></span>)}</div></div>
        <span className="vgc-actions">
          <button className="sd-link" disabled={working} onClick={()=>onOpen(team.id)}>Abrir</button>
          <button className="sd-link" disabled={working} onClick={()=>show(team.id)} aria-expanded={detail?.id===team.id}>Versiones</button>
          <button className="sd-link" disabled={working} onClick={()=>duplicate(team.id)}>Duplicar</button>
          <button className="sd-button" disabled={busy || working || !team.latest || !playable(team.format,team.latest.valid)}
            title={!(team.format in practice)?'La práctica no está disponible en este reglamento.':team.latest?.valid?'':'Corrige los errores antes de practicar.'}
            onClick={()=>team.latest && onPractice({id:team.id,version:team.latest.version})}>Jugar con este</button>
        </span>
      </div>
      {detail?.id===team.id && <ol className="vgc-versions" reversed>{[...detail.versions].reverse().map(v=><li key={v.version}>
        <strong>v{v.version}</strong> · {when(v.saved)} · {formatNames[v.format]||v.format} · {v.valid?'Válida':v.issues.length+' avisos'}
        <br/>{species(v.packed).join(' / ')}
        <span className="vgc-actions">
          <button className="sd-link" onClick={()=>onOpen(team.id,v.version)}>Abrir esta versión</button>
          <button className="sd-link" disabled={working} onClick={()=>duplicate(team.id,v.version)}>Duplicar</button>
          {playable(v.format,v.valid) && <button className="sd-link" disabled={busy} onClick={()=>onPractice({id:team.id,version:v.version})}>Practicar</button>}
        </span>
      </li>)}</ol>}
    </li>)}</ul>}
  </div>
}
