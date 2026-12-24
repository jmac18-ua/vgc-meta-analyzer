import {useEffect,useState} from 'react'
import PokemonSprite from '../PokemonSprite'
import {typeName} from './Actions'

// Los dos equipos con sus datos reales y lo que hacía cada ataque en la decisión que se corrige (34). Es solo para el
// jugador: incluye lo que la IA no sabía, y nada de esto se guarda con la corrección.
type Side='you'|'ai'
type Stat='hp'|'atk'|'def'|'spa'|'spd'|'spe'
type Mon={name:string,species:string,types:string[],tera:string,active:boolean,fainted:boolean,status:string,hp:number,maxhp:number,item:string,ability:string,nature:string,
  points:Record<Stat,number>,stats:Record<Stat,number>,now:Record<Stat,number>,boosts:Record<string,number>,speed:number|null,moves:string[],mechanic:''|'mega'|'tera',slot:number|null,used:boolean}
type Hit={to:Side,slot:number,name:string,hp:number,result:'no'|'ko'|'chance'|'survives'|'immune'|'fails'|'substitute',min?:number,max?:number,percent?:[number,number],chance?:number,accuracy?:number}
type Attack={side:Side,slot:number,move:string,type:string,note:''|'attack'|'charge'|'disabled',hits:Hit[]}
type Data={turn:number,preview:boolean,points:boolean,teams:Record<Side,Mon[]>,attacks:Attack[]}

const STATS:[Stat,string][]=[['hp','PS'],['atk','Ata'],['def','Def'],['spa','AtE'],['spd','DfE'],['spe','Vel']]
const STATUS:Record<string,string>={brn:'quemado',par:'paralizado',psn:'envenenado',tox:'muy envenenado',slp:'dormido',frz:'congelado'}
const NOTES={attack:'solo si el objetivo ataca',charge:'este turno solo carga',disabled:'no podía usarlo'}
const comma=(n:number)=>String(n).replace('.',',')
const range=(a:number,b:number)=>a===b?comma(a):comma(a)+'–'+comma(b)
function verdict(h:Hit):[string,string]{
  if(h.result==='ko') return ['ko','Lo derrota']
  if(h.result==='chance') return ['maybe','Puede derrotarlo'+(h.chance?` (${h.chance} de 16 tiradas)`:'')]
  if(h.result==='survives') return ['no','Aguanta con 1 PS o más']
  if(h.result==='substitute') return ['no','Golpea al sustituto']
  if(h.result==='immune') return ['no','No le afecta']
  if(h.result==='fails') return ['no','Fallaría']
  return ['no','No lo derrota']
}

export default function Matchup({load,step}:{load:<T>(path:string)=>Promise<T>,step:string}){
  const [open,setOpen]=useState(false)
  const [tab,setTab]=useState<Side|'teams'>('ai')
  const [use,setUse]=useState<{step:string,you?:number,ai?:number}>({step})
  const [data,setData]=useState<{key:string,value?:Data,error?:string}>()
  // Al cambiar de decisión se olvida la mecánica elegida en la anterior.
  const chosen=use.step===step?use:{step}
  const path=step+'/teams?'+(['you','ai'] as const).filter(s=>chosen[s]!==undefined).map(s=>s+'='+chosen[s]).join('&')
  useEffect(()=>{
    if(!open) return
    let live=true
    load<Data>(path).then(value=>{if(live) setData({key:path,value})},e=>{if(live) setData({key:path,error:e instanceof Error?e.message:'No se pudo calcular.'})})
    return ()=>{live=false}
  },[open,path])
  const ready=data?.key===path, d=data?.key.startsWith(step+'/')?data.value:undefined
  const owner=(s:Side,name:string)=>s==='you'?'tu '+name:name+' de la IA'
  const active=d?(['ai','you'] as const).flatMap(side=>d.teams[side].filter(m=>m.active).map(m=>({side,m}))):[]
  const able=active.filter(({m})=>m.mechanic)
  // En la selección inicial todavía no hay ataques: solo se enseñan los equipos.
  const shown=d?.attacks.length?tab:'teams'
  return <details className="vgc-panel vgc-matchup" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Los dos equipos y el daño de cada ataque</summary>
    {ready && data?.error && <p role="alert" className="sd-note">{data.error}</p>}
    {!d ? !data?.error && <p>Calculando…</p> : <div className="vgc-matchup-body" aria-busy={!ready}>
      <p className="vgc-hint">Datos reales de los dos, justo antes de jugar. La IA no conocía tu reparto, tus objetos ni tus reservas sin mostrar. Corrígela con jugadas que tengan sentido con lo que ella veía.</p>
      {d.attacks.length>0 && <div className="vgc-switches" role="group" aria-label="Qué ver">{([['ai','Ataques de la IA'],['you','Tus ataques'],['teams','Los dos equipos']] as const).map(([id,name])=>
        <button key={id} className="vgc-mod" aria-pressed={shown===id} onClick={()=>setTab(id)}>{name}</button>)}</div>}
      {shown!=='teams' ? <>
        {able.length>0 && <div className="vgc-switches"><span>Calcular con</span>{able.map(({side,m})=>{const on=chosen[side]===m.slot
          return <button key={side+m.name} className="vgc-mod" aria-pressed={on} onClick={()=>setUse({...chosen,step,[side]:on?undefined:m.slot!})}>{m.mechanic==='mega'?'Mega':'Tera'} de {owner(side,m.name)}</button>})}</div>}
        <div className="vgc-pair">{active.filter(x=>x.side===shown).map(({side,m})=><section key={side+m.name} className="vgc-attacks" aria-label={'Ataques de '+owner(side,m.name)}><h4><PokemonSprite name={m.species}/>Ataca {owner(side,m.name)}</h4>
          {d.attacks.filter(a=>a.side===side && a.slot===m.slot).map(a=><div key={a.move}><strong>{a.move}</strong> <small>{[typeName(a.type),a.note && NOTES[a.note]].filter(Boolean).join(' · ')}</small>
            {a.hits.length?<ul>{a.hits.map(h=>{const [tone,text]=verdict(h);return <li key={h.to+h.slot}><span>A {owner(h.to,h.name)}{h.percent && <> <strong>{range(...h.percent)} %</strong><small>Quita {range(h.min!,h.max!)} y tenía {h.hp} PS</small></>}</span>
              <b className={tone}>{text}{h.accuracy?` · acierta el ${Math.round(h.accuracy)} %`:''}</b></li>})}</ul>:<p className="vgc-hint">Depende de lo que pase en el turno.</p>}</div>)}
          {!d.attacks.some(a=>a.side===side && a.slot===m.slot) && <p className="vgc-hint">No tiene ataques.</p>}</section>)}</div>
        <p className="vgc-hint">Sin golpes críticos y con el campo, el clima, los objetos y las mejoras de ese momento. No cuenta lo que ocurra antes en el mismo turno, como un cambio, una protección o un golpe previo.</p></> :
      <div className="vgc-pair">{(['you','ai'] as const).map(side=><section key={side} aria-label={side==='you'?'Tu equipo':'Equipo de la IA'}><h4>{side==='you'?'Tu equipo':'Equipo de la IA'}</h4>
        <ul className="vgc-sets">{d.teams[side].map(m=><li key={m.name} className={m.fainted?'out':''}>
          <div><PokemonSprite name={m.species}/><span><strong>{m.species}</strong>{m.fainted?'Debilitado':`${m.hp} de ${m.maxhp} PS`}{m.status && !m.fainted?' · '+(STATUS[m.status]||m.status):''}{m.active?' · en el campo':''}</span></div>
          <p>{[m.types.map(typeName).join(' y ')+(m.tera?' (Tera)':''),m.item||'Sin objeto',m.ability].filter(Boolean).join(' · ')}</p>
          <dl>{STATS.map(([s,name])=>{const b=m.boosts[s]||0;return <div key={s}><dt>{name}</dt><dd>{m.now[s]}{b?<small> {b>0?'+':''}{b}</small>:null}</dd></div>})}</dl>
          <p className="vgc-hint">{[m.nature,STATS.filter(([s])=>m.points[s]).map(([s,name])=>m.points[s]+' '+name).join(', ')+(d.points?' (puntos)':' (EVs)')].filter(Boolean).join(' · ')}
            {m.speed!==null && m.speed!==m.now.spe && <><br/>Actúa con {m.speed} de velocidad</>}<br/>{m.moves.join(', ')}</p></li>)}</ul></section>)}</div>}
    </div>}
  </details>
}
