import numpy as np
import pytest

pytest.importorskip("torch")
from vgc_ai.train.pilot import mixture


def test_source_weights_exclude_unknown_conditionals():
    sim = {"obs": np.zeros((2, 1)), "act": np.array([[1, 2, 3, 4], [1, 1, -1, -1]]), "kind": np.array([0, 1])}
    real = {"obs": np.zeros((2, 1)), "act": np.array([[2, -1, -1, -1], [-1, 2, -1, -1]]), "kind": np.array([1, 1])}
    data, stats = mixture(sim, real, .35)
    assert [s["actions"] for s in stats] == [6, 1]
    weights = data["policy_w"].numpy()
    assert weights[0] * 6 / 4 == pytest.approx(.65)
    assert weights[2] / 4 == pytest.approx(.35)
    assert data["value_w"][2:].sum().item() / 4 == pytest.approx(.35)


def test_stage_requires_same_split_and_format(tmp_path):
    import json
    import torch
    from vgc_ai.train.pilot import initialize_stage
    path = tmp_path / "pilot.pt"
    net = torch.nn.Linear(2, 1)
    teams = {"train": ["hash"]}
    report = {"datos": {"equipos": teams, "reales": {"manifest": "a"}},
              "argumentos": {}, "formato": "mc"}
    (tmp_path / "report.json").write_text(json.dumps(report))
    torch.save({"args": {}, "format": "mc", "state": net.state_dict()}, path)
    child = torch.nn.Linear(2, 1)
    assert len(initialize_stage(child, path, "mc", teams, "a")) == 64
    assert torch.equal(net.weight, child.weight)
    for fmt, pool, manifest in [("md", teams, "a"), ("mc", {}, "a"), ("mc", teams, "b")]:
        with pytest.raises(ValueError):
            initialize_stage(child, path, fmt, pool, manifest)


def test_readonly_stats(tmp_path):
    import sqlite3
    from vgc_ai.data.store import Store
    path = tmp_path / "stats.db"
    with pytest.raises(FileNotFoundError):
        Store(str(path), read_only=True)
    sqlite3.connect(path).close()
    store = Store(str(path), read_only=True)
    try:
        assert not store.execute("SELECT name FROM sqlite_master")
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            store.execute("CREATE TABLE forbidden (x int)")
    finally:
        store.conn.close()


def cross(scores, rejected=0, low=.5):
    games = [{"pair": i, "score": s} for i, s in enumerate(scores)]
    return {"pairs": len(scores), "games_detail": games, "winrate": float(np.mean(scores)), "rejected": {"a": rejected, "b": 0},
            "ci95_pair_bootstrap": [low, 1.]}


def test_base_trial_rule():
    from vgc_ai.train.base_trial import choose, decide
    # Manda la media de la variante, y dentro de ella la validación.
    assert choose({"x": cross([.2]), "y": cross([.3])}, {"x": {"x1": 1.}, "y": {"y1": 1.5, "y2": 1.4}}) == ("y", "y2")
    old, new, direct = cross([.1, .2] * 10), cross([.3, .4] * 10), cross([.6] * 20)
    assert decide(new, old, direct, (1.60, 1.62))["adoptar"]
    for args, key in (((old, old, direct, (1.6, 1.6)), "mejora_heuristico"), ((new, old, cross([.6] * 20, low=.4), (1.6, 1.6)), "no_retrocede"),
                      ((new, old, direct, (1.65, 1.62)), "datos_reales"), ((new, old, cross([.6] * 20, 1), (1.6, 1.6)), "legalidad")):
        result = decide(*args)
        assert not result["adoptar"] and [k for k, ok in result["comprobaciones"].items() if not ok] == [key]


def test_hidden_information_is_not_an_illegal_choice():
    from vgc_ai.agents.suite import pairs
    from vgc_ai.train.base_trial import decide
    from vgc_ai.train.teach_trial import merge
    old, new, direct = cross([.1, .2] * 10), cross([.3, .4] * 10), cross([.6] * 20)
    hidden, forbidden = dict(cross([.6] * 20, 3), illegal={"a": 0, "b": 0}), dict(cross([.6] * 20, 3), illegal={"a": 1, "b": 0})
    assert decide(new, old, hidden, (1.6, 1.6))["adoptar"]
    assert not decide(new, old, forbidden, (1.6, 1.6))["comprobaciones"]["legalidad"]
    # Un cruce antiguo no separa los motivos: todos sus rechazos cuentan, también al unirlo con otros.
    assert merge([hidden, cross([.6] * 20, 2)])["illegal"]["a"] == 2
    # La confirmación de 32e no repite ninguna pareja de los ensayos anteriores.
    played = {*pairs(30, 60, 1), *pairs(30, 240, 2)}
    left = pairs(30, 900, 3, exclude=((1, 60), (2, 240)))
    assert not played & set(left) and len(left) + len(played) == 435 and pairs(30, 60, 1) == pairs(30, 60, 1, exclude=())


def test_compact_observations_keep_the_mixture():
    from vgc_ai.sim.obs import OBS_DIMS
    from vgc_ai.train.model import PolicyValueNet
    from vgc_ai.train.pilot import compacted
    largest = max(m.num_embeddings for m in PolicyValueNet(obs_version=max(OBS_DIMS)).modules() if hasattr(m, "num_embeddings"))
    assert np.array_equal(np.arange(largest, dtype=np.float16), np.arange(largest))      # los identificadores caben exactos
    source = lambda n: {"obs": np.random.default_rng(n).random((n, 3)).astype(np.float32), "act": np.ones((n, 4), np.int64), "kind": np.ones(n, np.int64)}
    full, _ = mixture(source(4), source(2), .35)
    small, _ = mixture(compacted(source(4), True), compacted(source(2), True), .35)
    assert str(small["obs"].dtype) == "torch.float16" and full["obs"].dtype != small["obs"].dtype
    assert np.allclose(full["obs"], small["obs"].float(), atol=1e-3) and np.array_equal(full["policy_w"], small["policy_w"])


def test_joined_sources_equal_the_copy():
    import torch
    source = lambda n: {"obs": np.random.default_rng(n).random((n, 3)).astype(np.float16), "act": np.ones((n, 4), np.int64), "kind": np.ones(n, np.int64)}
    copy, _ = mixture(source(5), source(3), .35)
    view, _ = mixture(source(5), source(3), .35, joined=True)
    order = torch.randperm(8, generator=torch.Generator().manual_seed(1))
    assert len(view["obs"]) == 8 and copy.keys() == view.keys()
    for idx in (order, order[:3], torch.tensor([0, 1]), torch.tensor([6, 7])):
        assert all(torch.equal(copy[k][idx], view[k][idx]) for k in copy)


def test_team_interval_counts_shared_teams():
    from vgc_ai.train.base_trial import by_teams, paired
    # Un solo equipo explica toda la mejora: remuestrear parejas la da por segura y remuestrear equipos no.
    schedule = [(0, i) for i in range(1, 11)] + [(i, i + 1) for i in range(1, 10)]
    old, new = cross([.2] * 19), cross([.8] * 10 + [.2] * 9)
    assert paired(new, old)["ic95"][0] > 0
    low, high = by_teams(new, old, schedule)
    assert low == 0 and high > paired(new, old)["ic95"][1]
