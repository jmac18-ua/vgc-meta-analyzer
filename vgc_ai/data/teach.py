"""Correcciones y jugadas del jugador (`vgc-teach/1`, sim/teach.cjs) -> decisiones para imitación.

Cada decisión se codifica con las líneas que ese lado había recibido hasta ese instante: la corrección enseña qué
hacer con la información que la IA tenía, no con lo que el jugador supo después.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.data.teach data/teaching/vgc-teach-1-….jsonl
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np

from .. import config
from ..sim.actions import conditional_b, decode_slot
from ..sim.obs import encode
from ..sim.tracker import Tracker
from .replays import Decision

SCHEMA = "vgc-teach/1"
# Reparto y mínimos compartidos con el panel (src/ai/teach.ts).
LIMITS = json.loads((Path(__file__).parents[1] / "resources" / "teach.json").read_text("utf8"))
# Peso de cada fila dentro de la fuente. Una corrección señala un fallo concreto; la jugada propia es un ejemplo más.
WEIGHT = {"fix": 1.0, "good": 0.5, "player": 0.25}


def split_of(group: str) -> str:
    """Una de cada cinco parejas de equipos se reserva para medir. Las revanchas caen siempre en el mismo lado."""
    return "validation" if int(hashlib.sha256(("vgc-teach:" + group).encode()).hexdigest()[:8], 16) % LIMITS["reserveEvery"] == 0 else "train"


def action_of(tr: Tracker, masks: dict, cmd: str) -> list[int] | None:
    """Comando de Showdown -> índices de acción, solo si es legal en las máscaras de la red."""
    if masks["kind"] == "preview":
        if not cmd.startswith("team "):
            return None
        picks = [int(c) - 1 for c in cmd[5:].strip()][:4]
        legal = len(picks) == 4 and len(set(picks)) == 4 and all(0 <= p < 6 and masks["pick"][p] for p in picks)
        return picks if legal else None
    parts = [p.strip() for p in cmd.split(",")]
    if masks["kind"] == "wait" or len(parts) != 2:
        return None
    if masks["ctx"][0] and parts[0] == "pass":      # una sola reserva para dos huecos: la red siempre la saca por el primero,
        parts.reverse()                             # y con un único Pokémon en pie los dos puestos equivalen
    act = (tr.request.get("active") or [None, None]) + [None, None]

    def find(mask, slot):
        return next((int(a) for a in np.flatnonzero(mask) if decode_slot(int(a), act[slot], slot) == parts[slot]), None)
    a = find(masks["a"], 0)
    if a is None:
        return None
    b = find(conditional_b(masks["b"], a, masks["ctx"]), 1)
    return None if b is None else [a, b]


def convert(record: dict) -> tuple[list[tuple[Decision, str]], Counter]:
    """Devuelve (decisión, 'fix'|'good'|'player') y lo que no se pudo traducir."""
    if record.get("schema") != SCHEMA or record.get("format") != config.DEFAULT_FORMAT:
        raise ValueError(f"Se esperaba {SCHEMA} de {config.DEFAULT_FORMAT}")
    lessons = {x["step"]: x for x in record["lessons"]}
    wanted = {"p1": record["usePlayer"], "p2": bool(lessons)}
    trackers = {s: Tracker(s) for s in ("p1", "p2")}
    seen = {"p1": 0, "p2": 0}
    out, skipped = [], Counter()
    for d in record["decisions"]:
        side = d["side"]
        if not wanted[side]:
            continue
        tr = trackers[side]
        tr.feed(record["views"][side][seen[side]:d["at"]])
        seen[side] = d["at"]
        if side == "p2" and d["step"] not in lessons:
            continue
        source = lessons[d["step"]]["verdict"] if side == "p2" else "player"
        cmd = lessons[d["step"]]["cmd"] if side == "p2" else d["cmd"]
        obs, masks = encode(tr)
        label = action_of(tr, masks, cmd)
        if label is None:
            skipped[source] += 1
            continue
        # El resultado solo describe la jugada realizada: una corrección no lleva valor (ver `taught`).
        result = 0.0 if source == "fix" or not record["winner"] else 1.0 if record["winner"] == side else -1.0
        out.append((Decision(record["id"], side, tr.turn, masks["kind"], obs, masks, label, [cmd], [], None, result, record["group"]), source))
    return out, skipped


def load(path) -> tuple[dict, dict]:
    """{'train': [(Decision, fuente)], 'validation': [...]} e informe."""
    sets, skipped, games = {"train": [], "validation": []}, Counter(), Counter()
    raw = Path(path).read_bytes()
    for line in raw.decode("utf8").splitlines():
        if line.strip():
            record = json.loads(line)
            rows, missing = convert(record)
            split = split_of(record["group"])
            sets[split] += rows
            skipped += missing
            games[split] += 1
    return sets, {"sha256": hashlib.sha256(raw).hexdigest(), "partidas": dict(games), "sin_traduccion": dict(skipped),
                  **{k: dict(Counter(s for _, s in v)) for k, v in sets.items()}}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("file")
    print(json.dumps(load(ap.parse_args().file)[1], ensure_ascii=False))


if __name__ == "__main__":
    main()
