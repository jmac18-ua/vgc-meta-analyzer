'use strict';

// Efectos que no se deducen de la potencia, precisión y prioridad del movimiento.
const effects = new Map();
function describe(ids, text) {
  for (const id of ids.split(' ')) effects.set(id, text);
}
describe('protect detect', 'Bloquea la mayoría de los movimientos que recibes este turno. Puede fallar si repites.');
describe('fakeout', 'Hace retroceder al objetivo. Solo funciona en tu primer turno en el campo.');
describe('suckerpunch thunderclap', 'Falla si el objetivo no va a atacar o ya ha actuado.');
describe('tailwind', 'Duplica la Velocidad de tu equipo durante 4 turnos.');
describe('trickroom', 'Durante 5 turnos, a igual prioridad, actúa antes el más lento. Repetirlo anula el efecto.');
describe('partingshot', 'Baja un nivel el Ataque y el Ataque Especial del objetivo y te permite cambiar.');
describe('freezedry', 'Es muy eficaz contra el tipo Agua.');
describe('lowkick grassknot', 'Cuanto más pesa el objetivo, más potencia tiene.');
describe('heavyslam heatcrash', 'Cuanto más pesas en comparación con el objetivo, más potencia tiene.');
describe('weatherball', 'Con clima favorable cambia de tipo y duplica su potencia.');
describe('terrainpulse', 'Si pisas el terreno, cambia de tipo y duplica su potencia.');
describe('grassyglide', 'Gana un nivel de prioridad si pisas el campo de hierba.');
describe('helpinghand', 'Multiplica por 1,5 la potencia del movimiento de tu aliado este turno.');
describe('lastrespects', 'Gana 50 de potencia por cada vez que ha caído un miembro de tu equipo.');
describe('solarbeam solarblade', 'Carga un turno y golpea al siguiente. Con sol golpea de inmediato.');
describe('electroshot', 'Sube un nivel tu Ataque Especial y golpea al turno siguiente. Con lluvia golpea de inmediato.');
describe('uturn voltswitch flipturn', 'Tras hacer daño, te permite cambiar.');
describe('followme ragepowder', 'Atrae hacia ti los movimientos rivales que se pueden redirigir este turno.');
describe('throatchop', 'Impide al objetivo usar movimientos de sonido durante 2 turnos.');
describe('earthquake', 'Golpea también a tu aliado. Hace el doble de daño a quien usa Excavar.');
describe('encore', 'Obliga al objetivo a repetir su último movimiento durante 3 turnos.');
describe('knockoff', 'Quita el objeto del objetivo. Gana un 50 % de potencia si se lo puede quitar.');
describe('stompingtantrum temperflare', 'Duplica su potencia si tu último movimiento falló.');
describe('spikyshield', 'Te protege este turno y hace perder 1/8 de sus PS máximos a quien te toque.');
describe('darkestlariat', 'Ignora los cambios de Defensa del objetivo.');
describe('taunt', 'Impide al objetivo usar movimientos de estado durante 3 turnos.');
describe('ivycudgel', 'El tipo depende de tu forma. Alta probabilidad de crítico.');
describe('wideguard', 'Protege a tu equipo de movimientos de área este turno.');
describe('quickguard', 'Protege a tu equipo de movimientos con prioridad este turno.');
describe('wickedblow', 'Siempre asesta un golpe crítico si es posible.');
describe('surgingstrikes', 'Golpea tres veces, con crítico en cada golpe si es posible.');
describe('lifedew', 'Tu aliado y tú recuperáis un cuarto de los PS máximos.');
describe('focusenergy', 'Sube dos niveles tu probabilidad de crítico.');
describe('expandingforce', 'Si pisas el campo psíquico, gana un 50 % de potencia y golpea a ambos rivales.');
describe('magmastorm', 'Atrapa al objetivo y le causa daño durante 4 o 5 turnos.');
describe('raindance', 'Invoca la lluvia durante 5 turnos, u 8 con Roca Lluvia.');
describe('sunnyday', 'Invoca el sol durante 5 turnos, u 8 con Roca Calor.');
describe('auroraveil', 'Con nieve, reduce el daño físico y especial que recibe tu equipo.');
describe('lightscreen', 'Reduce el daño especial que recibe tu equipo.');
describe('reflect', 'Reduce el daño físico que recibe tu equipo.');
describe('perishsong', 'Quien oye el canto cae en 3 turnos si permanece en el campo.');
describe('substitute', 'Gasta un cuarto de tus PS máximos para crear un sustituto que recibe los golpes.');
describe('electrodrift collisioncourse', 'Hace un tercio más de daño si es muy eficaz.');
describe('bodypress', 'Calcula el daño con tu Defensa en lugar de tu Ataque.');
describe('foulplay', 'Calcula el daño con el Ataque del objetivo.');
describe('pollenpuff', 'Daña al rival o cura la mitad de los PS máximos del aliado.');
describe('dragonenergy waterspout eruption', 'Pierde potencia a medida que pierdes PS.');
describe('terablast', 'Con Tera adopta tu teratipo y es físico si tu Ataque supera a tu Ataque Especial.');
describe('haze', 'Elimina los cambios de estadísticas de todos los Pokémon en el campo.');
describe('struggle', 'Te hace perder un cuarto de tus PS máximos.');
describe('hyperbeam blastburn gigaimpact hydrocannon', 'Tras acertar, debes recargar durante un turno.');
describe('skillswap', 'Intercambias tu habilidad con la del objetivo.');
describe('facade', 'Duplica su potencia si sufres quemadura, parálisis o envenenamiento.');
describe('imprison', 'Mientras sigas en el campo, los rivales no pueden usar movimientos que también conozcas.');
describe('alluringvoice', 'Confunde al objetivo si ha subido alguna estadística este turno.');
describe('lunarblessing', 'Tu equipo en el campo recupera un cuarto de sus PS máximos y se cura los problemas de estado.');
describe('clearsmog', 'Elimina los cambios de estadísticas del objetivo.');
describe('leechseed', 'Drena PS del objetivo al final de cada turno.');
describe('terastarstorm', 'Con Terapagos Astral, pasa a tipo Astral y golpea a ambos rivales.');
describe('finalgambit', 'Te debilitas y causas tantos puntos de daño como PS te queden.');
describe('sleeptalk', 'Mientras duermes, usa al azar otro de tus movimientos.');
describe('worryseed', 'Cambia la habilidad del objetivo por Insomnio.');
describe('psyshock', 'Usa la Defensa física del objetivo para calcular el daño.');
describe('ruination superfang', 'Quita la mitad de los PS actuales del objetivo.');
describe('supercellslam', 'Si fallas, pierdes la mitad de tus PS máximos.');
describe('psychicnoise', 'Impide al objetivo recuperar PS durante 2 turnos.');
describe('icespinner', 'Elimina el terreno al golpear.');
describe('banefulbunker', 'Te protege y envenena a quien te toque este turno.');
describe('storedpower', 'Gana 20 de potencia por cada nivel de mejora en tus estadísticas.');
describe('afteryou', 'El objetivo actúa justo después de ti.');
describe('bloodmoon', 'No puedes elegirlo dos turnos consecutivos.');
describe('acrobatics', 'Duplica su potencia si no llevas objeto.');
describe('disable', 'Anula el último movimiento del objetivo durante 4 turnos.');
describe('psychup', 'Copia los cambios de estadísticas del objetivo.');
describe('allyswitch', 'Intercambias tu posición con tu aliado. Puede fallar si repites.');
describe('toxicspikes', 'Envenena a los rivales que entren y pisen el suelo. Admite dos capas.');
describe('roost recover', 'Recuperas la mitad de tus PS máximos.');
describe('roar dragontail', 'Obliga al objetivo a cambiar por un compañero al azar.');
describe('bugbite', 'Si el objetivo lleva una baya, te la comes.');
describe('icefang', 'Puede congelar (10 %) y hacer retroceder (10 %).');
describe('thunderfang', 'Puede paralizar (10 %) y hacer retroceder (10 %).');
describe('brickbreak psychicfangs', 'Rompe las pantallas del equipo rival.');
describe('scaleshot', 'Golpea de 2 a 5 veces. Después baja un nivel tu Defensa y sube uno tu Velocidad.');
describe('feint', 'Rompe la protección del objetivo para el resto del turno.');
describe('clangingscales', 'Baja un nivel tu Defensa tras acertar.');
describe('outrage', 'Ataca durante 2 o 3 turnos y después te confunde.');
describe('quash', 'El objetivo actúa en último lugar este turno.');
describe('poltergeist', 'Falla si el objetivo no lleva objeto.');
describe('destinybond', 'Si te debilita un ataque antes de tu próxima acción, el atacante también cae.');
describe('stoneaxe', 'Coloca Trampa Rocas en el lado rival.');
describe('populationbomb', 'Golpea hasta 10 veces. Cada golpe puede fallar.');
describe('phantomforce', 'Desapareces un turno y golpeas al siguiente atravesando la protección.');
describe('healpulse', 'El objetivo recupera la mitad de sus PS máximos.');
describe('firstimpression', 'Solo funciona en tu primer turno en el campo.');
describe('steelroller', 'Elimina el terreno. Falla si no hay uno activo.');
describe('fling', 'Lanzas tu objeto. La potencia y el efecto dependen del objeto.');
describe('yawn', 'El objetivo se duerme al final del turno siguiente si sigue en el campo.');
describe('curse', 'Si eres Fantasma, maldices al objetivo. Si no, suben Ataque y Defensa y baja Velocidad.');
describe('strengthsap', 'Recuperas tantos PS como Ataque tenga el objetivo y le bajas un nivel el Ataque.');
describe('grassyterrain', 'Potencia los ataques de Planta y cura a quienes pisan el terreno.');
describe('soak', 'Cambia el tipo del objetivo a Agua.');
describe('batonpass', 'Cambias de Pokémon y pasas las modificaciones de estadísticas a quien entra.');
describe('surf', 'Golpea también a tu aliado. Hace el doble de daño a quien usa Buceo.');
describe('assurance', 'Duplica su potencia si el objetivo ya ha recibido daño este turno.');
describe('trick', 'Intercambias tu objeto con el del objetivo.');
describe('endure', 'Resistes los ataques de este turno con al menos 1 PS.');

const stats = {atk:'Ataque', def:'Defensa', spa:'At. Esp.', spd:'Def. Esp.', spe:'Velocidad', accuracy:'Precisión', evasion:'Evasión'};
const status = {brn:'Quema', par:'Paraliza', psn:'Envenena', tox:'Envenena gravemente', slp:'Duerme', frz:'Congela'};
function effectText(move) {
  if (effects.has(move.id)) return effects.get(move.id);
  const extra = move.secondary;
  const chance = extra?.chance < 100 ? extra.chance+' % de probabilidad. ' : '';
  if (move.id === 'direclaw') return chance+'Puede dormir, envenenar o paralizar.';
  const boosts = move.boosts || move.self?.boosts || extra?.boosts || extra?.self?.boosts;
  if (boosts) {
    const yours = move.target === 'self' || move.self?.boosts || extra?.self?.boosts;
    return chance+(yours ? 'Para ti · ' : 'Objetivo · ')+Object.entries(boosts).map(([s,n])=>stats[s]+' '+(n>0?'+':'')+n).join(', ');
  }
  const parts = [];
  if (move.recoil) parts.push('Pierdes '+move.recoil.join('/')+' del daño causado.');
  if (move.drain) parts.push('Recuperas '+move.drain.join('/')+' del daño causado.');
  if (status[move.status || extra?.status]) parts.push(chance+status[move.status || extra.status]+' al objetivo.');
  if (extra?.volatileStatus === 'flinch') parts.push(chance+'Hace retroceder al objetivo.');
  if (extra?.volatileStatus === 'confusion') parts.push(chance+'Confunde al objetivo.');
  if (move.multihit === 2) parts.push('Golpea dos veces.');
  if (move.critRatio > 1) parts.push('Alta probabilidad de crítico.');
  if (parts.length) return parts.join(' ');
}

function moveDescription(dex, move) {
  const category = {Physical:'Físico', Special:'Especial', Status:'Estado'}[move.category];
  const parts = [category];
  if (move.category !== 'Status') parts.push('Potencia '+(move.basePower || 'variable'));
  if (move.accuracy !== true) parts.push('Precisión '+move.accuracy+' %');
  if (move.priority) parts.push('Prioridad '+(move.priority>0?'+':'')+move.priority);
  if (move.target === 'allAdjacentFoes') parts.push('Ambos rivales');
  if (move.target === 'allAdjacent') parts.push('Todos salvo tú');
  // Reg. G lleva el texto en el movimiento y Champions lo separa en DexText.
  const text = effectText(move) || move.shortDesc || dex.text?.get(move, 'es').shortDesc;
  const plain = {
    'No additional effect.':'Causa daño sin efectos adicionales.',
    'No additional effect. Hits adjacent foes.':'Causa daño a ambos rivales sin efectos adicionales.',
    'Usually goes first.':'Suele actuar antes que el objetivo.',
    'Nearly always goes first.':'Se adelanta incluso a muchos ataques con prioridad.',
    'This move does not check accuracy.':'Ignora los cambios de precisión y evasión.',
  };
  return [parts.join(' · '), plain[text] || text].filter(Boolean).join('\n');
}

module.exports = {moveDescription};
