import random
import time
import numpy as np
import pytest
from vgc_ai.agents.heuristic import HeuristicAgent
from vgc_ai.agents.mcts import FRESH, MCTSAgent
from vgc_ai.data.store import Store
from vgc_ai.sim.actions import (N_ACT, PASS, SW0, TERA_LO, build_masks, conditional_b, decode_slot, random_action,
                                to_choice)
from vgc_ai.sim.battle import Battle, Bridge
from vgc_ai.sim.damage import Field, damage_fraction, est_stats, effectiveness
from vgc_ai.sim.obs import OBS_DIM, OBS_DIMS, _mon_dict, damage_table, encode
from vgc_ai.sim.rewards import RewardTracker
from vgc_ai.sim.tracker import EFFECTS, SIDE_CONDS, Tracker


def play(bridge, pool, seed, rng, hook=None):
    bt = Battle(bridge, pool[seed % len(pool)][1], pool[(seed + 7) % len(pool)][1], seed=[seed, 1, 2, 3])
    n = 0
    while not bt.ended and n < 300:
        acts = {}
        for s, m in bt.pending().items():
            obs, m2 = encode(bt.tr[s])
            assert obs.shape == (OBS_DIM,) and np.isfinite(obs).all()
            acts[s] = random_action(m2, rng)
            if hook:
                hook(bt, s, m2, acts[s])
        bt.submit(acts)
        n += 1
    return bt


def test_full_games_no_protocol_desync(bridge, pool):
    rng = np.random.default_rng(0)
    for g in range(15):
        bt = play(bridge, pool, g, rng)
        assert bt.ended and bt.fallbacks == 0, f"game {g}: fallbacks={bt.fallbacks}"
        bt.close()


def test_preview_mask_and_choice(bridge, pool):
    bt = Battle(bridge, pool[0][1], pool[1][1])
    m = build_masks(bt.tr["p1"])
    assert m["kind"] == "preview" and m["pick"].sum() == 6 and m["k"] == 4
    assert to_choice(bt.tr["p1"], "preview", [0, 2, 4, 5]) == "team 1356"
    bt.close()


def test_masks_never_empty_and_conditional(bridge, pool):
    rng = np.random.default_rng(1)

    def hook(bt, s, m, act):
        if m["kind"] != "preview":
            assert m["a"].sum() > 0 and m["b"].sum() > 0
            a, b = act
            assert m["a"][a] == 1
            assert conditional_b(m["b"], a, m["ctx"])[b] == 1
    for g in range(5):
        play(bridge, pool, 100 + g, rng, hook).close()


def test_decode_targets():
    act = {"moves": [{"target": "normal"}, {"target": "self"}, {"target": "adjacentAlly"}, {"target": "allAdjacentFoes"}]}
    assert decode_slot(0 * 4 + 1, act, 0) == "move 1 1"
    assert decode_slot(1 * 4 + 0, act, 0) == "move 2"
    assert decode_slot(2 * 4 + 3, act, 0) == "move 3 -2"
    assert decode_slot(2 * 4 + 3, act, 1) == "move 3 -1"
    assert decode_slot(16 + 0 * 4 + 2, act, 0) == "move 1 2 terastallize"
    assert decode_slot(SW0 + 1, act, 0) == "switch 4" and decode_slot(PASS, None, 0) == "pass"


def test_double_tera_and_same_switch_blocked():
    mb = np.ones(N_ACT, np.float32)
    ctx = np.zeros(1, np.float32)
    assert conditional_b(mb, 20, ctx)[16:32].sum() == 0
    assert conditional_b(mb, SW0, ctx)[SW0] == 0 and conditional_b(mb, SW0, ctx)[SW0 + 1] == 1


def test_damage_calc_sanity():
    def mon(sp, types, tera=None):
        return {"species": sp, "stats": est_stats(sp), "boosts": {}, "types": types, "tera": tera, "status": "", "ability": "", "item": "", "hp_max": est_stats(sp)["hp"]}
    inc, flu = mon("incineroar", ["Fire", "Dark"]), mon("fluttermane", ["Ghost", "Fairy"])
    assert effectiveness("Fire", ["Water"]) == 0.5 and effectiveness("Ground", ["Flying"]) == 0
    assert damage_fraction("knockoff", inc, flu) > damage_fraction("flareblitz", inc, flu) * 0.5
    assert damage_fraction("earthquake", inc, mon("rotom", ["Electric", "Flying"])) == 0
    assert damage_fraction("protect", inc, flu) == 0
    assert damage_fraction("closecombat", inc, flu) == 0  # Fighting no afecta a Ghost


@pytest.mark.parametrize("preview, name, species", [
    ("Urshifu-*", "Urshifu", "Urshifu-Rapid-Strike"),            # forma oculta en el preview
    ("Urshifu-*", "Urshifu", "Urshifu"),
    ("Zamazenta-Crowned", "Zamazenta", "Zamazenta-Crowned"),
    ("Ogerpon-Wellspring", "Ogerpon", "Ogerpon-Wellspring"),     # el apodo por defecto es la especie base
    ("Incineroar", "Michi", "Incineroar"),                       # apodo libre
])
def test_opponent_switch_reuses_preview_entry(preview, name, species):
    tr = Tracker("p1")
    tr.feed(["|poke|p2|Amoonguss, L50, F|", f"|poke|p2|{preview}, L50|"])
    tr.feed([f"|switch|p2a: {name}|{species}, L50|100/100"])
    amoonguss, mon = tr.team("p2")                               # dos entradas y en el orden del preview
    assert amoonguss.species == "Amoonguss" and not amoonguss.revealed
    assert (mon.name, mon.species, mon.revealed, mon.slot) == (name, species, True, 0)
    tr.feed([f"|-damage|p2a: {name}|40/100", "|switch|p2a: Amoonguss|Amoonguss, L50, F|100/100",
             f"|switch|p2b: {name}|{species}, L50|40/100"])
    assert len(tr.team("p2")) == 2 and mon.slot == 1 and mon.hp == 0.4


def test_opponent_forms_are_not_duplicated_in_real_battle(bridge):
    def pack(mons):
        return "]".join(f"{s}||{item}|{ab}|{mv},protect|Serious|84,84,84,84,84,84||||50|,,,,,Water" for s, item, ab, mv in mons)

    forms = [("Urshifu-Rapid-Strike", "focussash", "unseenfist", "surgingstrikes"),
             ("Ogerpon-Wellspring", "wellspringmask", "waterabsorb", "ivycudgel"),
             ("Calyrex-Shadow", "lifeorb", "asonespectrier", "astralbarrage"),
             ("Indeedee-F", "safetygoggles", "psychicsurge", "followme")]
    rest = [("Incineroar", "sitrusberry", "intimidate", "knockoff"), ("Amoonguss", "leftovers", "regenerator", "spore")]
    team = pack(forms + rest)
    expected = sorted(m[0] for m in forms + rest)
    for order in ([0, 1, 2, 3], [2, 3, 0, 1]):                   # cada forma sale de inicio en una de las dos
        bt = Battle(bridge, team, team, seed=[1, 2, 3, 4])
        bt.submit({"p1": order, "p2": order})
        opp = bt.tr["p1"].team("p2")
        assert len(opp) == 6
        leads = [bt.tr["p1"].mons["p2"][n] for n in bt.tr["p1"].active["p2"]]
        assert [m.species for m in leads] == [forms[i][0] for i in order[:2]]
        assert sorted(m.species for m in opp if m.revealed) == sorted(forms[i][0] for i in order[:2])
        assert all(m.species in expected or m.species.endswith("-*") for m in opp)
        bt.close()


def test_rewards_terminal_and_faint(bridge, pool):
    rng = np.random.default_rng(2)
    bt = Battle(bridge, pool[3][1], pool[4][1], seed=[3, 3, 3, 3])
    rt = RewardTracker(bt.tr["p1"])
    tot = 0.0
    while not bt.ended:
        acts = {s: random_action(m, rng) for s, m in bt.pending().items()}
        bt.submit(acts)
        tot += rt.step(False)
    assert bt.tr["p1"].winner is not False
    assert rt.terminal() in (-1.0, 0.0, 1.0)
    bt.close()


def pack(mons):
    """Equipo en formato empaquetado: [(especie, objeto, habilidad, 'mov1,mov2'), ...]."""
    return "]".join(f"{s}||{item}|{ab}|{mv}|Serious|84,84,84,84,84,84||||50|,,,,,Water" for s, item, ab, mv in mons)


def start(bridge, p1, p2):
    bt = Battle(bridge, pack(p1), pack(p2), seed=[1, 2, 3, 4])
    bt.submit({"p1": [0, 1, 2, 3], "p2": [0, 1, 2, 3]})
    return bt


def mv(i, t=0):
    return i * 4 + t


BENCH = [("Amoonguss", "leftovers", "regenerator", "protect"), ("Incineroar", "sitrusberry", "blaze", "protect")]
FILLER = [("Garchomp", "", "roughskin", "protect"), ("Rotom", "", "levitate", "protect"), *BENCH]


def test_hidden_rejection_asks_the_agent_again(bridge):
    """Imprison oculto: la petición no marca el Protect del segundo activo, Showdown lo rechaza y ese lado vuelve a decidir."""
    jailer = [("Hatterene", "", "healer", "imprison,protect,calmmind"), ("Snorlax", "", "thickfat", "protect,curse"), *BENCH]
    victim = [("Garchomp", "", "roughskin", "protect,swordsdance"), ("Rotom", "", "levitate", "protect,nastyplot"), *BENCH]
    bt = start(bridge, jailer, victim)
    bt.submit({"p1": (mv(0), mv(1)), "p2": (mv(1), mv(1))})          # Imprison / boosts
    assert build_masks(bt.tr["p2"])["b"][mv(0)]                       # la máscara no podía saberlo
    bt.submit({"p1": (mv(2), mv(1)), "p2": (mv(1), mv(0))})          # p2 intenta el Protect bloqueado
    assert bt.rejected == {"p1": 0, "p2": 1} and bt.illegal == {"p1": 0, "p2": 0}
    assert bt.tr["p1"].turn == bt.tr["p2"].turn == 2                  # el turno espera la jugada corregida
    again = bt.pending()
    assert list(again) == ["p2"] and not again["p2"]["b"][mv(0)] and again["p2"]["b"][mv(1)]
    bt.submit({"p2": (mv(1), mv(1))})
    assert bt.tr["p1"].turn == bt.tr["p2"].turn == 3 and list(bt.pending()) == ["p1", "p2"]
    assert bt.tr["p2"].team("p2")[0].boosts["atk"] == 4               # dos Danza Espada: se jugó lo elegido
    bt.submit({"p1": (mv(2), mv(1)), "p2": (mv(1), mv(1))})
    assert bt.fallbacks == 1 and bt.tr["p1"].turn == 4
    bt.close()


def test_hidden_and_forbidden_rejections_in_the_same_turn(bridge):
    jailer = [("Hatterene", "", "healer", "imprison,protect,calmmind"), ("Snorlax", "", "thickfat", "protect,curse"), *BENCH]
    victim = [("Garchomp", "", "roughskin", "protect,swordsdance"), ("Rotom", "", "levitate", "protect,nastyplot"), *BENCH]
    bt = start(bridge, jailer, victim)
    bt.submit({"p1": (mv(0), mv(1)), "p2": (mv(1), mv(1))})
    bt.submit({"p1": (SW0, SW0), "p2": (mv(1), mv(0))})
    assert bt.illegal == {"p1": 1, "p2": 0} and bt.rejected == {"p1": 1, "p2": 1}
    assert list(bt.pending()) == ["p2"]                               # p1 ya tiene su opción por defecto
    bt.submit({"p2": (mv(1), mv(1))})
    assert bt.tr["p1"].turn == bt.tr["p2"].turn == 3 and list(bt.pending()) == ["p1", "p2"]
    bt.close()


def test_forbidden_choice_counts_as_illegal_and_the_turn_goes_on(bridge):
    bt = start(bridge, FILLER, FILLER)
    bt.submit({"p1": (SW0, SW0), "p2": (mv(0), mv(0))})               # el mismo relevo para los dos huecos
    assert bt.illegal == bt.rejected == {"p1": 1, "p2": 0} and bt.tr["p1"].turn == bt.tr["p2"].turn == 2
    assert list(bt.pending()) == ["p1", "p2"]
    bt.close()


def test_only_ally_support_left_with_a_fainted_ally_is_legal(bridge):
    """Con el compañero debilitado y sin relevos, un Pokémon que solo tiene Refuerzo puede elegirlo: pasar no está permitido."""
    lone = [("Incineroar", "", "blaze", "helpinghand"), *[(s, "", "", "memento") for s in ("Garchomp", "Rotom", "Amoonguss")]]
    bt = start(bridge, lone, [(s, "", "", "calmmind") for s in ("Hatterene", "Snorlax", "Garchomp", "Rotom")])
    for _ in range(12):
        m = bt.pending()
        acts = {s: random_action(x, np.random.default_rng(0)) for s, x in m.items()}
        if "p1" in m and m["p1"]["kind"] == "move" and m["p1"]["b"][PASS]:
            break
        if "p1" in m and m["p1"]["kind"] == "move":
            acts["p1"] = (mv(0, 3), mv(0, 1))                         # Refuerzo y Legado
        bt.submit(acts)
    assert np.flatnonzero(m["p1"]["a"]).tolist() == [mv(0, 3)] and to_choice(bt.tr["p1"], "move", (mv(0, 3), PASS)) == "move 1 -2, pass"
    turn = bt.tr["p1"].turn
    bt.submit({**acts, "p1": (mv(0, 3), PASS)})
    assert bt.fallbacks == 0 and bt.tr["p1"].turn == turn + 1
    bt.close()


def test_silent_simulator_is_closed_instead_of_waiting_forever():
    bridge = Bridge(timeout=1)
    with pytest.raises(RuntimeError, match="no respondió"):
        bridge.recv()                                                 # no se ha pedido nada: nunca contestará
    bridge.close()
    assert bridge.proc.poll() is not None                             # sin proceso huérfano
    idle = Bridge(timeout=1)
    time.sleep(1.6)                                                   # un agente lento no es un simulador bloqueado
    idle.send(cmd="ping")
    assert idle.recv()["ev"] == "pong"
    idle.close()


def test_commander_slot_only_passes(bridge):
    duo = [("Dondozo", "", "unaware", "protect,wavecrash"), ("Tatsugiri", "", "commander", "protect,muddywater"), *BENCH]
    bt = start(bridge, duo, FILLER)
    m = build_masks(bt.tr["p1"])
    assert bt.tr["p1"].request["side"]["pokemon"][1]["commanding"]
    assert list(np.flatnonzero(m["b"])) == [PASS]
    for _ in range(3):
        bt.submit({"p1": (mv(0), PASS), "p2": (mv(0), mv(0))})
    assert bt.fallbacks == 0 and bt.tr["p1"].turn == 4
    bt.close()


def test_ally_switch_swaps_slots_in_tracker(bridge):
    swappers = [("Dusclops", "", "pressure", "allyswitch,protect"), ("Torkoal", "", "shellarmor", "protect,bodypress"), *BENCH]
    bt = start(bridge, swappers, FILLER)
    bt.submit({"p1": (mv(0), mv(0)), "p2": (mv(0), mv(0))})
    assert [p["ident"].split(": ")[1] for p in bt.tr["p1"].request["side"]["pokemon"][:2]] == ["Torkoal", "Dusclops"]
    for tr in bt.tr.values():
        assert tr.active["p1"] == ["Torkoal", "Dusclops"]
        assert [tr.mons["p1"][n].slot for n in tr.active["p1"]] == [0, 1]
    assert bt.fallbacks == 0
    bt.close()


def test_heuristic_committed_damage_is_an_hp_fraction(bridge):
    atk = [("Garchomp", "", "roughskin", "dragonrush,liquidation,protect"), ("Rotom", "", "levitate", "protect"), *BENCH]
    bt = start(bridge, atk, FILLER)
    tr = bt.tr["p1"]
    me, foe = _mon_dict(tr.mons["p1"]["Garchomp"], True), _mon_dict(tr.mons["p2"]["Garchomp"], False)
    agent = HeuristicAgent()
    rush = damage_fraction("dragonrush", me, foe, tr.weather, 1) * 0.75        # precisión del 75 %
    assert agent._committed(tr, mv(0, 1)) == (0, pytest.approx(rush))
    water = damage_fraction("liquidation", me | {"tera": "Water"}, foe, tr.weather, 1)
    assert agent._committed(tr, TERA_LO + mv(1, 2)) == (1, pytest.approx(
        damage_fraction("liquidation", me | {"tera": "Water"}, _mon_dict(tr.mons["p2"]["Rotom"], False), tr.weather, 1)))
    assert agent._committed(tr, TERA_LO + mv(1, 1)) == (0, pytest.approx(water))
    assert agent._committed(tr, mv(2)) is None and agent._committed(tr, SW0) is None
    bt.close()


def test_damage_with_terrain_and_screens():
    """Multiplicadores de campos y pantallas en dobles (tarea 41), contrastados con Showdown."""
    def mon(sp, types, **kw):
        s = est_stats(sp)
        return {"species": sp, "stats": s, "boosts": {k: 0 for k in ("atk", "def", "spa", "spd")}, "types": types,
                "orig_types": types, "tera": None, "status": "", "ability": "", "item": "", "hp_max": s["hp"], **kw}
    ground, air = mon("snorlax", ["Normal"]), mon("staraptor", ["Normal", "Flying"])

    def ratio(move, terrain="", *screens, atk=ground, dfn=ground, targets=1):
        return damage_fraction(move, atk, dfn, "", targets, Field(terrain, frozenset(screens))) / damage_fraction(move, atk, dfn)
    boost, wall = pytest.approx(1.3, abs=1e-3), pytest.approx(2 / 3, abs=1e-3)
    for move, terrain in (("thunderbolt", "electricterrain"), ("energyball", "grassyterrain"), ("psychic", "psychicterrain")):
        assert ratio(move, terrain) == boost and ratio(move, "mistyterrain") == 1
        assert ratio(move, terrain, atk=air) == 1                     # quien ataca no toca el suelo
    assert ratio("dragonclaw", "mistyterrain") == 0.5 and ratio("dragonclaw", "mistyterrain", dfn=air) == 1
    assert ratio("earthquake", "grassyterrain") == 0.5
    assert ratio("extremespeed", "psychicterrain") == 0 and ratio("extremespeed", "psychicterrain", dfn=air) == 1
    assert ratio("expandingforce", "psychicterrain") == pytest.approx(1.95, abs=1e-3)
    assert ratio("expandingforce", "psychicterrain", targets=2) == pytest.approx(1.95 * 0.75, abs=1e-3)
    assert ratio("risingvoltage", "electricterrain") == pytest.approx(2.6, abs=1e-3)
    assert ratio("bodyslam", "", "reflect") == wall and ratio("bodyslam", "", "lightscreen", "tailwind") == 1
    assert ratio("thunderbolt", "", "lightscreen") == wall
    assert ratio("thunderbolt", "", "lightscreen", "auroraveil") == wall                 # no se acumulan
    assert ratio("bodyslam", "", "reflect", atk=ground | {"ability": "infiltrator"}) == 1
    assert ratio("brickbreak", "", "reflect") == 1 and ratio("wickedblow", "", "reflect") == 1


def test_heuristic_uses_terrain_and_networks_keep_the_old_damage(bridge):
    psy = [("Indeedee", "", "innerfocus", "expandingforce,fakeout,protect"), ("Rotom", "", "levitate", "protect"), *BENCH]
    bt = start(bridge, psy, FILLER)
    tr = bt.tr["p1"]
    masks, table = build_masks(tr), damage_table(tr)
    new, old = HeuristicAgent(), HeuristicAgent(fields=False)
    before, after = old.score_slots(tr, masks)[0], new.score_slots(tr, masks)[0]
    ghost = [mv(1, 2), TERA_LO + mv(1, 2)]                            # Sorpresa a Rotom, inmune: antes sumaba 0,7
    assert after[mv(1, 2)] < 0 < before[mv(1, 2)]
    assert np.allclose(np.delete(after, ghost), np.delete(before, ghost), atol=1e-6)                  # lo demás no cambia sin campo
    tr.terrain = "psychicterrain"
    before, after = old.score_slots(tr, masks)[0], new.score_slots(tr, masks)[0]
    assert after[mv(0, 1)] > before[mv(0, 1)]                         # Vasta Fuerza, más fuerte y a los dos
    assert after[mv(1, 1)] < 0 < before[mv(1, 1)]                     # Sorpresa, bloqueada por el Campo Psíquico
    assert np.array_equal(damage_table(tr), table)                    # entrada de las redes, como se entrenaron
    assert not MCTSAgent(store=Store("sqlite:///:memory:")).fields
    bt.close()


def test_fake_out_only_on_first_action_after_switching_in(bridge):
    cats = [("Incineroar", "", "blaze", "fakeout,protect"), ("Rotom", "", "levitate", "protect,nastyplot"), *BENCH]
    slow = [("Snorlax", "", "thickfat", "fakeout,curse"), ("Garchomp", "", "roughskin", "protect,swordsdance"), *BENCH]

    def fresh(bt, side):
        agent = MCTSAgent(store=Store("sqlite:///:memory:"))
        model, st, index = agent._build(bt.tr[side], random.Random(0))
        return {n: st.mut[index[n]][FRESH] for n in bt.tr[side].active[side]}

    bt = start(bridge, cats, slow)
    assert fresh(bt, "p1") == {"Incineroar": 1, "Rotom": 1}
    bt.submit({"p1": (mv(0, 1), mv(1)), "p2": (mv(0, 1), mv(1))})    # Fake Out de Incineroar flinchea a Snorlax
    assert fresh(bt, "p1") == {"Incineroar": 0, "Rotom": 0}
    assert fresh(bt, "p2") == {"Snorlax": 0, "Garchomp": 0}           # flinchear también gasta el primer turno
    assert HeuristicAgent().score_slots(bt.tr["p2"], build_masks(bt.tr["p2"]))[0][mv(0, 1)] < -1
    bt.submit({"p1": (SW0, mv(0)), "p2": (mv(1), mv(0))})             # entra Amoonguss
    assert fresh(bt, "p1") == {"Amoonguss": 1, "Rotom": 0}
    assert bt.fallbacks == 0
    bt.close()


def test_copilot_names_the_target_and_shares_only_what_it_saw():
    """14: el texto dice a quién se ataca; la foto para la explicación lleva solo lo revelado del rival."""
    from vgc_ai.serve.session import describe, snapshot
    tr = Tracker("p1")
    tr.feed(["|switch|p1a: Garchomp|Garchomp, L50|100/100", "|switch|p1b: Flutter|Flutter Mane, L50|100/100",
             "|switch|p2a: Kingambit|Kingambit, L50|100/100", "|switch|p2b: Sneasler|Sneasler, L50|100/100",
             "|-start|p1b: Flutter|protosynthesisspe", "|-weather|RainDance", "|-sidestart|p2: x|move: Tailwind"])
    pokes = [{"details": d + ", L50"} for d in ("Garchomp", "Flutter Mane", "Incineroar", "Rillaboom")]
    slot = {"moves": [{"move": "Dragon Claw"}, {"move": "Pollen Puff"}, {"move": "Protect"}]}
    tr.request = {"side": {"pokemon": pokes}, "active": [{**slot, "canMegaEvo": True}, slot]}
    assert describe(tr, "move", (2, 7)) == "Garchomp: Dragon Claw a Sneasler | Flutter Mane: Pollen Puff a su aliado Garchomp"
    assert describe(tr, "move", (16 + 1, 8)) == "Garchomp: Dragon Claw a Kingambit y megaevoluciona | Flutter Mane: Protect"
    assert describe(tr, "move", (32, 34)) == "Garchomp: cambiar a Incineroar | Flutter Mane: —"
    seen = snapshot(tr)
    assert seen["mine"]["active"] == ["Garchomp", "Flutter"] and seen["foes"]["conditions"] == ["tailwind"] and seen["weather"]
    assert seen["mine"]["mons"]["Flutter"]["paradox"] == "protosynthesisspe"
    assert seen["foes"]["mons"]["Kingambit"]["moves"] == [] and seen["foes"]["mons"]["Kingambit"]["item"] == ""
    tr.feed(["|-end|p1b: Flutter|Protosynthesis"])
    assert snapshot(tr)["mine"]["mons"]["Flutter"]["paradox"] == ""


def test_boost_copy_swap_invert_and_positive_clear():
    """Psych Up, Costar, Heart/Power Swap, Topsy-Turvy y Spectral Thief (hallazgo de la tarea 22)."""
    tr = Tracker("p1")
    tr.feed(["|switch|p1a: Calyrex|Calyrex-Shadow, L50|100/100", "|switch|p2a: Ogerpon|Ogerpon-Hearthflame, L50, F|100/100",
             "|switch|p2b: Bolt|Raging Bolt, L50|100/100",
             "|-boost|p1a: Calyrex|spa|2", "|-boost|p2a: Ogerpon|atk|1", "|-unboost|p2b: Bolt|spe|1"])
    tr.feed(["|-copyboost|p1a: Calyrex|p2a: Ogerpon|[from] move: Psych Up"])
    cal, oge, bolt = (tr.mons[s][n] for s, n in (("p1", "Calyrex"), ("p2", "Ogerpon"), ("p2", "Bolt")))
    assert cal.boosts["atk"] == 1 and cal.boosts["spa"] == 0
    tr.feed(["|-swapboost|p1a: Calyrex|p2b: Bolt|atk, spe|[from] move: Power Swap"])
    assert (cal.boosts["atk"], cal.boosts["spe"], bolt.boosts["atk"], bolt.boosts["spe"]) == (0, -1, 1, 0)
    tr.feed(["|-swapboost|p1a: Calyrex|p2a: Ogerpon|[from] move: Heart Swap"])
    assert cal.boosts["atk"] == 1 and cal.boosts["spe"] == 0 and oge.boosts["spe"] == -1 and oge.boosts["atk"] == 0
    tr.feed(["|-invertboost|p2a: Ogerpon|[from] move: Topsy-Turvy"])
    assert oge.boosts["spe"] == 1
    tr.feed(["|-boost|p1a: Calyrex|def|2", "|-unboost|p1a: Calyrex|spd|1",
             "|-clearpositiveboost|p1a: Calyrex|p2b: Bolt|move: Spectral Thief"])
    assert (cal.boosts["atk"], cal.boosts["def"], cal.boosts["spd"]) == (0, 0, -1)


def test_tracker_matches_simulator_state(bridge):
    """Contraste con el estado real de Showdown (22): formas, PS, estados, cambios, Tera, campo y lados."""
    from vgc_ai.sim.verify import run
    r = run(games=12, agent="random", seed=5)
    assert r["finished"] == 12 and r["checks"] > 50
    assert r["discrepancies"] == {}, r["examples"]


# ---- efectos temporales y turnos restantes (36) ----------------------------------------------------------------------
def pack_team(mons):
    return "]".join(f"{s}||{item}|{ab}|{mv}|Serious|84,84,84,84,84,84||||50|,,,,,Water" for s, item, ab, mv in mons)


EFFECT_TEAMS = [pack_team(t) for t in (
    [("Grimmsnarl", "lightclay", "prankster", "taunt,reflect,lightscreen,thunderwave"), ("Politoed", "damprock", "drizzle", "perishsong,encore,protect,icywind"),
     ("Whimsicott", "", "prankster", "encore,tailwind,leechseed,substitute"), ("Rillaboom", "terrainextender", "grassysurge", "throatchop,fakeout,uturn,grassyglide"),
     ("Orthworm", "sitrusberry", "eartheater", "shedtail,protect,bodypress,irontail"), ("Torkoal", "heatrock", "drought", "yawn,protect,bodypress,ember")],
    [("Cinderace", "leftovers", "libero", "courtchange,uturn,protect,ember"), ("Scream Tail", "mentalherb", "protosynthesis", "psychicnoise,encore,disable,perishsong"),
     ("Espeon", "", "magicbounce", "batonpass,substitute,yawn,calmmind"), ("Smeargle", "focussash", "owntempo", "batonpass,confuseray,tailwind,trickroom"),
     ("Pelipper", "lifeorb", "drizzle", "tailwind,uturn,protect,watergun"), ("Ninetales-Alola", "lightclay", "snowwarning", "auroraveil,disable,protect,encore")])]


def test_effects_and_clocks_match_simulator(bridge):
    """Equipos que solo usan efectos poco frecuentes: lo que cuenta cada jugador coincide con el estado real."""
    from collections import Counter
    from vgc_ai.sim.verify import compare, truth
    rng, seen, exact = np.random.default_rng(4), Counter(), Counter()
    for g in range(16):
        bt = Battle(bridge, EFFECT_TEAMS[g % 2], EFFECT_TEAMS[(g // 2) % 2], seed=[g + 1, 2, 3, 4])
        for _ in range(60):
            if bt.ended:
                break
            bt.submit({s: random_action(m, rng) for s, m in bt.pending().items()})
            if bt.ended:
                break
            assert not [x for x in compare(bt, truth(bt)) if x[0] in ("efectos", "turnos", "cambios", "lado", "clima", "campo")]
            for tr in bt.tr.values():
                obs, _ = encode(tr)
                assert obs.shape == (OBS_DIM,) and 0 <= obs[OBS_DIMS[1]:].min() and obs[OBS_DIMS[1]:].max() <= 1
                seen.update(e for team in tr.mons.values() for m in team.values() for e in m.effects)
                for where, t in tr.timers.items():
                    low, high = tr.left(t)
                    exact[where[1] if isinstance(where, tuple) else where, low == high] += 1
        bt.close()
    assert set(seen) == set(EFFECTS), seen                          # la prueba ejercita todos los efectos
    assert {w for w, _ in exact} == {"weather", "terrain", "trickroom", *SIDE_CONDS}, exact
    assert exact["weather", False] and exact["reflect", False]      # y la duda sobre un objeto rival


def test_hidden_item_leaves_two_possible_durations():
    def rain(item):
        tr = Tracker("p1")
        tr.feed(["|poke|p2|Pelipper, L50|", "|switch|p2a: Pelipper|Pelipper, L50|100/100"] + item +
                ["|-weather|RainDance|[from] ability: Drizzle|[of] p2a: Pelipper", "|turn|1"])
        return tr
    left = lambda tr: tr.left(tr.timers["weather"])
    end = ["|-weather|RainDance|[upkeep]", "|upkeep", "|turn|2"]
    tr = rain([])
    assert left(tr) == (5, 8)
    tr.feed(end)
    assert left(tr) == (4, 7)
    tr.feed(end * 4)
    assert left(tr) == (3, 3)                       # sigue lloviendo tras cinco turnos: llevaba la roca
    assert left(rain(["|-item|p2a: Pelipper|Damp Rock"])) == (8, 8)
    assert left(rain(["|-item|p2a: Pelipper|Life Orb"])) == (5, 5)


def test_taunt_counts_from_the_next_action():
    def taunt(before):
        tr = Tracker("p1")
        tr.feed(["|switch|p1a: A|Amoonguss, L50|100/100", "|switch|p2a: G|Grimmsnarl, L50|100/100", "|turn|1", *before,
                 "|move|p2a: G|Taunt|p1a: A", "|-start|p1a: A|move: Taunt", "|upkeep", "|turn|2"])
        return tr
    remaining = lambda tr: tr.left(tr.mons["p1"]["A"].effects["taunt"])[0]
    assert remaining(taunt([])) == 2 and remaining(taunt(["|move|p1a: A|Pollen Puff|p2a: G"])) == 3
    tr = taunt([])
    tr.feed(["|switch|p1a: B|Incineroar, L50|100/100"])
    assert not tr.mons["p1"]["A"].effects and not tr.mons["p1"]["B"].effects
