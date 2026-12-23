'use strict';
// Cliente mínimo de Showdown por WebSocket para las pruebas en el servidor privado (15). Entra como invitado con
// nombre (el servidor de pruebas no usa cuentas) y guarda cada mensaje de sala tal como lo recibiría el navegador.
const path = require('node:path');
const {fork} = require('node:child_process');
const WebSocket = require('ws');

/** Arranca el servidor privado y espera a que escuche. */
function startServer(port) {
  return new Promise((resolve, reject) => {
    const proc = fork(path.join(__dirname, 'ps-server.cjs'), [String(port)], {execArgv: ['--max-old-space-size=300'], stdio: ['ignore', 'ignore', 'pipe', 'ipc']});
    const timer = setTimeout(() => { proc.kill(); reject(Error('El servidor privado no arrancó')); }, 30000);
    proc.once('message', () => { clearTimeout(timer); resolve(proc); });
    proc.once('exit', code => { clearTimeout(timer); reject(Error('El servidor privado se cerró: ' + code)); });
  });
}

class Client {
  constructor(port, name) {
    this.port = port;
    this.name = name;
    this.frames = [];
    this.listeners = new Set();
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/showdown/websocket`);
      this.ws.on('error', reject);
      this.ws.on('message', data => {
        const text = String(data);
        this.frames.push(text);
        if (text.includes('|challstr|')) this.ws.send(`|/trn ${this.name},0,`);
        if (text.includes(`|updateuser| ${this.name}|1|`) || text.includes(`|updateuser|${this.name}|1|`)) resolve(this);
        for (const fn of this.listeners) fn(text);
      });
    });
  }

  send(room, text) { this.ws.send(`${room}|${text}`); }

  /** Espera un mensaje que cumpla `test` (entre los ya recibidos desde `from` o los siguientes). */
  wait(test, ms = 15000, from = 0) {
    const found = this.frames.slice(from).find(test);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.listeners.delete(fn); reject(Error(`${this.name}: no llegó el mensaje esperado`)); }, ms);
      const fn = text => { if (test(text)) { clearTimeout(timer); this.listeners.delete(fn); resolve(text); } };
      this.listeners.add(fn);
    });
  }

  close() { this.ws?.close(); }
}

/** Última petición pendiente del jugador en `room` según los mensajes recibidos. */
function lastRequest(client, room) {
  for (let i = client.frames.length - 1; i >= 0; i--) {
    const f = client.frames[i];
    if (!f.startsWith('>' + room + '\n')) continue;
    const line = f.split('\n').find(l => l.startsWith('|request|') && l.length > 9);
    if (line) return JSON.parse(line.slice(9));
  }
  return null;
}

module.exports = {startServer, Client, lastRequest};
