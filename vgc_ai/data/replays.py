"""Partidas reales (`vgc-replay/1`) -> decisiones para aprendizaje por imitación.

Cada registro es una partida pública que exporta A (src/public-log.ts y la tabla `observations`):

    {"schema": "vgc-replay/1", "id", "format", "source": "replay"|"live"|"sim", "rated", "ratings": {"p1", "p2"},
     "winner": "p1"|"p2"|null, "timeline": {"version": 1, "events": [{"turn", "line"} | {"turn", "sheet"}], "issues"}}

El registro solo tiene lo que ve un espectador. Para cada jugador se reconstruye la petición (`|request|`) que
habría recibido en cada decisión a partir de su hoja abierta (Open Team Sheets: especie, objeto, habilidad,
movimientos y teratipo) y del registro público (PS en %, estado, quién está en el campo). Con ella el mismo
Tracker y `encode` del simulador dan la observación y las máscaras, y la acción se deduce de lo que pasó:

    selección   solo líderes cuando ya había hoja en teampreview
    turno       |move| (índice en la hoja, objetivo mostrado, +16 si hubo |-mega| o |-terastallize|) o |switch| previo
    cambio      sustitución tras un debilitamiento (entre |upkeep| y el |turn| siguiente)

Información oculta, que se aproxima y se declara en cada decisión (`hidden`): puntos de estadística y naturaleza
propios (se usan las mismas estimaciones que para el rival), PS exactos, PP, el orden de la reserva y los
Pokémon traídos que nunca salieron. Una acción que no se puede deducir (no actuó, `|cant|`, movimiento fijado
o llamado por otro, sin objetivo) lleva -1 y no se usa para entrenar.
"""
from __future__ import annotations

import json
from copy import deepcopy
from itertools import chain
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterator

import numpy as np

from .. import config
from ..sim.actions import PASS, SW0, TARGET_ALLY_ONLY, TARGET_NEEDS_CHOICE, TERA_LO, build_masks, conditional_b
from ..sim.damage import est_stats
from ..sim.obs import encode
from ..sim.tracker import Tracker
from . import dex
from .dex import to_id

SCHEMA = "vgc-replay/1"
UNKNOWN = -1
MAX_PP = 16          # los PP reales no se ven; solo importa que no lleguen a 0 sin motivo
CHOICE_ITEMS = {"choiceband", "choicespecs", "choicescarf"}
REDIRECT_MOVES = {"followme", "ragepowder", "spotlight", "allyswitch"}
HIDDEN_ALWAYS = ("puntos_de_estadistica", "naturaleza", "ps_exactos", "pp")


@dataclass
class Decision:
    replay: str
    side: str
    turn: int
    kind: str                    # preview | move | switch
    obs: np.ndarray
    masks: dict
    label: list[int]             # preview: 4 índices de la hoja (-1 desconocido); move/switch: [a, b]
    names: list[str]             # lo elegido, legible (para verificar contra la verdad)
    hidden: list[str] = field(default_factory=list)
    rating: int | None = None
    result: float = 0.0          # +1 ganó este jugador, -1 perdió, 0 empate o desconocido
    group: str = ""              # serie (splitGroup) o sala: entrenamiento y evaluación nunca comparten grupo

    @property
    def usable(self) -> bool:
        return any(x != UNKNOWN for x in self.label)


def read(path: str | Path) -> Iterator[dict]:
    """Partidas de un .jsonl o .json: `vgc-replay/1` tal cual; filas del contrato v1 de A agrupadas por sala."""
    with Path(path).open(encoding="utf-8-sig") as src:
        first = next((line for line in src if line.strip()), None)
        if first is None:
            return
        if first.lstrip().startswith("["):
            rows = iter(json.loads(first + src.read()))
        else:
            rows = (json.loads(line) for line in chain([first], src) if line.strip())
        head = next(rows, None)
        if head is not None:
            records = chain([head], rows)
            yield from (from_public_v1(records) if "observation" in head else records)


def check(replay: dict) -> list[str]:
    """Motivos por los que un registro no se puede convertir (vacío si se puede)."""
    out = []
    if replay.get("schema") != SCHEMA:
        out.append(f"esquema {replay.get('schema')!r}, se esperaba {SCHEMA}")
    if base_format(replay.get("format")) != config.DEFAULT_FORMAT:
        out.append(f"reglamento {replay.get('format')}; este proceso es {config.DEFAULT_FORMAT} (VGC_FORMAT)")
    tl = replay.get("timeline") or {}
    if tl.get("version") != 1 or not isinstance(tl.get("events"), list):
        out.append("timeline sin versión 1 o sin eventos")
    elif tl.get("issues") or any(e.get("line", "").startswith(("|request|", "|split|", "|inputlog|"))
                                 for e in tl["events"]):
        out.append("cronología privada o con incidencias")
    return out


def group_of(replay: dict) -> str:
    """Grupo de división: la serie BO3 si se conoce (splitGroup de A), si no la propia sala."""
    return replay.get("splitGroup") or replay.get("id") or ""


def split_groups(groups, eval_frac: float = 0.2, salt: str = "vgc-split-1") -> set[str]:
    """Grupos de evaluación, por huella estable del nombre (no depende del orden ni de cuántos haya)."""
    import hashlib
    out = set()
    for g in set(groups):
        h = int(hashlib.sha256(f"{salt}:{g}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
        if h < eval_frac:
            out.add(g)
    return out


def base_format(fmt: str) -> str:
    """Las variantes BO3 comparten reglas, Pokédex y simulador con su reglamento base (…regmcbo3 -> …regmc)."""
    if fmt and fmt.endswith("bo3") and fmt[:-3] in config.RULES["formats"]:
        return fmt[:-3]
    return fmt


def from_public_v1(rows) -> list[dict]:
    """Ejemplos del contrato v1 de A (docs/datos-v1.md, nivel 2: una fila por sala, turno y lado) -> partidas.

    Cada fila trae el prefijo público hasta el anuncio de su turno. La partida se reconstruye con el prefijo más
    largo de la sala; la resolución del último turno exportado y el resultado no vienen en estas filas, así que la
    partida queda `truncated` y con `winner` desconocido. Las etiquetas de A (`labels`: movimientos ejecutados
    observables) se conservan en `observed` para contrastarlas con las acciones que deduce el conversor.
    """
    rooms: dict[str, dict] = {}
    for row in rows:
        if row.get("version") != 1 or "observation" not in row:
            raise ValueError("fila sin version 1 u observation (contrato v1 de A)")
        o = row["observation"]
        r = rooms.setdefault(row["room"], {"room": row["room"], "splitGroup": row.get("splitGroup") or row["room"],
                                           "format": o["format"], "lines": [], "sheets": {}, "observed": []})
        if len(o["lines"]) > len(r["lines"]):
            r["lines"] = list(o["lines"])
        for sh in o.get("sheets") or []:
            first = r["sheets"].get(sh["side"])
            if first is None or len(o["lines"]) < first[0]:
                r["sheets"][sh["side"]] = (len(o["lines"]), sh["team"])
        r["observed"] += [{"side": o["side"], "turn": o["turn"], "slot": lab["slot"], "move": lab["move"]} for lab in row.get("labels") or []]
    out = []
    for r in rooms.values():
        lines = r["lines"]
        events = []
        turn = 0
        for i, line in enumerate(lines, 1):
            if line.startswith("|turn|"):
                turn = int(line.split("|")[2])
            for side, (at, team) in sorted(r["sheets"].items()):
                if i == at:
                    events.append({"turn": turn, "sheet": {"side": side, "team": team}})
            events.append({"turn": turn, "line": line})
        out.append({"schema": SCHEMA, "id": r["room"], "splitGroup": r["splitGroup"], "format": base_format(r["format"]),
                    "variant": r["format"], "source": "public-v1", "rated": None, "ratings": {"p1": None, "p2": None},
                    "winner": None, "truncated": True, "observed": r["observed"],
                    "timeline": {"version": 1, "events": events, "issues": []}})
    return out


def observed_agreement(records) -> dict:
    """Coincidencia entre los movimientos que deduce el conversor y los observados por A en las mismas salas."""
    st = {"etiquetas_A": 0, "comparadas": 0, "coinciden": 0, "sin_decision_B": 0, "decisiones_B": 0, "salas_sin_hojas": 0}
    diffs = []
    for r in records:
        if len({e["sheet"]["side"] for e in r["timeline"]["events"] if "sheet" in e}) < 2:
            st["salas_sin_hojas"] += 1
        mine = {}
        for d in convert(r):
            if d.kind != "move":
                continue
            st["decisiones_B"] += 1
            for i, name in enumerate(d.names):
                if d.label[i] not in (UNKNOWN, PASS) and ">" in name:
                    mine[(d.side, d.turn, d.side + "ab"[i])] = name.split(">")[0]
        sides = {e["sheet"]["side"] for e in r["timeline"]["events"] if "sheet" in e}
        for lab in r.get("observed", []):
            if lab["side"] not in sides:
                continue
            st["etiquetas_A"] += 1
            got = mine.get((lab["side"], lab["turn"], lab["slot"]))
            if got is None:
                st["sin_decision_B"] += 1
                continue
            st["comparadas"] += 1
            if got == to_id(lab["move"]):
                st["coinciden"] += 1
            elif len(diffs) < 10:
                diffs.append({**lab, "room": r["id"], "B": got})
    st["diferencias"] = diffs
    return st


def _parts(line: str) -> list[str]:
    return line.split("|")[1:]


def _stones() -> dict[str, str]:
    """megapiedra -> especie base que la usa."""
    return {s["item"]: to_id(s.get("team", "")) for s in dex.load()["species"].values() if s.get("item")}


class _Side:
    """Reconstrucción de un jugador: su hoja, sus apodos y el orden de su petición."""

    def __init__(self, me: str, sheet: list[dict]):
        self.me, self.sheet = me, sheet
        self.name = {i: f"preview{i}" for i in range(len(sheet))}
        self.index: dict[str, int] = {}
        self.order = [UNKNOWN, UNKNOWN]
        self.uses: dict[int, dict[str, int]] = {}
        self.lock: dict[int, str] = {}
        self.forced: set[int] = set()
        self.encore: set[int] = set()

    def observe(self, p):
        if len(p) < 2 or not p[1].startswith(self.me) or ": " not in p[1]:
            return
        name = p[1].split(": ", 1)[1]
        idx = self.index.get(name)
        tag = p[0]
        if tag in ("switch", "drag"):
            slot = "ab".index(p[1][2])
            if idx is None:
                idx = self._index(to_id(p[2].split(",")[0]), self.index)
                if idx is None or len(self.index) >= 4:
                    raise ValueError("Identidad ambigua en el campo")
                self.index[name] = idx
                self.name[idx] = name
            old = self.order[slot]
            self.lock.pop(old, None)
            self.forced.discard(old)
            self.encore.discard(old)
            if idx in self.order:
                self.order[self.order.index(idx)] = old
            elif old != UNKNOWN:
                self.order.append(old)
            self.order[slot] = idx
        elif tag == "swap":
            self.order[:2] = self.order[1::-1]
        elif idx is not None:
            if tag in ("-start", "-end") and len(p) > 2 and to_id(p[2]) in ("encore", "moveencore"):
                (self.encore.add if tag == "-start" else self.encore.discard)(idx)
            elif tag in ("-prepare", "-mustrecharge"):
                self.forced.add(idx)
            elif tag in ("cant", "move"):
                self.forced.discard(idx)
                if tag == "move" and not any(x.startswith("[from]") for x in p[3:]):
                    mid = to_id(p[2])
                    used = self.uses.setdefault(idx, {})
                    used[mid] = used.get(mid, 0) + 1
                    if to_id(self.sheet[idx].get("item") or "") in CHOICE_ITEMS:
                        self.lock.setdefault(idx, mid)
            elif tag in ("-enditem", "-item"):
                self.lock.pop(idx, None)

    def _index(self, species: str, taken: dict[str, int]) -> int | None:
        used = set(taken.values())
        for i, s in enumerate(self.sheet):
            if i not in used and to_id(s["species"]) == species:
                return i
        for i, s in enumerate(self.sheet):       # forma distinta en la hoja (p. ej. «Urshifu» y «Urshifu-Rapid-Strike»)
            if i not in used and (species.startswith(to_id(s["species"])) or to_id(s["species"]).startswith(species)):
                return i
        return None


class Converter:
    def __init__(self, replay: dict):
        problems = check(replay)
        if problems:
            raise ValueError("; ".join(problems))
        self.replay = replay
        events = replay["timeline"]["events"]
        self.lines = [e["line"] for e in events if "line" in e]
        self.sheets = {}
        offset = 0
        for event in events:
            if "sheet" in event:
                sh = event["sheet"]
                self.sheets.setdefault(sh["side"], (offset, sh["team"]))
            else:
                offset += 1
        self.mech = config.mechanics(base_format(replay["format"]))
        self.stones = _stones() if self.mech.get("mega") else {}

    # ---- petición sintética -------------------------------------------------
    def _mon(self, tr: Tracker, side: _Side, i: int):
        return tr.mons[side.me].get(side.name[i])

    def _pokemon(self, tr: Tracker, side: _Side, i: int, active: bool) -> dict:
        s = side.sheet[i]
        m = self._mon(tr, side, i)
        species = m.species if m else s["species"]
        stats = est_stats(species)
        hp_max = stats["hp"]
        frac = m.hp if m else 1.0
        cond = "0 fnt" if (m and m.fainted) else f"{max(1, round(frac * hp_max))}/{hp_max}" + (f" {m.status}" if m and m.status else "")
        item = to_id(s.get("item") or "")
        if m and m.item and m.item != to_id(s.get("item") or ""):
            item = "" if m.item == "none" else m.item      # perdido o cambiado durante la partida
        out = {"ident": f"{side.me}: {side.name[i]}", "details": f"{species}, L50", "condition": cond, "active": active,
               "stats": {k: v for k, v in stats.items() if k != "hp"}, "moves": [to_id(x) for x in s.get("moves", [])][:4],
               "baseAbility": to_id(s.get("ability") or ""), "item": item, "ability": m.ability if m and m.ability else to_id(s.get("ability") or "")}
        if self.mech.get("tera") and s.get("tera"):
            out["teraType"] = s["tera"]
            out["terastallized"] = s["tera"] if (m and m.terastallized) else ""
        return out

    def _active(self, tr: Tracker, side: _Side, i: int) -> dict:
        s = side.sheet[i]
        m = self._mon(tr, side, i)
        uses = side.uses.get(i, {})
        lock = side.lock.get(i)
        moves = []
        for name in s.get("moves", [])[:4]:
            mid = to_id(name)
            mv = dex.move(mid) or {}
            moves.append({"move": name, "id": mid, "pp": max(0, MAX_PP - uses.get(mid, 0)), "maxpp": MAX_PP,
                          "target": mv.get("target", "normal"), "disabled": bool(lock and lock != mid)})
        out = {"moves": moves}
        species = to_id(m.species if m else s["species"])
        if not tr.tera_used[side.me]:
            item = to_id(s.get("item") or "")
            if self.mech.get("mega") and self.stones.get(item) == species and (not m or m.item in ("", item)):
                out["canMegaEvo"] = True
            if self.mech.get("tera") and s.get("tera"):
                out["canTerastallize"] = s["tera"]
        return out

    def _request(self, tr: Tracker, side: _Side, kind: str, force: list[bool] | None = None) -> dict:
        if kind == "preview":
            team = [self._pokemon(tr, side, i, False) for i in range(len(side.sheet))]
            return {"teamPreview": True, "maxChosenTeamSize": 4, "side": {"id": side.me, "pokemon": team}}
        team = [self._pokemon(tr, side, i, pos < 2) for pos, i in enumerate(side.order)]
        req = {"side": {"id": side.me, "pokemon": team}}
        if kind == "switch":
            req["forceSwitch"] = force
        else:
            req["active"] = [self._active(tr, side, i) for i in side.order[:2]]
        return req

    def _decide(self, tr: Tracker, side: _Side, kind: str, force=None):
        tr = deepcopy(tr)  # estimates must never overwrite public facts
        tr.feed(["|request|" + json.dumps(self._request(tr, side, kind, force))])
        obs, masks = encode(tr)
        return obs, masks

    # ---- etiquetas -----------------------------------------------------------
    def _turn_label(self, side: _Side, phase: list[str], tr: Tracker) -> tuple[list[int], list[str]]:
        label, names = [UNKNOWN, UNKNOWN], ["?", "?"]
        mech = [False, False]
        moved_any = False
        done = [False, False]
        for slot in range(2):
            m = self._mon(tr, side, side.order[slot])
            if m is None or m.fainted or tr.active[side.me][slot] is None:
                label[slot], names[slot], done[slot] = PASS, "pass", True
        acting = list(side.order[:2])
        ambiguous = False       # el objetivo mostrado puede no ser el elegido (redirección o rival debilitado)
        for line in phase:
            p = _parts(line)
            if not p:
                continue
            tag = p[0]
            if tag in ("move", "cant"):
                moved_any = True
            if tag in ("swap", "replace"):
                break
            if (tag == "faint" and len(p) > 1 and not p[1].startswith(side.me)) or (
                    tag == "move" and len(p) > 2 and not p[1].startswith(side.me) and to_id(p[2]) in REDIRECT_MOVES) or (
                    tag == "-activate" and any(to_id(x).endswith(("stormdrain", "lightningrod")) for x in p[2:3])):
                ambiguous = True
            if len(p) < 2 or not p[1].startswith(side.me) or len(p[1]) < 3 or p[1][2] not in "ab":
                continue
            slot = "ab".index(p[1][2])
            if done[slot]:
                continue
            if tag == "-start" and len(p) > 2 and to_id(p[2]) in ("encore", "moveencore"):
                done[slot] = True
            elif tag in ("-mega", "-terastallize"):
                mech[slot] = True
            elif tag == "switch" and not moved_any:
                idx = side.index.get(p[1].split(": ", 1)[1])
                pos = side.order.index(idx) if idx in side.order else None
                if pos is not None and pos >= 2:
                    label[slot], names[slot] = SW0 + pos - 2, "switch " + self._mon(tr, side, idx).species
                done[slot] = True
            elif tag == "move":
                done[slot] = True
                if (acting[slot] in side.forced or acting[slot] in side.encore or
                        side.index.get(p[1].split(": ", 1)[1]) != acting[slot] or
                        any(x.startswith("[from]") for x in p[3:])):
                    continue
                label[slot], names[slot] = self._move_label(side, acting[slot], slot, p, mech[slot], ambiguous)
            elif tag == "cant":
                done[slot] = True
        return label, names

    def _move_label(self, side: _Side, idx: int, slot: int, p: list[str], mech: bool, ambiguous: bool = False) -> tuple[int, str]:
        mid = to_id(p[2])
        moves = [to_id(x) for x in side.sheet[idx].get("moves", [])[:4]]
        if mid not in moves or mid in ("struggle", "recharge"):
            return UNKNOWN, "?"
        mi = moves.index(mid)
        target = (dex.move(mid) or {}).get("target", "normal")
        t = 0
        if target in TARGET_NEEDS_CHOICE or target in TARGET_ALLY_ONLY:
            tgt = p[3] if len(p) > 3 else ""
            if not tgt or "[notarget]" in p or len(tgt) < 3 or tgt[2] not in "ab" or (ambiguous and tgt[:2] != side.me):
                return UNKNOWN, "?"
            if tgt[:2] != side.me:
                t = 1 + "ab".index(tgt[2])
            elif "ab".index(tgt[2]) != slot:
                t = 3
            else:
                return UNKNOWN, "?"
        name = f"{mid}>{t}" + (" mech" if mech else "")
        return (TERA_LO if mech else 0) + mi * 4 + t, name

    # ---- recorrido -----------------------------------------------------------
    def decisions(self, sides=("p1", "p2")) -> Iterator[Decision]:
        for me in sides:
            if me not in self.sheets:
                continue        # sin hoja abierta no se puede reconstruir la petición
            yield from self._side(me)

    def _side(self, me: str) -> Iterator[Decision]:
        available, sheet = self.sheets[me]
        side = _Side(me, sheet)
        tr = Tracker(me)
        lines = self.lines
        rid = self.replay.get("id", "")
        winner = self.replay.get("winner")
        result = 0.0 if winner not in ("p1", "p2") else (1.0 if winner == me else -1.0)
        rating = (self.replay.get("ratings") or {}).get(me)
        group = group_of(self.replay)

        def emit(kind, obs, masks, label, names):
            hidden = list(HIDDEN_ALWAYS)
            if len(side.index) < 4:
                hidden.append("traidos_sin_ver")
            if len(side.order) > 2:
                hidden.append("orden_reserva")
            for k, slot_mask in (("a", 0), ("b", 1)):
                if kind == "preview" or label[slot_mask] == UNKNOWN:
                    continue
                mask = masks[k]
                if k == "b" and label[0] != UNKNOWN:      # B depende de A (misma reserva, un solo mecanismo)
                    mask = conditional_b(masks["b"], label[0], masks["ctx"])
                if not mask[label[slot_mask]]:
                    label[slot_mask], names[slot_mask] = UNKNOWN, "ilegal"
                    hidden.append("accion_fuera_de_mascara")
            return Decision(rid, me, tr.turn, kind, obs, masks, label, names, hidden, rating, result, group)

        i = 0
        while i < len(lines):
            line = lines[i]
            p = _parts(line)
            tag = p[0] if p else ""
            tr.feed([line])
            if tag in ("replace", "-transform"):
                return  # Illusion cannot retroactively identify the previous actor
            if i < available:
                i += 1
                continue
            if i == available:
                for past in lines[:i]:
                    side.observe(_parts(past))
            side.observe(p)
            if tag == "teampreview":
                obs, masks = self._decide(tr, side, "preview")
                label = [UNKNOWN] * 4
                # Opening switches are targets only, never inputs.
                for future in lines[i+1:]:
                    parts = _parts(future)
                    if parts[0] == "turn":
                        break
                    if parts[0] == "switch" and parts[1].startswith(me):
                        slot = "ab".index(parts[1][2])
                        if label[slot] == UNKNOWN:
                            idx = side._index(to_id(parts[2].split(",")[0]), {})
                            if idx is not None:
                                label[slot] = idx
                names = [sheet[x]["species"] if x != UNKNOWN else "?" for x in label]
                yield emit("preview", obs, masks, label, names)
            elif tag == "turn":
                end = next((j for j in range(i + 1, len(lines)) if lines[j].startswith(("|upkeep", "|turn|"))), len(lines))
                if UNKNOWN not in side.order:
                    obs, masks = self._decide(tr, side, "move")
                    label, names = self._turn_label(side, lines[i + 1:end], tr)
                    if masks["kind"] == "move":
                        d = emit("move", obs, masks, label, names)
                        if any(x not in (UNKNOWN, PASS) for x in d.label):
                            yield d
            elif tag == "upkeep":
                end = next((j for j in range(i + 1, len(lines)) if lines[j].startswith("|turn|")), len(lines))
                d = self._replacement(tr, side, lines[i + 1:end], emit)
                if d is not None:
                    yield d
            i += 1

    def _replacement(self, tr: Tracker, side: _Side, phase: list[str], emit) -> Decision | None:
        if UNKNOWN in side.order:
            return None
        force = [tr.active[side.me][s] is None for s in range(2)]
        bench = [i for i in side.order[2:] if not ((m := self._mon(tr, side, i)) and m.fainted)]
        if not any(force) or not bench:
            return None
        obs, masks = self._decide(tr, side, "switch", force)
        label = [UNKNOWN if f else PASS for f in force]
        names = ["?" if f else "pass" for f in force]
        for line in phase:
            p = _parts(line)
            if len(p) > 2 and p[0] == "switch" and p[1].startswith(side.me):
                slot = "ab".index(p[1][2])
                idx = side.index.get(p[1].split(": ", 1)[1])
                if idx in side.order and side.order.index(idx) >= 2:
                    label[slot], names[slot] = SW0 + side.order.index(idx) - 2, "switch " + self._mon(tr, side, idx).species
        if any(x in (SW0, SW0 + 1) for x in label):
            return emit("switch", obs, masks, label, names)


def convert(replay: dict, sides=("p1", "p2")) -> list[Decision]:
    return list(Converter(replay).decisions(sides))


def summary(decisions: list[Decision]) -> dict:
    by_kind: dict[str, dict[str, int]] = {}
    for d in decisions:
        k = by_kind.setdefault(d.kind, {"decisiones": 0, "acciones": 0, "conocidas": 0})
        k["decisiones"] += 1
        slots = d.label if d.kind != "preview" else d.label[:2]
        k["acciones"] += len(slots)
        k["conocidas"] += sum(1 for x in slots if x != UNKNOWN)
    return by_kind


def _base(name: str) -> str:
    return name.split("-Mega")[0].split("-Terastal")[0].split("-Stellar")[0]


def ground_truth(records) -> dict:
    """Compara las acciones deducidas con las verdaderas de partidas simuladas (`node sim/sample-replays.cjs`).

    Devuelve cobertura (acciones etiquetadas / totales) y precisión (correctas / etiquetadas) por tipo. Un objetivo
    hacia un hueco vacío cuenta como correcto: Showdown lo redirige y el modelo no puede elegirlo.
    """
    from ..sim.obs import N_IDS, N_TOK, N_FLT, STATUSES, vocab
    st: dict[str, int] = {}

    def add(k, n=1):
        st[k] = st.get(k, 0) + n

    for r in records:
        for request in r["truth"]:
            for slot in request.get("slots", []):
                if "pass" not in slot:
                    add("total_" + ("cambio" if "switch" in slot else "ataque"))
                    if slot.get("mech"):
                        add("total_mecanica")
        truth = {(t["side"], t["turn"], t["kind"]): t for t in r["truth"]}   # el último del turno: el reemplazo
        for d in convert(r):
            t = truth.get((d.side, d.turn, d.kind))
            if t is None:
                add(d.kind + "_sin_verdad")
                continue
            if d.kind == "preview":
                add("preview")
                add("preview_lideres_ok", [_base(x) for x in d.names[:2]] == [_base(x) for x in t["team"][:2]])
                continue
            if d.kind == "move" and t.get("active"):
                ids = d.obs[:N_TOK*N_IDS].reshape(N_TOK, N_IDS)
                features = d.obs[N_TOK*N_IDS:N_TOK*(N_IDS+N_FLT)].reshape(N_TOK, N_FLT)
                for i, mon in enumerate(t["active"]):
                    if not mon:
                        continue
                    add("activos")
                    for field, column in (("species", 0), ("ability", 2)):
                        expected = vocab()[field].get(to_id(mon[field]))
                        add(field, int(expected is not None and ids[i, column] == expected))
                    add("hp", int(abs(features[i, 2] - mon["hp"]) <= .02))
                    add("status", int(all(bool(features[i, 9+j]) == (mon["status"] == status)
                                          for j, status in enumerate(STATUSES))))
            for i, (lab, name) in enumerate(zip(d.label, d.names)):
                s = t["slots"][i]
                add(d.kind)
                if lab == UNKNOWN:
                    continue
                add(d.kind + "_etiquetadas")
                if "pass" in s:
                    ok = name == "pass"
                elif "switch" in s:
                    ok = _base(name) == _base("switch " + s["switch"])
                else:
                    ok = name.startswith(s["move"] + ">") and (" mech" in name) == s["mech"]
                    target = (dex.move(s["move"]) or {}).get("target")
                    if ok and (target in TARGET_NEEDS_CHOICE or target in TARGET_ALLY_ONLY):
                        got = int(name.split(">")[1].split()[0])
                        want = s["targetLoc"] if s["targetLoc"] > 0 else 3
                        ok = got == want or not d.masks["ab"[i]][lab - got + want]
                if "pass" not in s and name != "pass":
                    key = "cambio" if "switch" in s else "ataque"
                    add("known_" + key)
                    add("ok_" + key, ok)
                    if s.get("mech"):
                        add("known_mecanica")
                        add("ok_mecanica", ok)
                add(d.kind + "_correctas", ok)
    out = {}
    for kind in ("move", "switch"):
        n, e, c = st.get(kind, 0), st.get(kind + "_etiquetadas", 0), st.get(kind + "_correctas", 0)
        out[kind] = {"acciones": n, "cobertura": round(e / n, 4) if n else None, "precision": round(c / e, 4) if e else None}
    n = st.get("preview", 0)
    out["preview"] = {"decisiones": n, "lideres_ok": round(st.get("preview_lideres_ok", 0) / n, 4) if n else None}
    out["estado"] = {key: st.get(key, 0) for key in ("activos", "species", "ability", "hp", "status")}
    for kind in ("ataque", "cambio", "mecanica"):
        n, e, c = (st.get(prefix + kind, 0) for prefix in ("total_", "known_", "ok_"))
        out[kind] = {"total": n, "etiquetadas": e, "correctas": c,
                     "cobertura": round(e / n, 4) if n else None, "precision": round(c / e, 4) if e else None}
    return out


def main():
    import argparse
    ap = argparse.ArgumentParser(description="Convierte partidas vgc-replay/1 en decisiones para imitación")
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", help="archivo .npz con obs, máscaras, etiquetas y resultado")
    ap.add_argument("--verify", action="store_true", help="partidas simuladas con `truth`: cobertura y precisión")
    a = ap.parse_args()
    if a.verify:
        print(json.dumps(ground_truth(r for f in a.files for r in read(f)), ensure_ascii=False))
        return
    decisions, skipped = [], {}
    for f in a.files:
        for r in read(f):
            try:
                decisions += [d for d in convert(r) if d.usable]
            except ValueError as e:
                skipped[str(e)] = skipped.get(str(e), 0) + 1
    print(json.dumps({"formato": config.DEFAULT_FORMAT, "por_tipo": summary(decisions), "descartadas": skipped}, ensure_ascii=False))
    if a.out:
        save(decisions, a.out)


def save(decisions: list[Decision], path: str) -> None:
    """Formato de entrenamiento: mismas entradas que `policy_step` (kind 0/1/2, acciones [B,4], -1 = desconocida)."""
    kinds = {"preview": 0, "move": 1, "switch": 2}
    zeros = np.zeros(35, np.float32)
    np.savez_compressed(
        path,
        obs=np.stack([d.obs for d in decisions]).astype(np.float32),
        mask_a=np.stack([d.masks.get("a", zeros) for d in decisions]),
        mask_b=np.stack([d.masks.get("b", zeros) for d in decisions]),
        ctx=np.stack([d.masks.get("ctx", np.zeros(1, np.float32)) for d in decisions]),
        pick=np.stack([d.masks.get("pick", np.zeros(6, np.float32)) for d in decisions]),
        kind=np.array([kinds[d.kind] for d in decisions], np.int64),
        actions=np.array([(d.label + [UNKNOWN] * 4)[:4] if d.kind == "preview" else d.label + [0, 0] for d in decisions], np.int64),
        result=np.array([d.result for d in decisions], np.float32),
        rating=np.array([d.rating if d.rating is not None else np.nan for d in decisions], np.float32),
        group=np.array([d.group for d in decisions]),
        replay=np.array([d.replay for d in decisions]),
        format=np.array(config.DEFAULT_FORMAT))


if __name__ == "__main__":
    main()
