'use strict';
// Rival neuronal para la práctica (11c). Lanza `python -m vgc_ai.serve.rival` y le pasa la vista del rival.
// El intérprete se elige así: VGC_NEURAL_CMD (JSON con el comando), si no un Python local con onnxruntime y,
// en Windows, el de WSL con el entorno del proyecto. El modelo se verifica en Python antes de cargarlo.
const {spawn, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const ROOT = path.resolve(__dirname, '..');
const START_MS = Number(process.env.VGC_NEURAL_START_MS) || 90000;   // WSL en frío tarda varios segundos
const DECIDE_MS = Number(process.env.VGC_NEURAL_DECIDE_MS) || 8000;

function wslPath(p) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}` : p;
}

/** Comandos candidatos, en orden. Cada uno es [ejecutable, ...argumentos] que arranca el módulo con `args`. */
function candidates(args) {
  if (process.env.VGC_NEURAL_CMD) {
    const cmd = JSON.parse(process.env.VGC_NEURAL_CMD);
    return [{name: 'VGC_NEURAL_CMD', cmd: [...cmd, ...args], cwd: ROOT}];
  }
  const list = [];
  // Entorno aislado de Windows con onnxruntime (sim/vendor/venv-win, ver modelo-b.md · 9): sin WSL, ~10 veces menos memoria.
  const venv = path.join(__dirname, 'vendor', 'venv-win', 'Scripts', 'python.exe');
  if (process.platform === 'win32' && fs.existsSync(venv)) {
    list.push({name: 'venv-win', cmd: [venv, '-m', 'vgc_ai.serve.rival', ...args], cwd: ROOT, probe: [venv, '-c', 'import numpy, onnxruntime']});
  }
  for (const py of process.platform === 'win32' ? ['python'] : ['python3', 'python']) {
    list.push({name: py, cmd: [py, '-m', 'vgc_ai.serve.rival', ...args], cwd: ROOT, probe: [py, '-c', 'import numpy, onnxruntime']});
  }
  if (process.platform === 'win32') {
    const distro = process.env.VGC_WSL_DISTRO || 'Ubuntu';
    const script = 'cd "$1" && shift && export PYTHONPATH="$(ls -d "$PWD"/.venv/lib/python3*/site-packages 2>/dev/null | head -1):$PWD" '
      + 'PYTHONDONTWRITEBYTECODE=1 && exec python3 -m vgc_ai.serve.rival "$@"';
    list.push({name: 'wsl:' + distro, cmd: ['wsl.exe', '-d', distro, '--exec', 'bash', '-c', script, 'rival', wslPath(ROOT), ...args], cwd: ROOT});
  }
  return list;
}

let chosen;
/** Primer candidato que puede importar las dependencias (sin cargar el modelo). Se recuerda en el proceso. */
function pick(args = []) {
  if (chosen) return {...chosen, cmd: [...chosen.base, ...args]};
  for (const c of candidates([])) {
    if (c.probe) {
      const r = spawnSync(c.probe[0], c.probe.slice(1), {cwd: c.cwd, timeout: 20000, windowsHide: true, stdio: 'ignore'});
      if (r.status !== 0) continue;
    }
    chosen = {name: c.name, base: c.cmd, cwd: c.cwd};
    return {...chosen, cmd: [...c.cmd, ...args]};
  }
  return null;
}

/** Comprobación de compatibilidad (proceso corto). Devuelve el informe de `compat.verify` y el intérprete usado. */
function check(format, timeout = START_MS) {
  const c = pick(['--check', '--format', format]);
  if (!c) return {ok: false, runtime: null, checks: [{name: 'intérprete', ok: false, detail: 'no hay Python con numpy y onnxruntime; define VGC_NEURAL_CMD'}]};
  const t0 = Date.now();
  const r = spawnSync(c.cmd[0], c.cmd.slice(1), {cwd: c.cwd, timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1 << 20});
  const line = (r.stdout || '').trim().split('\n').pop();
  try {
    return {...JSON.parse(line), runtime: c.name, wall_ms: Date.now() - t0};
  } catch {
    const why = r.error ? r.error.message : ((r.stderr || '').trim().split('\n').pop() || 'sin respuesta');
    return {ok: false, runtime: c.name, checks: [{name: 'arranque', ok: false, detail: why}], wall_ms: Date.now() - t0};
  }
}

class NeuralRival {
  constructor() {
    this.proc = null;
    this.pending = null;
    this.seq = 0;
    this.latencies = [];
    this.info = null;
  }

  _send(msg, ms) {
    if (!this.proc) return Promise.reject(Error('El rival neuronal no está en marcha.'));
    if (this.pending) return Promise.reject(Error('El rival neuronal ya está decidiendo.'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending = null; reject(Error('El modelo neuronal no respondió a tiempo.')); }, ms);
      this.pending = {id, resolve: v => { clearTimeout(timer); this.pending = null; resolve(v); },
        reject: e => { clearTimeout(timer); this.pending = null; reject(e); }};
      this.proc.stdin.write(JSON.stringify({...msg, id}) + '\n');
    });
  }

  /** Arranca el proceso y carga el modelo verificado. Rechaza si no es compatible. */
  async start(format, side = 'p2', opts = {}) {
    const c = pick(['--format', format]);
    if (!c) throw Error('No hay un Python con numpy y onnxruntime para el rival neuronal (VGC_NEURAL_CMD).');
    const t0 = Date.now();
    this.proc = spawn(c.cmd[0], c.cmd.slice(1), {cwd: c.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']});
    this.proc.on('error', err => this.pending?.reject(err));
    this.proc.on('exit', code => { this.proc = null; this.pending?.reject(Error('El rival neuronal se cerró (' + code + ').')); });
    readline.createInterface({input: this.proc.stdout}).on('line', line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      // Una respuesta tardía a una petición que ya agotó su tiempo se descarta.
      if (this.pending && (msg.id === undefined || msg.id === this.pending.id)) this.pending.resolve(msg);
    });
    const ready = await this._send({type: 'start', side, format, ...opts}, START_MS);
    if (ready.type !== 'ready') {
      this.close();
      throw Error(ready.type === 'incompatible' ? ready.error : 'El rival neuronal no arrancó: ' + (ready.error || ready.type));
    }
    this.info = {runtime: c.name, model: ready.model, load_ms: ready.load_ms, start_ms: Date.now() - t0, rss_mb: ready.rss_mb,
      checks: ready.checks.length};
    return this.info;
  }

  /** Comando de Showdown para la petición pendiente, a partir de las líneas nuevas de la vista del rival. */
  async decide(lines) {
    const t0 = Date.now();
    const out = await this._send({type: 'decide', lines}, DECIDE_MS);
    if (out.type !== 'choice') throw Error(out.error || 'respuesta inesperada del rival neuronal');
    this.latencies.push({model: out.latency_ms, wall: Date.now() - t0});
    this.info.rss_mb = out.rss_mb;
    return out;
  }

  /** Copiloto (13): las líneas nuevas que ve el jugador -> suggestion | rejected | unreliable | idle | end. */
  async feed(lines) {
    const t0 = Date.now();
    const out = await this._send({type: 'feed', lines}, DECIDE_MS);
    if (out.type === 'error') throw Error(out.error);
    if (out.type === 'suggestion') this.latencies.push({model: out.latency_ms, wall: Date.now() - t0});
    if (this.info && out.rss_mb) this.info.rss_mb = out.rss_mb;
    return out;
  }

  /** Sesión nueva con el modelo ya cargado (reconexión, siguiente partida de un BO3, otro lado). */
  async reset(side) {
    const out = await this._send({type: 'reset', side}, DECIDE_MS);
    if (out.type !== 'ready') throw Error(out.error || 'no se pudo reiniciar el copiloto');
  }

  stats() {
    const pct = (arr, q) => {
      if (!arr.length) return null;
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(q * s.length))];
    };
    const model = this.latencies.map(x => x.model), wall = this.latencies.map(x => x.wall);
    return {decisions: this.latencies.length, model_p50_ms: pct(model, .5), model_p95_ms: pct(model, .95),
      wall_p50_ms: pct(wall, .5), wall_p95_ms: pct(wall, .95), rss_mb: this.info?.rss_mb ?? null};
  }

  close() {
    if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch { /* ya cerrado */ } }
    this.proc = null;
  }
}

if (require.main === module) {
  // Herramienta corta para el servidor: stdin {op:'check', format} -> informe.
  let input = '';
  process.stdin.on('data', d => { input += d; });
  process.stdin.on('end', () => {
    try {
      const {format} = JSON.parse(input || '{}');
      process.stdout.write(JSON.stringify(check(format || 'gen9vgc2024regg', 25000)));   // dentro del límite de simTool
    } catch (err) {
      process.stdout.write(JSON.stringify({failure: err.message}));
    }
  });
}

module.exports = {NeuralRival, check, candidates, wslPath};
