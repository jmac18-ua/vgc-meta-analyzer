const fs=require('node:fs');
const {join}=require('node:path');
const {Dex}=require('../sim/node_modules/pokemon-showdown');
// Map only canonical species IDs. A missing form must never display its base species.
const ids={};
for(const species of Dex.species.all()){
  if(species.num<=0 || species.isNonstandard==='CAP') continue;
  if(!/^[a-z0-9-]+$/.test(species.spriteid)) throw Error(species.name);
  ids[species.id]=species.spriteid;
}
fs.writeFileSync(join(__dirname,'../vgc-frontend/src/sprite-ids.json'),JSON.stringify(ids,null,2)+'\n');
console.log(Object.keys(ids).length,'especies y formas');
