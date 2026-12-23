import type {Side} from './stats';

type SheetMon={species:string,item:string,ability:string,moves:string[],nature?:string,tera?:string};
type Sheet={side:Side,team:SheetMon[]};
export type PublicEvent={turn:number,line:string}|{turn:number,sheet:Sheet};
export type Timeline={version:1,source:'live'|'replay',rated?:boolean,uploadedAt?:string,events:PublicEvent[],issues:string[]};

const allowed=new Set((
  'gametype gen poke teampreview start turn switch drag replace swap detailschange move cant faint upkeep '+
  '-damage -heal -sethp -status -curestatus -cureteam -weather -fieldstart -fieldend -fieldactivate '+
  '-sidestart -sideend -swapsideconditions -start -end -singleturn -singlemove -activate -ability -endability '+
  '-item -enditem -mega -primal -terastallize -dynamax -zpower -zbroken -transform -formechange -burst '+
  '-boost -unboost -setboost -clearboost -clearallboost -clearnegativeboost -clearpositiveboost -copyboost '+
  '-swapboost -invertboost -crit -immune -resisted -supereffective -miss -fail -block -prepare -mustrecharge '+
  '-notarget -hitcount -anim -combine -waiting -center'
).split(' '));

function unpackSheet(side:string,packed:string):Sheet|undefined {
  if(side!=='p1' && side!=='p2') return;
  const team:SheetMon[]=[];
  for(const set of packed.split(']')){
    const parts=set.split('|');
    const species=parts[1]||parts[0],item=parts[2]||'',ability=parts[3]||'';
    const moves=parts[4]?.split(',').filter(Boolean)??[];
    const nature=parts[5],tera=parts[11]?.split(',')[5];
    if(!species || !moves.length || moves.length>4 || parts.length<11 ||
      [species,item,ability,nature,tera,...moves].some(s=>s && (s.length>60 || /[<>\r\n]/.test(s)))) return;
    team.push({species,item,ability,moves,...(nature?{nature}:{}),...(tera?{tera}:{})});
  }
  if(team.length===6) return {side,team};
}

export class PublicLog {
  readonly data:Timeline={version:1,source:'live',events:[],issues:[]};
  private aliases=new Map<string,string>();
  private turn=0;
  private privateNext=false;
  private ended=false;
  private bytes=0;
  private issue(reason:string){
    if(!this.data.issues.includes(reason)) this.data.issues.push(reason);
  }
  private redact(value:string){
    // Covers targets, side conditions and [of] references as well as actors.
    return value.replace(/(p[12])([ab]?):\s*(.*)$/,(_,side:string,slot:string,name:string)=>{
      if(!slot) return side+': '+side;
      const key=side+':'+name;
      if(!this.aliases.has(key)) this.aliases.set(key,'m'+(this.aliases.size+1));
      return side+slot+': '+this.aliases.get(key);
    });
  }
  feed(line:string){
    if(this.ended || this.privateNext){this.privateNext=false;return false;}
    if(line.startsWith('|split|')){this.privateNext=true;return false;}
    if(/^\|(win|tie)(\||$)/.test(line)){this.ended=true;return false;}
    if(!line.startsWith('|'))return false;
    const [,op='',...args]=line.split('|');
    if(op==='rated')this.data.rated=true;
    if(!allowed.has(op) && op!=='showteam')return false;
    if(this.data.events.length>=6000 || (this.bytes+=line.length)>800000){
      this.issue('event-limit');return false;
    }
    const a=args[0]??'';
    if(op==='showteam'){
      const sheet=unpackSheet(a,args.slice(1).join('|'));
      if(sheet)this.data.events.push({turn:this.turn,sheet});
      else this.issue('invalid-sheet');
      return false;
    }
    if(op==='turn'){
      if(!/^\d+$/.test(a)||Number(a)!==this.turn+1){this.issue('turn-gap');return false;}
      this.turn++;
    }
    if(op==='gametype' && a!=='doubles')this.issue('not-doubles');
    if(['switch','drag','replace','move','cant','faint','swap'].includes(op) &&
      (!/^p[12][ab]: /.test(a) || (op!=='faint' && !args[1]) ||
       (op==='swap' && !/^[01]$/.test(args[1]!)) ||
       (['switch','drag'].includes(op) && !args[2]))){
      this.issue('invalid-actor');return true;
    }
    if(op==='poke' && (!/^p[12]$/.test(a)||!args[1])){this.issue('invalid-preview');return false;}
    const clean=['',op,...args.map(v=>this.redact(v))].join('|');
    this.data.events.push({turn:this.turn,line:clean});
    return true;
  }
}

export function quality(log:Timeline){
  const issues=new Set<string>(Array.isArray(log.issues)?log.issues:['invalid-log']);
  if(!Array.isArray(log.events)||log.events.length>6000||!['live','replay'].includes(log.source))
    return {issues:['invalid-log'],turns:0,moves:0,sheets:0,events:0};
  const preview={p1:new Set<string>(),p2:new Set<string>()};
  const leads=new Set<string>(),sheets=new Set<Side>();
  let turns=0,moves=0,started=false;
  for(const event of log.events){
    if(!event||typeof event!=='object'){issues.add('invalid-event');continue;}
    if('sheet' in event){
      const sheet=event.sheet;
      if(event.turn!==turns||!sheet||!['p1','p2'].includes(sheet.side)||
        Object.keys(sheet).some(k=>!['side','team'].includes(k))||
        !Array.isArray(sheet.team)||sheet.team.length!==6||sheet.team.some(m=>
          !m||!m.species||!Array.isArray(m.moves)||!m.moves.length||m.moves.length>4||
          Object.keys(m).some(k=>!['species','ability','item','nature','tera','moves'].includes(k))||
          [m.species,m.ability,m.item,m.nature??'',m.tera??'',...m.moves].some(x=>
            typeof x!=='string'||x.length>60||/[<>|\r\n]/.test(x))))issues.add('invalid-sheet');
      else sheets.add(sheet.side);
      continue;
    }
    if(typeof event.line!=='string'||/[\r\n]/.test(event.line)){issues.add('invalid-line');continue;}
    const [prefix,op='',a='',b='',c='']=event.line.split('|');
    if(prefix!==''||!allowed.has(op))issues.add('invalid-line');
    if(['-damage','-heal','-sethp','switch','drag'].includes(op)){
      const hp=op==='switch'||op==='drag'?c:b;
      if(!/^(?:0|\d+\/[1-9]\d*[gyr]?)(?: (?:fnt|slp|frz|psn|tox|brn|par))?$/.test(hp))issues.add('invalid-hp');
    }
    if(op==='poke' && (a==='p1'||a==='p2'))preview[a].add(b.split(',')[0]!);
    if(op==='start'){if(started)issues.add('duplicate-start');started=true;}
    if(op==='switch' && started && !turns)leads.add(a.slice(0,3));
    if(op==='turn'){
      if(!started||Number(a)!==turns+1) issues.add('turn-gap');
      turns++;
    }
    if(event.turn!==turns)issues.add('turn-mismatch');
    if(op==='move' && turns)moves++;
  }
  if(preview.p1.size!==6||preview.p2.size!==6)issues.add('incomplete-preview');
  if(leads.size!==4)issues.add('missing-leads');
  if(!turns||!moves)issues.add('no-actions');
  return {issues:[...issues],turns,moves,sheets:sheets.size,events:log.events.length};
}
