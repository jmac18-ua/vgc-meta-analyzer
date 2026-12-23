"""Acceso al Pokédex volcado de Showdown (resources/dex.json) y utilidades de nombres."""
from __future__ import annotations
import functools
import json
import re

from .. import config


def to_id(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


def load(fmt: str | None = None) -> dict:
    """dex.json es el Pokédex gen9 del modelo (Reg. G). Otros reglamentos usan dex-<formato>.json
    generado con `node sim/build_dex.js <formato>` (p. ej. megas y especies de Champions).
    Sin `fmt` se usa el reglamento del proceso (`VGC_FORMAT`): un proceso de Champions (puente, entrenamiento,
    servicio) obtiene así su Pokédex en todo el código sin pasarlo de función en función.
    Todas las llamadas del mismo reglamento comparten el mismo objeto (los agentes lo amplían)."""
    fmt = fmt or config.DEFAULT_FORMAT
    return _load("" if fmt == config.RULES["default"] else fmt)


@functools.lru_cache(maxsize=16)  # un objeto por reglamento: no debe expulsarse
def _load(fmt: str) -> dict:
    if fmt:
        path = config.RESOURCES / f"dex-{fmt}.json"
        if not path.exists():
            raise ValueError(f"Falta {path.name}. Genera el Pokédex con: node sim/build_dex.js {fmt}")
        return json.loads(path.read_text(encoding="utf8"))
    return json.loads((config.RESOURCES / "dex.json").read_text(encoding="utf8"))


def species(name: str, fmt: str | None = None) -> dict | None:
    return load(fmt)["species"].get(to_id(name))


def move(name: str, fmt: str | None = None) -> dict | None:
    return load(fmt)["moves"].get(to_id(name))
