// Revisión posterior (12): las prácticas terminadas, abandonadas o interrumpidas se guardan en un JSON propio,
// separado del historial público. Cada entrada conserva la semilla y los comandos para reproducirla con
// sim/review.cjs. Los equipos y comandos del rival nunca salen del servidor.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { simTool } from './teams';

export type PracticeRecord = { seed: unknown, format: string, events: [string, string][], rival?: { agent: string, model?: unknown } };
export type Review = {
  id: string, saved: string, format: string, reason: string, teams: string[], record: PracticeRecord,
  summary: { turns: number, winner: string, ended: boolean, mine: string[], foes: string[], rival?: string },
};
type Store = { version: 1, reviews: Review[] };

const MAX_REVIEWS = 30;

export class ReviewStore {
  readonly file: string;
  constructor(file = process.env.VGC_REVIEWS || 'data/practice-reviews.json') {
    if (/\.(db|sqlite)(-wal|-shm|-journal)?$/i.test(file)) throw Error('Las prácticas no pueden guardarse en el historial.');
    this.file = resolve(file);
  }
  private read(): Store {
    if (!existsSync(this.file)) return { version: 1, reviews: [] };
    const data = JSON.parse(readFileSync(this.file, 'utf8'));
    if (data?.version !== 1 || !Array.isArray(data.reviews)) throw Error('Archivo de prácticas no reconocido: ' + this.file);
    return data;
  }
  private write(store: Store) {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify(store));
    renameSync(tmp, this.file);
  }
  /** Lista pública: sin equipos ni comandos. */
  list() {
    return this.read().reviews.map(({ teams: _t, record: _r, ...rest }) => rest).sort((a, b) => b.saved.localeCompare(a.saved));
  }
  all() { return this.read().reviews; }
  get(id: string) {
    return this.read().reviews.find(r => r.id === id);
  }
  /** Guarda una práctica con al menos un turno jugado. Conserva las 30 más recientes. */
  save(entry: Omit<Review, 'id' | 'saved'>) {
    if (entry.record.events.filter(([side]) => side === 'p1').length < 2) return undefined;
    const store = this.read();
    const review: Review = { id: randomUUID(), saved: new Date().toISOString(), ...entry };
    store.reviews = [...store.reviews, review].sort((a, b) => a.saved.localeCompare(b.saved)).slice(-MAX_REVIEWS);
    this.write(store);
    return review.id;
  }
  remove(id: string) {
    const store = this.read();
    const before = store.reviews.length;
    store.reviews = store.reviews.filter(r => r.id !== id);
    if (store.reviews.length !== before) this.write(store);
    return store.reviews.length !== before;
  }
}

/** Ejecuta sim/review.cjs (línea temporal, análisis o rama) sobre una práctica guardada. */
export function reviewTool(review: Review, input: Record<string, unknown>) {
  return simTool<Record<string, unknown>>('sim/review.cjs', { ...input, teams: review.teams, record: review.record });
}
