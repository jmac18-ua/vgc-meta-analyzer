"""Sesión de partida: mantiene el tracker de un jugador y devuelve sugerencias/decisiones."""
from __future__ import annotations
import time

from ..data import dex
from ..sim.actions import to_choice
from ..sim.obs import encode
from ..sim.tracker import Tracker
from .policy import OnnxPolicy


def snapshot(tr: Tracker) -> dict:
    """Lo que se sabe del combate para explicar una sugerencia (sim/briefing.cjs). Del rival, solo lo revelado."""
    def side(s):
        return {"active": list(tr.active[s]), "conditions": sorted(tr.side_cond[s]),
                "mons": {n: {"species": m.species, "level": m.level, "hp": m.hp, "status": m.status, "types": list(m.types),
                             "boosts": {k: v for k, v in m.boosts.items() if v}, "tera": m.tera_type if m.terastallized else "",
                             "paradox": m.paradox, "item": m.item, "ability": m.ability, "moves": list(m.moves)} for n, m in tr.mons[s].items()}}
    return {"weather": tr.weather, "terrain": tr.terrain, "trick_room": tr.trick_room, "mine": side(tr.me), "foes": side(tr.opp)}


def _target(tr: Tracker, slot: int, t: int) -> str:
    name = tr.active[tr.me][1 - slot] if t == 3 else tr.active[tr.opp][t - 1] if t else None
    return "" if not t else f" a su aliado {name or ''}".rstrip() if t == 3 else f" a {name or 'un hueco vacío'}"


def describe(tr: Tracker, kind: str, action) -> str:
    req = tr.request
    if kind == "preview":
        names = [req["side"]["pokemon"][i]["details"].split(",")[0] for i in action]
        return "Llevar: " + ", ".join(names) + f" (salen {names[0]} y {names[1]})"
    parts = []
    for slot, a in enumerate(action):
        pokes = req["side"]["pokemon"]
        who = pokes[slot]["details"].split(",")[0] if slot < len(pokes) else f"slot {slot}"
        if a == 34:
            parts.append(f"{who}: —")
        elif a in (32, 33):
            parts.append(f"{who}: cambiar a {pokes[2 + a - 32]['details'].split(',')[0]}")
        else:
            special = a >= 16
            m, t = divmod(a - 16 if special else a, 4)
            act = (req.get("active") or [{}, {}])[slot] or {}
            mv = act.get("moves", [])
            name = mv[m]["move"] if m < len(mv) else f"mov{m + 1}"
            extra = (" y megaevoluciona" if act.get("canMegaEvo") else " y teracristaliza") if special else ""
            parts.append(f"{who}: {name}{_target(tr, slot, t)}{extra}")
    return " | ".join(parts)


class Session:
    def __init__(self, policy: OnnxPolicy, side: str = "p1", sampler=None, k: int = 3):
        self.policy, self.tr, self.sampler, self.k = policy, Tracker(side), sampler, k
        self.last_seq = 0
        self.rejected = 0

    def feed(self, lines: list[str]) -> dict | None:
        """Procesa líneas del protocolo. Si hay una decisión pendiente devuelve la sugerencia.

        Si Showdown rechaza la jugada (A11) devuelve `rejected`: con una petición nueva, la sugerencia rehecha
        sobre ella (`retry`); sin ella, ninguna, para que el cliente borre la anterior y el bot elija `default`.
        """
        self.tr.feed(lines)
        error, self.tr.error = self.tr.error, None
        req = self.tr.request
        if self.tr.winner is not False:
            return {"type": "end", "winner": self.tr.winner}
        fresh = bool(self.tr.req_seq != self.last_seq and req and not req.get("wait"))
        if error:
            self.rejected += 1
            out = {"type": "rejected", "error": error, "turn": self.tr.turn, "rqid": (req or {}).get("rqid")}
            if fresh:
                out["retry"] = self.suggest()
            return out
        if not fresh:
            return None
        return self.suggest()

    def suggest(self) -> dict:
        """Sugerencia para la petición pendiente del tracker."""
        req = self.tr.request
        self.last_seq = self.tr.req_seq
        t0 = time.perf_counter()
        obs, masks = encode(self.tr)
        sug = self.policy.suggest(obs, masks, self.k)
        options = []
        for o in sug["options"]:
            options.append({"choice": to_choice(self.tr, sug["kind"], o["action"]), "prob": round(o["prob"], 4),
                            "text": describe(self.tr, sug["kind"], o["action"])})
        return {"type": "suggestion", "turn": self.tr.turn, "kind": sug["kind"], "win_prob": round(sug["win_prob"], 4), "options": options,
                "opponent": self.opponent_inference(), "rqid": req.get("rqid"), "latency_ms": round((time.perf_counter() - t0) * 1000, 2)}

    def state_problem(self) -> str | None:
        """Motivo por el que el estado seguido no es fiable para aconsejar (15), o None.

        Se contrasta lo que sabe el tracker con la petición privada: si faltan líneas del registro (sala abierta a
        mitad de partida, mensajes perdidos), los activos no coinciden y el consejo se basaría en un estado falso.
        """
        tr, req = self.tr, self.tr.request
        if not req or req.get("wait"):
            return None
        pokes = (req.get("side") or {}).get("pokemon") or []
        if req.get("teamPreview"):
            return None if len(pokes) >= 4 else "la petición de vista previa está incompleta"
        if not req.get("active") and not req.get("forceSwitch"):
            return "la petición no trae acciones"
        own = {p["ident"].split(": ", 1)[1] for p in pokes if p.get("active") and not str(p.get("condition", "")).endswith(" fnt")}
        tracked = {n for n in tr.active[tr.me] if n}
        if tr.turn == 0 and not tracked:
            return "falta el comienzo de la partida (vuelve a cargar la sala para recibir el registro completo)"
        if own != tracked:
            return "tus Pokémon en el campo no coinciden con la petición del servidor (" + ", ".join(sorted(own)) + " frente a " + \
                (", ".join(sorted(tracked)) or "ninguno") + ")"
        if not any(tr.active[tr.opp]) and not req.get("forceSwitch"):
            return "no se sabe qué Pokémon tiene el rival en el campo"
        return None

    def opponent_inference(self) -> list[dict]:
        if not self.sampler:
            return []
        out = []
        for m in self.tr.team(self.tr.opp):
            if not m.revealed:
                continue
            try:
                sets = self.sampler.top_sets(m.species, m.moves, m.item if m.item not in ("", "none") else None, k=2)
            except Exception:
                continue
            out.append({"species": m.species, "hp": round(m.hp, 2), "seen_moves": m.moves,
                        "likely": [{"item": s.item, "ability": s.ability, "moves": s.moves, "tera": s.tera, "nature": s.nature, "evs": list(s.evs)} for s in sets]})
        return out
