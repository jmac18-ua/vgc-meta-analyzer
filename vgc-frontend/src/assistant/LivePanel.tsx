import {useEffect,useState} from 'react'
// Copiloto en partidas reales de Showdown (13–15). El conector del navegador envía al asistente local las salas en las
// que juegas, con tu petición privada. Aquí se confirman las reglas de asistencia y se ven las sugerencias explicadas.
type Ko=''|'maybe'|'sure'
type Hit={from:string,move:string,min:number,max:number,basis:'seen'|'sheet'|'guess',ko:Ko,holds?:boolean,charge?:boolean}
type Slot={slot:number,kind:'move'|'switch',pokemon:string,move?:string,damage?:{to:string,min:number,max:number,hp:number,blocked?:boolean,ko:Ko,holds?:boolean,charge?:boolean}[],
  ally?:{to:string,min:number,max:number,ko:Ko,holds?:boolean}|null,threats?:Hit[]}
type Option={choice:string,text:string,prob:number,slots?:Slot[]}
type Speed={mon:string,foe:string,mine:number,range:[number,number],first:'me'|'foe'|'unsure'}
type Suggestion={type:'suggestion',rqid:number|null,turn:number,kind:string,value:number,latency_ms:number,options:Option[],rejected?:string,
  speeds?:Speed[],threats?:{pokemon:string,hp:number,from:Hit[]}[],sheet?:boolean}
type Current=Suggestion|{type:'pending'|'unreliable'|'error'|'rejected'|'stale',rqid:number|null,reason?:string,error?:string}
type Room={room:string,format:string,label:string,side:string|null,rated:boolean,allowed:boolean,ended:boolean,winner:string|null,
  rqid:number|null,timer:string,blocked:string,current:Current|null,rejected:number,reviewable:boolean}
type Step={turn:number,kind?:string,options?:{text:string,prob:number}[],value?:number,unreliable?:string,played:string[]}
type Review={room:string,side:string,winner:string|null,steps:Step[],note:string}

const pct=(x:number)=>x>0 && x<0.005 ? '<1 %' : (x*100).toLocaleString('es-ES',{maximumFractionDigits:0})+' %'
const range=(d:{min:number,max:number})=>(d.min===d.max?d.min:d.min+'–'+d.max)+' %'
const KO:Record<Ko,string>={'':'',maybe:' · KO posible',sure:' · KO probable'}
const end=(h:{ko:Ko,holds?:boolean,charge?:boolean})=>(h.holds?' · aguanta con 1 PS':KO[h.ko])+(h.charge?' · carga un turno, salvo con su clima':'')
const BASIS={seen:'ya lo ha usado',sheet:'está en su hoja',guess:'supuesto'}
const when=(s:Step)=>s.kind==='preview' ? 'Vista previa' : s.kind==='switch' ? `Turno ${s.turn}, cambio obligado` : `Turno ${s.turn}`
const worst=(list?:Hit[])=>list?.length ? list.reduce((a,b)=>b.max>a.max?b:a) : undefined

/** Una acción por Pokémon, con lo que hace. `text` trae una parte por hueco del campo. */
function Play({option}:{option:Option}) {
  return <ul className="vgc-play">{option.text.split(' | ').map((part,i)=>{
    const [who,...rest]=part.split(': '), slot=option.slots?.find(s=>s.slot===i)
    if(rest.join('')==='—') return null
    const hit=worst(slot?.threats)
    return <li key={i}>{rest.length ? <><strong>{who}</strong> {rest.join(': ')}</> : <strong>{part}</strong>}
      {slot?.damage?.map(d=><span key={d.to} className={d.blocked||!d.max?'risk':d.ko?'ko':''}>{d.blocked||!d.max ? `Aviso: ${slot.move} no le hace nada a ${d.to}` : `${d.to}: quita ${range(d)}${end(d)}`}</span>)}
      {slot?.ally && <span className="risk">También golpea a tu {slot.ally.to}: {range(slot.ally)}{end(slot.ally)}</span>}
      {slot?.kind==='switch' && <span className={hit?.ko?'risk':''}>{hit ? `Lo peor que puede recibir: ${hit.move} de ${hit.from}, ${range(hit)}${end(hit)} (${BASIS[hit.basis]})` : 'No se le conoce ningún ataque peligroso'}</span>}
    </li>})}</ul>
}

function Advice({now}:{now:Suggestion}) {
  const [first,...others]=now.options
  return <>
    {now.rejected && <p role="alert" className="sd-note">Showdown rechazó tu última acción: {now.rejected}</p>}
    <div className="vgc-pick"><h4>Yo haría esto <small>la elegiría el {pct(first.prob)} de las veces</small></h4><Play option={first}/></div>
    {others.length>0 && <details className="vgc-more"><summary>{others.length===1?'Otra opción':`Otras ${others.length} opciones`}</summary>
      {others.map(o=><div key={o.choice}><small>La elegiría el {pct(o.prob)} de las veces</small><Play option={o}/></div>)}</details>}
    {!!now.threats?.length && <div className="vgc-facts"><h4>Lo que te pueden hacer</h4><ul>{now.threats.map(t=><li key={t.pokemon}><strong>{t.pokemon}</strong> <small>{t.hp} %</small>
      {t.from.length ? t.from.map(h=><span key={h.from+h.move} className={h.ko?'risk':''}>{h.move} de {h.from}: {range(h)}{end(h)} <small>({BASIS[h.basis]})</small></span>) : <span>Ningún ataque conocido le hace daño</span>}</li>)}</ul></div>}
    {!!now.speeds?.length && <div className="vgc-facts"><h4>Quién va antes</h4><ul className="speeds">{now.speeds.map(s=><li key={s.mon+s.foe}><span className={s.first}>{s.first==='me' ? `Tu ${s.mon} va antes que ${s.foe}` : s.first==='foe' ? `${s.foe} va antes que tu ${s.mon}` : `Tu ${s.mon} o ${s.foe}: depende de sus puntos`}</span></li>)}</ul></div>}
    <details className="vgc-hint"><summary>De dónde salen estos números</summary>
      Lo tuyo es exacto. {now.sheet ? 'Los ataques del rival están en su hoja abierta.' : 'De los ataques del rival, los marcados como «supuesto» son los habituales de esa especie.'} Sus puntos de estadística no se ven: el mínimo y el máximo son los dos extremos.
      No cuenta críticos, prioridad ni objetos que aún no hayas visto, como un Pañuelo Elección. La red valora la posición en {pct(now.value)}, una estimación sin calibrar que no es tu probabilidad de ganar.</details>
  </>
}

function Guide({api}:{api:string}) {
  return <ol className="vgc-steps">
    <li><strong>Instala una extensión de scripts</strong>Tampermonkey o Violentmonkey, en el navegador donde juegas.</li>
    <li><strong>Añade el conector</strong><a href={api+'/copilot/connector.user.js'} target="_blank" rel="noreferrer">Abrir el conector</a> y acepta la instalación.</li>
    <li><strong>Abre una partida en Showdown</strong>Aparecerá aquí sola. Si ya estaba abierta, recarga la página.</li>
  </ol>
}

export default function LivePanel({api,mini}:{api:string,mini?:boolean}) {
  const [rooms,setRooms]=useState<Room[]>([])
  const [connected,setConnected]=useState(false)
  const [error,setError]=useState('')
  const [offline,setOffline]=useState('')
  const [busy,setBusy]=useState('')
  const [review,setReview]=useState<Review>()
  useEffect(()=>{
    let stop=false, timer=0
    const poll=async()=>{
      let playing=false
      try{
        const r=await fetch(api+'/copilot/live')
        const body=await r.json()
        if(!r.ok) throw Error(body.failure||'Sin respuesta del copiloto.')
        playing=(body.rooms as Room[]).some(x=>!x.ended)
        if(!stop){setRooms(body.rooms);setConnected(body.connected);setOffline('')}
      }catch(e){if(!stop) setOffline(e instanceof Error && !(e instanceof TypeError)?e.message:'Se ha perdido la conexión con la aplicación. ¿Sigue abierta?')}
      // Con una partida en marcha cada segundo cuenta; sin ella basta con mirar de vez en cuando.
      if(!stop) timer=window.setTimeout(poll,playing?700:2500)
    }
    poll()
    return ()=>{stop=true;clearTimeout(timer)}
  },[api])
  async function post(path:string,body:object,room:string) {
    setBusy(room);setError('')
    try{
      const r=await fetch(api+'/copilot/live'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const out=await r.json()
      if(!r.ok) throw Error(out.failure||'No se pudo completar.')
      return out
    }catch(e){setError(e instanceof Error?e.message:'No se pudo completar.')}
    finally{setBusy('')}
  }
  const allow=async(room:string,ok:boolean)=>{const o=await post('/allow',{room,ok},room);if(o) setRooms(o.rooms)}
  const show=(r:Room)=>{
    const now=r.current
    return <article key={r.room} className="vgc-panel vgc-live-room">
        <div className="vgc-title"><h2>{r.ended?'Partida terminada':now?.type==='suggestion'?(now.kind==='preview'?'Vista previa':'Turno '+now.turn):'Tu partida'}</h2><span className="vgc-badge">{r.label}{r.rated?' · puntuada':''}</span></div>
        {r.timer && !r.ended && <p className="vgc-hint">{r.timer}</p>}
        {!r.ended && !r.rated && r.side && !r.allowed && r.blocked.startsWith('Confirma') ? <div className="vgc-consent"><p><strong>¿Esta partida permite ayuda?</strong> Solo en partidas privadas, amistosas o de prueba en las que tu rival lo sepa. Nunca en torneos ni en partidas puntuadas.</p>
            <button className="sd-button" disabled={busy===r.room} onClick={()=>allow(r.room,true)}>{busy===r.room?'Cargando la red…':'Sí, permite ayuda'}</button></div>
          : r.blocked && !r.ended && <p className="sd-note">{r.blocked}</p>}
        {now?.type==='pending' && <p className="vgc-hint">Pensando tu turno…</p>}
        {(now?.type==='unreliable' || now?.type==='error' || now?.type==='stale') && <p role="alert" className="sd-note">Ahora no puedo aconsejarte: {now.reason}.</p>}
        {now?.type==='rejected' && <p role="alert" className="sd-note">Showdown rechazó la acción: {now.error}</p>}
        {now?.type==='suggestion' && now.options.length>0 && <Advice key={now.rqid} now={now}/>}
        {r.allowed && !r.ended && !now && <p className="vgc-hint">Esperando a tu rival…</p>}
        <div className="vgc-actions">
          {r.allowed && !r.ended && <button className="sd-link" disabled={busy===r.room} onClick={()=>allow(r.room,false)}>Dejar de aconsejar</button>}
          {r.reviewable && <button className="vgc-second" disabled={busy===r.room} onClick={async()=>{const o=await post('/review',{room:r.room},r.room);if(o) setReview(o)}}>{busy===r.room?'Revisando…':'Repasar la partida'}</button>}</div>
      </article>}
  return <section className="vgc-live">
    <div className="vgc-title vgc-page"><div><h1>Copiloto</h1>{!mini && <p>Consejos mientras juegas en Showdown. Tú decides y pulsas siempre.</p>}</div>
      {!mini && <button className="vgc-second" onClick={()=>window.open(location.pathname+'?mini#copiloto','vgc-copiloto','popup,width=430,height=820')}>Abrir en ventana pequeña</button>}</div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    {offline && <p role="alert" className="sd-note">{offline}</p>}
    {!rooms.length && <div className="vgc-panel"><h2>{connected?'Esperando una partida tuya…':'Conéctalo con Showdown'}</h2>{!connected && <Guide api={api}/>}</div>}
    <div aria-live="polite">{rooms.slice(0,1).map(show)}</div>
    {rooms.length>1 && <details className="vgc-more"><summary>Otras salas ({rooms.length-1})</summary>{rooms.slice(1).map(show)}</details>}
    {review && <article className="vgc-panel">
      <div className="vgc-title"><h2>Repaso de la partida</h2><button className="sd-link" onClick={()=>setReview(undefined)}>Cerrar</button></div>
      <p className="vgc-hint">{review.note}</p>
      <ol className="vgc-review-steps">{review.steps.map((s,i)=><li key={i}><strong>{when(s)}</strong>
        {s.played.length>0 && <span>Hiciste: {s.played.join(', ')}</span>}
        <span>{s.unreliable ? `Sin consejo: ${s.unreliable}` : `La red haría: ${s.options!.map(o=>`${o.text.replace(' | ',' y ')} (${pct(o.prob)})`).join('. O bien: ')}`}</span></li>)}</ol>
    </article>}
    {!mini && <details className="vgc-panel vgc-rules"><summary>Qué se permite y qué se envía</summary>
      {(connected || rooms.length>0) && <Guide api={api}/>}
      <p>El copiloto no juega por ti ni aconseja en partidas puntuadas. Cuando terminan, solo puedes repasarlas.</p>
      <p>El conector copia a este equipo las salas en las que juegas tú. No lee contraseñas, cookies ni el chat, y no envía nada a otros sitios.</p>
      <p>Está probado con un servidor privado de Showdown. Antes de usarlo en serio con la web oficial, pruébalo en una partida privada.</p></details>}
  </section>
}
