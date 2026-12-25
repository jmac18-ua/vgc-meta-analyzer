"""Rival neuronal para la práctica (11c): un proceso por partida que habla JSON por stdio.

Reutiliza el tracker, la codificación y la política con los que se entrenó el modelo, de modo que lo que juega en
la práctica es exactamente lo que se evaluó. Antes de cargar nada comprueba la compatibilidad (`compat.verify`).

    python -m vgc_ai.serve.rival --check            -> informe JSON y código 0 si es compatible
    python -m vgc_ai.serve.rival                    -> protocolo por líneas:
      <- {"type":"start","side":"p2","format":"gen9vgc2024regg"}
      -> {"type":"ready","model":{...},"checks":[...],"load_ms":…,"rss_mb":…}
      <- {"type":"decide","lines":[...]}            (vista del jugador: log de su canal y su |request|)
      -> {"type":"choice","choice":"move 1 2, move 3","latency_ms":…,"rss_mb":…,"rejected":0}
      -> {"type":"error","error":"…"}               (el cliente juega por reglas ese turno)
"""
from __future__ import annotations
import argparse
import json
import os
import sys
import time

# La salida estándar es el canal del protocolo; los avisos de ONNX Runtime y de numpy van a stderr.


from ..memory import rss_mb  # noqa: E402  (Linux, macOS y Windows)


def model_dir(fmt: str, override: str | None = None):
    from .. import config
    name = config.rule(fmt).get("practiceModel", "run2-v252")
    path = override or os.environ.get("VGC_RIVAL_MODEL") or f"models/{config.model_format(fmt)}/{name}"
    p = config.ROOT / path if not os.path.isabs(path) else path
    return p


def check(fmt: str, override: str | None = None) -> dict:
    from .compat import verify
    t0 = time.perf_counter()
    path = model_dir(fmt, override)
    try:
        report = verify(path, fmt)
    except Exception as e:      # el informe explica el fallo en lugar de romper el protocolo
        report = {"ok": False, "checks": [{"name": "carga", "ok": False, "detail": f"{type(e).__name__}: {e}"}], "model": None}
    report["path"] = str(path)
    report["check_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    report["rss_mb"] = rss_mb()
    return report


class Rival:
    def __init__(self, fmt: str, side: str, override: str | None = None):
        from .policy import OnnxPolicy
        from .session import Session
        t0 = time.perf_counter()
        self.path = model_dir(fmt, override)
        self.policy = OnnxPolicy(self.path, quantized=False)       # verifica antes de crear las sesiones ONNX
        self.session = Session(self.policy, side, sampler=None, k=1)
        self.load_ms = round((time.perf_counter() - t0) * 1000, 1)

    def decide(self, lines: list[str]) -> dict:
        t0 = time.perf_counter()
        s = self.session
        out = s.feed(lines)
        sug = None
        if out and out["type"] == "suggestion":
            sug = out
        elif out and out["type"] == "rejected":
            sug = out.get("retry")
        req = s.tr.request
        if sug is None and req and not req.get("wait"):
            sug = s.suggest()          # la petición ya se había visto (p. ej. tras un rechazo sin petición nueva)
        if not sug or not sug["options"]:
            return {"type": "error", "error": "sin decisión pendiente para el rival"}
        return {"type": "choice", "choice": sug["options"][0]["choice"], "text": sug["options"][0]["text"],
                "kind": sug["kind"], "latency_ms": round((time.perf_counter() - t0) * 1000, 2), "rss_mb": rss_mb(),
                "rejected": s.rejected}


class Copilot:
    """Copiloto (13–15): hasta `k` opciones legales para la petición privada del jugador, con el mismo modelo verificado.

    Recibe las líneas que ve el jugador (su canal y sus `|request|`) y responde con el protocolo de `server.py`
    (`suggestion`, `rejected`, `end`) más `idle` (nada que decidir) y `unreliable` (no se aconseja: falta estado).
    """

    def __init__(self, fmt: str, side: str, k: int = 3, override: str | None = None):
        from .policy import OnnxPolicy
        from .session import Session
        t0 = time.perf_counter()
        self.path = model_dir(fmt, override)
        self.policy = OnnxPolicy(self.path, quantized=False)
        self.session = Session(self.policy, side, sampler=None, k=max(1, min(int(k), 3)))
        self.load_ms = round((time.perf_counter() - t0) * 1000, 1)

    def reset(self, side: str | None = None) -> None:
        """Sesión nueva con el mismo modelo: reconexión, partida siguiente de un BO3 o cambio de lado."""
        from .session import Session
        old = self.session
        self.session = Session(self.policy, side or old.tr.me, sampler=None, k=old.k)

    def feed(self, lines: list[str]) -> dict:
        from .session import snapshot
        t0 = time.perf_counter()
        s = self.session
        out = s.feed(lines)
        req = s.tr.request or {}
        if out is None:
            out = {"type": "idle", "turn": s.tr.turn, "rqid": req.get("rqid"), "wait": bool(req.get("wait"))}
        elif out["type"] == "suggestion" or (out["type"] == "rejected" and out.get("retry")):
            problem = s.state_problem()
            if problem:
                out = {"type": "unreliable", "reason": problem, "turn": s.tr.turn, "rqid": req.get("rqid"),
                       **({"error": out["error"]} if out["type"] == "rejected" else {})}
            else:
                out["state"] = snapshot(s.tr)
        out["latency_ms"] = round((time.perf_counter() - t0) * 1000, 2)
        out["rss_mb"] = rss_mb()
        out["rejected_total"] = s.rejected
        return out


def serve(stdin=sys.stdin, stdout=sys.stdout, override: str | None = None) -> None:
    rival = None
    copilot = None
    for raw in stdin:
        if not raw.strip():
            continue
        msg = None
        try:
            msg = json.loads(raw)
            if msg.get("type") == "start":
                fmt = msg.get("format") or "gen9vgc2024regg"
                os.environ.setdefault("VGC_FORMAT", fmt)
                from .. import config
                from .compat import Incompatible
                config.require_ai(fmt)
                try:
                    if msg.get("mode") == "copilot":
                        agent = copilot = Copilot(fmt, msg.get("side", "p1"), msg.get("k", 3), override)
                    else:
                        agent = rival = Rival(fmt, msg.get("side", "p2"), override)
                except Incompatible as e:
                    reply = {"type": "incompatible", "error": str(e), "report": e.report}
                else:
                    reply = {"type": "ready", "model": agent.policy.report["model"], "checks": agent.policy.report["checks"],
                             "load_ms": agent.load_ms, "rss_mb": rss_mb(), "pid": os.getpid()}
            elif msg.get("type") == "feed":
                reply = copilot.feed(msg.get("lines", [])) if copilot else {"type": "error", "error": "sin copiloto cargado"}
            elif msg.get("type") == "reset":
                if copilot:
                    copilot.reset(msg.get("side"))
                reply = {"type": "ready", "rss_mb": rss_mb()} if copilot else {"type": "error", "error": "sin copiloto cargado"}
            elif msg.get("type") == "decide":
                reply = rival.decide(msg.get("lines", [])) if rival else {"type": "error", "error": "sin modelo cargado"}
            elif msg.get("type") == "check":
                reply = {"type": "report", **check(msg.get("format") or "gen9vgc2024regg", override)}
            else:
                reply = {"type": "error", "error": f"mensaje desconocido: {msg.get('type')}"}
        except Exception as e:
            reply = {"type": "error", "error": f"{type(e).__name__}: {e}"}
        if isinstance(msg, dict) and "id" in msg:
            reply["id"] = msg["id"]          # el cliente descarta respuestas tardías de peticiones caducadas
        stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
        stdout.flush()


def main():
    # El protocolo es JSON en UTF-8 también en Windows (la consola usa cp1252 y no admite «→»).
    for stream in (sys.stdin, sys.stdout):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="Rival neuronal por stdio para la práctica")
    ap.add_argument("--check", action="store_true", help="solo comprobar la compatibilidad del modelo")
    ap.add_argument("--format", default=None)
    ap.add_argument("--model", default=None, help="carpeta del modelo exportado del reglamento")
    a = ap.parse_args()
    if a.format:
        os.environ["VGC_FORMAT"] = a.format
    if a.check:
        from .. import config
        report = check(a.format or config.DEFAULT_FORMAT, a.model)
        print(json.dumps(report, ensure_ascii=False))
        sys.exit(0 if report["ok"] else 1)
    serve(override=a.model)


if __name__ == "__main__":
    main()
