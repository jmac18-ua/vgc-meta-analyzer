"""Seguimiento del estado de batalla desde el protocolo de Showdown (vista de un jugador).

Lo propio se enriquece con el `request` privado; lo del rival solo con lo que el log revela.
"""
from __future__ import annotations
import json
import re
from dataclasses import dataclass, field

from ..data import dex
from ..data.dex import to_id

BOOST_KEYS = ("atk", "def", "spa", "spd", "spe", "accuracy", "evasion")
WEATHERS = ("", "sunnyday", "raindance", "sandstorm", "snow")
WEATHER_ALIAS = {"sunnyday": "sunnyday", "desolateland": "sunnyday", "raindance": "raindance", "primordialsea": "raindance",
                 "sandstorm": "sandstorm", "snow": "snow", "snowscape": "snow", "hail": "snow"}
TERRAINS = ("", "electricterrain", "psychicterrain", "grassyterrain", "mistyterrain")
SIDE_CONDS = ("tailwind", "reflect", "lightscreen", "auroraveil")


@dataclass
class Mon:
    name: str
    species: str
    level: int = 50
    hp: float = 1.0           # fracción [0,1]
    hp_max: int = 0           # solo conocido en lo propio (o estimado)
    status: str = ""
    boosts: dict = field(default_factory=lambda: {k: 0 for k in BOOST_KEYS})
    types: list = field(default_factory=list)
    orig_types: list = field(default_factory=list)
    tera_type: str | None = None
    terastallized: bool = False
    item: str = ""            # "" = desconocido
    ability: str = ""
    moves: list = field(default_factory=list)       # movimientos conocidos (ids)
    move_pp: list = field(default_factory=list)
    move_disabled: list = field(default_factory=list)
    stats: dict = field(default_factory=dict)
    last_move: str = ""
    acted: bool = False       # ya intentó actuar desde que entró (Fake Out solo funciona antes)
    revealed: bool = False
    fainted: bool = False
    slot: int = -1            # 0/1 si activo
    request_pos: int = -1     # posición en request.side.pokemon

    def set_species(self, species: str):
        self.species = species
        sp = dex.species(species)
        if sp:
            self.orig_types = list(sp["types"])
            if not self.terastallized:
                self.types = list(sp["types"])


class Tracker:
    """Estado público + privado desde la perspectiva de `me` ('p1'|'p2')."""

    def __init__(self, me: str):
        self.me = me
        self.opp = "p2" if me == "p1" else "p1"
        self.mons: dict[str, dict[str, Mon]] = {"p1": {}, "p2": {}}
        self.order: dict[str, list[str]] = {"p1": [], "p2": []}  # orden de aparición (preview)
        self.active: dict[str, list[str | None]] = {"p1": [None, None], "p2": [None, None]}
        self.weather = ""
        self.terrain = ""
        self.trick_room = False
        self.side_cond = {"p1": {}, "p2": {}}   # cond -> turno de inicio
        self.tera_used = {"p1": False, "p2": False}
        self.turn = 0
        self.request: dict | None = None
        self.req_seq = 0
        self.error: str | None = None
        self.winner: str | None | bool = False  # False = no terminada
        self.protect_streak: dict[str, int] = {}
        self.faint_events: list[str] = []

    # ---- helpers ---------------------------------------------------------
    def _mon(self, ident: str) -> Mon | None:
        """ident: 'p1a: Name' | 'p1: Name'."""
        side = ident[:2]
        name = ident.split(": ", 1)[1] if ": " in ident else ident
        return self.mons[side].get(name)

    def _ensure(self, side: str, name: str, species: str | None = None) -> Mon:
        m = self.mons[side].get(name)
        if m is None:
            m = Mon(name=name, species=species or name)
            m.set_species(species or name)
            self.mons[side][name] = m
            self.order[side].append(name)
        return m

    def _claim_preview(self, side: str, name: str, species: str) -> None:
        """Renombra la entrada del Team Preview la primera vez que ese rival sale al campo.

        El preview lo identifica por especie ('Ogerpon-Wellspring', o 'Urshifu-*' si oculta la forma) y la
        batalla por apodo ('Ogerpon', 'Urshifu' o cualquier otro): sin esto aparecería duplicado.
        """
        if name in self.mons[side]:
            return
        unseen = [m for m in self.team(side) if not m.revealed]
        match = (next((m for m in unseen if m.species == species), None)
                 or next((m for m in unseen if m.species.endswith("-*")
                          and (species == m.species[:-2] or species.startswith(m.species[:-1]))), None))
        if match is None:
            return
        self.order[side][self.order[side].index(match.name)] = name     # conserva el orden del preview
        self.mons[side][name] = self.mons[side].pop(match.name)
        match.name = name

    @staticmethod
    def _hp(txt: str):
        txt = txt.split(" ")
        status = txt[1] if len(txt) > 1 else ""
        if txt[0] == "0":
            return 0.0, 0, status if status != "fnt" else ""
        cur, _, mx = txt[0].partition("/")
        # Champions (Showdown master) añade el color de la barra en los umbrales: «50/100g», «20/100r».
        mx = mx.rstrip("gyr") or "100"
        return float(cur) / max(float(mx), 1.0), int(mx), status

    def _set_hp(self, m: Mon, txt: str):
        frac, mx, status = self._hp(txt)
        m.hp = frac
        if mx and mx != 100 and not m.hp_max:
            m.hp_max = mx
        m.status = status
        m.fainted = frac <= 0

    # ---- ingestión -------------------------------------------------------
    def feed(self, lines: list[str]) -> None:
        for line in lines:
            if line.startswith("|request|"):
                self._on_request(line[9:])
            elif line.startswith("|error|"):
                self.error = line[7:]
            elif line.startswith("|"):
                self._on_log(line)

    def _on_request(self, payload: str):
        if not payload:
            return
        req = json.loads(payload)
        self.req_seq += 1
        self.request = req
        side = req.get("side")
        if not side:
            return
        for pos, p in enumerate(side["pokemon"]):
            name = p["ident"].split(": ", 1)[1]
            species = p["details"].split(",")[0]
            m = self._ensure(self.me, name, species)
            if m.species != species:
                m.set_species(species)
            m.request_pos = pos
            hp, mx, st = self._hp(p["condition"])
            m.hp, m.hp_max, m.status = hp, mx, st
            m.fainted = hp <= 0
            m.item = p.get("item") or ""
            m.ability = p.get("ability") or p.get("baseAbility") or ""
            m.stats = {**p.get("stats", {}), "hp": mx}
            m.moves = [to_id(x) for x in p["moves"]]
            if p.get("teraType"):
                m.tera_type = p["teraType"]
            m.terastallized = bool(p.get("terastallized"))
            if m.terastallized:
                m.types = [m.tera_type]
            m.revealed = True
        # PP/disabled de los activos
        for i, a in enumerate(req.get("active") or []):
            nm = self.active[self.me][i]
            m = self.mons[self.me].get(nm) if nm else None
            if m and a.get("moves"):
                ids = [to_id(x.get("id", x.get("move", ""))) for x in a["moves"]]
                m.move_pp = [x.get("pp", 1) for x in a["moves"]]
                m.move_disabled = [bool(x.get("disabled")) for x in a["moves"]]
                m.move_ids_active = ids  # type: ignore[attr-defined]

    def _on_log(self, line: str):
        parts = line.split("|")
        tag = parts[1]
        a = parts[2:]
        if tag == "poke":
            side, details = a[0], a[1]
            species = details.split(",")[0]
            if side == self.opp:
                m = self._ensure(side, species, species)
        elif tag in ("switch", "drag"):
            ident, details, hp = a[0], a[1], a[2]
            side = ident[:2]
            name = ident.split(": ", 1)[1]
            species = details.split(",")[0]
            if side == self.opp:
                self._claim_preview(side, name, species)
            m = self._ensure(side, name, species)
            if m.species != species:
                m.set_species(species)
            self._set_hp(m, hp)
            m.revealed = True
            m.last_move = ""   # reseteo del historial
            m.acted = False
            m.boosts = {k: 0 for k in BOOST_KEYS}
            slot = "ab".index(ident[2])
            old = self.active[side][slot]
            if old and old in self.mons[side]:
                self.mons[side][old].slot = -1
            self.active[side][slot] = name
            m.slot = slot
            self.protect_streak[ident] = 0
        elif tag == "detailschange" or tag == "-formechange":
            m = self._mon(a[0])
            if m:
                m.set_species(a[1].split(",")[0])
                form = dex.species(m.species) or {}
                if (form.get("item") or m.species.startswith("Terapagos-")) and len(form.get("abilities", [])) == 1:
                    m.ability = to_id(form["abilities"][0])
        elif tag == "move":
            m = self._mon(a[0])
            if m:
                mid = to_id(a[1])
                m.last_move = mid
                if not any(x.startswith("[from] ability:") for x in a):     # rebotado o copiado: no gasta turno
                    m.acted = True
                if a[0][:2] == self.opp and mid not in m.moves:
                    m.moves.append(mid)
        elif tag == "cant":
            # flinch, sueño, parálisis...: también gasta el primer turno. Con '[of]' el que actuaba es ese.
            m = self._mon(next((x[5:] for x in a if x.startswith("[of] ")), a[0]))
            if m:
                m.acted = True
        elif tag == "swap":         # Ally Switch: a[1] es el hueco nuevo del que se mueve
            s = a[0][:2]
            name = a[0].split(": ", 1)[1]
            new = int(a[1])
            if name in self.active[s]:
                old = self.active[s].index(name)
                self.active[s][old], self.active[s][new] = self.active[s][new], self.active[s][old]
                for i, n in enumerate(self.active[s]):
                    if n:
                        self.mons[s][n].slot = i
        elif tag in ("-damage", "-heal", "-sethp"):
            m = self._mon(a[0])
            if m:
                self._set_hp(m, a[1])
        elif tag == "faint":
            m = self._mon(a[0])
            if m:
                m.hp, m.fainted, m.slot = 0.0, True, -1
                self.faint_events.append(a[0][:2])
                s = a[0][:2]
                i = "ab".index(a[0][2])
                if self.active[s][i] == a[0].split(": ", 1)[1]:
                    self.active[s][i] = None
        elif tag == "-status":
            m = self._mon(a[0])
            if m:
                m.status = a[1]
        elif tag == "-curestatus":
            m = self._mon(a[0])
            if m:
                m.status = ""
        elif tag in ("-boost", "-unboost"):
            m = self._mon(a[0])
            if m and a[1] in m.boosts:
                m.boosts[a[1]] = max(-6, min(6, m.boosts[a[1]] + (1 if tag == "-boost" else -1) * int(a[2])))
        elif tag == "-setboost":
            m = self._mon(a[0])
            if m and a[1] in m.boosts:
                m.boosts[a[1]] = int(a[2])
        elif tag in ("-clearboost", "-clearnegativeboost", "-clearpositiveboost"):
            m = self._mon(a[0])
            if m:
                for k in m.boosts:
                    if (tag == "-clearboost" or (tag == "-clearnegativeboost" and m.boosts[k] < 0)
                            or (tag == "-clearpositiveboost" and m.boosts[k] > 0)):
                        m.boosts[k] = 0
        elif tag == "-copyboost":     # Psych Up / Costar: el primero copia los cambios del segundo
            m, src = self._mon(a[0]), self._mon(a[1])
            if m and src:
                m.boosts = dict(src.boosts)
        elif tag == "-swapboost":     # Heart Swap (todos) / Power Swap / Guard Swap (los indicados)
            m, other = self._mon(a[0]), self._mon(a[1])
            stats = [s.strip() for s in a[2].split(",")] if len(a) > 2 and a[2] and not a[2].startswith("[") else list(BOOST_KEYS)
            if m and other:
                for k in stats:
                    if k in m.boosts:
                        m.boosts[k], other.boosts[k] = other.boosts[k], m.boosts[k]
        elif tag == "-invertboost":   # Topsy-Turvy
            m = self._mon(a[0])
            if m:
                m.boosts = {k: -v for k, v in m.boosts.items()}
        elif tag == "-clearallboost":
            for s in self.mons.values():
                for m in s.values():
                    m.boosts = {k: 0 for k in BOOST_KEYS}
        elif tag == "-weather":
            self.weather = WEATHER_ALIAS.get(to_id(a[0]), "")
        elif tag == "-fieldstart":
            c = to_id(a[0].replace("move: ", ""))
            if c == "trickroom":
                self.trick_room = True
            elif c.endswith("terrain"):
                self.terrain = c
        elif tag == "-fieldend":
            c = to_id(a[0].replace("move: ", ""))
            if c == "trickroom":
                self.trick_room = False
            elif c.endswith("terrain"):
                self.terrain = ""
        elif tag == "-sidestart":
            c = to_id(a[1].replace("move: ", ""))
            self.side_cond[a[0][:2]][c] = self.turn
        elif tag == "-sideend":
            self.side_cond[a[0][:2]].pop(to_id(a[1].replace("move: ", "")), None)
        elif tag == "-terastallize":
            m = self._mon(a[0])
            if m:
                m.terastallized, m.tera_type = True, a[1]
                m.types = [a[1]]
            self.tera_used[a[0][:2]] = True
        elif tag == "-mega":
            # Champions: la megaevolución ocupa el lugar del teracristal (un mecanismo por combate y jugador).
            # La especie nueva llega con «detailschange».
            m = self._mon(a[0])
            if m:
                m.item = to_id(a[2]) if len(a) > 2 and a[2] else m.item
            self.tera_used[a[0][:2]] = True
        elif tag == "-item":
            m = self._mon(a[0])
            if m:
                m.item = to_id(a[1])
        elif tag == "-enditem":
            m = self._mon(a[0])
            if m:
                m.item = "none"
        elif tag == "-ability":
            m = self._mon(a[0])
            if m:
                m.ability = to_id(a[1])
                # Showdown announces each component of As One separately.
                if m.species in ("Calyrex-Ice", "Calyrex-Shadow") and m.ability in (
                        "asone", "unnerve", "chillingneigh", "grimneigh"):
                    m.ability = "asoneglastrier" if m.species == "Calyrex-Ice" else "asonespectrier"
        elif tag == "-endability":
            m = self._mon(a[0])
            if m:
                m.ability = "none"
        elif tag == "turn":
            self.turn = int(a[0])
        elif tag == "win":
            self.winner = a[0]
        elif tag == "tie":
            self.winner = None

    # ---- consultas -------------------------------------------------------
    def team(self, side: str) -> list[Mon]:
        return [self.mons[side][n] for n in self.order[side]]

    def alive_count(self, side: str) -> int:
        """Vivos de los 4 elegidos (cada jugador lleva 4)."""
        return max(0, 4 - sum(1 for m in self.mons[side].values() if m.fainted))

    def hp_total(self, side: str) -> float:
        """Suma de fracciones de PS de los 4 elegidos (si no se conocen, de los vistos)."""
        mons = list(self.mons[side].values())
        if side == self.me and self.request and self.request.get("side"):
            mons = [self.mons[side][p["ident"].split(": ", 1)[1]] for p in self.request["side"]["pokemon"]]
        return sum(m.hp for m in mons)
