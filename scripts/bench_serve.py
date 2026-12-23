"""Latencia extremo a extremo del servidor WebSocket (loopback real, uvicorn): turno recibido -> jugada devuelta."""
import argparse, json, subprocess, sys, time
import numpy as np
from websockets.sync.client import connect
from vgc_ai.data.store import Store
from vgc_ai.sim.actions import random_action, to_choice
from vgc_ai.sim.battle import Battle, Bridge

ap = argparse.ArgumentParser(); ap.add_argument("--model", default="models/latest"); ap.add_argument("--games", type=int, default=20); ap.add_argument("--port", type=int, default=8011)
a = ap.parse_args()
srv = subprocess.Popen([sys.executable, "-m", "uvicorn", "--factory", "vgc_ai.serve.server:create_app", "--port", str(a.port), "--log-level", "warning"],
                       env={**__import__("os").environ, "VGC_MODEL_DIR": a.model})
try:
    for _ in range(100):
        try:
            import urllib.request; urllib.request.urlopen(f"http://localhost:{a.port}/health"); break
        except Exception:
            time.sleep(0.3)
    st = Store(); pool = st.load_pool(st.latest_snapshot()); rng = np.random.default_rng(0); br = Bridge()
    lat, srv_lat, wins = [], [], 0
    for g in range(a.games):
        bt = Battle(br, pool[g][1], pool[g + 11][1], seed=[g, 4, 4, 4]); buf = []
        orig = bt.tr["p1"].feed; bt.tr["p1"].feed = lambda lines, o=orig: (buf.extend(lines), o(lines))[1]
        with connect(f"ws://localhost:{a.port}/ws/bot") as ws:
            ws.send(json.dumps({"type": "start", "side": "p1"})); ws.recv()
            first, steps = True, 0
            while not bt.ended and steps < 100:
                lines = ([f"|poke|p2|{m.species}, L50|" for m in bt.tr["p1"].team("p2")] + ["|request|" + json.dumps(bt.tr["p1"].request)]) if first else list(buf)
                first = False; buf.clear()
                choice = None
                if not (bt.tr["p1"].request or {}).get("wait"):
                    t0 = time.perf_counter(); ws.send(json.dumps({"type": "chunk", "lines": lines})); m = json.loads(ws.recv())
                    lat.append((time.perf_counter() - t0) * 1000); srv_lat.append(m["server_ms"]); choice = m["play"]
                expect = {s: bt.tr[s].req_seq + 1 for s in ("p1", "p2")}
                for s, mk in bt.pending().items():
                    ch = choice if (s == "p1" and choice) else to_choice(bt.tr[s], mk["kind"], random_action(mk, rng))
                    br.send(cmd="choose", id=bt.id, side=s, choice=ch)
                bt._pump(expect); steps += 1
            wins += bt.winner == "p1"
        bt.close()
    q = lambda x, p: np.percentile(x, p)
    print(f"decisiones={len(lat)} e2e_ms p50={q(lat,50):.1f} p95={q(lat,95):.1f} p99={q(lat,99):.1f} max={max(lat):.1f} | server_ms p50={q(srv_lat,50):.1f} p99={q(srv_lat,99):.1f} | wins_vs_random={wins}/{a.games}")
finally:
    srv.terminate()
