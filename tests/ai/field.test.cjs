'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const showdown = require('../../sim/showdown.cjs');
const {Game} = require('../../sim/practice.cjs');

const REGG = 'gen9vgc2024regg', MC = 'gen9championsvgc2026regmc';
function start(format, extended, own = false, hidden = {}) {
  const {Teams} = showdown.forFormat(format);
  const mon = (species, extra) => ({name:species, species, level:50, nature:'Serious', evs:{}, ivs:{},
    item:'', ability:'', moves:['Tailwind','Trick Room','Calm Mind','Dire Claw'], ...extra});
  const setters = [mon('Pelipper', {ability:'Drizzle', item:extended?'Damp Rock':''}),
    mon('Rillaboom', {ability:'Grassy Surge', item:extended?'Terrain Extender':''})];
  const others = [mon('Sableye', {item:'Focus Sash', ...hidden}), mon('Raichu')];
  const teams = (own ? [setters, others] : [others, setters]).map(t=>Teams.pack([...t,mon('Rotom'),mon('Garchomp')]));
  const g = new Game({teams, format, seed:[1,2,3,4], validate:false});
  turn(g,'team 1234','team 1234');
  return g;
}

function turn(g, mine = 'move 3, move 3', foe = mine) {
  assert.ok(g.apply('p1',mine));
  assert.ok(g.apply('p2',foe));
}

for (const format of [REGG, MC]) {
  const skip = !fs.existsSync(showdown.installOf(format).dir);
  test(format+' · turnos visibles, duración oculta, fin y reproducción', {skip}, () => {
    const short = start(format,false), long = start(format,true), own = start(format,true,true);
    for (let age=0; age<=8; age++) {
      const {weatherState,terrainState} = long.battle.field;
      const left = long.field().conditions;
      assert.deepEqual(left, age===8 ? [] : ['Lluvia','Campo de hierba'].map((name,i)=>{
        const n = [weatherState,terrainState][i].duration;
        return name+' '+(age<5 ? (5-age)+' o ' : '')+n;
      }));
      if (age<5) assert.deepEqual(short.field(),long.field(), 'el objeto oculto no cambia la vista');
      else assert.deepEqual(short.field().conditions,[]);
      assert.deepEqual(own.field().conditions, age===8 ? [] :
        ['Lluvia '+own.battle.field.weatherState.duration,'Campo de hierba '+own.battle.field.terrainState.duration]);
      if (age===2) assert.deepEqual(Game.replay(long.teams,long.record()).field(),long.field());
      if (age<8) for (const g of [short,long,own]) turn(g);
    }
  });

  test(format+' · orden, PS, objetos, modificadores y movimientos frente al simulador', {skip}, () => {
    const g = start(format,true), b = g.battle, p = b.p1.active[0];
    // Pelipper con IV mínimos puede adelantar o no a Sableye en Reg. G. Champions fija los IV.
    const initial = g.field().mine[0].speed;
    assert.deepEqual([initial.first,initial.last],[format===MC?4:3,4]);
    turn(g,'move 1, move 2','move 3, move 1');
    b.p1.active[1].boostBy({spe:-1, accuracy:-2});
    p.hp -= 7;
    const before = JSON.stringify(b.toJSON());
    const {field,acts} = g.state();
    assert.ok(field.mine[0].speed.first<initial.first);
    assert.equal(JSON.stringify(b.toJSON()),before,'consultar el campo no cambia la partida ni su azar');
    assert.deepEqual(field.conditions.slice(2),['Espacio raro '+b.field.pseudoWeather.trickroom.duration,
      'Viento afín tuyo '+b.p1.sideConditions.tailwind.duration,'Viento afín rival '+b.p2.sideConditions.tailwind.duration]);
    assert.deepEqual(field.mine[1].boosts,{spe:-1,accuracy:-2});
    assert.deepEqual(field.foes[0].boosts,{spa:1,spd:1});
    const all = [...b.p1.active,...b.p2.active];
    for (const [i,m] of [...field.mine.slice(0,2),...field.foes].entries()) {
      const mon = all[i], speed = mon.getStat('spe');
      const rank = 1+all.filter(other=>other.getActionSpeed()>mon.getActionSpeed()).length;
      assert.ok(m.speed.first<=rank && rank<=m.speed.last);
      if (i<2) {
        assert.deepEqual([m.speed.low,m.speed.high,m.currentHp,m.maxHp,m.item],[speed,speed,mon.hp,mon.maxhp,mon.getItem().name]);
      } else {
        assert.ok(m.speed.low<=speed && speed<=m.speed.high);
        for (const key of ['currentHp','maxHp','item','ability']) assert.ok(!(key in m));
      }
    }
    for (const a of acts.flat().filter(a=>a.kind==='move')) {
      assert.ok(a.description.includes('\n'));
      if (a.name==='Dire Claw') assert.ok(a.description.includes(b.dex.moves.get(a.name).secondary.chance+' %'));
    }
    p.takeItem();
    assert.equal(g.field().mine[0].item,'');
    turn(g); turn(g); turn(g);
    assert.ok(!g.field().conditions.some(t=>t.includes('Viento')));
    turn(g);
    assert.ok(!g.field().conditions.some(t=>t.includes('Espacio')));
  });

  test(format+' · cambiar el reparto y el pañuelo ocultos no cambia el orden mostrado', {skip}, () => {
    const normal = start(format,false,true);
    const fast = start(format,false,true,{item:'Choice Scarf',nature:'Jolly',evs:{spe:format===MC?32:252}});
    assert.notEqual(normal.battle.p2.active[0].getStat('spe'),fast.battle.p2.active[0].getStat('spe'));
    assert.deepEqual(normal.field(),fast.field());
  });

  test(format+' · consumir una semilla no delata Liviano', {skip}, () => {
    const seed = {species:'Drifblim',name:'Drifblim',item:'Grassy Seed'};
    const normal = start(format,false,true,{...seed,ability:'Aftermath'});
    const fast = start(format,false,true,{...seed,ability:'Unburden'});
    assert.ok(fast.battle.p2.active[0].volatiles.unburden);
    assert.ok(fast.field().foes[0].speed);
    assert.deepEqual(normal.field(),fast.field());
  });

  test(format+' · Cacheo revela los objetos antes de que se active el clima', {skip}, () => {
    const g = start(format,true,false,{name:'Noivern',species:'Noivern',ability:'Frisk'});
    assert.equal(g.revealed.Pelipper.item,'Damp Rock');
    assert.deepEqual(g.field().conditions,['Lluvia 8','Campo de hierba 8']);
  });
}
