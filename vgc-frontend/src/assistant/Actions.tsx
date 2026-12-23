import {useState} from 'react'
import PokemonSprite from '../PokemonSprite'

// Selector de una acción con botones. Lo comparten el combate y la corrección de jugadas.
// La única fuente de verdad es el índice dentro de `acts`, el mismo que valida el simulador.
export type Act={kind:'move'|'switch'|'pass',name:string,type?:string,status?:boolean,target?:number,to?:string,mod?:''|'mega'|'tera',tera?:string,eff?:number}

const TYPES:Record<string,[string,string]>={Normal:['Normal','#5f676b'],Fire:['Fuego','#b8431f'],Water:['Agua','#2b6ea8'],Electric:['Eléctrico','#8a6100'],Grass:['Planta','#2f7d35'],
  Ice:['Hielo','#2a7584'],Fighting:['Lucha','#a03a30'],Poison:['Veneno','#7a4bb0'],Ground:['Tierra','#8a5a22'],Flying:['Volador','#4a68b0'],Psychic:['Psíquico','#b03a6a'],
  Bug:['Bicho','#5d7414'],Rock:['Roca','#75683a'],Ghost:['Fantasma','#57508c'],Dragon:['Dragón','#4a4fb5'],Dark:['Siniestro','#4a4550'],Steel:['Acero','#56707d'],Fairy:['Hada','#a8457f'],Stellar:['Astral','#4c6167']}
const typeName=(t?:string)=>TYPES[t||'']?.[0]||t||''
const effect=(e?:number)=>e===undefined?'':e===0?'Sin efecto':e>1?'Muy eficaz':e<1?'Poco eficaz':'Eficacia normal'
/** Dos acciones que el reglamento no permite a la vez. */
const clash=(a:Act,b?:Act)=>!!b && (a.kind==='switch' && b.kind==='switch' && a.name===b.name || !!a.mod && a.mod===b.mod)
export const describe=(a?:Act)=>!a?'Sin elegir':a.kind==='pass'?'No actúa':a.kind==='switch'?'Cambia a '+a.name:a.name+(a.to?' a '+a.to:'')+(a.mod==='mega'?' · Megaevolución':a.mod==='tera'?' · Tera':'')

export default function Actions({acts,value,other,done,hp={},disabled,onPick}:{acts:Act[],value:number,other?:Act,done?:number,
  hp?:Record<string,number>,disabled?:boolean,onPick:(index:number)=>void}){
  const [aim,setAim]=useState<number>()
  const cur=acts[value]
  const attacks=acts.filter(a=>a.kind==='move')
  const names=[...new Set(attacks.map(a=>a.name))]
  const targets=[...new Map(attacks.filter(a=>a.target).map(a=>[a.target!,a.to!])).entries()].sort((a,b)=>b[0]>0 && a[0]>0?a[0]-b[0]:b[0]-a[0])
  const goal=cur?.target || aim || targets[0]?.[0] || 0
  // Conserva objetivo y mecánica al cambiar de movimiento, siempre que existan para ese movimiento.
  const find=(name:string,target:number,mod?:string)=>{
    const own=attacks.filter(a=>a.name===name)
    const hit=own.filter(a=>a.target===target)
    const pool=hit.length?hit:own.filter(a=>a.target===own[0].target)
    return pool.find(a=>a.mod===(mod||'') && !clash(a,other)) || pool[0]
  }
  const pick=(a?:Act)=>{if(a) onPick(acts.indexOf(a))}
  const was=done===undefined?undefined:acts[done]
  const mods=(['mega','tera'] as const).filter(m=>attacks.some(a=>a.mod===m))
  const switches=acts.filter(a=>a.kind==='switch')
  const tag=<small className="vgc-did">Lo que hizo</small>
  return <div className="vgc-acts">
    {targets.length>0 && <div className="vgc-targets" role="group" aria-label="Objetivo"><span>Objetivo</span>{targets.map(([t,name])=>
      <button key={t} disabled={disabled} className={t<0?'ally':''} aria-pressed={goal===t} onClick={()=>{setAim(t);if(cur?.target) pick(find(cur.name,t,cur.mod))}}>{name}{t<0?' (aliado)':''}{was?.target===t?tag:null}</button>)}</div>}
    {names.length>0 && <div className="vgc-moves" role="group" aria-label="Movimientos">{names.map(name=>{
      const a=find(name,goal,cur?.mod)
      const note=a.status?'Estado':a.target?(a.target!==goal?'Solo a '+a.to:effect(a.eff)):'No eliges objetivo'
      return <button key={name} disabled={disabled} aria-pressed={cur?.kind==='move' && cur.name===name} style={{background:TYPES[a.type||'']?.[1]||'#4c6167'}} onClick={()=>pick(a)}>
        <strong>{name}</strong><span>{typeName(a.type)} · {note}</span>{was?.kind==='move' && was.name===name?tag:null}</button>})}</div>}
    {mods.map(m=>{
      const on=cur?.mod===m, next=cur?.kind==='move'?attacks.find(a=>a.name===cur.name && a.target===cur.target && a.mod===(on?'':m)):undefined
      const tera=attacks.find(a=>a.mod==='tera')?.tera
      return <button key={m} className="vgc-mod" aria-pressed={on} disabled={disabled || !next || (!on && clash(next,other))} onClick={()=>pick(next)}>{m==='mega'?'Megaevolucionar':'Teracristalizar'+(tera?' · '+typeName(tera):'')}{was?.mod===m?tag:null}</button>})}
    {switches.length>0 && <div className="vgc-switches" role="group" aria-label="Cambiar Pokémon"><span>Cambiar a</span>{switches.map(a=>
      <button key={a.name} disabled={disabled || clash(a,other)} aria-pressed={cur===a} onClick={()=>pick(a)}><PokemonSprite name={a.name}/>{a.name}{hp[a.name]===undefined?'':' · '+hp[a.name]+' %'}{was===a?tag:null}</button>)}</div>}
    {acts.length===1 && acts[0].kind==='pass' && <p className="vgc-hint">No tiene que hacer nada ahora.</p>}
  </div>
}
