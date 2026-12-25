import {useEffect,useState} from 'react'
import PokemonSprite from '../PokemonSprite'
import Robot from './Robot'

// Inicio: jugar, corregir partidas pendientes y un vistazo al metajuego.
export type Section='home'|'play'|'teach'|'live'|'teams'|'meta'
type Item={id:string,saved:string,label:string,marks:number[],fixes:number,goods:number,summary:{winner:string,ended:boolean,mine:string[]}}
const when=(iso:string)=>new Date(iso).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'})

export default function Home({api,usage,label,resume,go}:{api:string,usage?:{name:string,count:number,base:number}[],label:string,resume:boolean,go:(to:Section,id?:string)=>void}){
  const [games,setGames]=useState<Item[]>()
  useEffect(()=>{fetch(api+'/teach').then(r=>r.ok?r.json():[]).then(setGames).catch(()=>setGames([]))},[api])
  const saved=games?.reduce((n,g)=>n+g.fixes+g.goods,0)||0
  const todo=(games||[]).filter(g=>!g.fixes && !g.goods).sort((a,b)=>b.marks.length-a.marks.length).slice(0,3)
  const last=games?.[0]
  return <>
    <section className="vgc-hero"><div className="sd-wrap"><div><h1>¿Echamos una partida?</h1>
        <p>Juega contra la IA. Si se equivoca, márcalo y luego le enseñas la jugada buena.</p>
        {last && last.summary.mine.length>0 && <div className="vgc-last"><strong>Tu última partida</strong><div>{last.summary.mine.map((n,i)=><span key={i} title={n}><PokemonSprite name={n}/></span>)}</div></div>}
        <div className="vgc-actions"><button className="sd-button big" onClick={()=>go('play')}>{resume?'Continuar partida':'Jugar contra la IA'}</button><button className="vgc-plain" onClick={()=>go('teams')}>Ver mis equipos</button></div></div>
      <Robot size={280}/></div></section>
    <div className="sd-wrap vgc-home">
      <section className="vgc-panel"><h2>Partidas por corregir</h2>
        {!games?<p>Cargando…</p>:todo.length?<ul className="vgc-todo">{todo.map(g=><li key={g.id}><div className="vgc-mini">{g.summary.mine.slice(0,4).map((n,i)=><PokemonSprite key={i} name={n}/>)}</div>
          <div><strong>{!g.summary.ended?'Sin terminar':g.summary.winner==='Tú'?'Ganaste':g.summary.winner?'Ganó la IA':'Empate'}</strong><small>{when(g.saved)} · {g.label}{g.marks.length?' · '+g.marks.length+(g.marks.length===1?' fallo marcado':' fallos marcados'):''}</small></div>
          <button className="vgc-second" onClick={()=>go('teach',g.id)}>Corregir</button></li>)}</ul>:<p>{games.length?'Estás al día. No queda ninguna partida por corregir.':'Aquí aparecerán tus partidas cuando juegues la primera.'}</p>}
        {saved>0 && <p><strong>{saved} {saved===1?'jugada enseñada':'jugadas enseñadas'}.</strong> La IA las aprenderá en el próximo entrenamiento.</p>}</section>
      <section className="vgc-panel"><div className="vgc-title"><h2>Lo más usado</h2><button className="sd-link" onClick={()=>go('meta')}>Ver todo</button></div>
        {usage?.length?<><p className="vgc-hint">{label}</p><ol className="vgc-bars">{usage.slice(0,5).map(r=>{const p=100*r.count/r.base;return <li key={r.name}><PokemonSprite name={r.name}/><strong>{r.name}</strong><span><i style={{width:p+'%'}}/></span><b>{Math.round(p)} %</b></li>})}</ol></>:<p>Todavía no hay partidas públicas guardadas.</p>}</section>
    </div></>
}
