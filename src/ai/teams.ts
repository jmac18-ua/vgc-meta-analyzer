// Equipos propios (09b): validación mediante sim/teams.cjs en un proceso corto y versiones
// guardadas en un JSON propio, separado del historial público y de las estadísticas (SQLite).
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { freemem } from 'node:os';
import { formatList, type FormatInfo } from './formats';

export type Issue = { member: number | null, field: string, message: string, index?: number, stat?: string };
export type Parsed = {
  format: string, team: Record<string, unknown>[], text: string, packed: string,
  issues: Issue[], valid: boolean, practice: boolean
};
export type Version = { version: number, saved: string, format: string, packed: string, valid: boolean, issues: Issue[] };
export type OwnTeam = { id: string, name: string, format: string, created: string, updated: string, versions: Version[] };
type Store = { version: 1, teams: OwnTeam[] };

/** Error causado por los datos enviados: se responde con 400. */
export class TeamInputError extends Error {}

const MAX_TEAMS = 200;
const MAX_VERSIONS = 50;
let queue: Promise<unknown> = Promise.resolve();

/** Ejecuta un script de sim/ en un proceso corto (JSON por stdin/stdout). Uno a la vez para limitar la memoria. */
export function simTool<T>(script: string, input: Record<string, unknown>): Promise<T> {
  const run = () => new Promise<T>((ok, fail) => {
    if (freemem() < 256 * 1048576) return fail(Error('Se necesitan 256 MiB libres para usar el simulador local.'));
    const child = execFile(process.execPath, ['--max-old-space-size=160', script],
      { timeout: 30000, maxBuffer: 1 << 20, windowsHide: true }, (err, stdout) => {
        let out: T & { failure?: string };
        try { out = JSON.parse(stdout); } catch { return fail(Error('El simulador local no responde.')); }
        if (out.failure) return fail(new TeamInputError(out.failure));
        if (err) return fail(Error('El simulador local no responde.'));
        ok(out);
      });
    child.stdin?.end(JSON.stringify(input));
  });
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Importa, normaliza y valida un equipo con sim/teams.cjs. */
export function teamTool(input: Record<string, unknown>): Promise<Parsed> {
  return simTool<Parsed>('sim/teams.cjs', input);
}

/** Construcción en conversación (sim/builder.cjs): estado, peticiones y dos alternativas legales. */
export function buildTool(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  return simTool('sim/builder.cjs', input);
}

/** Calcula el daño con las 16 tiradas del simulador (sim/calc.cjs). */
export function calcTool(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  return simTool('sim/calc.cjs', input);
}

/** Reglamentos para el editor: `practice` indica si hay práctica local; `pending`, por qué no se puede validar. */
export function formats(): FormatInfo[] {
  return formatList();
}

export class TeamStore {
  readonly file: string;
  constructor(file = process.env.VGC_OWN_TEAMS || 'data/own-teams.json') {
    if (/\.(db|sqlite)(-wal|-shm|-journal)?$/i.test(file)) throw Error('Los equipos propios no pueden guardarse en el historial.');
    this.file = resolve(file);
  }
  private read(): Store {
    if (!existsSync(this.file)) return { version: 1, teams: [] };
    const data = JSON.parse(readFileSync(this.file, 'utf8'));
    if (data?.version !== 1 || !Array.isArray(data.teams)) throw Error('Archivo de equipos propios no reconocido: ' + this.file);
    return data;
  }
  private write(store: Store) {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify(store, null, 1));
    renameSync(tmp, this.file);
  }
  list() {
    return this.read().teams.map(({ versions, ...team }) => {
      const last = versions[versions.length - 1];
      return { ...team, versions: versions.length, latest: last && { version: last.version, saved: last.saved, valid: last.valid,
        species: last.packed.split(']').map(p => { const [name, form] = p.split('|'); return form || name; }) } };
    }).sort((a, b) => b.updated.localeCompare(a.updated));
  }
  get(id: string) {
    return this.read().teams.find(t => t.id === id);
  }
  version(id: string, version?: number) {
    const versions = this.get(id)?.versions ?? [];
    return version === undefined ? versions[versions.length - 1] : versions.find(v => v.version === version);
  }
  /** Crea un equipo nuevo a partir de una versión (la última si no se indica). */
  duplicate(id: string, version?: number) {
    const store = this.read();
    const source = store.teams.find(t => t.id === id);
    if (!source) throw new TeamInputError('El equipo guardado no existe.');
    const from = version === undefined ? source.versions[source.versions.length - 1] : source.versions.find(v => v.version === version);
    if (!from) throw new TeamInputError('La versión indicada no existe.');
    if (store.teams.length >= MAX_TEAMS) throw new TeamInputError(`Límite de ${MAX_TEAMS} equipos propios alcanzado.`);
    const now = new Date().toISOString();
    const entry: Version = { ...from, version: 1, saved: now };
    const team: OwnTeam = { id: randomUUID(), name: ('Copia de ' + source.name).slice(0, 60), format: from.format, created: now, updated: now, versions: [entry] };
    store.teams.push(team);
    this.write(store);
    return { id: team.id, name: team.name, version: entry };
  }
  /** Guarda una versión nueva. Sin id crea un equipo. Las versiones inválidas se guardan como borrador. */
  save(parsed: Parsed, name: unknown, id?: unknown) {
    const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : 'Equipo sin nombre';
    const store = this.read();
    const now = new Date().toISOString();
    let team = id === undefined || id === null || id === '' ? undefined : store.teams.find(t => t.id === id);
    if (id && !team) throw new TeamInputError('El equipo guardado no existe.');
    if (!team) {
      if (store.teams.length >= MAX_TEAMS) throw new TeamInputError(`Límite de ${MAX_TEAMS} equipos propios alcanzado.`);
      team = { id: randomUUID(), name: label, format: parsed.format, created: now, updated: now, versions: [] };
      store.teams.push(team);
    }
    const last = team.versions[team.versions.length - 1];
    const entry: Version = {
      version: (last?.version ?? 0) + 1, saved: now, format: parsed.format,
      packed: parsed.packed, valid: parsed.valid, issues: parsed.issues
    };
    Object.assign(team, { name: label, format: parsed.format, updated: now });
    team.versions.push(entry);
    if (team.versions.length > MAX_VERSIONS) team.versions.splice(0, team.versions.length - MAX_VERSIONS);
    this.write(store);
    return { id: team.id, name: team.name, version: entry };
  }
}
