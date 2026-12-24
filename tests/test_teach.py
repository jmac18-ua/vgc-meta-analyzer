"""Enseñar a la IA (34): traducción de comandos, punto de vista de la IA y pesos de la mezcla."""
import json
import shutil
import subprocess

import numpy as np
import pytest

from vgc_ai import config
from vgc_ai.data import teach

FMT = config.DEFAULT_FORMAT
pytestmark = pytest.mark.skipif(not shutil.which("node") or not config.pool_path(FMT).exists(), reason="falta Node o la colección")

# Partidas entre elecciones legales aleatorias. Cada decisión de la IA se corrige con otra opción legal.
SCRIPT = r"""
const {Game}=require('./sim/practice.cjs'),{timeline,verify,exportGame}=require('./sim/teach.cjs');
const pool=JSON.parse(require('fs').readFileSync(process.argv[2])).teams;
let s=12345;const rnd=()=>(s=(s*1664525+1013904223)>>>0)/4294967296;
for(let g=0;g<4;g++){
  const teams=[pool[g][1],pool[g+9][1]],game=new Game({teams,format:process.argv[1],seed:[g+1,2,3,4]});
  game.random=rnd;let st=game.act([0,1,2,3]);
  for(let n=0;n<60&&!st.ended;n++){const x=game.act(st.options.map(l=>Math.floor(rnd()*l.length)));if(!x.error)st=x;}
  const record=game.record(),lessons=[];
  for(const t of timeline({teams,record}).steps){
    let v;for(let k=0;k<20&&!v;k++)try{v=verify({teams,record,step:t.step,selection:t.preview?[3,2,1,0]:t.options.map(l=>Math.floor(rnd()*l.length))});}catch{}
    lessons.push({step:t.step,cmd:v.cmd,verdict:v.same?'good':'fix',reason:'otro'});
  }
  console.log(JSON.stringify(exportGame({id:'g'+g,group:'g'+g,saved:'',usePlayer:true,teams,record,lessons})));
}"""


@pytest.fixture(scope="module")
def records():
    out = subprocess.run(["node", "-e", SCRIPT, FMT, str(config.pool_path(FMT))], cwd=config.ROOT, capture_output=True, text=True, encoding="utf8", timeout=60)
    assert out.returncode == 0, out.stderr[-800:]
    return [json.loads(x) for x in out.stdout.splitlines()]


def test_every_legal_command_has_a_label(records):
    from vgc_ai.sim.actions import to_choice
    for r in records:
        rows, skipped = teach.convert(r)
        assert not skipped
        assert len(rows) == len(r["decisions"])
        for d, source in rows:
            if d.kind == "preview":
                assert "team " + "".join(str(i + 1) for i in d.label) == d.names[0]
            else:
                assert d.masks["a"][d.label[0]] and len(d.label) == 2
            if source == "fix":
                assert d.side == "p2" and d.result == 0


def test_last_reserve_in_the_second_slot_is_the_same_play():
    from vgc_ai.sim.actions import PASS, SW0, build_masks
    from vgc_ai.sim.tracker import Tracker
    tr = Tracker("p1")
    side = [{"ident": f"p1: {i}", "condition": c} for i, c in enumerate(("0 fnt", "0 fnt", "0 fnt", "50/100"))]
    tr.request = {"forceSwitch": [True, True], "side": {"id": "p1", "pokemon": side}}
    masks = build_masks(tr)
    assert teach.action_of(tr, masks, "pass, switch 4") == teach.action_of(tr, masks, "switch 4, pass") == [SW0 + 1, PASS]
    assert teach.action_of(tr, masks, "pass, pass") is None and teach.action_of(tr, masks, "pass, switch 3") is None


def test_label_roundtrip_and_no_future_information(records):
    r = records[0]
    full = [d for d, s in teach.convert(r)[0] if d.side == "p2"]
    half = json.loads(json.dumps(r))
    cut = [d for d in half["decisions"] if d["side"] == "p2"][:3]
    # Cambiar todo lo posterior a la tercera decisión no altera lo que veía la IA.
    half["views"]["p2"] = half["views"]["p2"][:cut[-1]["at"]] + ["|faint|p1a: Inventado"]
    half["decisions"] = [d for d in half["decisions"] if d["side"] == "p1"][:1] + cut
    early = [d for d, s in teach.convert(half)[0] if d.side == "p2"]
    assert len(early) == 3
    for a, b in zip(early, full):
        assert np.array_equal(a.obs, b.obs) and a.label == b.label


def test_illegal_command_is_reported_not_guessed(records):
    r = json.loads(json.dumps(records[0]))
    r["lessons"] = [{"step": 1, "cmd": "switch 9, pass", "verdict": "fix", "reason": "otro"}]
    r["usePlayer"] = False
    rows, skipped = teach.convert(r)
    assert not rows and skipped == {"fix": 1}


def test_rematches_share_split_and_wrong_format_is_rejected(records):
    assert teach.split_of("x") == teach.split_of("x")
    share = sum(teach.split_of(str(i)) == "validation" for i in range(2000)) / 2000
    assert .15 < share < .25
    with pytest.raises(ValueError):
        teach.convert(dict(records[0], format="otro"))


def test_taught_weights_are_capped_and_fixes_have_no_value():
    pytest.importorskip("torch")
    from vgc_ai.train.pilot import TEACH_CAP, add_taught, mixture
    n = 1000
    sim = {"obs": np.zeros((n, 1), np.float32), "act": np.full((n, 4), 1), "kind": np.ones(n, int)}
    part = {"obs": np.zeros((2, 1), np.float32), "act": np.full((2, 4), 1), "kind": np.ones(2, int),
            "row_w": np.array([1., .25], np.float32), "value_ok": np.array([0., 1.], np.float32)}
    base, stats = mixture(sim, {}, 0)
    data, info = add_taught(base, stats, part, .5)
    w = data["policy_w"].numpy()
    assert info[-1]["weight"] < .02                      # dos ejemplos no llegan al 50 % pedido
    assert w[-2] / w[0] == pytest.approx(TEACH_CAP, rel=1e-3)
    assert w[-1] / w[-2] == pytest.approx(.25)
    assert (w * 2).sum() == pytest.approx(2 * (n + 2) / 2, rel=1e-3)
    assert data["value_w"][-2] == 0 and data["value_w"].sum().item() == pytest.approx(n + 2, rel=1e-3)


def test_reserved_split_matches_the_panel():
    code = "const t=s=>parseInt(require('crypto').createHash('sha256').update('vgc-teach:'+s).digest('hex').slice(0,8),16)%5===0;console.log(JSON.stringify([...Array(50).keys()].map(i=>t(String(i)))))"
    js = json.loads(subprocess.run(["node", "-e", code], capture_output=True, text=True, timeout=30).stdout)
    assert js == [teach.split_of(str(i)) == "validation" for i in range(50)] and teach.LIMITS["reserveEvery"] == 5


def match(scores, rejected=0, low=.5):
    games = [{"pair": i, "score": s} for i, x in enumerate(scores) for s in (x, x)]
    return {"pairs": len(scores), "games_detail": games, "winrate": float(np.mean(scores)), "rejected": {"a": rejected, "b": 0}, "ci95_pair_bootstrap": [low, 1.]}


def test_adoption_rule():
    from vgc_ai.train.teach_trial import decide, enough
    good = {"parent": match([.2, .3] * 10), "control": match([.25, .3] * 10), "taught": match([.4, .5] * 10)}
    nll = {"control": 1.6, "taught": 1.61}
    assert decide(good, match([.6] * 20), nll)["adoptar"]
    assert not decide(good, match([.6] * 20), nll, rehearsal=True)["adoptar"]
    assert not decide(good, match([.6] * 20, rejected=1), nll)["comprobaciones"]["legalidad"]
    assert not decide(good, match([.6] * 20, low=.4), nll)["comprobaciones"]["no_retrocede"]
    assert not decide(good, match([.6] * 20), {"control": 1.6, "taught": 1.7})["adoptar"]
    same = decide(dict(good, taught=good["parent"]), match([.5] * 20), nll)
    assert not same["comprobaciones"]["mejora_heuristico"] and not same["comprobaciones"]["atribuible"]
    assert len(enough({"train": [], "validation": []})) == 3


def test_early_stopping_keeps_the_best_epoch(monkeypatch):
    import torch
    from vgc_ai.train import pilot
    net = torch.nn.Linear(1, 1)
    scores = iter([1.5, 1.2, 1.3, 1.4, 1.1])
    seen = []

    def fake(net, _):
        seen.append(net.weight.detach().clone())
        return {"nll_por_accion": next(scores)}
    monkeypatch.setattr(pilot, "evaluate", fake)
    monkeypatch.setattr(pilot, "partial", lambda net, b: (net(b["obs"])[:, 0], None, net(b["obs"])[:, 0], None))
    d = {"obs": torch.ones(4, 1), "policy_w": torch.ones(4), "value_w": torch.ones(4), "ret": torch.zeros(4)}
    hist = pilot.train(net, d, 5, 4, .1, .5, 1, {"simuladas": None}, patience=2)
    assert len(hist) == 4 and hist[1]["elegida"] and torch.equal(net.weight, seen[1])


def test_merge_keeps_pairs_as_the_sampling_unit():
    from vgc_ai.train.teach_trial import merge, pair_scores
    one, two = match([0., 1., .5]), match([1., 1., .5], rejected=2)
    m = merge([one, two])
    assert m["games"] == 12 and m["pairs"] == 3 and m["rejected"]["a"] == 2 and m["winrate"] == round(2 / 3, 4)
    assert pair_scores(m).tolist() == [.5, 1., .5]
    # Repetir la misma red no estrecha el intervalo: las parejas de equipos son la unidad.
    assert merge([one, one])["ci95_pair_bootstrap"] == merge([one])["ci95_pair_bootstrap"]


def test_simulated_shards_split_and_resume(tmp_path, monkeypatch):
    from vgc_ai.train import simulate
    calls = []

    def fake(pool, n, seed, eps, teacher, iterations):
        calls.append(seed)
        return [[np.full(3, seed, np.float16), np.zeros(200, np.uint8), 1, np.array([1, 2, 0, 0], np.int16), .5]] * n
    monkeypatch.setattr(simulate, "collect", fake)
    monkeypatch.setattr(simulate, "from_sim", lambda rows: {"obs": np.stack([r[0] for r in rows]).astype(np.float32), "act": np.stack([r[3] for r in rows]).astype(np.int64)})
    monkeypatch.setattr(simulate, "SHARD", 4)
    run = lambda **k: simulate.simulated(["x"], 10, 100, .1, cache=tmp_path, **k)
    run(part=(0, 2)), run(part=(1, 2))
    assert sorted(calls) == [100, 110, 120]
    d = run()
    assert len(calls) == 3 and d["obs"][:, 0].tolist() == [100] * 4 + [110] * 4 + [120] * 2
    simulate.simulated(["x"], 10, 100, .1, "mcts", cache=tmp_path)
    assert len(calls) == 6, "otro profesor no reutiliza los bloques"
