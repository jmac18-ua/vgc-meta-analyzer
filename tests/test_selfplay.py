"""37 · Autojuego desde una red ya entrenada, regla de adopción y megaevolución en M-C."""
import json
import os
import shutil
import subprocess
import sys

import pytest

torch = pytest.importorskip("torch")
from vgc_ai import config
from vgc_ai.dist.checkpoints import CheckpointStore
from vgc_ai.serve.compat import fingerprint
from vgc_ai.train import run_local, selfplay_trial
from vgc_ai.train.model import PolicyValueNet

MC = "gen9championsvgc2026regmc"


def pilot(folder, version=2, **change):
    folder.mkdir()
    net = PolicyValueNet(obs_version=version)
    torch.save({"state": net.state_dict(), "format": config.DEFAULT_FORMAT, "observation": fingerprint(version), **change}, folder / "pilot.pt")
    return net, folder / "pilot.pt"


@pytest.mark.parametrize("version", [1, 2])
def test_starts_from_a_trained_net(tmp_path, version):
    net, path = pilot(tmp_path / "pilot-x", version)
    loaded, meta = run_local.starting_net(path)
    assert loaded.obs_version == version and meta["init"] == "pilot-x" and meta["observation"] == fingerprint(version)
    assert all(torch.equal(a, b) for a, b in zip(net.state_dict().values(), loaded.state_dict().values()))


def test_rejects_a_net_that_would_play_wrong(tmp_path):
    for i, change in enumerate(({"format": MC}, {"observation": {**fingerprint(2), "vocab_sha256": "otro"}})):
        with pytest.raises(ValueError):
            run_local.starting_net(pilot(tmp_path / str(i), **change)[1])
    _, path = pilot(tmp_path / "c")
    path.with_name("report.json").write_text(json.dumps({"sha256": "0" * 64}))
    with pytest.raises(ValueError, match="informe"):
        run_local.starting_net(path)


@pytest.mark.parametrize("alive", [True, False])
def test_init_skips_imitation_and_a_dead_worker_stops_the_run(tmp_path, monkeypatch, alive):
    net, path = pilot(tmp_path / "pilot-x")
    calls = []

    class Worker:
        def is_alive(self): return alive and not calls[1:]
        def join(self, timeout): calls.append("join")

    class Learner:
        version = 1
        def __init__(self, *a, **kw): pass
        def run(self, updates, stop, horizon): calls.append((updates, stop.is_set(), horizon))

    monkeypatch.setattr(config, "CHECKPOINT_DIR", tmp_path / "ck")
    monkeypatch.setattr(config, "ROOT", tmp_path)
    monkeypatch.setattr("vgc_ai.data.validation.read_pool", lambda path: [])
    monkeypatch.setattr(run_local, "collect", lambda *a, **kw: pytest.fail("no debe imitar"))
    monkeypatch.setattr(run_local, "spawn_workers", lambda *a, **kw: ([Worker()], type("Stop", (), {"set": lambda self: None})()))
    monkeypatch.setattr(run_local, "Learner", Learner)
    monkeypatch.setattr("sys.argv", ["run_local", "--run", "r", "--init", str(path), "--updates", "3", "--entropy-updates", "9"])
    if alive:
        run_local.main()
    else:
        with pytest.raises(SystemExit, match="trabajador"):
            run_local.main()
    ck = CheckpointStore(tmp_path / "ck" / "r")
    assert calls[0] == (3, not alive, 9) and ck.versions() == [1] and ck.load()["meta"]["init"] == "pilot-x"
    assert not (tmp_path / "data" / ".training").exists()              # la reserva se retira también si falla
    assert json.loads((tmp_path / "runs" / "r" / "ejecuciones.jsonl").read_text("utf8"))["desde"] == 1


def match(score, low, illegal=0):
    games = [{"pair": p, "score": s} for p, s in enumerate(score)]
    return {"pairs": len(score), "games_detail": games, "winrate": sum(score) / len(score), "ci95_pair_bootstrap": [low, 1],
            "rejected": {"a": 5, "b": 0}, "illegal": {"a": illegal, "b": 0}}


def test_adoption_rule():
    cap = selfplay_trial.NLL_CAP
    selection = {10: {"winrate": .4}, 20: {"winrate": .6}, 30: {"winrate": .9}, 40: {"winrate": .6}}
    assert selfplay_trial.choose(selection, {10: cap, 20: cap, 30: cap + .001, 40: 1.5}) == 20       # 30 olvidó; empate: la menor
    assert selfplay_trial.choose({10: {"winrate": .4}}, {10: cap + .1}) is None
    new, old, direct = match([1, .75] * 10, .8), match([.25, .5] * 10, .3), match([.75] * 20, .7)
    good = selfplay_trial.verdict(new, old, direct, cap)
    assert good["adoptar"] and good["hito_supera_reglas"]
    assert not selfplay_trial.verdict(new, old, direct, cap + .001)["adoptar"]
    assert not selfplay_trial.verdict(match([1, .75] * 10, .8, illegal=1), old, direct, 1.5)["adoptar"]
    assert not selfplay_trial.verdict(old, new, direct, 1.5)["adoptar"]
    weak = selfplay_trial.verdict(match([.5, .5] * 10, .45), old, direct, 1.5)      # mejora sin llegar al hito
    assert weak["adoptar"] and not weak["hito_supera_reglas"]


GAMES = """
import json, torch
from pathlib import Path
from vgc_ai import config
from vgc_ai.dist.bus import LocalBus
from vgc_ai.dist.checkpoints import CheckpointStore
from vgc_ai.dist.matchmaker import Matchmaker
from vgc_ai.dist.worker import SelfPlayWorker, worker_pool
from vgc_ai.train.model import PolicyValueNet
from vgc_ai.agents.heuristic import HeuristicAgent
from vgc_ai.agents.mcts import MCTSAgent
from vgc_ai.data.store import Store
from vgc_ai.sim.battle import Battle
import sys
teams, arch = worker_pool(str(config.pool_path()))
ck = CheckpointStore(sys.argv[1]); ck.save(PolicyValueNet().state_dict(), 1)
class Bus(list):
    def publish(self, payload): self.append(payload); return True
bus = Bus()
w = SelfPlayWorker(bus, ck, teams, seed=3, mm=Matchmaker(.5, 0, .5), archetypes=arch)
for _ in range(6): w.play_one()
from vgc_ai.dist.serde import loads
rows = [loads(p) for p in bus]
mega = sum(int(((t.kind == 1) & ((t.act[:, :2] >= 16) & (t.act[:, :2] < 32)).any(1)).sum()) for t in rows)
used = {}
for name, make in (("nueva", lambda s: HeuristicAgent(s)), ("anterior", lambda s: HeuristicAgent(s, mega=False))):
    n = 0
    for g in range(4):
        bt = Battle(w.bridge, teams[g], teams[g + 10], seed=[g, 1, 2, 3]); agents = {"p1": make(1), "p2": make(2)}
        for _ in range(120):
            if bt.ended: break
            bt.submit({s: agents[s].act(bt.tr[s], None, m) for s, m in bt.pending().items()})
        n += sum(bt.tr["p1"].tera_used.values()); assert not sum(bt.illegal.values()); bt.close()
    used[name] = n
w.bridge.close()
print(json.dumps({"mega": mega, "ilegales": sum(t.meta["illegal"] for t in rows), "fin": all(bool(t.done[-1]) for t in rows), "memoria": rows[0].meta["rss_mb"] > 0,
                  "usadas": used, "mcts": MCTSAgent(store=Store("sqlite:///:memory:")).mega}))
"""


@pytest.mark.skipif(not shutil.which("node") or not config.pool_path(MC).exists() or not (config.ROOT / "sim" / "vendor" / "pokemon-showdown-71f3f31").exists(),
                    reason="requiere el simulador de M-C y su colección")
def test_champions_selfplay_and_rules_mega_evolve(tmp_path):
    """La IA por reglas solo miraba el teracristal: en Champions nunca megaevolucionaba y enseñaba a no hacerlo."""
    out = subprocess.run([sys.executable, "-B", "-c", GAMES, str(tmp_path)], cwd=config.ROOT, capture_output=True, text=True, encoding="utf8", timeout=120,
                         env={**os.environ, "VGC_FORMAT": MC, "PYTHONIOENCODING": "utf8"})
    assert out.returncode == 0, out.stderr
    r = json.loads(out.stdout.splitlines()[-1])
    assert r["mega"] > 0 and r["ilegales"] == 0 and r["fin"] and r["memoria"]
    assert r["usadas"]["anterior"] == 0 and r["usadas"]["nueva"] >= 3 and r["mcts"] is False
