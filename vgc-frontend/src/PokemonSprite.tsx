import {useState} from 'react'
import ids from './sprite-ids.json'

export default function PokemonSprite({name}:{name:string}){
  const key=name.normalize('NFD').toLowerCase().replace(/♀/g,'f').replace(/♂/g,'m').replace(/[^a-z0-9]/g,'')
  const id=Object.hasOwn(ids,key) ? ids[key as keyof typeof ids] : ''
  const [failed,setFailed]=useState('')
  if(!id || failed===id) return <Placeholder name={name}/>
  return <img key={id} className="sd-sprite" alt="" aria-hidden="true" loading="lazy"
    width="42" height="42" decoding="async" referrerPolicy="no-referrer"
    src={'https://play.pokemonshowdown.com/sprites/gen5/'+id+'.png'}
    onError={()=>setFailed(id)}/>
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
