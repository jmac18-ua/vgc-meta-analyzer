"""Configuración centralizada (variables de entorno con valores por defecto ligeros)."""
from __future__ import annotations
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESOURCES = Path(__file__).resolve().parent / "resources"
SIM_DIR = Path(os.environ.get("VGC_SIM_DIR", ROOT / "sim"))

DATABASE_URL = os.environ.get("DATABASE_URL", f"sqlite:///{ROOT / 'data' / 'vgc.db'}")
REDIS_URL = os.environ.get("REDIS_URL", "")  # vacío => caché en proceso / bus en fichero
SMOGON_STATS_URL = os.environ.get("SMOGON_STATS_URL", "https://www.smogon.com/stats")

RULES = json.loads((RESOURCES / "formats.json").read_text(encoding="utf8"))
DEFAULT_FORMAT = os.getenv("VGC_FORMAT") or os.getenv("VGC_STATS_FORMAT") or RULES["default"]
DEFAULT_CUTOFF = int(os.getenv("VGC_STATS_CUTOFF", RULES["cutoff"]))
DEFAULT_MONTH = os.getenv("VGC_MONTH") or None
if DEFAULT_FORMAT not in RULES["formats"]:
    raise ValueError(f"Reglamento desconocido: {DEFAULT_FORMAT}")


def require_ai(fmt=DEFAULT_FORMAT):
    if fmt != DEFAULT_FORMAT or not RULES["formats"].get(fmt, {}).get("ai"):
        raise ValueError(f"No hay IA compatible con {fmt} en esta configuración")


def require_sim(fmt=DEFAULT_FORMAT):
    """Simular, entrenar y evaluar agentes: reglamentos con modelo (`ai`) o preparados para entrenarlo (`train`).
    Un proceso trabaja con un solo reglamento (VGC_FORMAT): su Pokédex, vocabulario y mecánica."""
    r = RULES["formats"].get(fmt, {})
    if fmt != DEFAULT_FORMAT or not (r.get("ai") or r.get("train")):
        raise ValueError(f"No se puede simular {fmt} en este proceso (VGC_FORMAT={DEFAULT_FORMAT})")


def rule(fmt: str) -> dict:
    """Reglas registradas de un reglamento (formats.json)."""
    if fmt not in RULES["formats"]:
        raise ValueError(f"Reglamento desconocido: {fmt}")
    return RULES["formats"][fmt]


def mechanics(fmt: str) -> dict:
    return {"tera": True, "mega": False, "statPoints": False, "teamSize": 6, **rule(fmt).get("mechanics", {})}


def model_format(fmt: str) -> str:
    """Reglamento con el que se entrenó y exportó su red. `modelFormat` la toma prestada de un hermano (M-D usa la de M-C)."""
    return rule(fmt).get("modelFormat", fmt)


def require_build(fmt: str) -> None:
    """Construcción de equipos (pool, validación). Independiente de la IA neuronal."""
    r = rule(fmt)
    if not r.get("build"):
        raise ValueError(r.get("pending") or f"La construcción de equipos no está habilitada para {fmt}")


def pool_path(fmt: str = DEFAULT_FORMAT) -> Path:
    """Pool por reglamento. VGC_POOL solo sustituye al del reglamento por defecto."""
    if fmt == DEFAULT_FORMAT and os.getenv("VGC_POOL"):
        return Path(os.environ["VGC_POOL"])
    return ROOT / rule(fmt).get("pool", f"data/pools/{fmt}.json")


POOL_PATH = Path(os.getenv("VGC_POOL", ROOT / "data" / "pool.json"))
CHECKPOINT_DIR = Path(os.environ.get("VGC_CHECKPOINT_DIR", ROOT / "checkpoints"))
BUS_DIR = Path(os.environ.get("VGC_BUS_DIR", ROOT / "data" / "bus"))
