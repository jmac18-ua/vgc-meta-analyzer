// Enseñar a la IA (34). Archivo permanente de prácticas y correcciones del jugador, separado del historial público y de
// las 30 revisiones recientes. Los datos se convierten con scripts/teach-export.cjs y vgc_ai/data/teach.py.
import { mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rule } from './formats';
import { simTool } from './teams';
import type { Review } from './reviews';

export const REASONS = ['objetivo', 'proteccion', 'cambio', 'velocidad', 'mecanica', 'seleccion', 'otro'] as const;
export type Lesson = { step: number, turn: number, cmd: string, labels: string[], verdict: 'fix' | 'good', reason: string, note: string, saved: string };
type Row = Record<string, unknown>;

/** Reglamentos con red propia: solo sus correcciones se pueden usar para entrenar. */
export const trainable = (format: string) => {
  const r = rule(format) as { ai?: boolean, train?: boolean } | undefined;
  return Boolean(r?.ai || r?.train);
};
/** Las revanchas repiten equipos: comparten grupo para no repartirse entre entrenamiento y validación. */
export const groupOf = (teams: string[]) => createHash('sha256').update([...teams].sort().join('\n')).digest('hex').slice(0, 24);

// Mínimos y reparto compartidos con el entrenamiento (vgc_ai/data/teach.py).
const LIMITS = JSON.parse(readFileSync('vgc_ai/resources/teach.json', 'utf8')) as
  { reserveEvery: number, minFixes: number, minReserved: number, minGroups: number };
/** Las correcciones de estas parejas de equipos no se entrenan: sirven para medir. Igual que `split_of` en Python. */
export const reserved = (group: string) =>
  parseInt(createHash('sha256').update('vgc-teach:' + group).digest('hex').slice(0, 8), 16) % LIMITS.reserveEvery === 0;

export class TeachStore {
  readonly file: string;
  private readonly legacy: () => Review[];
  /** `legacy` aporta las revisiones ya guardadas la primera vez que se crea el archivo. */
  constructor(legacy: () => Review[] = () => [], file = process.env.VGC_TEACHING || 'data/teaching.sqlite') {
    this.file = resolve(file);
    this.legacy = legacy;
  }
  /** Abre y cierra en cada operación: ni bloquea el archivo para copiarlo ni deja conexiones pendientes. */
  private use<T>(task: (db: DatabaseSync) => T): T {
    mkdirSync(dirname(this.file), { recursive: true });
    const db = new DatabaseSync(this.file);
    try {
      db.exec(`PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, saved TEXT NOT NULL, format TEXT NOT NULL, grp TEXT NOT NULL,
          reason TEXT NOT NULL, teams TEXT NOT NULL, record TEXT NOT NULL, summary TEXT NOT NULL,
          marks TEXT NOT NULL DEFAULT '[]', use_player INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS lessons (game TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE, step INTEGER NOT NULL,
          turn INTEGER NOT NULL, cmd TEXT NOT NULL, labels TEXT NOT NULL, verdict TEXT NOT NULL CHECK(verdict IN ('fix','good')),
          reason TEXT NOT NULL, note TEXT NOT NULL, saved TEXT NOT NULL, PRIMARY KEY(game,step));`);
      if (!Number((db.prepare('PRAGMA user_version').get() as Row).user_version)) {
        for (const r of this.legacy()) this.add(db, r, []);
        db.exec('PRAGMA user_version=1');
      }
      return task(db);
    } finally { db.close(); }
  }
  private add(db: DatabaseSync, r: Review, marks: number[]) {
    db.prepare(`INSERT OR IGNORE INTO games(id,saved,format,grp,reason,teams,record,summary,marks) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(r.id, r.saved, r.format, groupOf(r.teams), r.reason, JSON.stringify(r.teams), JSON.stringify(r.record),
        JSON.stringify(r.summary), JSON.stringify(marks));
  }
  save(review: Review, marks: Iterable<number>) { this.use(db => this.add(db, review, [...marks].sort((a, b) => a - b))); }

  /** Lista pública: sin equipos, semilla ni comandos. */
  list() {
    const rows = this.use(db => db.prepare(`SELECT id,saved,format,reason,summary,marks,use_player,
      (SELECT count(*) FROM lessons WHERE game=id AND verdict='fix') fixes,
      (SELECT count(*) FROM lessons WHERE game=id AND verdict='good') goods FROM games ORDER BY saved DESC`).all()) as Row[];
    return rows.map(r => ({ id: String(r.id), saved: String(r.saved), format: String(r.format), label: rule(String(r.format))?.label ?? String(r.format),
      trainable: trainable(String(r.format)), reason: String(r.reason), summary: JSON.parse(String(r.summary)) as Review['summary'],
      marks: JSON.parse(String(r.marks)) as number[], usePlayer: Boolean(r.use_player), fixes: Number(r.fixes), goods: Number(r.goods) }));
  }
  game(id: string) {
    const r = this.use(db => db.prepare('SELECT teams,record FROM games WHERE id=?').get(id)) as Row | undefined;
    return r ? { teams: JSON.parse(String(r.teams)) as string[], record: JSON.parse(String(r.record)) as Review['record'] } : undefined;
  }
  lessons(id: string): Omit<Lesson, 'cmd'>[] {
    const rows = this.use(db => db.prepare('SELECT step,turn,labels,verdict,reason,note,saved FROM lessons WHERE game=? ORDER BY step').all(id)) as Row[];
    return rows.map(r => ({ step: Number(r.step), turn: Number(r.turn), labels: JSON.parse(String(r.labels)) as string[],
      verdict: r.verdict as Lesson['verdict'], reason: String(r.reason), note: String(r.note), saved: String(r.saved) }));
  }
  /** Avance hacia un entrenamiento con garantías, por reglamento con red, y fallos que más se repiten. */
  summary() {
    const rows = this.use(db => db.prepare(`SELECT g.format,g.grp,l.reason,l.note,l.saved FROM lessons l JOIN games g ON g.id=l.game
      WHERE l.verdict='fix' ORDER BY l.saved DESC`).all()) as Row[];
    const formats = [...new Set(rows.map(r => String(r.format)))].filter(trainable).map(format => {
      const own = rows.filter(r => r.format === format), held = own.filter(r => reserved(String(r.grp))).length;
      const goals = [['train', own.length - held, LIMITS.minFixes], ['reserved', held, LIMITS.minReserved],
        ['groups', new Set(own.map(r => r.grp)).size, LIMITS.minGroups]] as const;
      return { format, label: rule(format)?.label ?? format, ready: goals.every(([, have, need]) => have >= need),
        goals: Object.fromEntries(goals.map(([id, have, need]) => [id, { have, need }])) };
    });
    const reasons = REASONS.map(reason => {
      const own = rows.filter(r => r.reason === reason);
      return { reason, count: own.length, notes: own.map(r => String(r.note)).filter(Boolean).slice(0, 3) };
    }).filter(r => r.count).sort((a, b) => b.count - a.count);
    return { fixes: rows.length, formats, reasons };
  }
  /** Una lección por decisión: guardar otra vez sustituye la anterior. */
  teach(id: string, l: Omit<Lesson, 'saved'>) {
    this.use(db => db.prepare(`INSERT INTO lessons(game,step,turn,cmd,labels,verdict,reason,note,saved) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(game,step) DO UPDATE SET turn=excluded.turn,cmd=excluded.cmd,labels=excluded.labels,verdict=excluded.verdict,
        reason=excluded.reason,note=excluded.note,saved=excluded.saved`)
      .run(id, l.step, l.turn, l.cmd, JSON.stringify(l.labels), l.verdict, l.reason, l.note, new Date().toISOString()));
  }
  forget(id: string, step: number) {
    return this.use(db => db.prepare('DELETE FROM lessons WHERE game=? AND step=?').run(id, step)).changes > 0;
  }
  usePlayer(id: string, on: boolean) {
    return this.use(db => db.prepare('UPDATE games SET use_player=? WHERE id=?').run(Number(on), id)).changes > 0;
  }
  remove(id: string) {
    return this.use(db => db.prepare('DELETE FROM games WHERE id=?').run(id)).changes > 0;
  }
}

export function teachTool(game: { teams: string[], record: unknown }, input: Record<string, unknown>) {
  return simTool<Record<string, unknown>>('sim/teach.cjs', { ...input, teams: game.teams, record: game.record });
}
