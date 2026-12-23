"""DDL común SQLite/PostgreSQL (se usa SQL portable: sin tipos ni funciones específicas)."""

DDL = [
    """CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY {autoinc},
        format TEXT NOT NULL, cutoff INTEGER NOT NULL, month TEXT NOT NULL,
        battles INTEGER NOT NULL, ingested_at TEXT NOT NULL,
        UNIQUE (format, cutoff, month))""",
    """CREATE TABLE IF NOT EXISTS pokemon_usage (
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        species TEXT NOT NULL, usage REAL NOT NULL, raw_count INTEGER NOT NULL,
        PRIMARY KEY (snapshot_id, species))""",
    # Tabla genérica: kind ∈ ability|item|move|tera|spread|teammate
    """CREATE TABLE IF NOT EXISTS distributions (
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        species TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, weight REAL NOT NULL,
        PRIMARY KEY (snapshot_id, species, kind, name))""",
    "CREATE INDEX IF NOT EXISTS ix_dist_lookup ON distributions (snapshot_id, species, kind, weight)",
    """CREATE TABLE IF NOT EXISTS team_pool (
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        idx INTEGER NOT NULL, archetype TEXT NOT NULL, packed TEXT NOT NULL,
        PRIMARY KEY (snapshot_id, idx))""",
]
