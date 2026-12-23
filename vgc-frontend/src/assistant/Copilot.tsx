// Copiloto de la práctica (13–15): hasta tres opciones del modelo verificado para la petición pendiente, explicadas
// con la calculadora (14). El copiloto no juega: marcar una opción solo rellena la selección; el jugador la envía.
export type Target={target:string,range?:[number,number],ko?:number,immune?:boolean,basis?:string}
export type Threat={foe:string,move:string,range:[number,number],basis:string}
export type Flag={severity:string,basis:string,message:string}
export type Slot={pokemon:string,action:string,kind?:string,move?:string,priority?:number,targets?:Target[],expected?:number,ko?:number,
  incoming?:string,threats?:Threat[],risks?:Flag[]}
export type Explain={preview?:boolean,summary?:string,slots:Slot[],field:string[],basis:{facts:string[],sheets:string[],hypotheses:string[]},error?:string}
export type Option={choice:string,text:string,prob:number,selection:number[]|null,explain:Explain|null}
type Suggestion={type:'suggestion',rqid:number|null,turn:number,kind:string,value:number,latency_ms:number,options:Option[]}
type Notice={type:'pending'|'unreliable'|'error'|'rejected'|'end',rqid:number|null,reason?:string,error?:string}
export type CopilotInfo={on:boolean,rqid:number|null,label:string,runtime?:string,decisions?:number,model_p50_ms?:number|null,
  model_p95_ms?:number|null,rss_mb?:number|null,failures?:number,current:Suggestion|Notice|null}

const pct=(x:number)=>(x*100).toLocaleString('es-ES',{maximumFractionDigits:0})+' %'
const ms=(n?:number|null)=>n==null?'—':n<10?n.toFixed(1).replace('.',',')+' ms':Math.round(n)+' ms'

function SlotLine({slot}:{slot:Slot}) {
  return <li><strong>{slot.pokemon}</strong>: {slot.action}
    {slot.priority ? <> · prioridad {slot.priority>0?'+':''}{slot.priority}</> : null}
    {slot.targets?.length ? <ul>{slot.targets.map((t,i)=><li key={i}>{t.immune
      ? <>{t.target}: no le afecta ({t.basis==='hecho'?'por su tipo visible':'si tiene la habilidad supuesta'})</>
      : <>{t.target}: {t.range![0]}–{t.range![1]} % de su vida{t.ko ? <> · KO en {t.ko} % de las tiradas</> : null}</>}</li>)}</ul> : null}
    {slot.kind==='switch' && <ul>{slot.threats?.length ? slot.threats.map((t,i)=><li key={i}>Si entra {slot.incoming}: {t.foe} con {t.move} le quitaría {t.range[0]}–{t.range[1]} % ({t.basis})</li>)
      : <li>Entra {slot.incoming}: ningún ataque conocido o supuesto del rival le hace daño.</li>}</ul>}
    {slot.risks?.map((f,i)=><p key={i} className={'vgc-flag '+f.severity}>{f.severity==='error'?'Error':'Riesgo'} ({f.basis}): {f.message}</p>)}
  </li>
}

function Why({why}:{why:Explain}) {
  if(why.error) return <p className="vgc-hint">Sin explicación: {why.error}</p>
  return <div className="vgc-why">
    {why.summary && <p>{why.summary}</p>}
    {why.slots.length>0 && <ul>{why.slots.map((s,i)=><SlotLine key={i} slot={s}/>)}</ul>}
    {why.field.length>0 && <p>{why.field.join(' ')}</p>}
    <dl>
      <dt>Hechos revelados</dt><dd>{why.basis.facts.length ? why.basis.facts.join(' ') : 'Nada más que lo que se ve en el campo.'}</dd>
      <dt>Hojas abiertas</dt><dd>{why.basis.sheets.length ? why.basis.sheets.join(' ') : 'No hay hojas de equipo abiertas en esta partida.'}</dd>
      <dt>Hipótesis</dt><dd>{why.basis.hypotheses.length ? why.basis.hypotheses.join(' ') : '—'}</dd>
    </dl>
  </div>
}

export default function Copilot({info,rqid,busy,onMark,onOff}:{info:CopilotInfo,rqid:number|null|undefined,busy:boolean,
  onMark:(selection:number[])=>void,onOff:()=>void}) {
  // Solo se muestra la sugerencia de la petición pendiente: al cambiar el rqid, la anterior desaparece.
  const current=info.current && info.current.rqid===rqid ? info.current : info.current ? {type:'pending',rqid:rqid??null} as Notice : null
  return <section className="vgc-copilot" aria-live="polite">
    <div className="sd-tools"><h3>Copiloto · {info.label}</h3>
      <button className="sd-link" disabled={busy} onClick={onOff}>Apagar copiloto</button></div>
    <p className="vgc-hint">Propone hasta tres acciones legales para tu turno con lo que tú ves. Eliges y envías tú; marcar una opción solo rellena tu selección.</p>
    {current?.type==='pending' && <p className="vgc-hint">Calculando sugerencias para este turno…</p>}
    {current?.type==='unreliable' && <p role="alert" className="sd-note">El copiloto deja de aconsejar en este turno: {current.reason}.</p>}
    {current?.type==='error' && <p role="alert" className="sd-note">Sin sugerencias en este turno: {current.reason} Se volverá a intentar con el registro completo.</p>}
    {current?.type==='rejected' && <p role="alert" className="sd-note">El simulador rechazó la acción anterior: {current.error}</p>}
    {current?.type==='suggestion' && <>
      <ol className="vgc-options">{current.options.map((o,i)=><li key={o.choice}>
        <div className="sd-tools"><span><strong>{o.text}</strong> · <span title="Probabilidad de que el modelo elija esta acción. No es la probabilidad de ganar.">el modelo la elegiría el {pct(o.prob)} de las veces</span></span>
          {o.selection && <button className="sd-link" disabled={busy} onClick={()=>onMark(o.selection!)}>Marcar en mi selección</button>}</div>
        {o.explain && <details open={i===0}><summary>Por qué y con qué supuestos</summary><Why why={o.explain}/></details>}
      </li>)}</ol>
      <p className="vgc-hint">Valoración de la posición según el modelo: {pct(current.value)}. Es una estimación sin calibrar, no una probabilidad de ganar.
        {' '}Sugerencia en {ms(current.latency_ms)}{info.runtime?' · '+info.runtime:''}{info.rss_mb!=null?' · '+String(info.rss_mb).replace('.',',')+' MB':''}.</p>
    </>}
  </section>
}
