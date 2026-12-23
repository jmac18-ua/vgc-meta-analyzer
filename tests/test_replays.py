"""Partidas reales (vgc-replay/1) -> decisiones: verificación con partidas simuladas cuya verdad se conoce."""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="sin Node para simular partidas")


def sample(fmt: str, games: int, seed: int) -> list[dict]:
    out = subprocess.run([NODE, "sim/sample-replays.cjs", fmt, str(games), str(seed)], cwd=ROOT, capture_output=True,
                         text=True, encoding="utf8", timeout=300, check=True).stdout
    return [json.loads(x) for x in out.splitlines() if x.strip()]


def test_regg_recupera_las_acciones():
    from vgc_ai.data import replays
    recs = sample("gen9vgc2024regg", 12, 21)
    assert all(not replays.check(r) for r in recs)
    assert all(r["timeline"]["issues"] == [] for r in recs)
    rep = replays.ground_truth(recs)
    assert rep["estado"]["activos"] > 0 and len(set(rep["estado"].values())) == 1, rep
    assert rep["preview"]["lideres_ok"] == 1.0
    assert rep["move"]["cobertura"] > 0.75 and rep["move"]["precision"] > 0.98, rep
    assert rep["switch"]["cobertura"] > 0.9 and rep["switch"]["precision"] > 0.97, rep


def test_regg_decisiones_entrenables(tmp_path):
    import numpy as np
    from vgc_ai.data import replays
    from vgc_ai.sim.obs import OBS_DIM
    recs = sample("gen9vgc2024regg", 3, 4)
    ds = [d for r in recs for d in replays.convert(r) if d.usable]
    assert {d.kind for d in ds} >= {"preview", "move"}
    for d in ds:
        assert d.obs.shape == (OBS_DIM,) and np.isfinite(d.obs).all()
        assert d.result in (1.0, -1.0, 0.0) and "puntos_de_estadistica" in d.hidden
        if d.kind != "preview":
            from vgc_ai.sim.actions import conditional_b
            a, b = d.label
            assert a == -1 or d.masks["a"][a] == 1
            mb = conditional_b(d.masks["b"], a, d.masks["ctx"]) if a != -1 else d.masks["b"]
            assert b == -1 or mb[b] == 1
    replays.save(ds, tmp_path / "d.npz")
    z = np.load(tmp_path / "d.npz")
    assert z["obs"].shape == (len(ds), OBS_DIM) and z["actions"].shape == (len(ds), 4) and str(z["format"]) == "gen9vgc2024regg"


def test_sin_hojas_o_de_otro_reglamento():
    from vgc_ai.data import replays
    r = sample("gen9vgc2024regg", 1, 9)[0]
    r["timeline"]["events"] = [e for e in r["timeline"]["events"] if "sheet" not in e]
    assert replays.convert(r) == []                      # sin Open Team Sheets no se reconstruye la petición
    assert replays.check({**r, "format": "gen9championsvgc2026regmc"})
    with pytest.raises(ValueError):
        replays.convert({**r, "schema": "otro"})


def test_champions_mc_con_megas():
    """M-C se convierte en su propio proceso (VGC_FORMAT): Pokédex, vocabulario y megaevolución de Champions."""
    path = ROOT / "data" / "pools" / "gen9championsvgc2026regmc.json"
    if not (ROOT / "sim" / "vendor" / "pokemon-showdown-71f3f31" / "dist").is_dir() or not path.is_file():
        pytest.skip("sin el simulador de Champions (node sim/install-showdown.cjs master-71f3f31)")
    recs = sample("gen9championsvgc2026regmc", 12, 3)
    code = ("import json,sys; from vgc_ai.data import replays; "
            "recs=[json.loads(x) for x in sys.stdin.read().splitlines()]; "
            "ds=[d for r in recs for d in replays.convert(r)]; "
            "print(json.dumps({'gt': replays.ground_truth(recs), 'mega': sum(1 for d in ds if any(16 <= x < 32 for x in d.label[:2]) and d.kind == 'move')}))")
    env = {**os.environ, "VGC_FORMAT": "gen9championsvgc2026regmc", "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1"}
    out = subprocess.run([sys.executable, "-c", code], cwd=ROOT, input="\n".join(json.dumps(r) for r in recs), env=env,
                         capture_output=True, text=True, encoding="utf8", timeout=300, check=True).stdout
    rep = json.loads(out.strip().splitlines()[-1])
    assert rep["mega"] > 0
    assert rep["gt"]["estado"]["activos"] > 0 and len(set(rep["gt"]["estado"].values())) == 1
    assert rep["gt"]["move"]["cobertura"] > 0.75 and rep["gt"]["move"]["precision"] > 0.98, rep
    assert rep["gt"]["switch"]["precision"] > 0.97, rep


def test_contrato_v1_de_A_y_division_por_serie():
    """Las filas por prefijo del contrato v1 de A se agrupan en partidas; la división nunca separa una serie."""
    from vgc_ai.data import replays
    recs = sample("gen9vgc2024regg", 4, 31)
    rows = []
    for r in recs:
        lines = [e["line"] for e in r["timeline"]["events"] if "line" in e]
        sheets = [e["sheet"] for e in r["timeline"]["events"] if "sheet" in e]
        turns = [i for i, x in enumerate(lines) if x.startswith("|turn|")]
        for i in turns:
            for side in ("p1", "p2"):
                rows.append({"version": 1, "room": r["id"], "splitGroup": "serie-" + r["id"][-1:] if r["id"][-1] in "01" else r["id"],
                             "observation": {"format": r["format"], "side": side, "turn": int(lines[i].split("|")[2]),
                                             "lines": lines[:i + 1], "sheets": sheets}, "labels": []})
    games = replays.from_public_v1(rows)
    assert len(games) == 4 and all(g["truncated"] and g["winner"] is None for g in games)
    assert all(d.usable or d.kind for g in games for d in replays.convert(g))
    groups = [replays.group_of(g) for g in games]
    ev = replays.split_groups(groups, 0.5)
    assert ev == replays.split_groups(list(reversed(groups)), 0.5)      # estable: no depende del orden
    assert replays.base_format("gen9championsvgc2026regmcbo3") == "gen9championsvgc2026regmc"


def test_causal_prefix_private_and_late_sheets():
    import copy
    import numpy as np
    from vgc_ai.data import replays as r
    game = sample("gen9vgc2024regg", 1, 21)[0]
    events = game["timeline"]["events"]
    cut = next(i for i, e in enumerate(events) if e.get("line") == "|turn|1")
    side = "p1"

    def decision(record):
        return next(d for d in r.convert(record, [side]) if d.turn == 1 and d.kind == "move")

    first = decision(game)
    alt = copy.deepcopy(game)
    other = alt["timeline"]["events"]
    other[:] = other[:cut+1] + [e for e in other[cut+1:] if e.get("line", "").startswith("|move|p1")][:1]
    alt["winner"] = "p2"
    alt["ratings"] = {"p1": 2500}
    alt["truth"] = []
    for e in other:
        if e.get("sheet", {}).get("side") == "p2":
            e["sheet"]["team"][0]["moves"] = ["Secret"]
    changed = decision(alt)
    np.testing.assert_array_equal(first.obs, changed.obs)
    for k in first.masks:
        np.testing.assert_array_equal(first.masks[k], changed.masks[k])
    assert not first.masks["a"][r.SW0:r.SW0+2].any()
    assert "traidos_sin_ver" in first.hidden
    late = next(e for e in events if e.get("sheet", {}).get("side") == side)
    events.remove(late)
    events.insert(cut, late)
    assert all(d.turn > 1 for d in r.convert(game, [side]))
    events.append({"line": "|request|{}", "turn": 1})
    with pytest.raises(ValueError):
        r.convert(game)


def test_forced_targets_and_abilities():
    from vgc_ai.data import replays as r
    side = r._Side("p1", [{"species": "Pikachu", "moves": ["Thunderbolt"], "ability": "Static"},
                          {"species": "Raichu", "moves": ["Protect"]}])
    tr = r.Tracker("p1")
    for line in ["|switch|p1a: m1|Pikachu|100/100", "|switch|p1b: m2|Raichu|100/100",
                 "|-ability|p1a: m1|Lightning Rod", "|turn|1"]:
        tr.feed([line])
        side.observe(r._parts(line))
    conv = r.Converter({"schema": r.SCHEMA, "format": r.config.DEFAULT_FORMAT, "timeline": {"version": 1, "events": []}})
    assert conv._pokemon(tr, side, 0, True)["ability"] == "lightningrod"
    move = "|move|p1a: m1|Thunderbolt|p2a: m3"
    assert conv._turn_label(side, [move], tr)[0][0] == 1
    for phase in [[move+"|[from] ability: Dancer"], ["|move|p2a: m3|Follow Me", move],
                  ["|cant|p1a: m1|flinch", move], ["|-start|p1a: m1|Encore", move],
                  ["|switch|p1a: m4|Raikou|100/100"]]:
        assert conv._turn_label(side, phase, tr)[0][0] == -1
    side.observe(r._parts("|-prepare|p1a: m1|Thunderbolt"))
    assert conv._turn_label(side, [move], tr)[0][0] == -1


def test_frozen_partitions(tmp_path):
    from vgc_ai.data import partitions as p
    fmt = p.config.DEFAULT_FORMAT

    def game(n, group, number):
        return {"schema": "vgc-replay/1", "format": fmt, "mode": "bo3", "game": number,
                "id": f"battle-{fmt}bo3-{n}", "splitGroup": f"game-bestof3-{fmt}bo3-{group}",
                "timeline": {"version": 1, "events": [{"line": f"|turn|{n}"}]}}
    records = [game(3*i+j, i, j) for i in range(60) for j in (1, 2)]
    old = p.manifest(records)
    assert p.manifest(reversed(records)) == old
    mapping = {}
    for entry in old["rooms"].values():
        assert mapping.setdefault(entry["group"], entry["split"]) == entry["split"]
    assert set(mapping.values()) == {"train", "validation", "test"}
    more = records + [game(300+i, 300+i, 1) for i in range(100)]
    new = p.manifest(more, old)
    assert all(new["rooms"][k] == v for k, v in old["rooms"].items())
    assert all(e["split"] != "test" for k,e in new["rooms"].items() if k not in old["rooms"])
    unknown = dict(records[0], splitGroup=records[0]["id"])
    assert p.manifest([unknown])["rooms"][unknown["id"]]["split"] == "excluded"
    for dup in [records[0], dict(records[0], id="other"), game(500, 0, 1)]:
        with pytest.raises(ValueError):
            p.manifest(records + [dup])
    with pytest.raises(ValueError):
        p.manifest(records[1:], old)


def test_stream_games_and_legacy_arrays(tmp_path):
    from vgc_ai.data.replays import read
    path = tmp_path / "input.jsonl"
    rows = [{"id": "a"}, {"id": "b"}]
    path.write_text("\n" + json.dumps(rows, indent=2), encoding="utf-8-sig")
    assert list(read(path)) == rows
    path.write_text("\n\n".join(map(json.dumps, rows)) + "\n{", encoding="utf8")
    stream = read(path)
    assert [next(stream), next(stream)] == rows
    with pytest.raises(json.JSONDecodeError):
        next(stream)
