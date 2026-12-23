// Mascota de la IA. Dibujo propio, decorativo.
export default function Robot({size}:{size:number}){
  return <svg className="vgc-robot" aria-hidden="true" width={size} height={size} viewBox="0 0 200 200">
    <ellipse cx="100" cy="186" rx="66" ry="10" fill="#062f34" opacity=".55"/><path d="M100 14V38" stroke="#a9d8cf" strokeWidth="6" strokeLinecap="round"/>
    <circle cx="100" cy="13" r="10" fill="#ffc83d"/><rect x="14" y="78" width="24" height="42" rx="12" fill="#a9d8cf"/><rect x="162" y="78" width="24" height="42" rx="12" fill="#7fbdb3"/>
    <rect x="30" y="38" width="140" height="112" rx="42" fill="#f4fffc"/><path d="M128 38a42 42 0 0 1 42 42v28a42 42 0 0 1-42 42h-24c34-16 42-70 24-112Z" fill="#cfe9e3"/>
    <rect x="48" y="62" width="104" height="62" rx="28" fill="#14262b"/><path d="M68 94a10 10 0 0 1 20 0M112 94a10 10 0 0 1 20 0" fill="none" stroke="#75ecd4" strokeWidth="7" strokeLinecap="round"/>
    <path d="M91 107q9 8 18 0" fill="none" stroke="#75ecd4" strokeWidth="5" strokeLinecap="round"/><path d="M66 150h68l8 34H58Z" fill="#a9d8cf"/><circle cx="100" cy="167" r="8" fill="#ffc83d"/></svg>
}
