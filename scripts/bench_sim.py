"""Benchmark del simulador: N partidas aleatorias (con máscaras) repartidas en P procesos."""
import argparse, time, multiprocessing as mp
import numpy as np
from vgc_ai.data.store import Store
from vgc_ai.sim.battle import Bridge, Battle
from vgc_ai.sim.actions import random_action


def work(args):
    wid, n = args
    st = Store(); pool = st.load_pool(st.latest_snapshot()); rng = np.random.default_rng(wid)
    br = Bridge(); turns = fb = done = 0
    for g in range(n):
        a, b = pool[rng.integers(len(pool))][1], pool[rng.integers(len(pool))][1]
        bt = Battle(br, a, b, seed=[wid, g, 3, 4]); k = 0
        while not bt.ended and k < 400:
            bt.submit({s: random_action(m, rng) for s, m in bt.pending().items()}); k += 1
        turns += bt.tr["p1"].turn; fb += bt.fallbacks; done += bt.ended; bt.close()
    br.close()
    return turns, fb, done


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--games", type=int, default=1000); ap.add_argument("--procs", type=int, default=4)
    a = ap.parse_args(); t0 = time.time()
    with mp.Pool(a.procs) as p:
        res = p.map(work, [(i, a.games // a.procs) for i in range(a.procs)])
    dt = time.time() - t0; T = sum(r[0] for r in res)
    print(f"games={sum(r[2] for r in res)} turns={T} time={dt:.1f}s -> {T/dt:.0f} turns/s total, {T/dt/a.procs:.0f}/core; "
          f"desync_fallbacks={sum(r[1] for r in res)}")
