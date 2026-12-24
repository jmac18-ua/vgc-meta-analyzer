import json, random
from pathlib import Path
import pytest
from vgc_ai.data.store import Store
from vgc_ai.data.sets import SetSampler
from vgc_ai.data.teams import generate_pool, generate_team, RESTRICTED
from vgc_ai.data.cache import MemoryCache

CHAOS = Path(__file__).parent / "fixtures" / "chaos.json"


@pytest.fixture(scope="module")
def store():
    s = Store("sqlite:///:memory:")
    s.ingest_chaos(json.load(open(CHAOS)), "gen9vgc2024regg", 1760, "2026-10")
    return s


def test_ingest_idempotent(store):
    n = len(store.execute("SELECT * FROM snapshots"))
    store.ingest_chaos(json.load(open(CHAOS)), "gen9vgc2024regg", 1760, "2026-10")
    assert len(store.execute("SELECT * FROM snapshots")) == n


def test_usage_and_distributions(store):
    sid = store.latest_snapshot()
    top = store.usage(sid, 5)
    assert len(top) == 5 and top[0]["usage"] >= top[-1]["usage"]
    items = store.distribution(sid, top[0]["species"], "item")
    assert abs(sum(w for _, w in store.distribution(sid, top[0]["species"], "item", 1000)) - 1) < 1e-6


def test_sampler_conditions_on_observed(store):
    sid = store.latest_snapshot()
    s = SetSampler(store, sid).sample("Incineroar", random.Random(1), moves_seen=["Fake Out"], item_seen="sitrusberry")
    assert "fakeout" in s.moves and s.item == "sitrusberry" and len(s.moves) == 4


def test_team_generation_valid(store):
    sid = store.latest_snapshot()
    pool = generate_pool(store, sid, 30, seed=3)
    for arch, packed in pool:
        mons = packed.split("]")
        assert len(mons) == 6
        names = [m.split("|")[0] for m in mons]
        items = [m.split("|")[2] for m in mons]
        assert len(set(names)) == 6 and len(set(items)) == 6
        assert sum(n in RESTRICTED for n in names) <= 1


def test_cache_ttl():
    c = MemoryCache(maxsize=2, ttl=100)
    c.set("a", 1); c.set("b", 2); c.set("c", 3)
    assert c.get("a") is None and c.get("c") == 3


def test_api(store):
    from fastapi.testclient import TestClient
    from vgc_ai.data.api import create_app
    c = TestClient(create_app(store, MemoryCache()))
    assert c.get("/meta/usage?limit=3").json()[0]["species"]
    assert c.get("/pokemon/Incineroar").status_code == 200
    assert c.get("/pokemon/Nope").status_code == 404
    r = c.get("/pokemon/Incineroar/infer", params={"moves": ["fakeout"]}).json()
    assert "fakeout" in r[0]["moves"]
    assert len(c.get("/teams/generate?n=2&seed=1").json()) == 2


def test_real_month_wins_over_local_data():
    """A6: 'local' se ordenaba por delante de cualquier mes real."""
    s, chaos = Store("sqlite:///:memory:"), json.load(open(CHAOS))
    local = s.ingest_chaos(chaos, "gen9vgc2024regg", 1760, "local")
    assert s.latest_snapshot("gen9vgc2024regg", 1760, None) == local
    s.ingest_chaos(chaos, "gen9vgc2024regg", 1760, "2026-09")
    last = s.ingest_chaos(chaos, "gen9vgc2024regg", 1760, "2026-10")
    assert s.latest_snapshot("gen9vgc2024regg", 1760, None) == last


def test_failed_ingest_keeps_the_previous_data():
    """A13: un volcado defectuoso no puede dejar la instantánea a medias."""
    s, chaos = Store("sqlite:///:memory:"), json.load(open(CHAOS))
    sid = s.ingest_chaos(chaos, "gen9vgc2024regg", 1760, "2026-10")
    before = s.usage(sid, 1000)
    bad = dict(chaos, data=dict(chaos["data"], Roto={"usage": "no es un número"}))
    with pytest.raises(ValueError):
        s.ingest_chaos(bad, "gen9vgc2024regg", 1760, "2026-10")
    s.commit()
    assert s.latest_snapshot("gen9vgc2024regg", 1760, "2026-10") == sid and s.usage(sid, 1000) == before
