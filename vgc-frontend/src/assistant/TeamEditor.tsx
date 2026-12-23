import {useEffect,useState} from 'react'

// Editor compartido de equipos (09b). La validación y la exportación las hace el servidor
// con Showdown (/api/own-teams/*); aquí solo se editan los campos y se muestran los errores.
export type Issue={member:number|null,field:string,message:string,index?:number,stat?:string}
type Stat='hp'|'atk'|'def'|'spa'|'spd'|'spe'
type Stats=Record<Stat,number>
export type PokemonSet={name:string,species:string,item:string,ability:string,nature:string,gender:string,
  level:number,teraType:string,evs:Stats,ivs:Stats,moves:string[],shiny?:boolean}
type Version={version:number,saved:string,valid:boolean}
type Saved={id:string,name:string,version:Version}
type Parsed={format:string,team:PokemonSet[],text:string,packed:string,issues:Issue[],valid:boolean,practice:boolean,saved?:Saved}
type Summary={id:string,name:string,format:string,updated:string,versions:number,latest?:Version}
type Mechanics={tera:boolean,mega:boolean,statPoints:boolean,teamSize:number}
type Format={id:string,label?:string,practice:boolean,mechanics?:Mechanics,pending?:string}
const DEFAULT_MECHANICS:Mechanics={tera:true,mega:false,statPoints:false,teamSize:6}
export type Draft={key:number,packed?:string,format?:string,own?:{id:string,version?:number}}

const STATS:[Stat,string][]=[['hp','PS'],['atk','Ata'],['def','Def'],['spa','AtE'],['spd','DfE'],['spe','Vel']]
const NATURES=['Adamant','Bashful','Bold','Brave','Calm','Careful','Docile','Gentle','Hardy','Hasty','Impish','Jolly',
  'Lax','Lonely','Mild','Modest','Naive','Naughty','Quiet','Quirky','Rash','Relaxed','Sassy','Serious','Timid']
const TYPES=['Bug','Dark','Dragon','Electric','Fairy','Fighting','Fire','Flying','Ghost','Grass','Ground','Ice',
  'Normal','Poison','Psychic','Rock','Steel','Stellar','Water']
const FIELDS:Record<string,string>={species:'Especie',item:'Objeto',ability:'Habilidad',nature:'Naturaleza',level:'Nivel',
  teraType:'Teratipo',moves:'Movimientos',evs:'EVs',ivs:'IVs',team:'Equipo'}
const formatNames:Record<string,string>={gen9vgc2024regg:'Reg. G',gen9championsvgc2026regma:'Champions Reg. M-A',
  gen9championsvgc2026regmc:'Champions Reg. M-C',gen9championsvgc2026regmd:'Champions Reg. M-D'}
const fill=(n:number)=>Object.fromEntries(STATS.map(([s])=>[s,n])) as Stats
const blank=():PokemonSet=>({name:'',species:'',item:'',ability:'',nature:'Serious',gender:'',level:50,teraType:'',
  evs:fill(0),ivs:fill(31),moves:['','','','']})
const pad=(set:PokemonSet)=>({...set,moves:[...set.moves,'','','',''].slice(0,Math.max(4,set.moves.length))})

export default function TeamEditor({api,draft,busy,onPractice,onClose}:{api:string,draft:Draft,busy:boolean,
  onPractice:(own:{id:string,version:number})=>void,onClose:()=>void}){
  const [formats,setFormats]=useState<Format[]>([{id:'gen9vgc2024regg',practice:true}])
  const [format,setFormat]=useState(draft.format||'gen9vgc2024regg')
  const [source,setSource]=useState('')
  const [team,setTeam]=useState<PokemonSet[]>([])
  const [issues,setIssues]=useState<Issue[]>([])
  const [exported,setExported]=useState('')
  const [dirty,setDirty]=useState(false)
  const [name,setName]=useState('')
  const [saved,setSaved]=useState<Saved&{format:string}>()
  const [library,setLibrary]=useState<Summary[]>([])
  const [working,setWorking]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')

  async function call<T>(path:string,body?:object):Promise<T>{
    const response=await fetch(api+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    const data=await response.json().catch(()=>({}))
    if(!response.ok || data.failure) throw Error(data.failure || 'No se pudo contactar con el validador local.')
    return data
  }
  async function run(task:()=>Promise<void>){
    setWorking(true);setError('');setNotice('')
    try{await task()}catch(e){setError(e instanceof Error?e.message:'Error inesperado')}
    finally{setWorking(false)}
  }
  function apply(parsed:Parsed){
    setFormat(parsed.format);setTeam(parsed.team.map(pad));setIssues(parsed.issues)
    setExported(parsed.text);setDirty(false)
  }
  const refresh=()=>call<Summary[]>('/own-teams').then(setLibrary).catch(()=>{})

  useEffect(()=>{
    call<Format[]>('/own-teams/formats').then(setFormats).catch(()=>{})
    refresh()
  },[api])
  useEffect(()=>{
    setSaved(undefined);setName('');setIssues([]);setExported('')
    if(draft.own){open(draft.own.id,draft.own.version);return}
    if(!draft.packed){setTeam([]);return}
    run(async()=>apply(await call<Parsed>('/own-teams/parse',{format:draft.format||'gen9vgc2024regg',packed:draft.packed})))
  },[draft.key])

  const payload=()=>({format,team:team.map(set=>({...set,moves:set.moves.filter(m=>m.trim())}))})
  const importText=()=>run(async()=>{
    apply(await call<Parsed>('/own-teams/parse',{format,text:source}))
    setSaved(undefined);setSource('');setNotice('Equipo importado. Revisa los avisos y guarda una versión.')
  })
  const validate=()=>run(async()=>{
    const parsed=await call<Parsed>('/own-teams/parse',payload())
    apply(parsed);setNotice(parsed.valid?'El equipo cumple el reglamento.':'Hay errores por corregir.')
  })
  const save=()=>run(async()=>{
    const parsed=await call<Parsed>('/own-teams',{...payload(),id:saved?.id,name})
    apply(parsed)
    if(parsed.saved){setSaved({...parsed.saved,format:parsed.format});setName(parsed.saved.name)}
    setNotice('Versión '+parsed.saved?.version.version+' guardada'+(parsed.valid?'.':' como borrador con errores.'))
    refresh()
  })
  const open=(id:string,version?:number)=>run(async()=>{
    const stored=await call<{id:string,name:string,versions:(Version&{format:string,packed:string})[]}>('/own-teams/'+encodeURIComponent(id))
    const last=version===undefined?stored.versions[stored.versions.length-1]:stored.versions.find(v=>v.version===version)
    if(!last) throw Error('La versión no existe.')
    apply(await call<Parsed>('/own-teams/parse',{format:last.format,packed:last.packed}))
    setSaved({id:stored.id,name:stored.name,version:last,format:last.format});setName(stored.name)
    if(last!==stored.versions[stored.versions.length-1]) setNotice('Versión '+last.version+' abierta. Al guardar se crea una versión nueva.')
  })

  function update(i:number,patch:Partial<PokemonSet>){
    setTeam(team.map((set,j)=>j===i?{...set,...patch}:set));setDirty(true)
  }
  const found=(member:number,field:string,index?:number)=>issues.filter(x=>x.member===member && x.field===field &&
    (index===undefined || x.index===undefined || x.index===index))
  const general=issues.filter(x=>x.member===null || x.member>=team.length)
  const current=formats.find(f=>f.id===format)
  const rules=current?.mechanics||DEFAULT_MECHANICS
  const canPractice=!!saved && !dirty && saved.version.valid && saved.format===format && !!current?.practice && team.length===rules.teamSize
  const why=!current?.practice?'La práctica no está disponible en este reglamento.':team.length!==rules.teamSize?`La práctica necesita ${rules.teamSize} Pokémon.`:
    !saved?'Guarda una versión válida para practicar.':dirty?'Guarda los cambios para practicar con ellos.':
    !saved.version.valid?'La última versión guardada tiene errores.':''

  function field(i:number,key:'species'|'item'|'ability',label:string){
    const list=found(i,key), id=`vgc-e${i}-${key}`
    return <label>{label}<input value={team[i]![key]} aria-invalid={list.length>0} aria-describedby={list.length?id:undefined}
      onChange={e=>update(i,{[key]:e.target.value})}/>{list.length>0 && <Errors id={id} list={list}/>}</label>
  }
  function spread(i:number,key:'evs'|'ivs'){
    const set=team[i]!, list=found(i,key), id=`vgc-e${i}-${key}`
    const total=STATS.reduce((sum,[s])=>sum+(Number(set[key][s])||0),0)
    const points=key==='evs' && rules.statPoints
    return <fieldset aria-invalid={list.length>0} aria-describedby={list.length?id:undefined}>
      <legend>{key==='ivs'?'IVs':points?`Puntos de estadística · ${total}/66`:`EVs · ${total}/510`}</legend>
      <div className="vgc-stats">{STATS.map(([s,label])=><label key={s}>{label}
        <input type="number" min={0} max={key==='ivs'?31:points?32:252} step={key==='evs' && !points?4:1} value={set[key][s]}
          aria-invalid={list.some(x=>x.stat===s)}
          onChange={e=>update(i,{[key]:{...set[key],[s]:e.target.value===''?0:Number(e.target.value)}})}/></label>)}</div>
      {list.length>0 && <Errors id={id} list={list}/>}
    </fieldset>
  }

  return <div className="vgc-editor">
    <div className="sd-tools"><h2>Editor de equipos</h2>
      <button className="sd-link" onClick={onClose}>← Volver</button></div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {current?.pending && <p className="sd-note">{current.pending}</p>}
    {rules.statPoints && <p>Champions: 66 puntos de estadística (máx. 32 por estadística), IVs fijos, megaevolución y sin teracristalización.</p>}
    <div className="sd-grid">
      <label>Reglamento<select value={format} onChange={e=>{setFormat(e.target.value);setDirty(true)}}>
        {formats.map(f=><option key={f.id} value={f.id} disabled={!!f.pending}>{f.label||formatNames[f.id]||f.id}{f.pending?' · requiere actualizar el simulador':f.practice?'':' · sin práctica'}</option>)}</select></label>
      <label>Abrir equipo guardado<select value="" disabled={working || !library.length} onChange={e=>e.target.value && open(e.target.value)}>
        <option value="">{library.length?'Selecciona un equipo':'Aún no hay equipos guardados'}</option>
        {library.map(t=><option key={t.id} value={t.id}>{t.name} · v{t.latest?.version} · {formatNames[t.format]||t.format}{t.latest?.valid?'':' · con errores'}</option>)}</select></label>
    </div>
    <details open={!team.length}><summary>Importar texto de Showdown</summary>
      <textarea aria-label="Texto del equipo para importar" rows={8} value={source} onChange={e=>setSource(e.target.value)}
        placeholder={'Flutter Mane @ Booster Energy\nAbility: Protosynthesis\nLevel: 50\nTera Type: Fairy\nEVs: 4 HP / 252 SpA / 252 Spe\nTimid Nature\n- Moonblast\n- Shadow Ball\n- Icy Wind\n- Protect'}/>
      <button className="sd-button" disabled={working || !source.trim()} onClick={importText}>Importar</button>
    </details>
    {general.length>0 && <ul className="vgc-errors" aria-label="Errores del equipo">{general.map((x,k)=><li key={k}>{x.message}</li>)}</ul>}
    <div className="sd-grid">{team.map((set,i)=>{
      const moves=found(i,'moves'), level=found(i,'level'), nature=found(i,'nature'), tera=found(i,'teraType')
      return <article key={i} aria-label={'Miembro '+(i+1)+' · '+(set.species||'sin especie')}
        className={issues.some(x=>x.member===i)?'vgc-invalid':undefined}>
        <div className="sd-tools"><h3>{i+1} · {set.species||'Nuevo Pokémon'}</h3>
          <button className="sd-link" onClick={()=>{setTeam(team.filter((_,j)=>j!==i));setIssues([]);setDirty(true)}}>Quitar</button></div>
        {field(i,'species','Especie')}{field(i,'item','Objeto')}{field(i,'ability','Habilidad')}
        <div className="vgc-row">
          <label>Naturaleza<select value={set.nature} aria-invalid={nature.length>0} onChange={e=>update(i,{nature:e.target.value})}>
            {!NATURES.includes(set.nature) && <option value={set.nature}>{set.nature||'—'}</option>}
            {NATURES.map(n=><option key={n}>{n}</option>)}</select></label>
          <label>Nivel<input type="number" min={1} max={100} value={set.level} aria-invalid={level.length>0}
            onChange={e=>update(i,{level:Number(e.target.value)})}/></label>
          {rules.tera && <label>Teratipo<select value={set.teraType} aria-invalid={tera.length>0} onChange={e=>update(i,{teraType:e.target.value})}>
            {!TYPES.includes(set.teraType) && <option value={set.teraType}>{set.teraType||'—'}</option>}
            {TYPES.map(t=><option key={t}>{t}</option>)}</select></label>}
        </div>
        {[...nature,...level,...tera].length>0 && <Errors id={`vgc-e${i}-misc`} list={[...nature,...level,...tera]}/>}
        <fieldset><legend>Movimientos</legend>{set.moves.map((move,k)=>
          <input key={k} aria-label={'Movimiento '+(k+1)} value={move} aria-invalid={moves.some(x=>x.index===k)}
            onChange={e=>update(i,{moves:set.moves.map((m,j)=>j===k?e.target.value:m)})}/>)}
          {moves.length>0 && <Errors id={`vgc-e${i}-moves`} list={moves}/>}</fieldset>
        {spread(i,'evs')}{rules.statPoints?found(i,'ivs').length>0 && <Errors id={`vgc-e${i}-ivs`} list={found(i,'ivs')}/>:spread(i,'ivs')}
      </article>})}</div>
    <div className="sd-tools">
      <button className="sd-link" disabled={team.length>=6} onClick={()=>{setTeam([...team,blank()]);setDirty(true)}}>+ Añadir Pokémon</button>
      <button className="sd-button" disabled={working || !team.length} onClick={validate}>{working?'Comprobando…':'Validar'}</button>
    </div>
    {team.length>0 && <>
      <div className="sd-tools">
        <label>Nombre<input value={name} maxLength={60} onChange={e=>setName(e.target.value)} placeholder="Equipo sin nombre"/></label>
        <button className="sd-button" disabled={working} onClick={save}>{saved?'Guardar nueva versión':'Guardar equipo'}</button>
        {saved && <span>{saved.name} · v{saved.version.version}{dirty?' · cambios sin guardar':''}</span>}
      </div>
      <details><summary>Exportar a Showdown{dirty?' · valida o guarda para actualizar':''}</summary>
        <textarea aria-label="Equipo exportado para Showdown" readOnly rows={10} value={exported} onFocus={e=>e.target.select()}/></details>
      <h3>Partida de prueba</h3>
      {why && <p>{why}</p>}
      <button className="sd-button" disabled={busy || working || !canPractice}
        onClick={()=>saved && onPractice({id:saved.id,version:saved.version.version})}>{busy?'Preparando…':'Practicar con esta versión'}</button>
    </>}
  </div>
}

function Errors({id,list}:{id:string,list:Issue[]}){
  return <ul id={id} className="vgc-errors">{list.map((x,k)=><li key={k}>
    {FIELDS[x.field] && x.field!=='team'?FIELDS[x.field]+(x.index!==undefined && x.field==='moves'?' '+(x.index+1):'')+': ':''}{x.message}</li>)}</ul>
}
