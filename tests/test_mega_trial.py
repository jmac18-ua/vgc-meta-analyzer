"""32f · Regla de la red base entrenada con la IA por reglas que megaevoluciona."""
from types import SimpleNamespace

import numpy as np
import pytest

torch = pytest.importorskip("torch")
from vgc_ai.memory import free_mb
from vgc_ai.train import mega_trial, simulate
from vgc_ai.train.model import PolicyValueNet


def match(score, low, illegal=0, used=6):
    return {"pairs": len(score), "games_detail": [{"pair": p, "score": s} for p, s in enumerate(score)], "winrate": sum(score) / len(score),
            "ci95_pair_bootstrap": [low, 1], "rejected": {"a": 5, "b": 0}, "illegal": {"a": illegal, "b": 0},
            "special": {"a": {"turns": 8, "used": used, "games": 5, "games_used": 4}, "b": {"turns": 0, "used": 0, "games": 0, "games_used": 0}}}


def test_rule_needs_every_condition():
    new, old, direct, cap = match([1, .75] * 10, .8), match([.25, .5] * 10, .3), match([.75] * 20, .7), mega_trial.NLL_CAP
    ok = lambda *a: mega_trial.verdict(*a)["cumple"]
    assert ok(new, old, direct, cap)
    assert not ok(new, old, direct, cap + .001)                       # olvida las partidas reales
    assert not ok(old, new, direct, cap)                              # no mejora contra la IA por reglas
    assert not ok(new, old, match([.5] * 20, .44), cap)               # puede perder contra la anterior
    assert not ok(new, old, match([.75] * 20, .7, illegal=1), cap)
    assert not ok(match([1, .75] * 10, .8, illegal=1), old, direct, cap)


def test_mega_rate_by_turn_and_game():
    r = mega_trial.mega_rate(match([1], 1))
    assert (r["por_turno"], r["por_partida"]) == (.75, .8)
    assert mega_trial.mega_rate(match([1], 1), "b")["por_turno"] is None


def test_real_positions_count_only_turns_with_the_option_and_both_actions():
    def row(label, mega, kind="move"):
        a, b = np.zeros(35, np.float32), np.zeros(35, np.float32)
        a[[0, 32]] = b[[0, 33]] = 1
        if mega:
            a[16:32] = 1
        return SimpleNamespace(kind=kind, obs=np.zeros(torch_dim, np.float32), masks={"a": a, "b": b, "ctx": np.zeros(1, np.float32)}, label=label, result=1.)
    from vgc_ai.sim.obs import OBS_DIMS
    torch_dim = OBS_DIMS[2]
    net = PolicyValueNet(obs_version=2).eval()
    rows = [row([17, 0], True), row([0, 0], True), row([0, -1], True), row([0, 0], False), row([16, 0], True, "switch")]
    out = mega_trial.real_megas({"red": net}, rows)
    assert out["turnos"] == 2 and out["jugadores"] == 1 and 0 <= out["red"] <= 2


def test_a_phase_needs_free_memory(tmp_path, monkeypatch):
    assert free_mb() > 0
    monkeypatch.setattr(mega_trial, "free_mb", lambda: 100.)
    with pytest.raises(SystemExit, match="100 MB libres"):
        with mega_trial.watched(tmp_path, "entrenar"):
            pytest.fail("no debe empezar")
    monkeypatch.setattr(mega_trial, "free_mb", lambda: 5000.)
    with mega_trial.watched(tmp_path, "entrenar"):
        pass
    assert "libre_minimo_mb" in (tmp_path / "memoria.jsonl").read_text("utf8")


def test_saving_without_loading_keeps_the_same_shards(tmp_path, monkeypatch):
    n = simulate.N_ACT
    rows = [[np.zeros(4, np.float16), np.zeros(2 * n + 7, np.float32), 1, np.array([1, 2, 0, 0], np.int16), .5]] * 3
    monkeypatch.setattr(simulate, "collect", lambda *a, **k: rows)
    monkeypatch.setattr(simulate, "pack_masks", lambda m: m)
    assert simulate.simulated(["x"], 250, 1, .1, cache=tmp_path, load=False) == {}
    monkeypatch.setattr(simulate, "collect", lambda *a, **k: pytest.fail("ya estaba guardado"))
    assert len(simulate.simulated(["x"], 250, 1, .1, cache=tmp_path)["obs"]) == 6
