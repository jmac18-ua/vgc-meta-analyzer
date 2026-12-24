"""Exporta la política a ONNX (2 grafos) y aplica cuantización dinámica INT8.

graph1: obs -> logits_a, logits_pick, value, feat_b, sw_b
graph2: feat_b, a, sw_b -> logits_b       (cabeza autorregresiva del slot B condicionada a la acción de A)
"""
from __future__ import annotations
import argparse
import math
import os
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

from ..dist.checkpoints import CheckpointStore, make_store
from ..sim.actions import SW0
from ..sim.obs import OBS_DIMS
from ..train.model import PolicyValueNet, obs_version_of


class Graph1(nn.Module):
    def __init__(self, net: PolicyValueNet):
        super().__init__()
        self.net = net

    def forward(self, obs):
        net = self.net
        tokens, g, v = net.trunk(obs)
        feat_b = torch.cat([tokens[:, 1], g], -1)
        sw_b = (net.q_sw(feat_b).unsqueeze(1) * tokens[:, 2:4]).sum(-1) / math.sqrt(net.d)
        return net.logits_a(tokens, g), net.logits_pick(tokens, g), v, feat_b, sw_b


class Graph2(nn.Module):
    def __init__(self, net: PolicyValueNet):
        super().__init__()
        self.net = net

    def forward(self, feat_b, a, sw_b):
        lg = self.net.head_b(torch.cat([feat_b, self.net.e_act(a)], -1))
        return torch.cat([lg[:, :SW0], lg[:, SW0:SW0 + 2] + sw_b, lg[:, SW0 + 2:]], 1)


def export(net: PolicyValueNet, out_dir: Path, quantize: bool = True, source: dict | None = None) -> dict[str, Path]:
    """Exporta los dos grafos y escribe `manifest.json` (compat.py): sin él, el modelo no se carga."""
    from .. import config
    from .compat import probes, write_manifest
    config.require_sim()
    out_dir.mkdir(parents=True, exist_ok=True)
    torch.backends.mha.set_fastpath_enabled(False)   # el kernel fusionado de Transformer no es exportable
    net.eval()
    d = net.d
    paths = {}
    obs = torch.zeros(2, OBS_DIMS[net.obs_version])
    obs[:, :108] = torch.randint(0, 19, (2, 108)).float()
    with torch.no_grad():
        torch.onnx.export(Graph1(net), (obs,), str(out_dir / "g1.onnx"), input_names=["obs"],
                          output_names=["logits_a", "logits_pick", "value", "feat_b", "sw_b"],
                          dynamic_axes={"obs": {0: "B"}, "logits_a": {0: "B"}, "logits_pick": {0: "B"}, "value": {0: "B"}, "feat_b": {0: "B"}, "sw_b": {0: "B"}},
                          opset_version=17, dynamo=False)
        torch.onnx.export(Graph2(net), (torch.zeros(2, 2 * d), torch.zeros(2, dtype=torch.long), torch.zeros(2, 2)), str(out_dir / "g2.onnx"),
                          input_names=["feat_b", "a", "sw_b"], output_names=["logits_b"],
                          dynamic_axes={"feat_b": {0: "B"}, "a": {0: "B"}, "sw_b": {0: "B"}, "logits_b": {0: "B"}}, opset_version=17, dynamo=False)
    paths = {"g1": out_dir / "g1.onnx", "g2": out_dir / "g2.onnx"}
    if quantize:
        from onnxruntime.quantization import QuantType, quantize_dynamic
        for k in ("g1", "g2"):
            q = out_dir / f"{k}.int8.onnx"
            quantize_dynamic(str(paths[k]), str(q), weight_type=QuantType.QInt8)
            paths[k + "_int8"] = q
    (out_dir / "format.txt").write_text(config.DEFAULT_FORMAT, encoding="utf8")
    import onnxruntime as ort
    x = probes(version=net.obs_version)
    with torch.no_grad():
        ref = [t.numpy() for t in Graph1(net)(torch.from_numpy(x))]
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    got = ort.InferenceSession(str(paths["g1"]), so, providers=["CPUExecutionProvider"]).run(None, {"obs": x})
    parity = max(float(np.abs(a - b).max()) for a, b in zip(ref, got))
    from ..sim.actions import N_ACT
    actions = np.tile(np.arange(N_ACT, dtype=np.int64), len(x))
    with torch.no_grad():
        expected = Graph2(net)(torch.from_numpy(ref[3].repeat(N_ACT, axis=0)), torch.from_numpy(actions),
                               torch.from_numpy(ref[4].repeat(N_ACT, axis=0))).numpy()
    actual = ort.InferenceSession(str(paths["g2"]), so, providers=["CPUExecutionProvider"]).run(None, {
        "feat_b": got[3].repeat(N_ACT, axis=0), "a": actions, "sw_b": got[4].repeat(N_ACT, axis=0)})[0]
    parity = float(np.maximum(parity, np.abs(expected - actual).max()))
    if not np.isfinite(parity) or parity > 1e-3:
        raise RuntimeError(f"El grafo ONNX no reproduce la red de PyTorch (máx. |Δ| = {parity:.2e})")
    write_manifest(out_dir, config.DEFAULT_FORMAT, source or {"run": None, "version": None}, parity, net.obs_version)
    paths["manifest"] = out_dir / "manifest.json"
    return paths


def main():
    from .. import config
    from ..train.neural_agent import load_net
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="run1"); ap.add_argument("--version", type=int)
    ap.add_argument("--out", default=str(config.ROOT / "models" / "latest"))
    ap.add_argument("--pilot", type=Path, help="Pesos locales del piloto seleccionado")
    a = ap.parse_args()
    if a.pilot:
        from .compat import checkpoint_matches, sha256, fingerprint
        torch.set_num_threads(2)
        ck = torch.load(a.pilot, weights_only=True, map_location="cpu")
        if ck["format"] != config.DEFAULT_FORMAT or checkpoint_matches(ck["state"]):
            raise SystemExit("Piloto incompatible")
        expected = fingerprint(obs_version_of(ck["state"]))
        if ck.get("observation", expected) != expected:
            raise SystemExit("Vocabulario incompatible")
        target = Path(a.out)
        target.mkdir(parents=True, exist_ok=False)
        source = {"run": a.pilot.parent.name, "version": ck["args"]["epochs"], "decoding": "greedy",
                  "checkpoint_sha256": sha256(a.pilot), "observation_recorded": "observation" in ck}
        print(export(load_net(ck), target, quantize=False, source=source))
        return
    # Con S3_BUCKET definido lee de S3/MinIO (clúster); si no, de checkpoints/<run> (local)
    store = make_store() if os.environ.get("S3_BUCKET") else CheckpointStore(config.CHECKPOINT_DIR / a.run)
    ck = store.load(a.version)
    if ck is None:
        raise SystemExit(f"No hay checkpoint en {a.run}")
    from .compat import checkpoint_matches, fingerprint, sha256
    problems = checkpoint_matches(ck["state"])
    saved = (ck.get("meta") or {}).get("observation")
    if saved and saved.get("vocab_sha256") != fingerprint()["vocab_sha256"]:
        problems.append("el checkpoint se entrenó con otro vocabulario (huella distinta)")
    if problems:
        raise SystemExit("Checkpoint incompatible con la observación actual: " + "; ".join(problems))
    source = {"run": a.run, "version": ck["version"], "checkpoint": f"ckpt_{ck['version']:06d}.pt", "meta": ck.get("meta") or {},
              "observation_recorded": bool(saved)}
    local = config.CHECKPOINT_DIR / a.run / source["checkpoint"]
    if local.is_file():
        source["checkpoint_sha256"] = sha256(local)
    net = load_net(ck)
    print(export(net, Path(a.out), source=source))


if __name__ == "__main__":
    main()
