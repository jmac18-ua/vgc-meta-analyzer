import {useEffect,useRef,useState} from 'react'
import PokemonSprite from '../PokemonSprite'
import Actions,{DamageNote,describe,type Act} from './Actions'
import Log,{lastTurn} from './Log'
import Copilot,{type CopilotInfo} from './Copilot'

// Tablero de la práctica. Solo dibuja lo que envía el simulador, que ya oculta lo que el jugador no ve.
export type RivalInfo={agent:string,label:string,runtime?:string,decisions?:number,model_p50_ms?:number|null,model_p95_ms?:number|null,
  rss_mb?:number|null,start_ms?:number,fallback?:number,rejected?:number,errors?:number,lastError?:string}
type Mon={name:string,species:string,hp:number,status:string,tera:string,item?:string,ability?:string,moves?:string[],
  currentHp?:number,maxHp?:number,boosts?:Record<string,number>,speed?:{low:number,high:number,first:number,last:number}}
type FoeMon=Mon&{state:'active'|'bench'|'fainted'|'unseen'|'out'}
export type Game={session:string,turn:number,step:number,preview:boolean,ended:boolean,winner:string,rival?:RivalInfo,
  mine:string[],foes:string[],foeTeam?:FoeMon[],options:string[][],acts:Act[][],field:{mine:Mon[],foes:(Mon|null)[],active:number,conditions:string[]},
  log:string[],error:string,format?:string,stale?:boolean,review?:string,aiTurn?:number|null,marks?:number[],rqid?:number|null,copilot?:CopilotInfo|null}
const STATUS:Record<string,string>={brn:'Quemado',par:'Paralizado',slp:'Dormido',frz:'Congelado',psn:'Envenenado',tox:'Muy envenenado'}
const ms=(n?:number|null)=>n==null?'—':n<10?n.toFixed(1).replace('.',',')+' ms':Math.round(n)+' ms'

const STATS:Record<string,string>={atk:'Atq',def:'Def',spa:'AtE',spd:'DeE',spe:'Vel',accuracy:'Pre',evasion:'Eva'}
const health=(m:Mon)=>m.currentHp==null?m.hp+' %':m.currentHp+'/'+m.maxHp+' PS'
const item=(m:Mon)=>m.item===undefined?'':m.item||'Sin objeto'
const range=(low:number,high:number)=>low===high?String(low):low+'–'+high
const orderHelp='Puesto estimado a igual prioridad, con las estadísticas y efectos visibles. Los empates, objetos y habilidades ocultos pueden cambiar el orden.'

function Plate({mon,side}:{mon:Mon|null,side:string}){
  if(!mon) return null
  const {speed}=mon
  const changes=Object.entries(mon.boosts||{})
  return <div className={'vgc-mon '+side+(mon.hp?'':' out')}><div className="vgc-plate"><div><strong>{mon.name}</strong><span>{health(mon)}</span></div>
    <div className="vgc-hp"><i className={mon.hp>50?'':mon.hp>20?'mid':'low'} style={{width:mon.hp+'%'}}/></div>
    <div className="vgc-stats">
      {!!mon.hp && <span className="vgc-speed" title={orderHelp}>{speed
        ? <>Orden ≈{range(speed.first,speed.last)} · Vel {range(speed.low,speed.high)}</>:'Orden ?'}</span>}
      {item(mon) && <span>{item(mon)}</span>}
      {(mon.status||mon.tera) && <small>{[STATUS[mon.status]||mon.status,mon.tera&&'Tera '+mon.tera].filter(Boolean).join(' · ')}</small>}
    </div>
    {changes.length>0 && <div className="vgc-boosts">{changes.map(([stat,n])=>
      <span key={stat} className={n>0?'up':'down'}>{STATS[stat]||stat} {n>0?'+':''}{n}</span>)}</div>}</div>
    <div className="vgc-stand"><PokemonSprite name={mon.species}/></div></div>
}
function Arena({game}:{game:Game}){
  const {field}=game
  return <div className="vgc-arena"><svg aria-hidden="true" viewBox="0 0 900 460" preserveAspectRatio="xMidYMid slice">
      <defs><linearGradient id="vgc-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6cc5dc"/><stop offset="1" stopColor="#d5f1ea"/></linearGradient>
        <linearGradient id="vgc-grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8fcf86"/><stop offset="1" stopColor="#4f9e62"/></linearGradient></defs>
      <rect width="900" height="460" fill="url(#vgc-sky)"/><path d="M0 170Q120 84 250 150T520 128T760 142T900 116V260H0Z" fill="#9ed4c8"/>
      <path d="M0 196Q170 130 330 184T640 172T900 176V270H0Z" fill="#6fb9a0"/><path d="M0 206Q450 172 900 206V460H0Z" fill="url(#vgc-grass)"/>
      <ellipse cx="450" cy="318" rx="420" ry="118" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="5"/><path d="M30 318H870" stroke="#fff" strokeOpacity=".55" strokeWidth="5"/></svg>
    {field.conditions.length>0 && <p className="vgc-conditions">Turnos · {field.conditions.join(' · ')}</p>}
    <div className="vgc-side" role="group" aria-label="Rival en el campo">{field.foes.map((m,i)=><Plate key={i} mon={m} side="foe"/>)}</div>
    <div className="vgc-side" role="group" aria-label="Tus Pokémon en el campo">{field.mine.slice(0,field.active).map((m,i)=><Plate key={i} mon={m} side="own"/>)}</div></div>
}

// Los seis de la IA. Hasta que sale, no se sabe si eligió a cada uno.
const PLACE:Record<FoeMon['state'],string>={active:'En campo',bench:'En reserva',fainted:'Debilitado',unseen:'Sin ver',out:'No participa'}
function FoeTeam({team}:{team:FoeMon[]}){
  const left=4-team.filter(m=>m.state!=='unseen' && m.state!=='out').length
  return <section className="vgc-panel warm vgc-foeteam" aria-label="Equipo de la IA"><h3>Equipo de la IA</h3>
    <p>{left>0?(left===1?'Falta uno por ver.':'Faltan '+left+' por ver.'):'Ya has visto a sus cuatro.'}</p>
    <ul>{team.map((m,i)=><li key={i} className={m.state}><PokemonSprite name={m.species}/><span><strong>{m.name}</strong>
      <span>{PLACE[m.state]}{(m.state==='active'||m.state==='bench') && ' · '+m.hp+' %'}</span>
      {(m.status||m.tera) && <small>{[STATUS[m.status]||m.status,m.tera&&'Tera '+m.tera].filter(Boolean).join(' · ')}</small>}</span></li>)}</ul></section>
}

export default function Battle({game,label,picks,busy,copilot,onPicks,onSubmit,onMark,onCorrect,onLeave}:{game:Game,label:string,picks:number[],busy:boolean,copilot:boolean,
  onPicks:(picks:number[])=>void,onSubmit:(action:Record<string,unknown>)=>void,onMark:(turn:number,on:boolean)=>void,onCorrect:()=>void,onLeave:()=>void}){
  const [slot,setSlot]=useState(0)
  // Cada decisión empieza en el primer Pokémon que tiene algo que elegir.
  useEffect(()=>setSlot(Math.max(0,picks.findIndex(p=>p<0))),[game.session,game.step])
  // Al confirmar, el botón se desactiva y el foco se pierde: se devuelve a la pregunta del turno sin mover la página.
  const ask=useRef<HTMLHeadingElement>(null)
  const jump=useRef(false)
  useEffect(()=>{
    if(busy) return
    const active=document.activeElement
    if(jump.current && (!active || active===document.body || active.matches(':disabled'))) ask.current?.focus({preventScroll:true})
    jump.current=true
  },[game.session,game.step,game.ended,busy])
  // Cada pantalla de la partida empieza arriba: elegir, combatir y terminar.
  useEffect(()=>{window.scrollTo(0,0)},[game.session,game.preview,game.ended])
  const root=useRef<HTMLDivElement>(null)
  const [keys,setKeys]=useState(localStorage.getItem('vgc-keys')!=='off')
  useEffect(()=>{
    if(!keys || game.preview || game.ended) return
    const press=(e:KeyboardEvent)=>{
      if(e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
      const on=e.target as HTMLElement
      if(on.matches('input,select,textarea')) return
      // Intro conserva su uso normal en los botones. Solo confirma si el que tiene el foco ya está elegido.
      if(e.key==='Enter' && on.matches('button,a,summary') && !on.matches('.vgc-moves [aria-pressed=true],.vgc-switches [aria-pressed=true]')) return
      const key=e.key.length===1?e.key.toUpperCase():e.key
      const button=root.current?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"]:not(:disabled)`)
      if(button){e.preventDefault();button.click()}
    }
    addEventListener('keydown',press)
    return ()=>removeEventListener('keydown',press)
  },[keys,game.preview,game.ended])
  const {field,rival}=game
  const neural=rival?.agent==='neural'
  const confirm=()=>onSubmit({selection:picks,step:game.step})
  const details=neural && <details className="vgc-hint"><summary>Detalles de la red</summary>{rival.label} · {rival.decisions??0} {rival.decisions===1?'decisión':'decisiones'} · {ms(rival.model_p50_ms)} por decisión (p95 {ms(rival.model_p95_ms)}) · {rival.rss_mb==null?'—':String(rival.rss_mb).replace('.',',')} MB{rival.runtime?' · '+rival.runtime:''}</details>
  const fallback=neural && (rival.fallback??0)>0 && <p className="sd-note">La red no pudo decidir en {rival.fallback} {rival.fallback===1?'turno':'turnos'} y jugó la IA por reglas{rival.lastError?': '+rival.lastError:''}.</p>
  const helper=copilot && !game.ended && (game.copilot?.on
    ? <Copilot info={game.copilot} rqid={game.rqid} busy={busy} onMark={onPicks} onOff={()=>onSubmit({copilot:false})}/>
    : <button className="vgc-second" disabled={busy} title="Sugerencias de la red para tus turnos" onClick={()=>onSubmit({copilot:true})}>{busy?'Cargando…':'Activar el copiloto'}</button>)
  const versus=label+' · contra la '+(neural?'red neuronal':'IA por reglas')

  if(game.preview){
    const name=(i:number)=>picks[i]===undefined?'por elegir':field.mine[picks[i]].name
    return <div className="vgc-game">
      <div className="vgc-title"><div><h2 ref={ask} tabIndex={-1}>Elige a tus cuatro</h2><p>Pulsa en orden. Los dos primeros salen al campo.</p></div><span className="vgc-badge">{versus}</span></div>
      <div className="vgc-panel warm vgc-foes"><h3>Equipo de la IA</h3><ul>{field.foes.map((m,i)=>m && <li key={i}><PokemonSprite name={m.species}/>{m.name}</li>)}</ul></div>
      <div className="vgc-cards">{field.mine.map((m,i)=>{const n=picks.indexOf(i);return <button key={i} aria-pressed={n>=0} disabled={busy}
        onClick={()=>onPicks(n>=0?picks.filter(x=>x!==i):picks.length<4?[...picks,i]:picks)}><PokemonSprite name={m.species}/>
        <span><strong>{m.name}</strong><small>{m.moves?.join(', ')}</small><small>{[m.item,m.ability].filter(Boolean).join(' · ')}</small></span>{n>=0 && <b>{n+1}</b>}</button>})}</div>
      {game.error && <p role="alert" className="sd-note">{game.error}</p>}
      <div className="vgc-panel dark vgc-bar"><p aria-live="polite"><strong>Salen: {name(0)} y {name(1)}</strong>En reserva: {name(2)} y {name(3)}</p>
        <div className="vgc-actions"><button className="vgc-plain" disabled={busy} onClick={onLeave}>Abandonar</button>
          <button className="sd-button" disabled={busy || picks.length!==4} onClick={confirm}>{picks.length===4?'Empezar combate':picks.length===3?'Falta uno':'Faltan '+(4-picks.length)}</button></div></div>
      {helper}
      {details}
    </div>
  }
  const missing=picks.findIndex((p,i)=>p<0 && i!==slot)
  const ready=picks.length===2 && picks.every(p=>p>=0)
  const marked=game.aiTurn!=null && !!game.marks?.includes(game.aiTurn)
  const replacing=!game.ended && game.acts.length>0 && game.acts.every(l=>l.every(a=>a.kind!=='move'))
  // Quien puede entrar ya sale en «Cambiar a». Aquí solo quedan los demás: debilitados o sin cambio posible.
  const offered=new Set(game.acts[slot]?.filter(a=>a.kind==='switch').map(a=>a.name))
  const bench=field.mine.slice(field.active).filter(m=>game.ended || !offered.has(m.name))
  const reserve=(m:Mon)=>[health(m),item(m),STATUS[m.status]||m.status].filter(Boolean).join(' · ')
  const hp=Object.fromEntries(field.mine.map(m=>[m.name,reserve(m)]))
  // En un cambio obligado, el puesto que no elige nada no se enseña.
  const slots=game.acts.map((acts,i)=>({acts,i})).filter(({acts})=>!(acts.length===1 && acts[0].kind==='pass'))
  const recap=game.log.slice(lastTurn(game.log))
  const happened=/^Turno \d+$/.test(recap[0]||'')?recap[0].replace('Turno','el turno'):'la salida'
  return <div className="vgc-game fight" ref={root}><div className="vgc-layout"><div className="vgc-main">
      <div className="vgc-title"><h2 ref={game.ended?ask:undefined} tabIndex={-1}>{game.ended?(game.winner==='Tú'?'¡Has ganado!':game.winner?'Ha ganado la IA':'Empate'):'Turno '+game.turn}</h2>
        <div className="vgc-actions"><span className="vgc-badge">{label} · {neural?'red neuronal':'IA por reglas'}</span>
          {!game.ended && game.aiTurn!=null && <button className="vgc-mark" aria-pressed={marked} disabled={busy} title="Lo corriges al terminar la partida" onClick={()=>onMark(game.aiTurn!,!marked)}>{marked?'✓ Fallo marcado':'Marcar fallo de la IA'}<span>{game.aiTurn?' (turno '+game.aiTurn+')':' (salida)'}</span></button>}
          {!game.ended && <button className="sd-link" disabled={busy} onClick={onLeave}>Abandonar</button>}</div></div>
      <Arena game={game}/>
      {game.log.length>0 && !game.ended && <details className="vgc-recap"><summary>Qué pasó en {happened}</summary><Log lines={recap}/></details>}
      {fallback}
      {game.error && <p role="alert" className="sd-note">{game.error}</p>}
      {game.ended ? <div className="vgc-panel dark vgc-bar"><p><strong>{game.marks?.length?'Has marcado '+game.marks.length+(game.marks.length===1?' turno':' turnos'):'¿La IA se ha equivocado en algo?'}</strong>Enséñale qué debería haber hecho.</p>
        <div className="vgc-actions">{game.review && <button className="sd-button" onClick={onCorrect}>Corregir a la IA</button>}
          <button className="vgc-second" disabled={busy} onClick={()=>onSubmit({rematch:true})}>Revancha</button><button className="vgc-plain" onClick={onLeave}>Salir</button></div></div> : <>
        <h3 className={'vgc-ask'+(slots.length>1?' sr':'')} ref={ask} tabIndex={-1}>{replacing?'¿Quién entra?':'¿Qué hace '+(field.mine[slot]?.name||'')+'?'}</h3>
        {slots.length>1 && <div className="vgc-slots">{slots.map(({acts,i})=><button key={i} data-key={i===slot?undefined:i?'ArrowRight':'ArrowLeft'} aria-pressed={i===slot} onClick={()=>setSlot(i)}><strong>{field.mine[i]?.name}</strong><span>{describe(acts[picks[i]])}</span></button>)}</div>}
        {game.acts[slot] && <Actions key={game.session+game.step+'-'+slot} acts={game.acts[slot]} value={picks[slot]} other={game.acts[1-slot]?.[picks[1-slot]]} hp={hp} keys={keys} disabled={busy} onPick={n=>onPicks(picks.map((v,i)=>i===slot?n:v))}/>}
        <div className="vgc-go">{ready || missing<0 || picks[slot]<0
          ? <button data-key="Enter" className="sd-button" disabled={busy || !ready} onClick={confirm}>{busy?'La IA está pensando…':ready?'Confirmar turno':'Elige una acción'}</button>
          : <button data-key="Enter" className="sd-button" disabled={busy} onClick={()=>{setSlot(missing);ask.current?.focus({preventScroll:true})}}>Siguiente: {field.mine[missing]?.name}</button>}</div></>}
    </div>
    <aside className="vgc-aside">
      <div className="vgc-panel vgc-story"><h3>Qué ha pasado</h3><Log lines={game.log} follow/></div>
      {game.copilot?.on && helper}
      {!!game.foeTeam?.length && <FoeTeam team={game.foeTeam}/>}
      {bench.length>0 && <div className="vgc-panel"><h3>Tu reserva</h3><ul className="vgc-bench">{bench.map((m,i)=><li key={i} className={m.hp?'':'out'}><PokemonSprite name={m.species}/><span><strong>{m.name}</strong>{m.hp?reserve(m):'Debilitado'}</span></li>)}</ul></div>}
      {!game.copilot?.on && helper}
      {!game.ended && <details className="vgc-hint vgc-help"><summary>Ayuda y atajos</summary>
        <p>{orderHelp} Con Espacio Raro actúa primero el más lento. Dos duraciones indican que el rival podría llevar un objeto que alarga el efecto.</p>
        <p>AtE y DeE son Ataque y Defensa Especial. Pre y Eva son Precisión y Evasión.</p>
        <DamageNote/>
        <details className="vgc-hint"><summary>Atajos de teclado</summary>1 a 4 ataque, 5 y 6 cambio, T objetivo, M megaevolución o Tera, flechas izquierda y derecha para pasar de un Pokémon a otro e Intro para confirmar.
          <label className="vgc-check"><input type="checkbox" checked={keys} onChange={e=>{setKeys(e.target.checked);localStorage.setItem('vgc-keys',e.target.checked?'on':'off')}}/>Usar atajos</label></details>
        {details}</details>}
      {game.ended && details}
    </aside></div></div>
}
