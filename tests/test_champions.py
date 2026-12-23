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
    # 02c: M-C se construye con su simulador (master fijado); M-D espera a tener estadísticas.
    config.require_build("gen9championsvgc2026regmc")
    with pytest.raises(ValueError, match="no está habilitada"):
        config.require_build("gen9championsvgc2026regmd")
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


@pytest.mark.skipif(not config.pool_path(MA).exists(), reason="falta la colección de M-A")
def test_coleccion_champions_separada():
    data = json.loads(config.pool_path(MA).read_text(encoding="utf8"))
    assert data["format"] == MA and len(data["teams"]) == 200
    default = json.loads(config.pool_path().read_text(encoding="utf8"))
    assert default["format"] == config.DEFAULT_FORMAT
