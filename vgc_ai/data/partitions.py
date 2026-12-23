"""Reparto de una sola exportación acumulativa. No carga torch ni inicia simulaciones."""
import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from . import replays
from .. import config


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def bucket(group):
    pct = int(hashlib.sha256(("vgc-31:" + group).encode()).hexdigest()[:8], 16) % 100
    return "train" if pct < 70 else "validation" if pct < 85 else "test"


def manifest(records, previous=None):
    fmt = config.DEFAULT_FORMAT
    if previous and (previous["format"] != fmt or previous["schema"] != "vgc-split/1"):
        raise ValueError("Manifiesto incompatible")
    prior = previous["rooms"] if previous else {}
    rooms, fingerprints, groups = {}, {}, {}
    for record in records:
        if replays.check(record):
            raise ValueError(replays.check(record))
        room = record["id"]
        group = replays.group_of(record)
        is_bo3 = (record.get("mode") == "bo3" or "bo3-" in room or record["format"].endswith("bo3")
                  or record.get("roomFormat", "").endswith("bo3") or group.startswith("game-bestof3-"))
        events = record["timeline"]["events"]
        fingerprint = digest([e["line"] for e in events if "line" in e])
        if not room or room in rooms or fingerprint in fingerprints:
            raise ValueError(f"Sala o cronología duplicada: {room}")
        fingerprints[fingerprint] = room
        split = bucket(group)
        if is_bo3:
            match = re.fullmatch(r"game-bestof3-(" + re.escape(fmt) + r")(?:bo3)?-([0-9]+)", group)
            if not match or record.get("game") not in (1, 2, 3):
                split = "excluded"
            else:
                group = f"game-bestof3-{fmt}bo3-{match[2]}"
                split = bucket(group)
                key = (group, record["game"])
                if key in groups:
                    raise ValueError(f"Número de partida repetido: {key}")
                groups[key] = room
        elif group != room:
            split = "excluded"
        if previous and split == "test" and room not in prior:
            split = "reserved"
        if room in prior and prior[room]["split"] == "reserved":
            split = "reserved"
        entry = {"group": group, "split": split, "sha256": digest(record), "log": fingerprint,
                 "sheets": len({e["sheet"]["side"] for e in events if "sheet" in e}),
                 "ratings": record.get("ratings")}
        if room in prior and prior[room] != entry:
            raise ValueError(f"Cambio en la muestra congelada: {room}")
        rooms[room] = entry
    if not rooms or prior.keys() - rooms.keys():
        raise ValueError("Faltan salas de la exportación acumulativa")
    return {"schema": "vgc-split/1", "format": fmt, "rooms": rooms}


def checked_records(file, plan):
    if manifest(replays.read(file), plan) != plan:
        raise ValueError("El archivo no coincide con el manifiesto")
    for record in replays.read(file):
        entry = plan["rooms"][record["id"]]
        if digest(record) != entry["sha256"]:
            raise ValueError("Registro modificado durante la lectura")
        yield entry["split"], record


def audit(file, plan):
    report = {}
    for split, record in checked_records(file, plan):
        c = report.setdefault(split, Counter())
        c["rooms"] += 1
        if split in ("excluded", "reserved"):
            continue
        for d in replays.convert(record):
            if d.usable:
                c[d.kind] += 1
                c["usable"] += 1
                if d.label[0] != replays.UNKNOWN:
                    c["policy"] += 1
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--previous", type=Path)
    args = parser.parse_args()
    old = json.loads(args.previous.read_text("utf8")) if args.previous else None
    plan = manifest(replays.read(args.file), old)
    print(json.dumps(audit(args.file, plan)))
    with args.output.open("x", encoding="utf8") as f:
        json.dump(plan, f, sort_keys=True, indent=1)
