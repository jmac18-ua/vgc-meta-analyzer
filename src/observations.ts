import type { Side } from './stats';
import {PublicLog,type Timeline} from './public-log';

function sideData() {
  return {
    leads: [null, null] as (string|null)[],
    revealed: [] as string[],
    moves: Object.create(null) as Record<string, string[]>
  };
}
export type Observations = Record<Side, ReturnType<typeof sideData>> & {
  public?:Timeline;
  series?: {id:string, game:number}
};

// Only record the public species occupying each slot. Never persist nicknames or chat.
export class Field {
  private log=new PublicLog();
  readonly data: Observations = {p1:sideData(),p2:sideData(),public:this.log.data};
  private slots: Record<Side,(string|undefined)[]> = {p1:[],p2:[]};
  private started = false;
  private preview = true;
  private conflictingSeries = false;
  feed(lines: string[]) {
    for (const line of lines) {
      const observed=this.log.feed(line);
      // Public Showdown BestOfGame banner only. Never store the surrounding HTML.
      if (!this.conflictingSeries && line.startsWith('|uhtml')) {
        const banner=/^\|uhtml(?:change)?\|bestof\|<h2><strong>Game ([1-9]\d?)<\/strong> of <a href="\/(game-bestof3-[a-z0-9]+-\d+)">a best-of-3<\/a><\/h2>$/.exec(line);
        if (banner) {
          const previous=this.data.series;
          if (previous && (previous.id!==banner[2] || previous.game!==Number(banner[1]))) {
            delete this.data.series;
            this.conflictingSeries=true;
          } else this.data.series={id:banner[2]!,game:Number(banner[1])};
        }
      }
      if(!observed)continue;
      const [,op,actor,value] = line.split('|');
      if (op === 'start') {
        this.started = true;
        this.preview = true;
        this.slots = {p1:[],p2:[]};
      }
      if (op === 'turn' || op === 'move') this.preview = false;
      const match = actor?.match(/^(p[12])([ab]):/);
      if (!match) continue;
      const side = match[1] as Side;
      const index = match[2] === 'a' ? 0 : 1;
      const slots = this.slots[side], data = this.data[side];
      if (op === 'switch' || op === 'drag' || op === 'replace') {
        const species = value?.split(',')[0]?.trim();
        if (!species) continue;
        slots[index] = species;
        if (this.started && this.preview && op === 'switch') data.leads[index] ??= species;
        if (!data.revealed.includes(species)) data.revealed.push(species);
      } else if (op === 'swap') {
        [slots[0],slots[1]] = [slots[1],slots[0]];
      } else if (op === 'faint') {
        slots[index] = undefined;
      } else if (op === 'move' && value) {
        const species = slots[index];
        if (!species) continue;
        const moves = data.moves[species] ??= [];
        if (!moves.includes(value)) moves.push(value);
      }
    }
  }
}
