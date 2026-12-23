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
