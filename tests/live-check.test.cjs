const test = require('node:test');
const assert = require('node:assert/strict');
const {diagnostic} = require('../scripts/live-check.cjs');
const state = {Status:'exited',ExitCode:1,OOMKilled:false};

test('diagnóstico de activación sin revelar el token',()=>{
  assert.match(diagnostic(state,'No auth token provided'), /Configura LOCALSTACK_AUTH_TOKEN/);
  const message = diagnostic(state,'invalid auth token: ejemplo', 'ejemplo');
  assert.match(message,/validez/);
  assert.doesNotMatch(message,/ejemplo/);
});

test('solo atribuye el cierre a memoria cuando Docker lo confirma',()=>{
  const killed = {...state, ExitCode:137};
  assert.doesNotMatch(diagnostic(killed,''),/falta de memoria/);
  assert.match(diagnostic({...killed,OOMKilled:true},''),/falta de memoria/);
});

test('muestra errores de arranque con credenciales ocultas',()=>{
  const message = diagnostic(state,'startup failed\nsecret=privado\nls-abcdef\nclave','clave');
  assert.match(message,/startup failed/);
  assert.doesNotMatch(message,/privado|abcdef|clave/);
});

const {getToken} = require('../scripts/live-check.cjs');
const {PassThrough} = require('node:stream');

test('la solicitud oculta la entrada y restaura la consola', async()=>{
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = mode => {input.isRaw=mode;};
  let text = '';
  const token = getToken(undefined,input,{write: chunk=>{text+=chunk;}});
  input.write('secreto-ficticio\r');
  assert.equal(await token,'secreto-ficticio');
  assert.doesNotMatch(text,/secreto-ficticio/);
  assert.equal(input.isRaw,false);
});

test('acepta entorno y cancela si no hay credencial', async()=>{
  assert.equal(await getToken(' prueba ',{}),'prueba');
  await assert.rejects(getToken('',{}),/LOCALSTACK_AUTH_TOKEN/);
  const input = new PassThrough();
  input.isTTY = true;
  const token = getToken('',input,{write(){}});
  input.write('\r');
  await assert.rejects(token,/cancelada/);
});

const {checkShowdown} = require('../scripts/live-check.cjs');
const {EventEmitter} = require('node:events');

test('conecta al servidor oficial mediante WSS y cierra la conexión de prueba',async()=>{
  let closed = false;
  class Socket extends EventEmitter {
    send(command) {
      assert.equal(command,'|/cmd roomlist');
      this.emit('message','|queryresponse|roomlist|{"rooms":{"battle-gen9championsvgc2026regmd-456":{}}}');
    }
    constructor(url, options) {
      super();
      assert.equal(url,'wss://sim3.psim.us/showdown/websocket');
      assert.equal(options.rejectUnauthorized,true);
      process.nextTick(()=>this.emit('open'));
    }
    close(){ closed = true; }
  }
  await checkShowdown(Socket);
  assert.ok(closed);
});

test('un fallo TLS interrumpe la prueba sin imprimir el certificado ni reconectar',async()=>{
  let calls = 0;
  class BadSocket extends EventEmitter {
    close() {}
    constructor() {
      super();
      calls++;
      const err = Object.assign(Error('Dominio incorrecto\ncertificado completo'),{
        code:'ERR_TLS_CERT_ALTNAME_INVALID',cert:{subject:'certificado completo'}});
      process.nextTick(()=>this.emit('error',err));
    }
  }
  await assert.rejects(checkShowdown(BadSocket), err=>{
    assert.match(err.message,/ERR_TLS_CERT_ALTNAME_INVALID/);
    assert.doesNotMatch(err.message,/certificado completo/);
    return true;
  });
  assert.equal(calls,1);
});

const {discoverRoom} = require('../scripts/showdown-rooms.cjs');
function fakeServer(responses, commands) {
  return class extends EventEmitter {
    constructor() {
      super();
      process.nextTick(()=>this.emit('open'));
    }
    send(command) {
      commands.push(command);
      const response = responses.shift();
      process.nextTick(()=>this.emit('message',response));
    }
    close(){this.emit('close');}
  };
}
const list = (...ids) => '|queryresponse|roomlist|'+JSON.stringify({rooms:Object.fromEntries(ids.map(id=>[id,{}]))});
test('consulta un reglamento nuevo anunciado por Showdown si la lista general no contiene VGC',async()=>{
  const commands = [];
  const room = 'battle-gen9championsvgc2026regmebo3-123';
  const ws = fakeServer([
    '|formats|,1|Champions|[Gen 9 Champions] VGC 2026 Reg M-E (Bo3),19e|[Gen 9] VGC 2024 Reg G,c\n'+
    list('battle-gen9ou-2','battle-gen9championsvgc2026regmd-5-private'),
    list(room)
  ],commands);
  const found = await discoverRoom('wss://example.test',ws);
  assert.equal(found.room,room);
  assert.deepEqual(found.formats,['gen9championsvgc2026regmebo3']);
  assert.deepEqual(commands,['|/cmd roomlist','|/cmd roomlist gen9championsvgc2026regmebo3']);
});
test('sin VGC disponible cancela la prueba antes de Docker',async()=>{
  const commands = [];
  await assert.rejects(checkShowdown(fakeServer([list(),list(),list()],commands)),/Sin salas públicas VGC/);
  assert.equal(commands.length,3);
});
test('distingue una consulta denegada de una lista vacía',async()=>{
  await assert.rejects(checkShowdown(fakeServer(['|queryresponse|roomlist|false'],[])),/no permitió/);
});
