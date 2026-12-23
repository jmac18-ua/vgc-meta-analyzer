// Conector del copiloto en directo (13). Script de usuario (Tampermonkey o Violentmonkey) para el cliente de
// Showdown del propio jugador: copia los mensajes de las salas de combate en las que juega (las que traen su petición
// privada `|request|`) y los envía solo a este servidor local con un token. No toca contraseñas, cookies, el chat ni
// los botones: el jugador sigue eligiendo y enviando sus acciones en Showdown.

/** Lógica del conector, también usada en las pruebas. `send(messages)` entrega un lote al servidor local. */
export const connectorCore = String.raw`
function vgcConnector(send, hostName) {
  var DROP = /^\|(c|c:|chat|j|J|l|L|n|N|raw|html|uhtml|uhtmlchange|pm|title|join|leave|name)\|/;
  var mine = {}, pending = {}, queue = [], timer = 0;
  function flush() {
    timer = 0;
    var batch = queue; queue = [];
    if (batch.length) send({host: hostName, messages: batch});
  }
  function push(text) { queue.push(text); if (!timer) timer = setTimeout(flush, 100); }
  function handle(text) {
    if (typeof text !== 'string' || text.indexOf('>battle-') !== 0) return;
    var nl = text.indexOf('\n'); if (nl < 0) return;
    var room = text.slice(1, nl);
    var lines = text.split('\n').filter(function (l, i) { return i === 0 || !DROP.test(l); });
    var clean = lines.join('\n');
    if (text.indexOf('\n|init|battle') >= 0) { pending[room] = []; delete mine[room]; }
    if (text.indexOf('\n|request|{') >= 0 && !mine[room]) {
      // Primera petición privada: es una partida propia. Se envía también lo recibido antes (el registro).
      mine[room] = true;
      (pending[room] || []).forEach(push);
      delete pending[room];
    }
    if (mine[room]) return push(clean);
    if (pending[room]) { pending[room].push(clean); if (pending[room].length > 400) delete pending[room]; }   // sala de espectador
  }
  function frame(data) {
    var d = String(data);
    if (d.charAt(0) === 'a' && d.charAt(1) === '[') { JSON.parse(d.slice(1)).forEach(handle); return; }   // SockJS
    handle(d);
  }
  return {handle: handle, frame: frame, flush: flush};
}`

export function connectorScript(base: string, token: string): string {
  return `// ==UserScript==
// @name         VGC · conector del copiloto local
// @namespace    vgc-copiloto-local
// @version      1
// @description  Envía a tu asistente local (${base}) las salas de combate en las que juegas, con tu petición de acciones. No lee contraseñas, cookies ni chat, y no juega por ti.
// @match        https://play.pokemonshowdown.com/*
// @match        https://*.psim.us/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-start
// ==/UserScript==
(function () {
  'use strict';
  var BASE = ${JSON.stringify(base)}, TOKEN = ${JSON.stringify(token)};
  ${connectorCore}
  var c = vgcConnector(function (body) {
    GM_xmlhttpRequest({method: 'POST', url: BASE + '/api/copilot/live', headers: {'Content-Type': 'application/json', 'X-VGC-Token': TOKEN},
      data: JSON.stringify(body), onerror: function () {}});
  }, location.host);
  var W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  var Native = W.WebSocket;
  function Hooked(url, protocols) {
    var ws = protocols === undefined ? new Native(url) : new Native(url, protocols);
    ws.addEventListener('message', function (ev) { try { c.frame(ev.data); } catch (e) { /* nunca interrumpe al cliente */ } });
    return ws;
  }
  Hooked.prototype = Native.prototype;
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) { Hooked[k] = Native[k]; });
  W.WebSocket = Hooked;
})();
`
}
