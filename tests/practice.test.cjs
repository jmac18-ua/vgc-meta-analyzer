const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const file=process.env.VGC_POOL || 'data/pool.json';

test('práctica local de Reg. G con vista previa y turnos del simulador', {
  skip:!fs.existsSync(file) || !fs.existsSync('sim/node_modules/pokemon-showdown')
},()=>{
  const {play}=require('../sim/practice.cjs');
  const pool=JSON.parse(fs.readFileSync(file,'utf8'));
  const teams=pool.teams.slice(0,2).map(row=>row[1]);
  const start=play({teams});
  assert.equal(start.preview,true);
  assert.equal(start.foes.length,6);
  assert.ok(play({selection:[0,1,1,2]}).error);
  const first=play({selection:[0,1,2,3]});
  assert.equal(first.turn,1);
  assert.equal(first.mine.length,4);
  assert.equal(first.foes.length,2);
  assert.ok(play({selection:[999,0]}).error);
  const second=play({selection:[0,0]});
  assert.equal(second.error,'');
  assert.ok(second.log.some(line=>line.includes(' usa ')));
});

test('práctica local con un equipo importado, editado y reimportado (09b)', {
  skip:!fs.existsSync(file) || !fs.existsSync('sim/node_modules/pokemon-showdown')
},()=>{
  const {parse}=require('../sim/teams.cjs');
  const {play}=require('../sim/practice.cjs');
  const pool=JSON.parse(fs.readFileSync(file,'utf8'));
  const format=pool.format;
  const {text}=parse({format,packed:pool.teams[2][1]});
  const team=parse({format,text}).team;
  team[0].nature=team[0].nature==='Hardy'?'Serious':'Hardy';
  team[0].moves.reverse();
  team[0].level=50;
  const edited=parse({format,team});
  assert.equal(edited.valid,true,JSON.stringify(edited.issues));
  const saved=parse({format,text:edited.text});
  assert.equal(saved.packed,edited.packed);
  const start=play({teams:[saved.packed,pool.teams[3][1]]});
  assert.equal(start.preview,true);
  assert.equal(start.mine.length,6);
  const first=play({selection:[5,4,3,2]});
  assert.equal(first.turn,1);
  assert.equal(first.error,'');
  // Un equipo con formas repetidas no llega al simulador.
  const repeated=[...team];
  repeated[1]=team[0];
  assert.throws(()=>play({teams:[parse({format,team:repeated}).packed,pool.teams[3][1]]}),/incompatible/);
});

test('un Pokémon que solo puede apoyar a un compañero debilitado no deja la partida atascada', {
  skip:!fs.existsSync('sim/node_modules/pokemon-showdown')
},()=>{
  const {Game}=require('../sim/practice.cjs');
  const {Teams}=require('../sim/node_modules/pokemon-showdown');
  const mon=(species,move)=>({name:species,species,level:50,nature:'Serious',ability:'',item:'',evs:{},ivs:{},moves:[move]});
  const mine=[mon('Incineroar','Helping Hand'),...['Garchomp','Rotom','Amoonguss'].map(s=>mon(s,'Memento'))];
  const foes=['Hatterene','Snorlax','Garchomp','Rotom'].map(s=>mon(s,'Calm Mind'));
  const game=new Game({teams:[mine,foes].map(t=>Teams.pack(t)),format:'gen9vgc2024regg',seed:[1,2,3,4],validate:false});
  const {battle}=game;
  battle.choose('p1','team 1234'); battle.choose('p2','team 1234');
  for (let i=0;i<12 && battle.p1.pokemon.filter(p=>!p.fainted).length>1;i++) {
    if (battle.p1.activeRequest.forceSwitch) battle.choose('p1','pass, switch '+(battle.p1.pokemon.findIndex((p,k)=>k>1 && !p.fainted)+1));
    else { battle.choose('p1','move 1 -2, move 1 1'); battle.choose('p2','move 1, move 1'); }
  }
  assert.equal(battle.p1.active[1].fainted,true);
  const turn=battle.turn, [a,b]=game.choices(battle.p1);
  assert.deepEqual([a.map(o=>o.cmd),b.map(o=>o.cmd)],[['move 1 -2'],['pass']]);
  assert.equal(battle.choose('p1','pass, pass'),false);
  assert.equal(battle.choose('p1',a[0].cmd+', '+b[0].cmd),true);
  battle.choose('p2','move 1, move 1');
  assert.equal(battle.turn,turn+1);
});
