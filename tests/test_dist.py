import numpy as np
import fakeredis
import pytest
from vgc_ai import config
from vgc_ai.dist.bus import LocalBus, RedisStreamBus
from vgc_ai.dist.checkpoints import CheckpointStore
from vgc_ai.dist.matchmaker import Matchmaker
from vgc_ai.dist.serde import dumps, loads
from vgc_ai.dist.worker import SelfPlayWorker
from vgc_ai.train import run_local
from vgc_ai.sim.obs import OBS_DIM
from vgc_ai.train.model import PolicyValueNet


def drain(bus, n=10):
    got = bus.consume(n, 200)
    return [loads(p) for _, p in got], [i for i, _ in got]


def test_worker_publishes_valid_trajectories(tmp_path, pool):
    bus = RedisStreamBus(client=fakeredis.FakeRedis(), maxlen=100)
    ck = CheckpointStore(tmp_path)
    ck.save(PolicyValueNet().state_dict(), 1)
    w = SelfPlayWorker(bus, ck, [p for _, p in pool], worker_id=0, seed=1, mm=Matchmaker(1, 0, 0))
    for _ in range(3):
        w.play_one()
    assert w.version == 1
    trajs, ids = drain(bus, 20)
    assert len(trajs) == 6 and w.dropped == 0          # self-play: 2 trayectorias por partida
    for t in trajs:
        T = len(t)
        assert T >= 2 and t.obs.shape == (T, OBS_DIM) and t.done[-1] and not t.done[:-1].any()
        assert t.kind[0] == 0                          # empieza en Team Preview
        assert np.isfinite(t.rew).all() and np.isfinite(t.logp).all()
        assert abs(t.rew[-1]) <= 1.5
    bus.ack(ids)
    assert bus.lag() == 0
    w.bridge.close()


def test_hot_reload_and_fsp(tmp_path, pool):
    bus = LocalBus(64)
    ck = CheckpointStore(tmp_path)
    ck.save(PolicyValueNet().state_dict(), 1)
    ck.save(PolicyValueNet().state_dict(), 2)
    w = SelfPlayWorker(bus, ck, [p for _, p in pool], seed=2, mm=Matchmaker(0, 1, 0), reload_every=1)
    w.play_one()
    assert w.version == 2
    ck.save(PolicyValueNet().state_dict(), 3)
    w.play_one()
    assert w.version == 3                                # recarga sin reiniciar
    w.bridge.close()
    # Una cola con datos sin leer impide que Python termine en Linux: cabían en su búfer con la observación anterior.
    trajs, _ = drain(bus, 20)
    assert trajs and bus.lag() == 0


def test_backpressure_redis():
    bus = RedisStreamBus(client=fakeredis.FakeRedis(), maxlen=3)
    assert all(bus.publish(b"x") for _ in range(3))
    assert bus.publish(b"x", timeout=0.2) is False        # lleno: no se pierde memoria
    ids, _ = zip(*bus.consume(3, 50))
    bus.ack(ids)
    assert bus.publish(b"x", timeout=0.2) is True


def test_checkpoint_atomic_and_retention(tmp_path):
    ck = CheckpointStore(tmp_path, keep=2)
    for v in range(1, 5):
        ck.save({"w": __import__("torch").zeros(1)}, v)
    assert ck.versions() == [3, 4] and ck.latest_version() == 4


def test_checkpoint_retention_never_drops_the_saved_version(tmp_path):
    """Regresión: guardar una versión menor que las existentes la podaba en el acto."""
    ck = CheckpointStore(tmp_path, keep=2)
    for v in (5, 6):
        ck.save({}, v)
    ck.save({}, 1)
    assert ck.latest_version() == 1 and ck.load()["version"] == 1


@pytest.mark.parametrize("extra", [[], ["--resume"]])
def test_run_local_refuses_to_overwrite_a_run(tmp_path, monkeypatch, extra):
    """Un run con checkpoints solo se continúa con --resume y un latest.json legible."""
    ck = CheckpointStore(tmp_path / "r")
    ck.save({}, 7)
    if extra:
        (ck.root / "latest.json").unlink()                # --resume sin saber desde dónde: tampoco se pisa

    def no_training(*a, **kw):
        raise AssertionError("no debe llegar a entrenar")

    monkeypatch.setattr(config, "CHECKPOINT_DIR", tmp_path)
    monkeypatch.setattr(run_local, "collect", no_training)
    monkeypatch.setattr("sys.argv", ["run_local", "--run", "r", *extra])
    with pytest.raises(SystemExit):
        run_local.main()
    assert ck.versions() == [7]


def test_matchmaker_mix():
    mm = Matchmaker(0.5, 0.3, 0.2, seed=0)
    modes = [mm.next(10, list(range(10)))["mode"] for _ in range(2000)]
    assert abs(modes.count("heur") / 2000 - 0.2) < 0.04
    assert mm.next(0, [0])["mode"] != "fsp"               # sin histórico no hay FSP


class FakeS3:
    """Lo mínimo de S3 que usa el almacén, con páginas de tres claves."""
    def __init__(self):
        self.data = {}

    def put_object(self, Bucket, Key, Body):
        self.data[Key] = Body

    def delete_object(self, Bucket, Key):
        self.data.pop(Key)

    def get_object(self, Bucket, Key):
        return {"Body": __import__("io").BytesIO(self.data[Key])}

    def list_objects_v2(self, Bucket, Prefix, ContinuationToken="0"):
        keys, i = sorted(k for k in self.data if k.startswith(Prefix)), int(ContinuationToken)
        more = i + 3 < len(keys)
        return {"Contents": [{"Key": k} for k in keys[i:i + 3]], "IsTruncated": more, **({"NextContinuationToken": str(i + 3)} if more else {})}


def test_s3_store_paginates_and_prunes():
    """A10: sin paginar no veía todas las versiones y nunca borraba las antiguas."""
    from vgc_ai.dist.checkpoints import S3CheckpointStore
    s = S3CheckpointStore("b", keep=5, client=FakeS3())
    for v in range(1, 10):
        s.save({}, v)
    assert s.versions() == [5, 6, 7, 8, 9] and s.load()["version"] == 9
    assert s.load_trainer(9) is None
    s.save_trainer({"steps": 3}, 9)
    assert s.load_trainer(9) == {"steps": 3} and s.load_trainer(8) is None
