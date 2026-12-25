// Registro de reglamentos para construir y practicar (02b). La fuente es vgc_ai/resources/formats.json,
// compartida con Python. Añadir un reglamento: registrarlo allí con build/practice, mecánicas y pool,
// generar su Pokédex (node sim/build_dex.js <formato>) y su pool (python -m vgc_ai.data.etl --format …).
import { existsSync, readFileSync } from 'node:fs';

export type Mechanics = { tera: boolean, mega: boolean, statPoints: boolean, teamSize: number };
type Rule = { label?: string, ai?: boolean, build?: boolean, practice?: boolean, pending?: string, provisional?: string, pool?: string, mechanics?: Partial<Mechanics> };
export type FormatInfo = {
  id: string, label: string, build: boolean, practice: boolean, ai: boolean,
  mechanics: Mechanics, teams: number, pending?: string, provisional?: string
};

const FILE = 'vgc_ai/resources/formats.json';

function rules(): { default: string, formats: Record<string, Rule> } {
  return JSON.parse(readFileSync(FILE, 'utf8'));
}

export const DEFAULT_FORMAT = 'gen9vgc2024regg';

export function rule(id: string): Rule | undefined {
  const all = rules().formats;
  return Object.hasOwn(all, id) ? all[id] : undefined;
}

export function mechanics(id: string): Mechanics {
  return { tera: true, mega: false, statPoints: false, teamSize: 6, ...(rule(id)?.mechanics ?? {}) };
}

/** VGC_POOL solo sustituye la colección del reglamento por defecto (compatibilidad con Reg. G). */
export function poolPath(id: string): string {
  if (id === DEFAULT_FORMAT && process.env.VGC_POOL) return process.env.VGC_POOL;
  return rule(id)?.pool ?? `data/pools/${id}.json`;
}

/** Colección local generada para el reglamento. Error si falta o pertenece a otro formato. */
export function pool(id = DEFAULT_FORMAT): [string, string][] {
  const label = rule(id)?.label ?? id;
  const file = poolPath(id);
  if (!rule(id)?.build || !existsSync(file)) throw Error(`No hay equipos disponibles de ${label}.`);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.format !== id || !Array.isArray(data.teams) || data.teams.length < 2)
    throw Error(`Se necesita una colección de equipos de ${label}.`);
  return data.teams as [string, string][];
}

export function formatList(): FormatInfo[] {
  return Object.entries(rules().formats).map(([id, r]) => {
    let teams = 0;
    try { teams = r.build ? pool(id).length : 0; } catch { teams = 0; }
    return {
      id, label: r.label ?? id, build: Boolean(r.build), practice: Boolean(r.practice) && teams >= 2, ai: Boolean(r.ai),
      mechanics: mechanics(id), teams, ...(r.pending ? { pending: r.pending } : {}), ...(r.provisional ? { provisional: r.provisional } : {})
    };
  });
}
