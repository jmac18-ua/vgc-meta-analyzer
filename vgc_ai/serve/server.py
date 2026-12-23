"""Servidor de inferencia en tiempo real: WebSocket (copiloto y bot) + métricas Prometheus."""
from __future__ import annotations
import asyncio
import json
import logging
import os
import time
from pathlib import Path

from fastapi import FastAPI, Response, WebSocket, WebSocketDisconnect

from .. import config
from . import metrics as M
from .policy import OnnxPolicy
from .session import Session

log = logging.getLogger("vgc.serve")


def create_app(model_dir: str | Path | None = None, sampler=None) -> FastAPI:
    model_dir = model_dir or os.environ.get("VGC_MODEL_DIR", config.ROOT / "models" / "latest")
    app = FastAPI(title="VGC Copilot")
    app.state.policy = OnnxPolicy(model_dir)
    app.state.sampler_error = None
    if sampler is None:
        try:
            from ..data.sets import SetSampler
            from ..data.store import Store
            st = Store()
            sid = st.latest_snapshot()
            sampler = SetSampler(st, sid) if sid else None
            if sampler is None:
                app.state.sampler_error = "la base de datos no tiene ninguna instantánea"
        except Exception as e:      # A12: el servicio sigue sin inferencia rival, pero dice por qué
            sampler = None
            app.state.sampler_error = f"{type(e).__name__}: {e}"
            log.warning("Inferencia rival desactivada: %s", app.state.sampler_error)
    app.state.sampler = sampler

    @app.get("/health")
    def health():
        return {"ok": True, "format": config.DEFAULT_FORMAT, "quantized": app.state.policy.quantized, "opponent_inference": app.state.sampler is not None,
                "opponent_inference_error": app.state.sampler_error}

    @app.get("/metrics")
    def metrics():
        return Response(M.render(), media_type="text/plain; version=0.0.4")

    async def run_ws(ws: WebSocket, mode: str):
        """Protocolo: {"type":"start","side":"p1"} y luego {"type":"chunk","lines":[...]} (log + |request|).

        Respuestas: {"type":"suggestion"|"end", ...}. En modo 'bot' además se incluye `play` (mejor jugada).
        """
        await ws.accept()
        M.WS_CONNECTIONS.labels(mode).inc()
        sess = Session(app.state.policy, "p1", app.state.sampler)
        try:
            while True:
                msg = json.loads(await ws.receive_text())
                t0 = time.perf_counter()
                if msg.get("format", config.DEFAULT_FORMAT) != config.DEFAULT_FORMAT:
                    await ws.close(code=1008, reason="Reglamento incompatible")
                    return
                if msg.get("type") == "start":
                    sess = Session(app.state.policy, msg.get("side", "p1"), app.state.sampler, k=int(msg.get("k", 3)))
                    await ws.send_json({"type": "ready", "format": config.DEFAULT_FORMAT})
                    continue
                out = sess.feed(msg.get("lines", []))
                if out is None:
                    continue
                if out["type"] == "rejected":
                    M.REJECTED.labels(mode).inc()
                    if mode == "bot":
                        retry = out.get("retry")
                        out["play"] = retry["options"][0]["choice"] if retry and retry["options"] else "default"
                if out["type"] == "suggestion":
                    dt = time.perf_counter() - t0
                    out["server_ms"] = round(dt * 1000, 2)
                    M.INFER_LATENCY.labels(mode).observe(dt)
                    M.DECISIONS.labels(mode, out["kind"]).inc()
                    M.WIN_PROB.labels(mode).set(out["win_prob"])
                    if out["options"] and " terastallize" in out["options"][0]["choice"]:
                        M.TERA_USE.labels(str(min(out["turn"], 15))).inc()
                    if mode == "bot":
                        out["play"] = out["options"][0]["choice"]
                await ws.send_json(out)
        except WebSocketDisconnect:
            pass
        finally:
            M.WS_CONNECTIONS.labels(mode).dec()

    @app.websocket("/ws/copilot")
    async def copilot(ws: WebSocket):
        await run_ws(ws, "copilot")

    @app.websocket("/ws/bot")
    async def bot(ws: WebSocket):
        await run_ws(ws, "bot")

    return app
