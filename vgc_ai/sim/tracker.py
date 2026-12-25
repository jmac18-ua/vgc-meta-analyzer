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
SCREENS = SIDE_CONDS[1:]
# Efectos temporales de un Pokémon que anuncia el registro (36). Se pierden al salir del campo.
EFFECT_TURNS = {"taunt": 3, "encore": 3, "disable": 5, "throatchop": 2, "healblock": 5, "yawn": 2}
EFFECTS = (*EFFECT_TURNS, "perish", "confusion", "substitute", "leechseed")
NOT_PASSED = {"encore", "disable", "yawn"}          # Baton Pass no los transmite
WEATHER_ROCKS = {"sunnyday": "heatrock", "raindance": "damprock", "sandstorm": "smoothrock", "snow": "icyrock"}
LONG = 8                                            # duración con el objeto que la alarga


@dataclass
class Timer:
    """Duración pública de un efecto. `booster` es el objeto que la alargaría a LONG; `base` 0 es permanente."""
    start: int                                      # finales de turno vistos al empezar
    base: int
    booster: str = ""
    setter: tuple | None = None                     # (lado, nombre) de quien lo puso
    item: str = ""                                  # su objeto, si ya se conocía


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
    effects: dict = field(default_factory=dict)     # EFFECTS -> Timer, cuenta de Canto Mortal o True
    paradox: str = ""         # «protosynthesisspa»: estadística que potencia. Fuera de la observación de la red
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
        self.residuals = 0                      # finales de turno (|upkeep)
        self.timers: dict = {}                  # "weather" | "terrain" | "trickroom" | (lado, condición) -> Timer
        self.moved: set = set()                 # (lado, nombre) que ya actuaron este turno
        self.mover: tuple | None = None         # último en usar un movimiento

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
        self._clock(tag, a)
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
            m.paradox = ""
            m.boosts = {k: 0 for k in BOOST_KEYS}
            slot = "ab".index(ident[2])
            old = self.active[side][slot]
            passed = {}
            if old and old in self.mons[side]:
                self.mons[side][old].slot = -1
                passed, self.mons[side][old].effects = self.mons[side][old].effects, {}
                if "[from] Baton Pass" in a:
                    m.boosts = dict(self.mons[side][old].boosts)
            m.effects = ({k: v for k, v in passed.items() if k not in NOT_PASSED} if "[from] Baton Pass" in a else
                         {k: v for k, v in passed.items() if k == "substitute"} if "[from] Shed Tail" in a else {})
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
                m.hp, m.fainted, m.slot, m.effects = 0.0, True, -1, {}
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
        elif tag == "-swapsideconditions":      # Court Change
            self.side_cond["p1"], self.side_cond["p2"] = self.side_cond["p2"], self.side_cond["p1"]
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
        elif tag in ("-start", "-end") and to_id(a[1]).startswith(("protosynthesis", "quarkdrive")):
            m = self._mon(a[0])
            if m:
                m.paradox = to_id(a[1]) if tag == "-start" else ""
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

    def _clock(self, tag: str, a: list[str]):
        """Efectos temporales y su comienzo (36). Va antes del resto: necesita saber quién estaba en el campo."""
        key = lambda ident: (ident[:2], ident.split(": ", 1)[1]) if ": " in ident else None
        name = lambda x: to_id(x.replace("move: ", ""))
        if tag == "upkeep":
            self.residuals += 1
            self.moved.clear()
        elif tag == "move":
            self.mover = key(a[0])
            if not any(x.startswith("[from] ability:") for x in a):
                self.moved.add(self.mover)
        elif tag == "-damage" and "[from] confusion" in a:      # se golpea a sí mismo en lugar de atacar
            self.moved.add(key(a[0]))
        elif tag == "cant":
            self.moved.add(key(next((x[5:] for x in a if x.startswith("[of] ")), a[0])))
        elif tag in ("-start", "-end"):
            m, what = self._mon(a[0]), name(a[1])
            if m is None:
                return
            if what.startswith("perish") and what[6:].isdigit():
                what, left = "perish", int(what[6:])
            else:
                left = True
            if what not in EFFECTS:
                return
            if tag == "-end" or not left:
                m.effects.pop(what, None)
            elif what in EFFECT_TURNS:
                turns, done = EFFECT_TURNS[what], key(a[0]) in self.moved
                if what in ("taunt", "encore"):         # si ya actuó, este turno no cuenta
                    turns += done
                elif what == "disable":
                    turns -= not done or key(a[0]) == self.mover
                elif what == "healblock" and self.mover and self._last(self.mover) == "psychicnoise":
                    turns = 2
                m.effects[what] = Timer(self.residuals, turns)
            else:
                m.effects[what] = left
        elif tag == "-weather":
            w = WEATHER_ALIAS.get(to_id(a[0]), "")
            if not w:
                self.timers.pop("weather", None)
            elif "[upkeep]" not in a:
                forever = to_id(a[0]) in ("desolateland", "primordialsea")
                self._begin("weather", a, 0 if forever else 5, "" if forever else WEATHER_ROCKS[w])
        elif tag in ("-fieldstart", "-fieldend"):
            c = name(a[0])
            where = "terrain" if c.endswith("terrain") else c
            if where in ("terrain", "trickroom"):
                self.timers.pop(where, None)
                if tag == "-fieldstart":
                    self._begin(where, a, 5, "terrainextender" if where == "terrain" else "")
        elif tag in ("-sidestart", "-sideend"):
            c = name(a[1])
            if c in SIDE_CONDS:
                self.timers.pop((a[0][:2], c), None)
                if tag == "-sidestart":
                    self._begin((a[0][:2], c), a, 4 if c == "tailwind" else 5, "" if c == "tailwind" else "lightclay")
        elif tag == "-swapsideconditions":
            flip = {"p1": "p2", "p2": "p1"}
            self.timers = {(flip[k[0]], k[1]) if isinstance(k, tuple) else k: t for k, t in self.timers.items()}

    def _last(self, who: tuple) -> str:
        m = self.mons[who[0]].get(who[1])
        return m.last_move if m else ""

    def _begin(self, where, a: list[str], base: int, booster: str):
        of = next((x[5:] for x in a if x.startswith("[of] ") and ": " in x), None)
        setter = (of[:2], of.split(": ", 1)[1]) if of else self.mover
        m = self.mons[setter[0]].get(setter[1]) if setter else None
        self.timers[where] = Timer(self.residuals, base, booster, setter, m.item if m else "")

    # ---- consultas -------------------------------------------------------
    def left(self, t: Timer | None) -> tuple[int, int]:
        """Turnos que quedan, contando el actual: (mínimo, máximo) según lo que sabe este jugador.

        Difieren solo si quien puso el efecto puede llevar el objeto que lo alarga y todavía no se sabe.
        """
        if t is None:
            return 0, 0
        if not t.base:
            return LONG, LONG
        low = high = t.base
        if t.booster:
            m = self.mons[t.setter[0]].get(t.setter[1]) if t.setter else None
            item = t.item or (m.item if m and m.item != "none" else "")
            if item == t.booster:
                low = high = LONG
            elif not item and not (t.setter and t.setter[0] == self.me and self.request):
                high = LONG
        past = self.residuals - t.start
        if past >= low and t.booster:           # sigue activo pasada la duración normal: llevaba el objeto
            low = high = LONG
        return max(low - past, 0), max(high - past, 0)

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
