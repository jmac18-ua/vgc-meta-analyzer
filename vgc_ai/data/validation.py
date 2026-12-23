"""Validación por lotes con la versión de Showdown fijada en sim/package-lock.json."""
import json
import subprocess
from pathlib import Path
from .. import config


def showdown(fmt, **data):
    result = subprocess.run(["node", str(config.SIM_DIR / "validate.js")],
                            input=json.dumps({"format": fmt, **data}), text=True,
                            encoding="utf8", capture_output=True, timeout=90)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return json.loads(result.stdout)


def validate(teams, fmt=config.DEFAULT_FORMAT):
    config.require_build(fmt)
    if not teams:
        raise ValueError("Pool vacío")
    for idx, errors in enumerate(showdown(fmt, teams=teams)):
        if errors:
            raise ValueError(f"Equipo {idx} incompatible con {fmt}: {errors[0]}")


def read_pool(path):
    config.require_sim()
    data = json.loads(Path(path).read_text(encoding="utf8"))
    if not isinstance(data, dict) or data.get("source") != "smogon" or not data.get("month") or data.get("format") != config.DEFAULT_FORMAT or data.get("cutoff") != config.DEFAULT_CUTOFF or (
            config.DEFAULT_MONTH and data.get("month") != config.DEFAULT_MONTH):
        raise ValueError("Pool sin procedencia o incompatible. Regenera con python -m vgc_ai.data.etl")
    rows = data["teams"]
    validate([packed for _, packed in rows])
    return rows
