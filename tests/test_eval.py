"""Evaluación reproducible (16): orientaciones, determinismo, separación de equipos e informe."""
import json

import numpy as np
import pytest
import torch

from vgc_ai import config
from vgc_ai.agents import suite
from vgc_ai.agents.heuristic import HeuristicAgent
from vgc_ai.agents.base import RandomAgent


class Spec:
    def __init__(self, name, make):
        self.name, self.make, self.info = name, make, {"name": name, "load_rss_mb": 0}


@pytest.fixture(scope="module")
def teams(pool):
    return pool[:6]


def test_wilson_and_bootstrap():
    lo, hi = suite.wilson(64, 100)
    assert 0.54 < lo < 0.55 and 0.72 < hi < 0.73
    assert suite.wilson(0, 0) == (0.0, 1.0)
    lo, hi = suite.cluster_bootstrap([1, 0, 0.5, 0.75] * 10, seed=1)
    assert lo < 0.5625 < hi


def test_each_pair_is_played_from_both_sides_with_both_teams(bridge, teams):
    a, b = Spec("heuristic", lambda s: HeuristicAgent(seed=s)), Spec("random", lambda s: RandomAgent(s))
    r = suite.matchup(bridge, a, b, teams, [(0, 1), (2, 3)], [5])
    g = r["games_detail"]
    assert r["games"] == 8 and len(g) == 8
    for k in (0, 1):
        mine = [x for x in g if x["pair"] == k]
        assert sorted((x["a_side"], x["a_archetype"]) for x in mine) == sorted(
            [(s, teams[i][0]) for i in ((0, 1) if k == 0 else (2, 3)) for s in ("p1", "p2")])
    # La IA por reglas usa el teracristal o la mega como mucho una vez por partida, y solo cuando la petición lo ofrece.
    mine = r["special"]["a"]
    assert mine["games"] == 8 and 0 < mine["used"] == mine["games_used"] <= mine["turns"]
    assert r["unfinished"] == 0
    assert r["rejected"]["a"] == 0 and r["latency"]["a"]["n"] > 0
    assert r["wins"] + r["draws"] + r["losses"] == 8
    assert r["ci95_wilson"][0] <= r["winrate"] <= r["ci95_wilson"][1]
    # Reproducible: mismos argumentos, mismo resultado partida a partida.
    again = suite.matchup(bridge, a, b, teams, [(0, 1), (2, 3)], [5])
    assert [x["score"] for x in again["games_detail"]] == [x["score"] for x in g]
    assert [x["turns"] for x in again["games_detail"]] == [x["turns"] for x in g]


def test_onnx_agent_plays_the_served_policy(bridge, teams, tmp_path):
    from vgc_ai.serve.export_onnx import export
    from vgc_ai.serve.policy import OnnxPolicy
    from vgc_ai.train.model import PolicyValueNet
    torch.manual_seed(0)
    net = PolicyValueNet()
    for p in net.parameters():
        torch.nn.init.normal_(p, 0, 0.1) if p.dim() > 1 else None
    net.eval()
    export(net, tmp_path, quantize=False, source={"run": "prueba", "version": 1})
    policy = OnnxPolicy(tmp_path, quantized=False)
    onnx = Spec("onnx", lambda s: suite.OnnxAgent(policy, "onnx"))
    r = suite.matchup(bridge, onnx, Spec("random", lambda s: RandomAgent(s)), teams, [(0, 1)], [1])
    assert r["games"] == 4 and r["unfinished"] == 0 and r["rejected"]["a"] == 0
    assert r["latency"]["a"]["p95_ms"] < 100


def test_eval_pool_must_not_overlap_training(tmp_path, monkeypatch):
    train = json.loads(config.pool_path().read_text(encoding="utf8"))
    path = tmp_path / "eval.json"
    path.write_text(json.dumps({"format": config.DEFAULT_FORMAT, "teams": train["teams"][:3]}), encoding="utf8")
    monkeypatch.setattr(suite, "eval_pool_path", lambda fmt: path)
    with pytest.raises(SystemExit, match="también en la colección de entrenamiento"):
        suite.load_eval_pool(config.DEFAULT_FORMAT)


def test_markdown_report_lists_uncertainty_rejections_and_latency():
    m = {"a": "x", "b": "y", "games": 8, "winrate": 0.5, "ci95_wilson": [0.2, 0.8], "ci95_pair_bootstrap": [0.25, 0.75],
         "rejected": {"a": 1, "b": 0}, "latency": {"a": {"p50_ms": 1.0, "p95_ms": 2.0}}, "by_a_archetype": {"sun": {"winrate": 0.5, "games": 8}}}
    report = {"label": "prueba", "format_label": "Reg. G", "date": "hoy", "data": {"sha256": "a" * 64, "teams": 10},
              "code": {"sha256": "b" * 64}, "matchups": [m], "agents": [{"name": "x", "load_rss_mb": 1}],
              "memory": {"peak_rss_mb": 100}, "seconds": 1}
    text = suite.markdown(report)
    assert "IC 95 %" in text and "Rechazos" in text and "Latencia" in text and "20,0 %–80,0 %" in text
