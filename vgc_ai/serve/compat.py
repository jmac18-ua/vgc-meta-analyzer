"""Compatibilidad verificable entre un modelo exportado y el código que lo sirve (11c, A7).

La red recibe ids que salen de ordenar `dex.json` y un vector de tamaño `OBS_DIM`. Si cambian el Pokédex, la
codificación o el reglamento, un modelo antiguo seguiría cargando sin error y jugaría mal. Por eso la exportación
escribe `manifest.json` con la huella de la observación, los hashes de los grafos ONNX y salidas de referencia, y
`verify()` lo comprueba todo **antes** de crear la sesión de inferencia.
"""
from __future__ import annotations
import hashlib
import json
import time
from pathlib import Path

import numpy as np

from .. import config
from ..sim.actions import N_ACT

MANIFEST = "manifest.json"
SCHEMA = 1
PROBES = 4          # observaciones de referencia guardadas en el manifiesto
TOLERANCE = 1e-3


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fingerprint(version: int | None = None) -> dict:
    """Huella de una versión de la observación (por defecto, la última): tamaño, vocabularios y el Pokédex de los ids.

    La de la versión 1 conserva la forma con la que se guardó en los modelos anteriores.
    """
    from ..sim import obs
    version = version or obs.OBS_VERSION
    v = obs.vocab()
    joined = "\n".join(f"{k}:{','.join(sorted(v[k], key=v[k].get))}" for k in sorted(v))
    out = {"dim": obs.OBS_DIMS[version], "tokens": obs.N_TOK, "ids": obs.N_IDS, "floats": obs.N_FLT, "field": obs.N_FIELD,
           "vocab_sizes": obs.vocab_sizes(), "vocab_sha256": hashlib.sha256(joined.encode()).hexdigest(),
           "actions": N_ACT}
    return out if version == 1 else {**out, "version": version, "effects": list(obs.EFFECTS), "clocks": obs.N_CLOCK}


def version_of(observation: dict) -> int:
    """Versión guardada en un modelo. Los anteriores a la 2 no la indican y se reconocen por el tamaño."""
    from ..sim import obs
    return next((v for v, dim in obs.OBS_DIMS.items() if dim == observation.get("dim")), obs.OBS_VERSION)


def probes(seed: int = 0, version: int | None = None) -> np.ndarray:
    """Observaciones sintéticas reproducibles (ids válidos y flotantes en [0, 1])."""
    from ..sim import obs
    rng = np.random.default_rng(seed)
    x = rng.random((PROBES, obs.OBS_DIMS[version or obs.OBS_VERSION]), dtype=np.float32)
    sizes = obs.vocab_sizes()
    cap = min(sizes.values()) - 1
    x[:, :obs.N_TOK * obs.N_IDS] = rng.integers(0, cap, (PROBES, obs.N_TOK * obs.N_IDS))
    return x


def checkpoint_matches(state: dict) -> list[str]:
    """Tamaños de los embeddings del checkpoint frente al vocabulario actual (condición necesaria)."""
    sizes = fingerprint()["vocab_sizes"]
    problems = []
    for name in ("species", "item", "ability", "move", "type"):
        w = state.get(f"e_{name}.weight")
        if w is None or int(w.shape[0]) != sizes[name]:
            problems.append(f"{name}: checkpoint {None if w is None else int(w.shape[0])} ≠ actual {sizes[name]}")
    return problems


def dex_hash(fmt):
    return sha256(config.RESOURCES / ("dex.json" if fmt == config.RULES["default"] else f"dex-{fmt}.json"))


def write_manifest(out_dir: Path, fmt: str, source: dict, parity: float | None = None, version: int | None = None) -> dict:
    """Manifiesto de una exportación: reglamento, origen, huella, hashes y salidas de referencia."""
    import onnxruntime as ort
    files = {p.name: sha256(p) for p in sorted(out_dir.glob("*.onnx"))}
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    g1 = ort.InferenceSession(str(out_dir / "g1.onnx"), so, providers=["CPUExecutionProvider"])
    x = probes(version=version)
    la, lp, v, _, _ = g1.run(None, {"obs": x})
    manifest = {"schema": SCHEMA, "format": fmt, "label": config.rule(fmt).get("label", fmt), "source": source,
                "observation": fingerprint(version), "dex_sha256": dex_hash(fmt), "files": files,
                "reference": {"seed": 0, "logits_a": la.round(5).tolist(), "logits_pick": lp.round(5).tolist(),
                              "value": v.round(5).reshape(-1).tolist()},
                "parity_torch_onnx": parity, "exported": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
                "runtime": {"onnxruntime": ort.__version__}}
    (out_dir / MANIFEST).write_text(json.dumps(manifest, indent=1), encoding="utf8")
    return manifest


class Incompatible(ValueError):
    def __init__(self, report: dict):
        failed = [c for c in report["checks"] if not c["ok"]]
        super().__init__("Modelo incompatible: " + "; ".join(f"{c['name']} ({c['detail']})" for c in failed))
        self.report = report


def verify(model_dir: str | Path, fmt: str | None = None, run_probes: bool = True) -> dict:
    """Comprueba un modelo exportado sin usarlo para jugar. Devuelve el informe; `ok` solo si pasa todo."""
    model_dir = Path(model_dir)
    fmt = fmt or config.DEFAULT_FORMAT
    checks: list[dict] = []

    def check(name: str, ok: bool, detail: str = ""):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        return ok

    path = model_dir / MANIFEST
    if not check("manifiesto", path.is_file(), str(path) if path.is_file() else "falta manifest.json: vuelve a exportar el checkpoint"):
        return {"ok": False, "checks": checks, "model": None}
    m = json.loads(path.read_text(encoding="utf8"))
    check("esquema", m.get("schema") == SCHEMA, f"{m.get('schema')}")
    rule = config.RULES["formats"].get(fmt, {})
    if rule.get("practiceModel") or rule.get("modelFormat"):
        check("Pokédex", m.get("dex_sha256") == dex_hash(fmt), fmt)
    # Una red prestada exige la misma Pokédex byte a byte (comprobación anterior) y, abajo, el mismo vocabulario.
    check("reglamento", m.get("format") == rule.get("modelFormat", fmt) and bool(rule.get("ai")),
          f"modelo {m.get('format')}, pedido {fmt}" + ("" if rule.get("ai") else " (sin IA habilitada)"))
    try:
        config.require_ai(fmt)
        check("configuración", True, f"VGC_FORMAT={config.DEFAULT_FORMAT}")
    except ValueError as e:
        check("configuración", False, str(e))
    for name, digest in (m.get("files") or {}).items():
        f = model_dir / name
        check(f"hash {name}", f.is_file() and sha256(f) == digest, "coincide" if f.is_file() else "falta el archivo")
    if "g1.onnx" not in (m.get("files") or {}) or "g2.onnx" not in (m.get("files") or {}):
        check("grafos", False, "el manifiesto no incluye g1.onnx y g2.onnx")
    then = m.get("observation", {})
    version = version_of(then)
    now = fingerprint(version)
    check("observación", all(now[k] == then.get(k) for k in now if k not in ("vocab_sizes", "vocab_sha256")),
          f"dim {then.get('dim')} → {now['dim']}, acciones {then.get('actions')} → {now['actions']}")
    check("vocabulario", now["vocab_sha256"] == then.get("vocab_sha256"),
          "mismo orden de ids" if now["vocab_sha256"] == then.get("vocab_sha256") else "los ids cambiaron: reexporta o reentrena")
    report = {"ok": all(c["ok"] for c in checks), "checks": checks, "model": {
        "format": m.get("format"), "label": m.get("label"), "source": m.get("source"), "exported": m.get("exported"),
        "g1_sha256": (m.get("files") or {}).get("g1.onnx")}}
    if report["ok"] and run_probes:
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = 1
        so.log_severity_level = 3
        g1 = ort.InferenceSession(str(model_dir / "g1.onnx"), so, providers=["CPUExecutionProvider"])
        shape = g1.get_inputs()[0].shape
        check("entrada ONNX", shape[-1] == now["dim"], f"{shape}")
        ref = m["reference"]
        la, lp, v, _, _ = g1.run(None, {"obs": probes(ref.get("seed", 0), version)})
        diff = max(float(np.abs(la - np.array(ref["logits_a"])).max()), float(np.abs(lp - np.array(ref["logits_pick"])).max()),
                   float(np.abs(v.reshape(-1) - np.array(ref["value"])).max()))
        check("salidas de referencia", diff < TOLERANCE, f"máx. |Δ| = {diff:.2e}")
        report["ok"] = all(c["ok"] for c in checks)
    return report


def require(model_dir: str | Path, fmt: str | None = None) -> dict:
    report = verify(model_dir, fmt)
    if not report["ok"]:
        raise Incompatible(report)
    return report
