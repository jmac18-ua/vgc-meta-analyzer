// Standalone offline build for the local panel. No native Vite binaries required.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const read = file=>fs.readFileSync(path.resolve(__dirname,file),'utf8');
const out = path.resolve(__dirname,'panel-dist');
fs.mkdirSync(out,{recursive:true});

const modules = {
  react:'react.production.js',
  'react/jsx-runtime':'react-jsx-runtime.production.js',
  scheduler:'scheduler.production.js',
  'react-dom':'react-dom.production.js',
  'react-dom/client':'react-dom-client.production.js'
};
const sources = Object.entries(modules).map(([id,file])=>{
  const dir = path.dirname(require.resolve(id));
  return JSON.stringify(id)+':function(exports,require){\n'+read(path.join(dir,'cjs',file))+'\n}';
});
sources.push('"./sprite-ids.json":function(exports){exports.__esModule=true;exports.default='+read('src/sprite-ids.json')+'}');
// Register TeamEditor, TeamLibrary, DamageCalc, TeamChat, PracticeReview and future views.
const assistantViews=fs.readdirSync(path.join(__dirname,'src','assistant'))
  .filter(file=>file.endsWith('.tsx')).map(file=>'assistant/'+file.slice(0,-4));
for (const name of ['Assistant','Analysis','Showdown','PokemonSprite',...assistantViews]) {
  const view = ts.transpileModule(read('src/'+name+'.tsx'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}
  }).outputText
    // Rutas relativas a src para que las vistas de assistant/ puedan importarse entre sí.
    .replace(/require\("(\.[^"]+)"\)/g,(_,id)=>'require('+JSON.stringify('./'+path.posix.join(path.posix.dirname(name),id))+')');
  sources.push(JSON.stringify('./'+name)+':function(exports,require){'+view+'}');
}
fs.writeFileSync(path.join(out,'panel.js'),`(()=>{
  const modules = {${sources.join(',')}};
  const cache = Object.create(null);
  function require(id){
    if (!Object.hasOwn(modules,id)) throw Error('Módulo ausente en el panel: '+id);
    if (!cache[id]) modules[id](cache[id]={},require);
    return cache[id];
  }
  require('react-dom/client').createRoot(document.getElementById('root'))
    .render(require('react').createElement(require('./Showdown').default));
})();`);
fs.writeFileSync(path.join(out,'panel.css'),read('src/showdown.css')+'\n'+read('src/assistant/editor.css')+'\n'+read('src/assistant/game.css'));
fs.writeFileSync(path.join(out,'index.html'),read('index.html')
  .replace('</head>','<link rel="stylesheet" href="/panel.css"></head>')
  .replace('/src/main.tsx','/panel.js'));
