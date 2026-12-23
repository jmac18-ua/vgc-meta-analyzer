import json
from pathlib import Path
import pytest
from vgc_ai.data.etl import run
from vgc_ai.data.store import Store
from vgc_ai.data.validation import read_pool, showdown
from vgc_ai import config

SOURCE = Path(__file__).parent / "fixtures" / "chaos.json"


def test_legal_export_and_training_input(tmp_path, monkeypatch):
    file = tmp_path / "pool.json"
    monkeypatch.setenv("VGC_POOL", str(file))
    db = Store("sqlite:///:memory:")
    run(db, config.DEFAULT_FORMAT, 1760, "2026-10", str(SOURCE), 200)
    rows = read_pool(file)
    assert len(rows) == 200
    assert showdown(config.DEFAULT_FORMAT, names=["Ogerpon", "Ogerpon-Wellspring"]) == ["Ogerpon"] * 2
    data = json.loads(file.read_text())
    data["teams"][0][1] = "]".join([rows[0][1].split("]")[0]] * 6)
    file.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="Equipo 0"):
        read_pool(file)
    file.write_text(json.dumps(rows))
    with pytest.raises(ValueError, match="procedencia"):
        read_pool(file)


def test_no_cross_format_fallback():
    db = Store("sqlite:///:memory:")
    data = json.loads(SOURCE.read_text())
    other = "gen9championsvgc2026regma"
    with pytest.raises(ValueError):
        db.ingest_chaos(data, other, 1760, "2026-10")
    db.ingest_chaos(data, config.DEFAULT_FORMAT, 1760, "2026-10")
    assert db.latest_snapshot(other) is None
    assert db.latest_snapshot(cutoff=1500) is None
    assert db.latest_snapshot(month="2026-09") is None
    with pytest.raises(ValueError):
        config.require_ai(other)
