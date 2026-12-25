import {useEffect,useRef} from 'react'

// Transcripción del combate. Las consecuencias de cada acción van sangradas debajo de ella.
const kind=(line:string)=>[/^Turno \d+$/.test(line)?'turn':line.startsWith('Rival')?'foe':'',
  / (pierde|recupera) (\d+|menos)| (es inmune|se protege|falla el ataque|no consigue|aguanta con)/.test(line)?'effect':''].filter(Boolean).join(' ')

/** Dónde empieza el último turno con algo que contar. El turno en curso solo tiene su título. */
export const lastTurn=(lines:string[])=>{
  let i=lines.length-1
  while(i>0 && !(/^Turno \d+$/.test(lines[i]) && i<lines.length-1)) i--
  return Math.max(0,i)
}

export default function Log({lines,follow}:{lines:string[],follow?:boolean}){
  const box=useRef<HTMLOListElement>(null)
  // Durante la partida se coloca al principio de lo que acaba de pasar, sin mover la página.
  useEffect(()=>{
    const el=box.current
    if(!follow || !el) return
    const last=el.children[lastTurn(lines)] as HTMLElement|undefined
    el.scrollTop=last?last.offsetTop-el.offsetTop:el.scrollHeight
  },[follow,lines.length,lines[lines.length-1]])
  return <ol className="vgc-log" ref={box} tabIndex={0} aria-label="Transcripción del combate">{lines.map((line,i)=>{
    const change=/^(.*?)((?:pierde|recupera) (?:\d+ %|menos del 1 %))(.*)$/.exec(line)
    return <li key={i} className={kind(line)}>{change?<>{change[1]}<b className={change[2].startsWith('pierde')?'loss':'gain'}>{change[2]}</b>{change[3]}</>:line}</li>})}</ol>
}
