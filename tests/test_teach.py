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
