"""Métricas Prometheus del servicio de inferencia."""
from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram, generate_latest

REGISTRY = CollectorRegistry()
LAT_BUCKETS = (.001, .002, .005, .01, .02, .03, .05, .075, .1, .15, .25, .5, 1.0)
INFER_LATENCY = Histogram("vgc_inference_latency_seconds", "Latencia recepción de turno -> respuesta", ["mode"], buckets=LAT_BUCKETS, registry=REGISTRY)
DECISIONS = Counter("vgc_decisions_total", "Decisiones emitidas", ["mode", "kind"], registry=REGISTRY)
WS_CONNECTIONS = Gauge("vgc_ws_connections", "Conexiones WebSocket activas", ["mode"], registry=REGISTRY)
WIN_PROB = Gauge("vgc_last_win_probability", "Última probabilidad de victoria estimada V(s)", ["mode"], registry=REGISTRY)
BOT_GAMES = Counter("vgc_bot_games_total", "Partidas del bot", ["result"], registry=REGISTRY)
REJECTED = Counter("vgc_rejected_choices_total", "Jugadas rechazadas por Showdown", ["mode"], registry=REGISTRY)
TERA_USE = Counter("vgc_tera_used_total", "Teracristalizaciones sugeridas por turno", ["turn"], registry=REGISTRY)


def render() -> bytes:
    return generate_latest(REGISTRY)
