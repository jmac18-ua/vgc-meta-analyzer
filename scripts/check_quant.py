"""Fidelidad INT8 vs PyTorch y tiempo de forward sobre observaciones reales."""
import time
import numpy as np, torch
from vgc_ai import config
from vgc_ai.dist.checkpoints import CheckpointStore
from vgc_ai.data.store import Store
from vgc_ai.serve.policy import OnnxPolicy
from vgc_ai.sim.actions import random_action
from vgc_ai.sim.battle import Battle, Bridge
from vgc_ai.sim.obs import encode
from vgc_ai.train.neural_agent import load_net

net = load_net(CheckpointStore(config.CHECKPOINT_DIR / "run1").load())
q, f = OnnxPolicy("models/latest", True), OnnxPolicy("models/latest", False)
st = Store(); pool = st.load_pool(st.latest_snapshot()); br = Bridge(); rng = np.random.default_rng(3)
obs_l, mask_l = [], []
for g in range(25):
    bt = Battle(br, pool[g][1], pool[g + 3][1], seed=[g, 8, 8, 8]); k = 0
    while not bt.ended and k < 60:
        acts = {}
        for s, m in bt.pending().items():
            o, m2 = encode(bt.tr[s]); obs_l.append(o); mask_l.append(m2); acts[s] = random_action(m2, rng)
        bt.submit(acts); k += 1
    bt.close()
agree_q = agree_f = 0; n = 0; dv = []
for o, m in zip(obs_l, mask_l):
    if m["kind"] == "preview":
        continue
    with torch.no_grad():
        tk, g, v = net.trunk(torch.from_numpy(o)[None]); la = net.logits_a(tk, g)[0].masked_fill(torch.from_numpy(m["a"]) < .5, -1e9)
    la_q = q.forward1(o)[0][0]; la_f = f.forward1(o)[0][0]
    ma = m["a"] > 0
    agree_q += np.argmax(np.where(ma, la_q, -1e9)) == int(la.argmax()); agree_f += np.argmax(np.where(ma, la_f, -1e9)) == int(la.argmax()); n += 1
    dv.append(abs(float(q.forward1(o)[2][0]) - float(v)))
print(f"decisiones={n} acuerdo argmax FP32-ONNX={agree_f/n:.3f} INT8={agree_q/n:.3f} |ΔV| medio INT8={np.mean(dv):.3f}")
for name, p in (("FP32", f), ("INT8", q)):
    o = obs_l[10]
    for _ in range(20): p.forward1(o)
    t = time.perf_counter()
    for _ in range(300): p.forward1(o)
    print(f"{name} forward g1: {(time.perf_counter()-t)/300*1000:.2f} ms")
