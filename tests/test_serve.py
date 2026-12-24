import json
import numpy as np
import pytest
import torch
from fastapi.testclient import TestClient

from vgc_ai.serve.export_onnx import export
from vgc_ai.serve.policy import OnnxPolicy
from vgc_ai.serve.server import create_app
from vgc_ai.sim.actions import random_action
from vgc_ai.sim.battle import Battle
from vgc_ai.sim.obs import OBS_DIM, OBS_DIMS, encode
from vgc_ai.train.model import PolicyValueNet, policy_step


@pytest.fixture(scope="module")
def model_dir(tmp_path_factory):
    torch.manual_seed(0)
    net = PolicyValueNet()
    for p in net.parameters():                    # pesos no triviales (las cabezas se inicializan a cero)
        torch.nn.init.normal_(p, 0, 0.1) if p.dim() > 1 else None
    net.eval()
    d = tmp_path_factory.mktemp("onnx")
    export(net, d)
    return d, net


def test_onnx_matches_torch(model_dir):
    d, net = model_dir
    pol = OnnxPolicy(d, quantized=False)
    obs = torch.rand(1, OBS_DIM)
    obs[:, :108] = torch.randint(0, 19, (1, 108)).float()
    obs[:, 108::66] = 1.0
    with torch.no_grad():
        tokens, g, v = net.trunk(obs)
        la = net.logits_a(tokens, g)
    la_o, _, v_o, _, _ = pol.forward1(obs[0].numpy())
    assert np.abs(la.numpy() - la_o).max() < 1e-3 and abs(float(v) - float(v_o[0])) < 1e-3


def test_models_of_both_observations_coexist(tmp_path):
    """Una red anterior sigue sirviendo: lee el comienzo de la observación y su huella guardada no cambia (36)."""
    from vgc_ai.serve.compat import fingerprint, verify
    from vgc_ai.train.model import obs_version_of
    from vgc_ai.train.neural_agent import load_net
    old = fingerprint(1)
    assert old["dim"] == OBS_DIMS[1] == 929 and "version" not in old and fingerprint()["dim"] == OBS_DIM
    long = torch.rand(1, OBS_DIM)
    long[:, :108] = torch.randint(0, 19, (1, 108)).float()
    long[:, 108::66] = 1.0
    changed = long.clone()
    changed[:, OBS_DIMS[1]:] = 1 - changed[:, OBS_DIMS[1]:]
    for version in OBS_DIMS:
        torch.manual_seed(version)
        net = PolicyValueNet(obs_version=version)
        for p in net.parameters():
            torch.nn.init.normal_(p, 0, 0.1) if p.dim() > 1 else None
        state = net.eval().state_dict()
        assert obs_version_of(state) == version and load_net({"state": state}).obs_version == version
        out = tmp_path / str(version)
        export(net, out, quantize=False)
        report = verify(out)
        assert report["ok"], report["checks"]
        pol = OnnxPolicy(out, quantized=False)
        assert pol.dim == OBS_DIMS[version]
        a, b = (pol.forward1(x[0].numpy())[0] for x in (long, changed))
        assert np.array_equal(a, b) == (version == 1)       # solo la nueva usa lo añadido
        with torch.no_grad():
            tokens, g, _ = net.trunk(long)
            assert np.abs(net.logits_a(tokens, g).numpy() - a).max() < 1e-3
    manifest = tmp_path / "2" / "manifest.json"
    import json
    m = json.loads(manifest.read_text("utf8"))
    m["observation"]["effects"] = m["observation"]["effects"][::-1]
    manifest.write_text(json.dumps(m), encoding="utf8")
    assert not verify(tmp_path / "2")["ok"], "otro orden de efectos no es compatible"


def test_quantized_close_and_fast(model_dir):
    d, net = model_dir
    q, f = OnnxPolicy(d, quantized=True), OnnxPolicy(d, quantized=False)
    assert q.quantized
    obs = np.random.rand(OBS_DIM).astype(np.float32)
    obs[:108] = np.random.randint(0, 19, 108)
    import time
    for _ in range(5):
        q.forward1(obs)
    t = time.perf_counter()
    for _ in range(50):
        q.forward1(obs)
    ms = (time.perf_counter() - t) / 50 * 1000
    assert ms < 5.0, f"forward INT8 {ms:.2f} ms"


def test_ws_plays_full_game_with_valid_choices(model_dir, bridge, pool):
    d, _ = model_dir
    client = TestClient(create_app(d, sampler=None))
    rng = np.random.default_rng(0)
    lat = []
    for g in range(3):
        bt = Battle(bridge, pool[g][1], pool[g + 5][1], seed=[g, 9, 9, 9])
        buf = {"p1": []}
        orig = bt.tr["p1"].feed
        bt.tr["p1"].feed = lambda lines, o=orig: (buf["p1"].extend(lines), o(lines))[1]
        # re-alimentar lo ya recibido en el constructor (preview) no es posible vía hook: reconstruimos desde el tracker
        with client.websocket_connect("/ws/bot") as ws:
            ws.send_text(json.dumps({"type": "start", "side": "p1"}))
            assert ws.receive_json()["type"] == "ready"
            # preview: sintetizamos el chunk inicial a partir del request y los |poke| rivales
            req = bt.tr["p1"].request
            init = [f"|poke|p2|{m.species}, L50|" for m in bt.tr["p1"].team("p2")] + ["|request|" + json.dumps(req)]
            steps = 0
            first = True
            while not bt.ended and steps < 100:
                lines = init if first else buf["p1"]
                first = False
                buf["p1"] = []
                ws.send_text(json.dumps({"type": "chunk", "lines": lines}))
                p1_choice = None
                msg = ws.receive_json() if bt.tr["p1"].request and not bt.tr["p1"].request.get("wait") else None
                if msg and msg["type"] == "suggestion":
                    p1_choice = msg["play"]
                    lat.append(msg["server_ms"])
                expect = {s: bt.tr[s].req_seq + 1 for s in ("p1", "p2")}
                for s, m in bt.pending().items():
                    if s == "p1" and p1_choice:
                        bridge.send(cmd="choose", id=bt.id, side="p1", choice=p1_choice)
                    else:
                        from vgc_ai.sim.actions import to_choice
                        bridge.send(cmd="choose", id=bt.id, side=s, choice=to_choice(bt.tr[s], m["kind"], random_action(m, rng)))
                bt._pump(expect)
                steps += 1
            assert bt.ended
            assert bt.fallbacks == 0, "Showdown rechazó jugadas sugeridas por el servidor"
        bt.close()
    assert np.percentile(lat, 99) < 100, f"p99={np.percentile(lat, 99):.1f}ms"
    assert b"vgc_inference_latency_seconds" in client.get("/metrics").content


def test_bot_login_and_challenges(monkeypatch):
    from vgc_ai.serve import showdown_bot as sb
    monkeypatch.setattr(sb, "get_assertion", lambda user, ch: "TOKEN")          # sin red
    assert sb.login_message("ws://localhost:8000/showdown/websocket", "vgc-ai-bot", "x") == "|/trn vgc-ai-bot,0,"
    assert sb.login_message("ws://127.0.0.1:8000/showdown/websocket", "bot", "x") == "|/trn bot,0,"
    assert sb.login_message("wss://sim3.psim.us/showdown/websocket", "bot", "x") == "|/trn bot,0,TOKEN"
    assert sb.challenger("|pm|‽Humano|‽vgc-ai-bot|/challenge gen9vgc2024regg|gen9vgc2024regg|||", "vgc-ai-bot") == "humano"
    assert sb.challenger("|pm|‽vgc-ai-bot|‽humano|/challenge gen9vgc2024regg|", "vgc-ai-bot") is None     # eco propio
    assert sb.challenger("|pm|‽humano|‽vgc-ai-bot|/challenge", "vgc-ai-bot") is None                      # desafío cancelado
    assert sb.challenger("|pm|‽humano|‽vgc-ai-bot|hola", "vgc-ai-bot") is None


class FirstLegal:
    """Política mínima: primera acción legal (para probar la sesión sin modelo)."""
    quantized = False

    def suggest(self, obs, masks, k=3):
        from vgc_ai.sim.actions import conditional_b
        if masks["kind"] == "preview":
            return {"kind": "preview", "win_prob": 0.5, "options": [{"action": [0, 1, 2, 3], "prob": 1.0}]}
        a = int(np.flatnonzero(masks["a"])[0])
        b = int(np.flatnonzero(conditional_b(masks["b"], a, masks["ctx"]))[0])
        return {"kind": masks["kind"], "win_prob": 0.5, "options": [{"action": (a, b), "prob": 1.0}]}


def test_session_reports_rejected_choice(bridge):
    """A11: un rechazo de Showdown no deja la sesión parada ni con la sugerencia vieja."""
    from vgc_ai.serve.session import Session
    team = lambda mons: "]".join(f"{s}||{i}|{ab}|{mv}|Serious|84,84,84,84,84,84||||50|,,,,,Water" for s, i, ab, mv in mons)
    bench = [("Amoonguss", "leftovers", "regenerator", "protect"), ("Incineroar", "sitrusberry", "blaze", "protect")]
    jailer = [("Hatterene", "", "healer", "imprison,protect,calmmind"), ("Snorlax", "", "thickfat", "protect,curse"), *bench]
    victim = [("Garchomp", "", "roughskin", "protect,swordsdance"), ("Rotom", "", "levitate", "protect,nastyplot"), *bench]
    bt = Battle(bridge, team(jailer), team(victim), seed=[1, 2, 3, 4])
    seen = []
    orig = bt.tr["p2"].feed
    bt.tr["p2"].feed = lambda lines: (seen.extend(lines), orig(lines))[1]
    sess = Session(FirstLegal(), "p2")
    seen[:] = [f"|poke|p1|{m.species}, L50|" for m in bt.tr["p2"].team("p1")] + ["|request|" + json.dumps(bt.tr["p2"].request)]
    assert sess.feed(seen)["kind"] == "preview"
    seen.clear()
    bt.submit({"p1": [0, 1, 2, 3], "p2": [0, 1, 2, 3]})
    bt.submit({"p1": (0, 4), "p2": (4, 4)})                    # Imprison; p2 sube estadísticas
    assert sess.feed(seen)["type"] == "suggestion"
    seen.clear()
    bt.submit({"p1": (8, 4), "p2": (0, 4)})                    # p2 intenta el Protect bloqueado
    out = sess.feed(seen)
    assert out["type"] == "rejected" and "Protect" in out["error"] and sess.rejected == 1
    assert bt.fallbacks == 1
    # sin petición nueva: se informa del rechazo, no se repite una sugerencia vieja
    out = sess.feed(["|error|[Invalid choice] There's nothing to choose"])
    assert out["type"] == "rejected" and "retry" not in out and sess.rejected == 2
    bt.close()


def _game_lines(bridge, pool, g, seed):
    """Partida aleatoria completa; devuelve, por lado, las líneas que vio el jugador en el orden recibido."""
    bt = Battle(bridge, pool[g][1], pool[g + 30][1], seed=seed)
    seen = {"p1": [], "p2": []}
    for s in ("p1", "p2"):
        orig = bt.tr[s].feed
        bt.tr[s].feed = (lambda o, buf: lambda lines: (buf.extend(lines), o(lines))[1])(orig, seen[s])
    return bt, seen


def test_state_problem_silent_on_full_logs_both_sides(bridge, pool):
    """15: con el registro completo el copiloto nunca se calla, en ninguno de los dos lados."""
    from types import SimpleNamespace
    from vgc_ai.serve.session import Session
    rng = np.random.default_rng(3)
    checks = {"p1": 0, "p2": 0}
    for g in range(10):
        bt = Battle(bridge, pool[g][1], pool[g + 30][1], seed=[g, 3, 5, 7])
        while not bt.ended:
            acts = {}
            for s in bt.pending():
                problem = Session.state_problem(SimpleNamespace(tr=bt.tr[s]))
                assert problem is None, (g, s, bt.tr[s].turn, problem)
                checks[s] += 1
                obs, masks = encode(bt.tr[s])
                acts[s] = random_action(masks, rng)
            bt.submit(acts)
        bt.close()
    assert checks["p1"] > 50 and checks["p2"] > 50


def test_state_problem_detects_missing_lines(bridge, pool):
    """15: sala abierta a mitad de partida o entradas perdidas -> no se aconseja y se dice por qué."""
    from vgc_ai.serve.session import Session
    rng = np.random.default_rng(4)
    bt, seen = _game_lines(bridge, pool, 1, [9, 8, 7, 6])
    for _ in range(3):
        if bt.ended:
            break
        acts = {}
        for s in bt.pending():
            obs, masks = encode(bt.tr[s])
            acts[s] = random_action(masks, rng)
        bt.submit(acts)
    lines = seen["p1"]
    full = Session(FirstLegal(), "p1")
    full.feed(lines)
    assert full.state_problem() is None
    # Solo desde la última petición (como al abrir la sala sin el registro): falta el comienzo.
    late = Session(FirstLegal(), "p1")
    late.feed(lines[max(i for i, l in enumerate(lines) if l.startswith("|request|")):])
    assert "comienzo" in late.state_problem()
    # Sin las entradas propias: los activos no coinciden con la petición.
    gap = Session(FirstLegal(), "p1")
    gap.feed([l for l in lines if not l.startswith(("|switch|p1a", "|switch|p1b", "|drag|p1"))])
    problem = gap.state_problem()
    assert problem and "no coinciden" in problem
    bt.close()


def test_copilot_protocol_over_stdio(model_dir, bridge, pool):
    """13: el copiloto habla el protocolo de server.py por stdio, con id de petición y hasta 3 opciones legales."""
    import io
    from vgc_ai.serve.rival import serve
    d, _ = model_dir
    rng = np.random.default_rng(5)
    bt, seen = _game_lines(bridge, pool, 2, [1, 1, 2, 3])
    batches = [list(seen["p2"])]
    seen["p2"].clear()
    for _ in range(4):
        if bt.ended:
            break
        acts = {}
        for s in bt.pending():
            obs, masks = encode(bt.tr[s])
            acts[s] = random_action(masks, rng)
        bt.submit(acts)
        batches.append(list(seen["p2"]))
        seen["p2"].clear()
    msgs = [{"type": "start", "mode": "copilot", "side": "p2", "k": 3, "id": 1}]
    msgs += [{"type": "feed", "lines": b, "id": 2 + i} for i, b in enumerate(batches)]
    msgs += [{"type": "reset", "side": "p2", "id": 99}, {"type": "feed", "lines": [l for b in batches for l in b], "id": 100}]
    out = io.StringIO()
    serve(io.StringIO("\n".join(json.dumps(m) for m in msgs) + "\n"), out, override=str(d))
    replies = [json.loads(l) for l in out.getvalue().splitlines()]
    assert [r["id"] for r in replies] == [m["id"] for m in msgs]
    assert replies[0]["type"] == "ready"
    sugg = [r for r in replies[1:-2] if r["type"] == "suggestion"]
    assert len(sugg) >= 3
    for r in sugg:
        assert 1 <= len(r["options"]) <= 3          # el puente no pone rqid (lo hace el servidor de Showdown)
        assert all(0 < o["prob"] <= 1 and o["choice"] for o in r["options"])
    assert replies[-2]["type"] == "ready"
    # Tras reiniciar con el registro completo, la sugerencia es la misma que con las líneas por partes.
    last = replies[-3]
    assert last["type"] == "suggestion" and replies[-1]["type"] == "suggestion"
    assert [o["choice"] for o in replies[-1]["options"]] == [o["choice"] for o in last["options"]]
    assert replies[-1]["turn"] == last["turn"]
    bt.close()
