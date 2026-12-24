"""Inferencia con ONNX Runtime (CPU, 1 hilo) y generación de jugadas candidatas (top-k conjuntas)."""
from __future__ import annotations
import os
from pathlib import Path

import numpy as np
import onnxruntime as ort

from ..sim.actions import conditional_b, to_choice

NEG = -1e9


def softmax(x: np.ndarray, mask: np.ndarray) -> np.ndarray:
    x = np.where(mask > 0, x, NEG)
    e = np.exp(x - x.max(-1, keepdims=True)) * (mask > 0)
    return e / np.maximum(e.sum(-1, keepdims=True), 1e-12)


class OnnxPolicy:
    def __init__(self, model_dir: str | Path, quantized: bool | None = None):
        from .. import config
        config.require_ai()
        from .compat import require
        model_dir = Path(model_dir)
        self.report = require(model_dir)      # reglamento, hashes, huella de la observación y salidas de referencia
        self.greedy = (self.report["model"].get("source") or {}).get("decoding") == "greedy"
        if quantized is None:   # INT8 es opcional (VGC_QUANTIZE=1): a este tamaño de red no acelera y pierde fidelidad (D-26)
            quantized = os.environ.get("VGC_QUANTIZE", "0") == "1"
        suf = ".int8.onnx" if quantized and (model_dir / "g1.int8.onnx").exists() else ".onnx"
        so = ort.SessionOptions()
        so.intra_op_num_threads = 1
        so.inter_op_num_threads = 1
        so.log_severity_level = 3
        self.g1 = ort.InferenceSession(str(model_dir / f"g1{suf}"), so, providers=["CPUExecutionProvider"])
        self.g2 = ort.InferenceSession(str(model_dir / f"g2{suf}"), so, providers=["CPUExecutionProvider"])
        self.quantized = suf != ".onnx"
        self.dim = self.g1.get_inputs()[0].shape[-1]     # un modelo anterior solo lee el comienzo de la observación

    def forward1(self, obs: np.ndarray):
        return self.g1.run(None, {"obs": obs[:self.dim].astype(np.float32)[None]})

    def suggest(self, obs: np.ndarray, masks: dict, k: int = 3) -> dict:
        la, lp, v, feat_b, sw_b = self.forward1(obs)
        win = float(np.clip((v[0] + 1) / 2, 0, 1))
        if masks["kind"] == "preview":
            return {"kind": "preview", "win_prob": win, "options": self._preview_beams(lp[0], masks["pick"], masks["k"], k)}
        pa = softmax(la[0], masks["a"])
        top_a = [np.argmax(pa)] if self.greedy and k == 1 else np.argsort(-pa)[:5]
        top_a = [int(a) for a in top_a if pa[a] > 1e-4] or [int(np.argmax(pa))]
        mb = np.stack([conditional_b(masks["b"], a, masks["ctx"]) for a in top_a])
        lb = self.g2.run(None, {"feat_b": np.repeat(feat_b, len(top_a), 0), "a": np.array(top_a, np.int64), "sw_b": np.repeat(sw_b, len(top_a), 0)})[0]
        pb = softmax(lb, mb)
        cands = []
        for i, a in enumerate(top_a):
            for b in np.argsort(-pb[i], kind="stable")[:3]:
                if pb[i][b] > 1e-4:
                    cands.append(((a, int(b)), float(pa[a] * pb[i][b])))
        cands.sort(key=lambda x: -x[1])
        return {"kind": masks["kind"], "win_prob": win, "options": [{"action": c, "prob": p} for c, p in cands[:k]]}

    @staticmethod
    def _preview_beams(logits, pick_mask, n_pick, k):
        beams = [([], 1.0)]
        for _ in range(n_pick):
            nb = []
            for seq, p in beams:
                m = pick_mask.copy()
                m[seq] = 0
                pr = softmax(logits, m)
                for i in np.argsort(-pr, kind="stable")[:k]:
                    if pr[i] > 1e-6:
                        nb.append((seq + [int(i)], p * float(pr[i])))
            beams = sorted(nb, key=lambda x: -x[1])[:k]
        return [{"action": s, "prob": p} for s, p in beams]
