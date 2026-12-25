"""02b · Champions Reg. M-A: reglas por reglamento sin alterar Reg. G ni la IA."""
import json
import random
import shutil
from pathlib import Path

import pytest

from vgc_ai import config
from vgc_ai.data import dex
from vgc_ai.data.sets import PokemonSet, SetSampler
from vgc_ai.data.store import Store

MA = "gen9championsvgc2026regma"
ROOT = Path(__file__).resolve().parent.parent
CHAOS = ROOT / "data" / "smogon" / f"{MA}-1760-2026-06.json"
needs_node = pytest.mark.skipif(not shutil.which("node") or not (ROOT / "sim" / "node_modules" / "pokemon-showdown").exists(),
                                reason="requiere Node y sim/node_modules")


def test_registro_por_reglamento():
    assert config.DEFAULT_FORMAT == "gen9vgc2024regg"
    assert config.mechanics(config.DEFAULT_FORMAT) == {"tera": True, "mega": False, "statPoints": False, "teamSize": 6}
    assert config.mechanics(MA) == {"tera": False, "mega": True, "statPoints": True, "teamSize": 6}
    config.require_build(config.DEFAULT_FORMAT)
    config.require_build(MA)
    # 02c: M-C y M-D usan su simulador (master fijado). M-D toma prestada la red de M-C.
    config.require_build("gen9championsvgc2026regmc")
    config.require_build("gen9championsvgc2026regmd")
    assert config.model_format("gen9championsvgc2026regmd") == "gen9championsvgc2026regmc"
    assert config.model_format("gen9championsvgc2026regmc") == "gen9championsvgc2026regmc"
    assert config.rule("gen9championsvgc2026regmc")["sim"] == "master-71f3f31"
    assert "sim" not in config.rule(MA) and "sim" not in config.rule(config.DEFAULT_FORMAT)
    with pytest.raises(ValueError):  # modelos separados: sin IA neuronal para Champions
        config.require_ai(MA)
    assert config.pool_path(MA).name == f"{MA}.json"
    assert config.pool_path(MA) != config.pool_path(config.DEFAULT_FORMAT)


def test_dex_por_reglamento_comparte_cache():
    assert dex.load() is dex.load(None) is dex.load(config.DEFAULT_FORMAT)
    assert dex.species("Charizard-Mega-Y") is None  # vocabulario del modelo de Reg. G sin cambios
    mega = dex.species("Charizard-Mega-Y", MA)
    assert mega["item"] == "charizarditey" and mega["team"] == "Charizard"
    with pytest.raises(ValueError, match="build_dex"):
        dex.load("gen9championsvgc2026regmz")
    mc = dex.species("Floette-Mega", "gen9championsvgc2026regmc")
    assert mc and mc["item"] == "floettite"


def test_pack_sin_teratipo():
    s = PokemonSet("Incineroar", "sitrusberry", "intimidate", ["fakeout"], "Adamant", (32, 32, 0, 0, 2, 0), "")
    assert s.pack().endswith("|50|")
    t = PokemonSet("Incineroar", "sitrusberry", "intimidate", ["fakeout"], "Adamant", (252, 4, 0, 0, 252, 0), "ghost")
    assert t.pack().endswith("|50|,,,,,Ghost")


@pytest.mark.skipif(not CHAOS.exists(), reason=f"falta {CHAOS.name}")
def test_sampler_champions_megas_y_puntos(tmp_path):
    store = Store(f"sqlite:///{tmp_path / 'stats.db'}")
    sid = store.ingest_chaos(json.loads(CHAOS.read_text(encoding="utf8")), MA, 1760, "2026-06")
    other = store.latest_snapshot(MA, 1760)
    assert other == sid and store.latest_snapshot() is None  # estadísticas separadas por reglamento
    sampler = SetSampler(store, sid)
    rng = random.Random(3)
    s = sampler.sample("Charizard-Mega-Y", rng)
    assert (s.species, s.item, s.tera) == ("Charizard", "charizarditey", "")
    # Empieza con una habilidad de Charizard, no con Drought, que es la de la mega (35).
    assert {sampler.sample("Charizard-Mega-Y", rng).ability for _ in range(40)} <= {"blaze", "solarpower"}
    assert sampler.sample("Floette-Mega", rng).ability in {"flowerveil", "symbiosis"}
    for name in ("Incineroar", "Garchomp", "Sinistcha"):
        evs = sampler.sample(name, rng).evs
        assert max(evs) <= 32 and sum(evs) <= 66


@needs_node
@pytest.mark.skipif(not CHAOS.exists(), reason=f"falta {CHAOS.name}")
def test_genera_equipos_validos_de_champions(tmp_path):
    from vgc_ai.data.teams import generate_teams
    from vgc_ai.data.validation import showdown
    store = Store(f"sqlite:///{tmp_path / 'stats.db'}")
    sid = store.ingest_chaos(json.loads(CHAOS.read_text(encoding="utf8")), MA, 1760, "2026-06")
    rows = generate_teams(store, sid, random.Random(7), 6)
    assert len(rows) == 6
    assert showdown(MA, teams=[packed for _, packed, _ in rows]) == [[]] * 6
    assert all(not s.tera for _, _, sets in rows for s in sets)


@needs_node
@pytest.mark.skipif(not CHAOS.exists(), reason=f"falta {CHAOS.name}")
def test_repara_colecciones_con_habilidad_de_mega(tmp_path, monkeypatch):
    from vgc_ai.data import teams as module
    from vgc_ai.data.validation import showdown
    url = f"sqlite:///{tmp_path / 'stats.db'}"
    store = Store(url)
    sid = store.ingest_chaos(json.loads(CHAOS.read_text(encoding="utf8")), MA, 1760, "2026-06")
    good = [[a, p] for a, p, _ in module.generate_teams(store, sid, random.Random(7), 6)]
    mega = {"charizarditey": "drought", "floettite": "fairyaura", "gengarite": "shadowtag"}

    def spoil(mon):
        part = mon.split("|")
        part[3] = mega.get(part[2], part[3])
        return "|".join(part)

    bad = [[a, "]".join(spoil(m) for m in p.split("]"))] for a, p in good]
    broken = sum(x != y for (_, p), (_, q) in zip(good, bad) for x, y in zip(p.split("]"), q.split("]")))
    assert broken and any(showdown(MA, teams=[p for _, p in bad])), "el validador debe rechazarlo"
    path = tmp_path / "pool.json"
    path.write_text(json.dumps({"format": MA, "cutoff": 1760, "month": "2026-06", "teams": bad}), encoding="utf8")
    monkeypatch.setattr(module, "Store", lambda read_only: Store(url, read_only=read_only))
    assert module.repair(path) == broken and module.repair(path) == 0
    fixed = json.loads(path.read_text(encoding="utf8"))["teams"]
    hide = lambda packed: [m.split("|")[:3] + m.split("|")[4:] for m in packed.split("]")]
    assert [[a, hide(p)] for a, p in fixed] == [[a, hide(p)] for a, p in good], "solo cambia la habilidad"


@pytest.mark.skipif(not config.pool_path(MA).exists(), reason="falta la colección de M-A")
def test_coleccion_champions_separada():
    data = json.loads(config.pool_path(MA).read_text(encoding="utf8"))
    assert data["format"] == MA and len(data["teams"]) == 200
    default = json.loads(config.pool_path().read_text(encoding="utf8"))
    assert default["format"] == config.DEFAULT_FORMAT


MC, MD = "gen9championsvgc2026regmc", "gen9championsvgc2026regmd"
NEXT = ROOT / "sim" / "vendor" / "pokemon-showdown-71f3f31"


@pytest.mark.skipif(not NEXT.exists() or not config.pool_path(MC).exists(), reason="requiere el simulador de M-C y su colección")
def test_coleccion_provisional(tmp_path, monkeypatch):
    """02c: equipos legales y reproducibles a partir de hojas vistas; aparte de la evaluación y nunca para entrenar."""
    from vgc_ai.data import provisional, validation
    base = json.loads(config.pool_path(MC).read_text(encoding="utf8"))["teams"]
    moves = lambda packed: packed.split("|")[4].split(",")
    team = [{"species": provisional._name(m), "item": m.split("|")[2], "ability": m.split("|")[3], "moves": moves(m), "nature": m.split("|")[5]}
            for m in base[3][1].split("]")]
    made, real = provisional.build([team], base, MD, MC, n=12, seed=4)
    assert real == 1 and len(made) == 12
    assert (made, real) == provisional.build([team], base, MD, MC, n=12, seed=4)
    assert not any(validation.showdown(MD, teams=[t for _, t in made]))
    used = {provisional.fingerprint(t) for _, t in made}
    apart, real = provisional.build([team], base, MD, MC, n=6, seed=4, exclude=used)
    assert real == 0 and not used & {provisional.fingerprint(t) for _, t in apart}
    path = tmp_path / "pool.json"
    path.write_text(json.dumps({"format": MD, "source": "provisional", "teams": made}), encoding="utf8")
    monkeypatch.setattr(config, "DEFAULT_FORMAT", MD)
    monkeypatch.setattr(config, "require_sim", lambda *a: None)
    with pytest.raises(ValueError, match="sin procedencia"):
        validation.read_pool(path)


def test_red_prestada_exige_la_misma_pokedex(tmp_path, monkeypatch):
    """La red de M-C vale en M-D solo si el Pokédex es idéntico byte a byte."""
    from vgc_ai.serve import compat
    (tmp_path / "manifest.json").write_text(json.dumps({"schema": 1, "format": MC, "dex_sha256": compat.dex_hash(MC), "files": {}}), encoding="utf8")
    ok = lambda name: next(c["ok"] for c in compat.verify(tmp_path, MD)["checks"] if c["name"] == name)
    assert ok("reglamento") and ok("Pokédex")
    monkeypatch.setattr(compat, "dex_hash", lambda fmt: "otra")
    assert not ok("Pokédex")
