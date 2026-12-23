import logging, time
logging.basicConfig(level=logging.INFO, format="%(message)s")
from vgc_ai.train.bc import collect, fit
from vgc_ai.train.model import PolicyValueNet

if __name__ == "__main__":
    t = time.time(); d = collect("data/pool.json", 40, procs=2); print("collected", len(d["obs"]), "in %.0fs" % (time.time() - t))
    net = PolicyValueNet(); print(fit(net, d, epochs=4))
