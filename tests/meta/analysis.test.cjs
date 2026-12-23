const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const ts=require('typescript');
const frontend=require('node:module').createRequire(require.resolve('../../vgc-frontend/package.json'));
const React=frontend('react');
const {renderToStaticMarkup}=frontend('react-dom/server');

test('Análisis separa uso observado, corte de Smogon y periodos sin datos',()=>{
  const component=name=>{
    const source=fs.readFileSync(join(__dirname,'../../vgc-frontend/src/'+name+'.tsx'),'utf8');
    const js=ts.transpileModule(source,{compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
    }}).outputText;
    const view={__esModule:true};
    new Function('exports','require',js)(view,id=>{
      if(id==='./PokemonSprite') return component('PokemonSprite');
      if(id==='./sprite-ids.json') return {__esModule:true,default:frontend('./src/sprite-ids.json')};
      return frontend(id);
    });
    return view;
  };
  const view=component('Analysis');
  const render=data=>renderToStaticMarkup(React.createElement(view.default,{data,label:'Reg. G'}));
  const data={battles:2,usage:[{name:'Flutter Mane',count:3}],missing:1,unknownFour:3,bo3Rooms:1,linkedRooms:0,series:[],
    best:[],bestBo3:[],smogon:[],previous:{from:'2026-01-01',to:'2026-01-02',battles:1,usage:[{name:'Flutter Mane',count:1}]}};
  assert.match(render(data),/Sin muestra local/);
  data.smogon=[{month:'2026-10',cutoff:1760,battles:123,rows:[{species:'Flutter Mane',usage:0.441}]}];
  const html=render(data);
  assert.match(html,/sprites\/gen5\/fluttermane.png/);
  assert.match(html,/2026-10 · Corte 1760 · 123 partidas/);
  assert.match(html,/44,1 %<\/td><td>75,0 %/);
  assert.match(html,/25,0 pp/);
  const linked=render({...data,linkedRooms:2,bo3Rooms:2,series:[{id:'game-bestof3-f-1',rooms:2,score:'2–0',winner:'A + B'}]});
  assert.match(linked,/Series BO3 · 1 resueltas de 1/);
  assert.match(linked,/2–0 · Gana A \+ B/);
  assert.match(render({...data,battles:0,usage:[]}),/Faltan partidas para comparar/);
});
