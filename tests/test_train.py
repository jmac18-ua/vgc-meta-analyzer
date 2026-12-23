import numpy as np
import torch

from vgc_ai.dist.bus import LocalBus
from vgc_ai.dist.checkpoints import CheckpointStore
from vgc_ai.dist.serde import MASK_DIM, Trajectory, dumps, loads
from vgc_ai.sim.obs import OBS_DIM
from vgc_ai.train.elo import Elo
from vgc_ai.train.model import PolicyValueNet, cond_mask_b, policy_step
from vgc_ai.train.ppo import Learner, PPOConfig, gae, tera_usage_by_turn


def rand_obs(B):
    o = torch.rand(B, OBS_DIM) * 0.5
    o[:, :108] = torch.randint(0, 19, (B, 108)).float()
    return o


def test_gae_known_values():
    adv, ret = gae(np.array([0, 0, 1.0], np.float32), np.zeros(3, np.float32), np.array([0, 0, 1], bool), 1.0, 1.0)
    assert np.allclose(adv, [1, 1, 1]) and np.allclose(ret, [1, 1, 1])
    adv, _ = gae(np.array([0, 1.0], np.float32), np.array([0.5, 0.5], np.float32), np.array([0, 1], bool), 0.9, 0.0)
    assert np.allclose(adv, [0 + 0.9 * 0.5 - 0.5, 1 - 0.5])


def test_policy_respects_masks():
    torch.manual_seed(0)
    net = PolicyValueNet()
    for p in net.parameters():
        if p.dim() > 1:
            torch.nn.init.normal_(p, 0, 0.3)
    B = 300
    ma = (torch.rand(B, 35) < 0.3).float(); ma[:, 34] = torch.where(ma.sum(1) == 0, 1.0, ma[:, 34])
    mb = (torch.rand(B, 35) < 0.3).float(); mb[:, 34] = torch.where(mb.sum(1) == 0, 1.0, mb[:, 34])
    ctx = torch.zeros(B, 1)
    kind = torch.ones(B, dtype=torch.long)
    with torch.no_grad():
        acts, logp, ent, v = policy_step(net, rand_obs(B), ma, mb, ctx, torch.ones(B, 6), kind)
    a, b = acts[:, 0], acts[:, 1]
    assert ma[torch.arange(B), a].min() == 1
    assert cond_mask_b(mb, a, ctx)[torch.arange(B), b].min() == 1
    assert torch.isfinite(logp).all() and (ent >= 0).all()
    # preview: 4 elecciones distintas dentro de la máscara
    pm = torch.zeros(B, 6); pm[:, :5] = 1
    with torch.no_grad():
        acts, *_ = policy_step(net, rand_obs(B), ma, mb, ctx, pm, torch.zeros(B, dtype=torch.long))
    assert (acts[:, :4] < 5).all() and all(len(set(r.tolist())) == 4 for r in acts[:, :4])


def make_traj(T, version, mode="heur", won=1.0):
    ma = np.zeros((T, MASK_DIM), np.uint8); ma[:, :35] = 1; ma[:, 35:70] = 1; ma[:, -6:] = 1
    kind = np.ones(T, np.int8); kind[0] = 0
    act = np.zeros((T, 4), np.int16); act[1:, 0] = 16 + 3
    rew = np.zeros(T, np.float32); rew[-1] = 1
    done = np.zeros(T, bool); done[-1] = True
    return Trajectory(rand_obs(T).numpy().astype(np.float16), ma, kind, act, np.full(T, -2.0, np.float32), np.zeros(T, np.float32), rew, done,
                      {"version": version, "mode": mode, "won": won, "opp": -1, "arch": "rain"})


def test_serde_roundtrip():
    t = make_traj(5, 3)
    r = loads(dumps(t))
    assert np.array_equal(r.obs, t.obs) and np.array_equal(r.act, t.act) and r.meta["version"] == 3 and r.done[-1]


def test_ppo_update_runs_and_saves(tmp_path):
    net = PolicyValueNet()
    ck = CheckpointStore(tmp_path)
    L = Learner(net, LocalBus(8), ck, PPOConfig(epochs=2, minibatch=16), version=1)
    before = [p.clone() for p in net.parameters()]
    r = L.update([make_traj(12, 1), make_traj(9, 1, "fsp", 0.0)])
    assert r["version"] == 2 and ck.latest_version() == 2 and np.isfinite(r["policy_loss"]) and np.isfinite(r["value_loss"])
    assert any((a != b).any() for a, b in zip(before, net.parameters()))


def test_stale_trajectories_dropped(tmp_path):
    bus = LocalBus(8)
    L = Learner(PolicyValueNet(), bus, CheckpointStore(tmp_path), PPOConfig(max_stale=2), version=10)
    for v in (3, 9):
        bus.publish(dumps(make_traj(4, v)))
    got = L.collect(1, timeout=1.5)
    assert [t.meta["version"] for t in got] == [9]


def test_elo_anchor_and_tera():
    e = Elo()
    for _ in range(50):
        e.update("v1", "heuristic", 1.0)
    assert e.rating("heuristic") == 1000 and e.rating("v1") > 1100
    assert tera_usage_by_turn([make_traj(6, 1)])[0] == 1.0


def test_ppo_no_nan_with_singleton_minibatch(tmp_path):
    """Regresión: un último minibatch de 1 muestra daba std()=NaN y corrompía los pesos."""
    net = PolicyValueNet()
    L = Learner(net, LocalBus(8), CheckpointStore(tmp_path), PPOConfig(epochs=2, minibatch=12), version=1)
    r = L.update([make_traj(13, 1)])                     # 13 = 12 + 1
    assert all(torch.isfinite(p).all() for p in net.parameters()) and np.isfinite(r["policy_loss"])
