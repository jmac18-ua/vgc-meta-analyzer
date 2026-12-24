import {useEffect,useRef,useState} from 'react'
import ids from './sprite-ids.json'

// Algunas megaevoluciones nuevas solo existen como imagen animada en Showdown.
const SOURCES:[string,string][]=[['gen5','.png'],['ani','.gif']]
const still=()=>typeof window!=='undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

export default function PokemonSprite({name}:{name:string}){
  const key=name.normalize('NFD').toLowerCase().replace(/♀/g,'f').replace(/♂/g,'m').replace(/[^a-z0-9]/g,'')
  const id=Object.hasOwn(ids,key) ? ids[key as keyof typeof ids] : ''
  const [failed,setFailed]=useState({id:'',count:0})
  const tried=failed.id===id?failed.count:0
  const source=SOURCES[tried]
  if(!id || !source) return <Placeholder name={name}/>
  const src='https://play.pokemonshowdown.com/sprites/'+source[0]+'/'+id+source[1]
  const fail=()=>setFailed({id,count:tried+1})
  if(source[0]==='ani' && still()) return <Frozen key={src} src={src} onError={fail}/>
  return <img key={id+tried} className="sd-sprite" alt="" aria-hidden="true" loading="lazy"
    width="42" height="42" decoding="async" referrerPolicy="no-referrer"
    src={src} onError={fail}/>
}

// Con las animaciones desactivadas en el sistema se pinta solo el primer fotograma.
function Frozen({src,onError}:{src:string,onError:()=>void}){
  const canvas=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const image=new Image()
    image.referrerPolicy='no-referrer'
    image.onload=()=>{const c=canvas.current;if(!c) return
      c.width=image.naturalWidth;c.height=image.naturalHeight;c.getContext('2d')?.drawImage(image,0,0)}
    image.onerror=onError
    image.src=src
    return ()=>{image.onload=image.onerror=null}
  },[src])
  return <canvas ref={canvas} className="sd-sprite" aria-hidden="true" width="42" height="42"/>
}

// Original mirrored pixel marks. The full species and form remain visible as text.
function Placeholder({name}:{name:string}){
  let hash=2166136261
  for(const char of name) hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0
  return <svg className="sd-mark" aria-hidden="true" viewBox="0 0 7 7">
    <rect width="7" height="7" rx="1.5" fill={'hsl('+hash%360+' 55% 27%)'}/>
    {Array.from({length:25},(_,i)=>{
      const x=i%5,y=Math.floor(i/5)
      return hash & (1<<(y*3+Math.min(x,4-x)))?<rect key={i} x={1+x} y={1+y} width="1" height="1" fill="white"/>:null
    })}
  </svg>
}
