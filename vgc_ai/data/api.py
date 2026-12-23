"""API REST del metajuego (FastAPI)."""
from __future__ import annotations
import random

from fastapi import FastAPI, HTTPException, Query

from .cache import make_cache
from .sets import SetSampler
from .store import Store
from .teams import generate_teams
from .. import config


def create_app(store: Store | None = None, cache=None) -> FastAPI:
    store = store or Store()
    cache = cache or make_cache()
    app = FastAPI(title="VGC Meta API")

    def sid_or_404(fmt: str | None = None) -> int:
        sid = store.latest_snapshot(fmt)
        if sid is None:
            raise HTTPException(404, "sin datos: ejecuta `python -m vgc_ai.data.etl`")
        return sid

    def cached(key, fn):
        v = cache.get(key)
        if v is None:
            v = fn()
            cache.set(key, v)
        return v

    @app.get("/health")
    def health():
        sid = store.latest_snapshot()
        return {"ok": sid is not None, "snapshot": sid, "source": "smogon", "format": config.DEFAULT_FORMAT,
                "selection": store.snapshot(sid) if sid else None}

    @app.get("/meta/usage")
    def usage(limit: int = Query(30, ge=1, le=200), format: str | None = None):
        sid = sid_or_404(format)
        return cached(f"usage:{sid}:{limit}", lambda: store.usage(sid, limit))

    @app.get("/pokemon/{species}")
    def pokemon(species: str, format: str | None = None):
        sid = sid_or_404(format)

        def build():
            if not store.distribution(sid, species, "move", 1):
                return None
            return {k: store.distribution(sid, species, k, 10) for k in ("ability", "item", "move", "tera", "spread", "teammate")}
        v = cached(f"mon:{sid}:{species}", build)
        if v is None:
            raise HTTPException(404, f"{species} no está en el snapshot")
        return {"species": species, **v}

    @app.get("/pokemon/{species}/infer")
    def infer(species: str, moves: list[str] = Query(default=[]), item: str | None = None, k: int = 3, format: str | None = None):
        """Sets más probables del rival dado lo revelado hasta ahora (movimientos / objeto)."""
        sid = sid_or_404(format)
        key = f"infer:{sid}:{species}:{','.join(sorted(moves))}:{item}:{k}"

        def build():
            sets = SetSampler(store, sid).top_sets(species, moves, item, k)
            return [s.__dict__ | {"moves": s.moves, "evs": list(s.evs)} for s in sets]
        return cached(key, build)

    @app.get("/teams/generate")
    def teams(n: int = Query(1, ge=1, le=50), seed: int | None = None, format: str | None = None):
        sid = sid_or_404(format)
        rng = random.Random(seed)
        out = []
        try:
            rows = generate_teams(store, sid, rng, n)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        for arch, packed, sets in rows:
            out.append({"archetype": arch, "packed": packed, "species": [s.species for s in sets]})
        return out

    return app


def app():  # uvicorn --factory vgc_ai.data.api:app
    return create_app()
