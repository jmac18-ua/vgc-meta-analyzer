"""Repositorio de datos: SQLite por defecto, PostgreSQL si DATABASE_URL=postgresql://..."""
from __future__ import annotations
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Iterable

from .. import config
from .schema import DDL


class Store:
    def __init__(self, url: str | None = None, *, read_only: bool = False):
        self.url = url or config.DATABASE_URL
        self.pg = self.url.startswith(("postgres://", "postgresql://"))
        self._lock = threading.RLock()
        if self.pg:  # pragma: no cover - requiere servidor PostgreSQL
            import psycopg
            self.conn = psycopg.connect(self.url, autocommit=False)
            if read_only:
                self.conn.read_only = True
                return
        else:
            path = self.url.replace("sqlite:///", "", 1)
            if read_only:
                uri = Path(path).resolve(strict=True).as_uri() + "?mode=ro"
                self.conn = sqlite3.connect(uri, uri=True, check_same_thread=False)
                return
            if path != ":memory:":
                Path(path).parent.mkdir(parents=True, exist_ok=True)
            self.conn = sqlite3.connect(path, check_same_thread=False)
            self.conn.execute("PRAGMA foreign_keys=ON")
            self.conn.execute("PRAGMA journal_mode=WAL")
        self.migrate()

    def _q(self, sql: str) -> str:
        return sql.replace("?", "%s") if self.pg else sql

    def migrate(self) -> None:
        autoinc = "" if self.pg else "AUTOINCREMENT"
        with self._lock:
            for stmt in DDL:
                s = stmt.format(autoinc=autoinc) if "{autoinc}" in stmt else stmt
                if self.pg:
                    s = s.replace("INTEGER PRIMARY KEY ", "SERIAL PRIMARY KEY ", 1) if "SERIAL" not in s and "id INTEGER PRIMARY KEY" in s else s
                self.conn.cursor().execute(s)
            self.conn.commit()

    def execute(self, sql: str, params: Iterable[Any] = ()) -> list[tuple]:
        with self._lock:
            cur = self.conn.cursor()
            cur.execute(self._q(sql), tuple(params))
            rows = cur.fetchall() if cur.description else []
            return rows

    def commit(self) -> None:
        with self._lock:
            self.conn.commit()

    # ---- escritura -------------------------------------------------------
    def ingest_chaos(self, chaos: dict, fmt: str, cutoff: int, month: str) -> int:
        """Inserta (idempotente) un volcado Chaos. Devuelve snapshot_id."""
        info, data = chaos["info"], chaos["data"]
        if info.get("metagame") != fmt or info.get("cutoff") != cutoff:
            raise ValueError("El formato o corte de Smogon no coincide con la petición")
        with self._lock:
            old = self.execute("SELECT id FROM snapshots WHERE format=? AND cutoff=? AND month=?", (fmt, cutoff, month))
            if old:
                self.execute("DELETE FROM snapshots WHERE id=?", (old[0][0],))
            self.execute(
                "INSERT INTO snapshots (format, cutoff, month, battles, ingested_at) VALUES (?,?,?,?,?)",
                (fmt, cutoff, month, int(info.get("number of battles", 0)), time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())),
            )
            sid = self.execute("SELECT id FROM snapshots WHERE format=? AND cutoff=? AND month=?", (fmt, cutoff, month))[0][0]
            cur = self.conn.cursor()
            ins_u = self._q("INSERT INTO pokemon_usage VALUES (?,?,?,?)")
            ins_d = self._q("INSERT INTO distributions VALUES (?,?,?,?,?)")
            kinds = {"Abilities": "ability", "Items": "item", "Moves": "move", "Tera Types": "tera", "Spreads": "spread", "Teammates": "teammate"}
            for species, mon in data.items():
                cur.execute(ins_u, (sid, species, float(mon.get("usage", 0)), int(mon.get("Raw count", 0))))
                rows = []
                for key, kind in kinds.items():
                    dist = mon.get(key) or {}
                    total = sum(v for v in dist.values() if v > 0) or 1.0
                    for name, w in dist.items():
                        if w > 1e-6:
                            rows.append((sid, species, kind, name, w / total if kind != "teammate" else float(w)))
                cur.executemany(ins_d, rows)
            self.conn.commit()
            return sid

    # ---- lectura ---------------------------------------------------------
    def latest_snapshot(self, fmt=None, cutoff=config.DEFAULT_CUTOFF, month=config.DEFAULT_MONTH):
        q = "SELECT id FROM snapshots WHERE format=? AND cutoff=?"
        args = [fmt or config.DEFAULT_FORMAT, cutoff]
        if month:
            q += " AND month=?"
            args.append(month)
        rows = self.execute(q + " ORDER BY month DESC LIMIT 1", args)
        return rows[0][0] if rows else None

    def snapshot(self, sid):
        rows = self.execute("SELECT format, cutoff, month FROM snapshots WHERE id=?", (sid,))
        if not rows:
            raise ValueError("No hay datos del reglamento solicitado")
        return dict(zip(("format", "cutoff", "month"), rows[0]))

    def usage(self, sid: int, limit: int = 50) -> list[dict]:
        rows = self.execute("SELECT species, usage, raw_count FROM pokemon_usage WHERE snapshot_id=? ORDER BY usage DESC LIMIT ?", (sid, limit))
        return [{"species": s, "usage": u, "raw_count": c} for s, u, c in rows]

    def distribution(self, sid: int, species: str, kind: str, limit: int = 12) -> list[tuple[str, float]]:
        rows = self.execute(
            "SELECT name, weight FROM distributions WHERE snapshot_id=? AND species=? AND kind=? ORDER BY weight DESC LIMIT ?",
            (sid, species, kind, limit))
        return [(n, float(w)) for n, w in rows]

    def species_list(self, sid: int) -> list[str]:
        return [r[0] for r in self.execute("SELECT species FROM pokemon_usage WHERE snapshot_id=? ORDER BY usage DESC", (sid,))]

    def save_pool(self, sid: int, teams: list[tuple[str, str]]) -> None:
        from .validation import validate
        validate([packed for _, packed in teams], self.snapshot(sid)["format"])
        with self._lock:
            self.execute("DELETE FROM team_pool WHERE snapshot_id=?", (sid,))
            cur = self.conn.cursor()
            cur.executemany(self._q("INSERT INTO team_pool VALUES (?,?,?,?)"), [(sid, i, a, p) for i, (a, p) in enumerate(teams)])
            self.conn.commit()

    def load_pool(self, sid: int) -> list[tuple[str, str]]:
        return [(a, p) for a, p in self.execute("SELECT archetype, packed FROM team_pool WHERE snapshot_id=? ORDER BY idx", (sid,))]
