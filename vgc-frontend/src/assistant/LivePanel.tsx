import {useEffect,useState} from 'react'
// Copiloto en partidas reales de Showdown (13, 15). El conector del navegador envía al asistente local las salas en
// las que juegas, con tu petición privada; aquí se confirman las reglas de asistencia y se ven las sugerencias.
type Option={choice:string,text:string,prob:number}
type Current={type:'suggestion',rqid:number|null,turn:number,value:number,latency_ms:number,options:Option[],rejected?:string}
  |{type:'pending'|'unreliable'|'error'|'rejected'|'stale',rqid:number|null,reason?:string,error?:string}
type Room={room:string,format:string,label:string,side:string|null,rated:boolean,allowed:boolean,ended:boolean,winner:string|null,
  rqid:number|null,timer:string,blocked:string,current:Current|null,rejected:number,reviewable:boolean}
type Step={turn:number,kind?:string,options?:{text:string,prob:number}[],value?:number,unreliable?:string,played:string[]}
type Review={room:string,side:string,winner:string|null,steps:Step[],note:string}

const pct=(x:number)=>x>0 && x<0.005 ? '<1 %' : (x*100).toLocaleString('es-ES',{maximumFractionDigits:0})+' %'
const when=(s:Step)=>s.kind==='preview' ? 'Vista previa' : s.kind==='switch' ? `Turno ${s.turn}, cambio obligado` : `Turno ${s.turn}`

export default function LivePanel({api,onClose}:{api:string,onClose:()=>void}) {
  const [rooms,setRooms]=useState<Room[]>([])
  const [connected,setConnected]=useState(false)
  const [error,setError]=useState('')
  const [offline,setOffline]=useState('')
  const [busy,setBusy]=useState('')
  const [review,setReview]=useState<Review>()
  useEffect(()=>{
    let stop=false
    const poll=async()=>{
      try{
        const r=await fetch(api+'/copilot/live')
        const body=await r.json()
        if(!r.ok) throw Error(body.failure||'Sin respuesta del copiloto en directo.')
        if(!stop){setRooms(body.rooms);setConnected(body.connected);setOffline('')}
      }catch(e){if(!stop) setOffline(e instanceof Error?e.message:'Sin respuesta del copiloto en directo.')}
    }
    poll()
    const timer=setInterval(poll,1500)
    return ()=>{stop=true;clearInterval(timer)}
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
  return <section className="vgc-live">
    <div className="sd-tools"><h2>Copiloto en partidas reales</h2><button className="sd-link" onClick={onClose}>← Volver</button></div>
    {error && <p role="alert" className="sd-note">{error}</p>}
    {offline && <p role="alert" className="sd-note">{offline}</p>}
    <details open={!connected}><summary>Cómo funciona y qué se permite</summary>
      <ol>
        <li>Instala en tu navegador una extensión de scripts de usuario (Tampermonkey o Violentmonkey) y añade el <a href={api+'/copilot/connector.user.js'} target="_blank" rel="noreferrer">conector local</a>.
          Copia a este asistente las salas de combate en las que juegas tú, con tu petición de acciones. No lee contraseñas, cookies ni chat, no envía nada a otros sitios y no juega por ti.</li>
        <li>Juega en Showdown como siempre. La sala aparece aquí y eliges tú cada acción en Showdown.</li>
        <li>Antes de recibir consejos, confirma que esa partida admite asistencia: privada, amistosa o de prueba. Nunca en torneos oficiales ni en partidas puntuadas: en estas el copiloto no aconseja y solo ofrece la revisión al terminar.</li>
      </ol>
      <p className="vgc-hint">Solo Reg. G (único reglamento con modelo). El conector se ha probado con un servidor privado de Showdown; con el cliente oficial, compruébalo primero en una partida privada.</p>
    </details>
    {!rooms.length && <p className="vgc-hint">{connected?'Esperando una partida tuya…':'Aún no ha llegado nada del conector. Abre una partida tuya en Showdown con el conector instalado.'}</p>}
    {rooms.map(r=><article key={r.room} className="vgc-live-room">
      <div className="sd-tools"><h3>{r.label} · {r.side==='p1'?'jugador 1':r.side==='p2'?'jugador 2':'esperando tu petición'}{r.rated?' · puntuada':''}{r.ended?' · terminada':''}</h3>
        {!r.ended && !r.rated && r.side && (r.allowed
          ? <button className="sd-link" disabled={busy===r.room} onClick={async()=>{const o=await post('/allow',{room:r.room,ok:false},r.room);if(o) setRooms(o.rooms)}}>Dejar de aconsejar</button>
          : <button className="sd-button" disabled={busy===r.room} onClick={async()=>{const o=await post('/allow',{room:r.room,ok:true},r.room);if(o) setRooms(o.rooms)}}>Esta partida admite asistencia</button>)}
        {r.reviewable && <button className="sd-link" disabled={busy===r.room} onClick={async()=>{const o=await post('/review',{room:r.room},r.room);if(o) setReview(o)}}>{busy===r.room?'Revisando…':'Revisar con el copiloto'}</button>}
      </div>
      <p className="vgc-hint">{r.room}{r.timer?' · '+r.timer:''}{r.rejected?` · ${r.rejected} ${r.rejected===1?'acción rechazada':'acciones rechazadas'} por Showdown`:''}</p>
      {r.blocked && !r.ended && <p className="sd-note">{r.blocked}</p>}
      {r.current?.type==='pending' && <p className="vgc-hint">Calculando sugerencias para tu turno…</p>}
      {(r.current?.type==='unreliable' || r.current?.type==='error' || r.current?.type==='stale') && <p role="alert" className="sd-note">El copiloto deja de aconsejar: {r.current.reason}.</p>}
      {r.current?.type==='rejected' && <p role="alert" className="sd-note">Showdown rechazó la acción: {r.current.error}</p>}
      {r.current?.type==='suggestion' && <>
        <ol className="vgc-options">{r.current.options.map(o=><li key={o.choice}><strong>{o.text}</strong> · <span title="Probabilidad de que el modelo elija esta acción. No es la probabilidad de ganar.">el modelo la elegiría el {pct(o.prob)} de las veces</span><br/><code>{o.choice}</code></li>)}</ol>
        <p className="vgc-hint">Turno {r.current.turn} · valoración del modelo {pct(r.current.value)}: estimación sin calibrar, no una probabilidad de ganar.</p>
      </>}
    </article>)}
    {review && <article className="vgc-live-room">
      <div className="sd-tools"><h3>Revisión · {review.room}</h3><button className="sd-link" onClick={()=>setReview(undefined)}>Cerrar</button></div>
      <p className="vgc-hint">{review.note}</p>
      <ol>{review.steps.map((s,i)=><li key={i}>{when(s)}: {s.unreliable ? <>sin consejo ({s.unreliable})</> : <>el modelo proponía {s.options!.map(o=>`${o.text} (${pct(o.prob)})`).join(' · ')}</>}
        {s.played.length>0 && <> · <strong>hiciste</strong>: {s.played.join(', ')}</>}</li>)}</ol>
    </article>}
  </section>
}
