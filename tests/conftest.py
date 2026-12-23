import json
from pathlib import Path
import pytest
from vgc_ai.data.store import Store
from vgc_ai.data.teams import generate_pool

CHAOS = Path(__file__).parent / "fixtures" / "chaos.json"


@pytest.fixture(scope="session")
def pool():
    s = Store("sqlite:///:memory:")
    sid = s.ingest_chaos(json.load(open(CHAOS)), "gen9vgc2024regg", 1760, "t")
    return generate_pool(s, sid, 40, seed=1)


@pytest.fixture(scope="session")
def bridge():
    from vgc_ai.sim.battle import Bridge
    b = Bridge()
    yield b
    b.close()
