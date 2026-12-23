"""Métricas Prometheus opcionales para workers y learner (activas si METRICS_PORT está definido)."""
from __future__ import annotations
import os


class Telemetry:
    def __init__(self, role: str, port: int | None = None):
        self.on = False
        port = port or int(os.environ.get("METRICS_PORT", "0") or 0)
        if not port:
            return
        from prometheus_client import Counter, Gauge, Histogram, start_http_server
        self.on = True
        if role == "worker":
            self.turns = Counter("vgc_sim_turns_total", "Turnos simulados")
            self.games = Counter("vgc_sim_games_total", "Partidas simuladas", ["mode"])
            self.decision = Histogram("vgc_worker_decision_seconds", "Latencia de decisión del worker",
                                      buckets=(.001, .002, .005, .01, .02, .05, .1, .25))
            self.dropped = Counter("vgc_worker_dropped_total", "Trayectorias descartadas por backpressure")
        else:
            self.lag = Gauge("vgc_experience_lag", "Mensajes pendientes en el bus de experiencias")
            self.g = {k: Gauge(f"vgc_{k}", k) for k in ("policy_entropy", "value_loss", "elo_current", "winrate_vs_heuristic", "approx_kl", "learner_version", "explained_var")}
            self.arch = Gauge("vgc_winrate_by_archetype", "Winrate por arquetipo (ventana)", ["archetype"])
            self.tera = Gauge("vgc_tera_decisions_by_turn", "Fracción de decisiones con Tera por turno", ["turn"])
        start_http_server(port)

    def worker_game(self, mode: str, turns: int):
        if self.on:
            self.turns.inc(turns); self.games.labels(mode).inc()

    def learner_update(self, r: dict, lag: int, by_arch: dict, tera_by_turn: dict):
        if not self.on:
            return
        self.lag.set(max(lag, 0))
        for k, name in (("policy_entropy", "entropy"), ("value_loss", "value_loss"), ("elo_current", "elo"), ("approx_kl", "approx_kl"),
                        ("learner_version", "version"), ("explained_var", "explained_var")):
            if r.get(name) is not None:
                self.g[k].set(r[name])
        if r.get("winrate_vs_heuristic") is not None:
            self.g["winrate_vs_heuristic"].set(r["winrate_vs_heuristic"])
        for a, v in by_arch.items():
            self.arch.labels(a).set(v)
        for t, v in tera_by_turn.items():
            self.tera.labels(str(t)).set(v)
