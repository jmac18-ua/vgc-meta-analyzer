import {useEffect,useState} from 'react'

// Calculadora de daño (21). El cálculo lo hace el simulador local (/api/calc) con sus 16 tiradas.
type Format={id:string,label:string,build:boolean,mechanics?:{tera:boolean,mega:boolean}}
type Side={text:string,boosts:Record<string,number>,tera:boolean,mega:boolean,status:string,hp:number}
type Result={move:string,category:string,type:string,immune:boolean,rolls:number[],critRolls:number[],hp:number,maxhp:number,
  percent:[number,number],ko:{hits:number,chance:number}[],assumptions:string[],weather:string,terrain:string,
  attacker:{species:string,item:string,ability:string,stats:Record<string,number>,tera:string},
  defender:{species:string,item:string,ability:string,stats:Record<string,number>,tera:string}}
export type CalcPreset={key:number,format?:string,attacker?:string,defender?:string,move?:string}

const BOOSTS:[string,string][]=[['atk','Ata'],['def','Def'],['spa','AtE'],['spd','DfE'],['spe','Vel']]
const STATUS:Record<string,string>={'':'Sin estado',brn:'Quemado',par:'Paralizado',psn:'Envenenado',tox:'Gravemente envenenado'}
const WEATHER:Record<string,string>={none:'Sin clima',sun:'Sol',rain:'Lluvia',sand:'Arena',snow:'Nieve'}
const TERRAIN:Record<string,string>={none:'Sin campo',electric:'Eléctrico',grassy:'Hierba',psychic:'Psíquico',misty:'Niebla'}
const side=(text=''):Side=>({text,boosts:{},tera:false,mega:false,status:'',hp:100})
const movesOf=(text:string)=>text.split('\n').map(l=>l.trim()).filter(l=>l.startsWith('-')).map(l=>l.replace(/^-\s*/,''))
const pct=(n:number)=>(Math.round(n*1000)/10).toLocaleString('es-ES')+' %'

export default function DamageCalc({api,preset,onClose}:{api:string,preset?:CalcPreset,onClose:()=>void}){
  const [formats,setFormats]=useState<Format[]>([])
  const [format,setFormat]=useState(preset?.format||'gen9vgc2024regg')
  const [attacker,setAttacker]=useState<Side>(side(preset?.attacker))
  const [defender,setDefender]=useState<Side>(side(preset?.defender))
  const [move,setMove]=useState(preset?.move||'')
  const [field,setField]=useState<Record<string,string|boolean>>({weather:'none',terrain:'none',spread:true})
  const [result,setResult]=useState<Result>()
  const [error,setError]=useState('')
  const [working,setWorking]=useState(false)
  useEffect(()=>{fetch(api+'/own-teams/formats').then(r=>r.ok?r.json():[]).then(setFormats).catch(()=>{})},[api])
  useEffect(()=>{
    if(!preset) return
    setFormat(preset.format||'gen9vgc2024regg');setAttacker(side(preset.attacker));setDefender(side(preset.defender))
    setMove(preset.move||'');setResult(undefined)
  },[preset?.key])
  const rules=formats.find(f=>f.id===format)?.mechanics||{tera:true,mega:false}
  const moves=movesOf(attacker.text)

  async function run(){
    setWorking(true);setError('')
    try{
      const body={format,move:move||moves[0],field,
        attacker:{text:attacker.text,boosts:attacker.boosts,tera:attacker.tera,mega:attacker.mega,status:attacker.status},
        defender:{text:defender.text,boosts:defender.boosts,tera:defender.tera,mega:defender.mega,status:defender.status,hp:defender.hp}}
      const response=await fetch(api+'/calc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const data=await response.json().catch(()=>({}))
      if(!response.ok || data.failure) throw Error(data.failure||'No se pudo calcular.')
      setResult(data)
    }catch(e){setResult(undefined);setError(e instanceof Error?e.message:'Error inesperado')}
    finally{setWorking(false)}
  }
  function sideForm(value:Side,set:(s:Side)=>void,title:string,attacking:boolean){
    const stats=attacking?BOOSTS.filter(([s])=>s==='atk'||s==='spa'||s==='spe'):BOOSTS.filter(([s])=>s==='def'||s==='spd'||s==='spe')
    return <fieldset><legend>{title}</legend>
      <textarea aria-label={'Set del '+title.toLowerCase()} rows={8} value={value.text} onChange={e=>set({...value,text:e.target.value})}
        placeholder={'Pega un set de Showdown\nIncineroar @ Sitrus Berry\nAbility: Intimidate\n…'}/>
      <div className="vgc-row">{stats.map(([s,label])=><label key={s}>{label}
        <select value={value.boosts[s]||0} onChange={e=>set({...value,boosts:{...value.boosts,[s]:Number(e.target.value)}})}>
          {[6,5,4,3,2,1,0,-1,-2,-3,-4,-5,-6].map(n=><option key={n} value={n}>{n>0?'+'+n:n}</option>)}</select></label>)}</div>
      <div className="vgc-row">
        <label>Estado<select value={value.status} onChange={e=>set({...value,status:e.target.value})}>
          {Object.entries(STATUS).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>
        {!attacking && <label>PS actuales (%)<input type="number" min={1} max={100} value={value.hp} onChange={e=>set({...value,hp:Number(e.target.value)})}/></label>}
      </div>
      {rules.tera && <label className="vgc-check"><input type="checkbox" checked={value.tera} onChange={e=>set({...value,tera:e.target.checked})}/> Teracristalizado</label>}
      {rules.mega && <label className="vgc-check"><input type="checkbox" checked={value.mega} onChange={e=>set({...value,mega:e.target.checked})}/> Megaevolucionado</label>}
    </fieldset>
  }
  const toggle=(key:string,label:string)=><label className="vgc-check" key={key}><input type="checkbox" checked={!!field[key]}
    onChange={e=>setField({...field,[key]:e.target.checked})}/> {label}</label>

  return <div className="vgc-editor">
    <div className="sd-tools"><h2>Calculadora de daño</h2><button className="sd-link" onClick={onClose}>← Volver</button></div>
    <p>Usa el simulador local: aplica objetos, habilidades, clima, campo, megaevolución y teracristal como en combate.</p>
    {error && <p role="alert" className="sd-note">{error}</p>}
    <div className="sd-grid">
      <label>Reglamento<select value={format} onChange={e=>{setFormat(e.target.value);setResult(undefined)}}>
        {(formats.length?formats.filter(f=>f.build):[{id:'gen9vgc2024regg',label:'Reg. G'}]).map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
      <label>Movimiento<select value={move||moves[0]||''} onChange={e=>setMove(e.target.value)} disabled={!moves.length}>
        {moves.length?moves.map(m=><option key={m}>{m}</option>):<option value="">Pega el set del atacante</option>}</select></label>
    </div>
    <div className="sd-grid">{sideForm(attacker,setAttacker,'Atacante',true)}{sideForm(defender,setDefender,'Defensor',false)}</div>
    <fieldset><legend>Campo</legend>
      <div className="vgc-row">
        <label>Clima<select value={String(field.weather)} onChange={e=>setField({...field,weather:e.target.value})}>
          {Object.entries(WEATHER).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>
        <label>Campo<select value={String(field.terrain)} onChange={e=>setField({...field,terrain:e.target.value})}>
          {Object.entries(TERRAIN).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <div className="vgc-checks">{toggle('spread','Área contra dos objetivos')}{toggle('helpingHand','Refuerzo')}
        {toggle('reflect','Reflejo')}{toggle('lightscreen','Pantalla de luz')}{toggle('auroraveil','Velo aurora')}{toggle('friendGuard','Compañerismo')}</div>
    </fieldset>
    <button className="sd-button" disabled={working || !attacker.text.trim() || !defender.text.trim()} onClick={run}>{working?'Calculando…':'Calcular'}</button>
    {result && <section aria-live="polite" className="vgc-result">
      <h3>{result.attacker.species} → {result.defender.species} · {result.move} ({result.type}, {result.category==='Physical'?'físico':result.category==='Special'?'especial':'estado'})</h3>
      {result.immune ? <p><strong>Sin efecto:</strong> el defensor es inmune.</p> : !result.rolls.length ? <p>El movimiento no causa daño directo.</p> : <>
        <p><strong>{result.rolls[0]}–{result.rolls[result.rolls.length-1]} PS</strong> ({result.percent[0].toLocaleString('es-ES')}–{result.percent[1].toLocaleString('es-ES')} % de {result.maxhp} PS; quedan {result.hp} PS)</p>
        <p>{result.ko.filter(k=>k.chance>0).slice(0,1).map(k=>k.chance>=1?`Derrota segura en ${k.hits} ${k.hits===1?'golpe':'golpes'}`:`${pct(k.chance)} de derrotar en ${k.hits} ${k.hits===1?'golpe':'golpes'}`)[0]||'No derrota en cuatro golpes.'}</p>
        <p>Crítico: {result.critRolls[0]}–{result.critRolls[result.critRolls.length-1]} PS</p>
        <details><summary>Tiradas, estadísticas y supuestos</summary>
          <p>Tiradas: {result.rolls.join(', ')}</p>
          <p>{result.attacker.species} ({result.attacker.ability}, {result.attacker.item||'sin objeto'}{result.attacker.tera?', Tera '+result.attacker.tera:''}): {Object.entries(result.attacker.stats).map(([k,v])=>k+' '+v).join(' · ')}</p>
          <p>{result.defender.species} ({result.defender.ability}, {result.defender.item||'sin objeto'}{result.defender.tera?', Tera '+result.defender.tera:''}): {Object.entries(result.defender.stats).map(([k,v])=>k+' '+v).join(' · ')}</p>
          <ul>{result.assumptions.map((a,i)=><li key={i}>{a}</li>)}</ul>
        </details>
      </>}
    </section>}
  </div>
}
