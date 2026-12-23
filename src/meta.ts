import type { DatabaseSync } from 'node:sqlite';
import type { Observations } from './observations';
import { sides } from './stats';

type Game = {game:number, a:string, b:string, result:string};
function seriesResult(id:string,games:Game[]) {
  games.sort((a,b)=>a.game-b.game);
  const first=games[0]!;
  const unknown={id,rooms:games.length,score:null,winner:null};
  if(first.a===first.b) return unknown;
  let a=0,b=0;
  for(const [index,g] of games.entries()){
    if(g.game!==index+1 || a===2 || b===2) return unknown;
    const same=g.a===first.a && g.b===first.b;
    if(!same && !(g.a===first.b && g.b===first.a)) return unknown;
    if(g.result==='tie') continue;
    if((g.result==='p1')===same) a++; else b++;
  }
  const winner=a===2?first.a:b===2?first.b:null;
  return {id,rooms:games.length,score:a+'–'+b,winner};
}

type Count = { count:number, wins:number, ties:number };
type Ranking = Map<string, Count>;
const regulation = (id:string) => id.replace(/bo3$/, '');
function validDate(value:string) {
  if (!value) return true;
  const time = Date.parse(value+'T00:00:00Z');
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(time)
    && new Date(time).toISOString().slice(0,10) === value;
}

export function meta(db:DatabaseSync, query:Record<string,unknown>) {
  const {mode='all', minElo='0', from='', to='', format=''} = query;
  if (typeof mode !== 'string' || !['all','bo1','bo3'].includes(mode) ||
      typeof minElo !== 'string' || !/^\d{1,5}$/.test(minElo) ||
      typeof from !== 'string' || typeof to !== 'string' || !validDate(from) || !validDate(to) ||
      (to && from>to) || typeof format !== 'string' || (format && !/^[a-z0-9]+$/.test(format))) return null;

  const formats = [...new Set(db.prepare('SELECT DISTINCT format FROM battles').all()
    .map(row=>regulation(String(row.format))))].sort().reverse();
  const selected = format || formats[0] || '';
  if (format && !formats.includes(format)) return null;
  const observed = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='observations'").get();
  const rows = db.prepare(
    'SELECT b.*, '+(observed?'o.details':'NULL AS details')+' FROM battles b '+
    (observed?'LEFT JOIN observations o USING(room) ':'')+
    'WHERE format IN (?,?) AND recorded_at >= ? AND recorded_at <= ? '+
    (mode==='all'?'':'AND bo3='+(mode==='bo3'?1:0))
  ).iterate(selected,selected+'bo3',from,(to || '9999-12-31')+'T23:59:59.999Z');

  const usage:Ranking=new Map(), pairs:Ranking=new Map(), leads:Ranking=new Map();
  const moves:Ranking=new Map(), field:Ranking=new Map();
  const trios:Ranking=new Map(), sixes:Ranking=new Map();
  type Entry={team:string[],room:string,date:string,elo:number|null,bo3:boolean};
  const best=new Map<string,Entry>(), bestBo3=new Map<string,Entry>();
  const order=(a:Entry,b:Entry)=>(b.elo??0)-(a.elo??0) || b.date.localeCompare(a.date) ||
    a.room.localeCompare(b.room) || a.team.join(' + ').localeCompare(b.team.join(' + '));
  let battles=0, observedTeams=0, leadTeams=0, rated=0, eloTotal=0, latest='';
  let missing=0, unknownFour=0, bo3Rooms=0;
  const series=new Map<string,Game[]>();
  let linkedRooms=0;
  for (const row of rows) {
    const ratings = [row.elo1,row.elo2].filter((x):x is number=>typeof x==='number' && x>0);
    const elo = ratings.length ? ratings.reduce((a,b)=>a+b)/ratings.length : 0;
    if (elo<Number(minElo)) continue;
    if (elo) { rated++; eloTotal+=elo; }
    battles++;
    if (String(row.recorded_at)>latest) latest=String(row.recorded_at);
    const details:Observations|null = row.details ? JSON.parse(String(row.details)) : null;
    if(!details || !sides.some(side=>details[side]?.revealed?.length)) missing++;
    if(row.bo3) {
      bo3Rooms++;
      const link=details?.series;
      if(link && /^game-bestof3-[a-z0-9]+-\d+$/.test(link.id) &&
          link.id.split('-')[2]===row.format && Number.isInteger(link.game) && link.game>0){
        const group=series.get(link.id)??[];
        const teamKey=(side:string)=>JSON.parse(String(row[side])).sort().join(' + ');
        group.push({game:link.game,a:teamKey('p1'),b:teamKey('p2'),result:String(row.result)});
        series.set(link.id,group);
        linkedRooms++;
      }
    }
    for (const side of sides) {
      const add = (ranking:Ranking,key:string)=>{
        const c = ranking.get(key) ?? {count:0,wins:0,ties:0};
        c.count++;
        if (row.result===side) c.wins++;
        if (row.result==='tie') c.ties++;
        ranking.set(key,c);
      };
      const team:string[] = JSON.parse(String(row[side]));
      team.sort();
      team.forEach((name,i)=>{
        add(usage,name);
        for(let j=i+1;j<team.length;j++){
          const pair=name+' + '+team[j];
          add(pairs,pair);
          for(let k=j+1;k<team.length;k++) add(trios,pair+' + '+team[k]);
        }
      });
      const key=team.join(' + ');
      add(sixes,key);
      const value=row[side==='p1'?'elo1':'elo2'];
      const entry={team,room:String(row.room),date:String(row.recorded_at),bo3:!!row.bo3,
        elo:typeof value==='number' && value>0?value:null};
      for(const map of row.bo3?[best,bestBo3]:[best]){
        const old=map.get(key);
        if(!old || order(entry,old)<0) map.set(key,entry);
      }
      const obs = details?.[side];
      const revealed=new Set(obs?.revealed);
      if(revealed.size!==4 || ![...revealed].every(name=>team.includes(name))) unknownFour++;
      if (!obs?.revealed.length) continue;
      observedTeams++;
      for (const name of new Set(obs.revealed)) add(field,name);
      if (obs.leads.length===2 && obs.leads.every(Boolean)) {
        leadTeams++;
        add(leads,[...obs.leads].sort().join(' + '));
      }
      for (const [name,list] of Object.entries(obs.moves))
        for (const move of new Set(list)) add(moves,name+' · '+move);
    }
  }
  const rank = (map:Ranking,base:number)=>[...map].map(([name,c])=>({name,...c,base}))
    .sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name));
  const top=(map:Map<string,Entry>)=>[...map.values()].sort(order).slice(0,100);
  return {formats,format:selected,battles,rated,meanElo:rated?eloTotal/rated:null,observedTeams,leadTeams,latest,
    missing,unknownFour,bo3Rooms,linkedRooms,series:[...series].map(([id,games])=>seriesResult(id,games)),
    best:top(best),bestBo3:top(bestBo3),
    trios:rank(trios,2*battles),sixes:rank(sixes,2*battles),
    usage:rank(usage,2*battles),pairs:rank(pairs,2*battles),field:rank(field,observedTeams),
    leads:rank(leads,leadTeams),moves:rank(moves,observedTeams)};
}
