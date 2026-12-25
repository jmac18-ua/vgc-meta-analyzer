"""Learner PPO con Action Masking (MaskablePPO propio sobre PyTorch)."""
from __future__ import annotations
import json
import logging
import time
from dataclasses import dataclass, asdict
from pathlib import Path

import numpy as np
import torch

from ..dist.serde import Trajectory, loads
from ..memory import peak_mb
from ..sim.actions import N_ACT
from .elo import Elo
from ..serve.compat import fingerprint
from .model import PolicyValueNet, policy_step

log = logging.getLogger("learner")


@dataclass
class PPOConfig:
    gamma: float = 0.99
    lam: float = 0.95
    lr: float = 3e-4
    clip: float = 0.2
    vf_coef: float = 0.5
    ent_coef: float = 0.01
    ent_coef_final: float = 0.002
    epochs: int = 4
    minibatch: int = 256
    max_grad_norm: float = 0.5
    batch_steps: int = 3072
    max_stale: int = 2
    target_kl: float = 0.05


def gae(rew, val, done, gamma, lam):
    """GAE(λ) sobre una única trayectoria (la última fila es terminal: V(s_T)=0)."""
    T = len(rew)
    adv = np.zeros(T, np.float32)
    last = 0.0
    for t in reversed(range(T)):
        nv = 0.0 if done[t] else val[t + 1]
        delta = rew[t] + gamma * nv - val[t]
        last = delta + gamma * lam * (0.0 if done[t] else last)
        adv[t] = last
    return adv, adv + val


def unpack(trajs: list[Trajectory]):
    cat = lambda f: np.concatenate([getattr(t, f) for t in trajs])
    mask = cat("mask").astype(np.float32)
    return {
        "obs": torch.from_numpy(cat("obs").astype(np.float32)),
        "ma": torch.from_numpy(mask[:, :N_ACT]), "mb": torch.from_numpy(mask[:, N_ACT:2 * N_ACT]),
        "ctx": torch.from_numpy(mask[:, 2 * N_ACT:2 * N_ACT + 1]), "pick": torch.from_numpy(mask[:, -6:]),
        "kind": torch.from_numpy(cat("kind").astype(np.int64)), "act": torch.from_numpy(cat("act").astype(np.int64)),
        "logp": torch.from_numpy(cat("logp")),
    }


def tera_usage_by_turn(trajs, cap: int = 14) -> dict:
    """Fracción de decisiones de combate con Teracristalización en cada turno (índice de decisión de movimiento)."""
    used, total = np.zeros(cap + 1), np.zeros(cap + 1)
    for t in trajs:
        j = 0
        for k, a in zip(t.kind, t.act):
            if k == 1:
                i = min(j, cap)
                total[i] += 1
                used[i] += (16 <= a[0] < 32) or (16 <= a[1] < 32)
                j += 1
    return {int(i): float(used[i] / total[i]) for i in range(cap + 1) if total[i] > 0}


class Learner:
    def __init__(self, net: PolicyValueNet, bus, ckpts, cfg: PPOConfig | None = None, log_path: str | Path | None = None, version: int = 0,
                 telemetry=None):
        self.net, self.bus, self.ckpts = net, bus, ckpts
        self.telemetry = telemetry
        self.elo = Elo()
        self.arch_hist: dict[str, list[float]] = {}
        self.cfg = cfg or PPOConfig()
        self.opt = torch.optim.Adam(net.parameters(), lr=self.cfg.lr, eps=1e-5)
        self.version = version
        self.log_path = Path(log_path) if log_path else None
        self.stats = {"heur_wins": [], "self_len": []}
        self.steps_seen = 0
        self.updates_done = 0

    # ---- reanudación (A8) ---------------------------------------------------
    def state(self) -> dict:
        return {"opt": self.opt.state_dict(), "elo": dict(self.elo.r), "arch": self.arch_hist, "stats": self.stats,
                "steps": self.steps_seen, "updates": self.updates_done}

    def restore(self, meta: dict | None = None) -> bool:
        """Recupera Adam, Elo, ventanas y contadores de la versión cargada. Sin ese archivo conserva solo los pasos."""
        self.steps_seen = int((meta or {}).get("steps", 0))
        saved = self.ckpts.load_trainer(self.version)
        if saved is None:
            log.warning("v%d sin estado del entrenador: Adam, Elo y estadísticas empiezan de cero", self.version)
            return False
        self.opt.load_state_dict(saved["opt"])
        self.elo.r, self.arch_hist, self.stats = dict(saved["elo"]), saved["arch"], saved["stats"]
        self.steps_seen, self.updates_done = saved["steps"], saved["updates"]
        return True

    # ---- recolección -------------------------------------------------------
    def collect(self, min_steps: int, timeout: float = 600) -> list[Trajectory]:
        out, steps, t0 = [], 0, time.time()
        while steps < min_steps and time.time() - t0 < timeout:
            got = self.bus.consume(32, 500)
            self.bus.ack([i for i, _ in got])
            for _, payload in got:
                t = loads(payload)
                if t.meta["version"] < self.version - self.cfg.max_stale:
                    continue                         # demasiado vieja (política muy distinta)
                out.append(t)
                steps += len(t)
                m = t.meta
                if m["mode"] == "heur":
                    self.stats["heur_wins"].append(m["won"])
                    self.elo.update(f"v{m['version']}", "heuristic", m["won"])
                elif m["mode"] == "fsp":
                    self.elo.update(f"v{m['version']}", f"v{m['opp']}", m["won"])
                if m.get("arch"):
                    h = self.arch_hist.setdefault(m["arch"], [])
                    h.append(m["won"])
                    del h[:-200]
        return out

    # ---- actualización -----------------------------------------------------
    def update(self, trajs: list[Trajectory], progress: float = 0.0) -> dict:
        cfg, net = self.cfg, self.net
        net.train()
        data = unpack(trajs)
        with torch.no_grad():  # valores con la política actual para GAE
            vals = []
            for i in range(0, len(data["obs"]), 1024):
                s = slice(i, i + 1024)
                vals.append(policy_step(net, data["obs"][s], data["ma"][s], data["mb"][s], data["ctx"][s], data["pick"][s], data["kind"][s],
                                        actions=data["act"][s])[3])
            vals = torch.cat(vals).numpy()
        advs, rets, o = [], [], 0
        for t in trajs:
            v = vals[o:o + len(t)]
            a, r = gae(t.rew, v, t.done, cfg.gamma, cfg.lam)
            advs.append(a); rets.append(r); o += len(t)
        adv = torch.from_numpy(np.concatenate(advs)); ret = torch.from_numpy(np.concatenate(rets))
        adv = (adv - adv.mean()) / (adv.std() + 1e-8)       # normalización a nivel de lote (un minibatch de 1 daría std=NaN)
        n = len(adv)
        ent_coef = cfg.ent_coef + (cfg.ent_coef_final - cfg.ent_coef) * progress
        m = {"pl": [], "vl": [], "ent": [], "kl": [], "clipfrac": []}
        stop = False
        for ep in range(cfg.epochs):
            perm = torch.randperm(n)
            for i in range(0, n, cfg.minibatch):
                idx = perm[i:i + cfg.minibatch]
                _, logp, ent, v = policy_step(net, data["obs"][idx], data["ma"][idx], data["mb"][idx], data["ctx"][idx], data["pick"][idx],
                                              data["kind"][idx], actions=data["act"][idx])
                a = adv[idx]
                ratio = torch.exp(logp - data["logp"][idx])
                pl = -torch.min(ratio * a, torch.clamp(ratio, 1 - cfg.clip, 1 + cfg.clip) * a).mean()
                vl = 0.5 * ((v - ret[idx]) ** 2).mean()
                loss = pl + cfg.vf_coef * vl - ent_coef * ent.mean()
                if not torch.isfinite(loss):
                    log.warning("pérdida no finita: minibatch omitido")
                    continue
                self.opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(net.parameters(), cfg.max_grad_norm)
                self.opt.step()
                with torch.no_grad():
                    kl = ((ratio - 1) - torch.log(ratio)).mean().item()
                m["pl"].append(pl.item()); m["vl"].append(vl.item()); m["ent"].append(ent.mean().item()); m["kl"].append(kl)
                m["clipfrac"].append(((ratio - 1).abs() > cfg.clip).float().mean().item())
                if kl > cfg.target_kl * 1.5:
                    stop = True
                    break
            if stop:
                break
        net.eval()
        var = ret.var().item()
        ev = 1 - ((ret - torch.from_numpy(vals)).var().item() / var) if var > 0 else 0.0
        self.version += 1
        self.steps_seen += n
        self.updates_done += 1
        self.ckpts.save({k: v.clone() for k, v in net.state_dict().items()}, self.version,
                        {"steps": self.steps_seen, "observation": fingerprint(net.obs_version)})   # A7: huella para la exportación
        self.ckpts.save_trainer(self.state(), self.version)
        hw = self.stats["heur_wins"][-100:]
        rated = [int(k[1:]) for k in self.elo.r if k.startswith("v")]
        elo_now = self.elo.rating(f"v{max(rated)}") if rated else 1000.0
        by_arch = {a: float(np.mean(h)) for a, h in self.arch_hist.items() if len(h) >= 10}
        tera_by_turn = tera_usage_by_turn(trajs)
        out = {"version": self.version, "steps": self.steps_seen, "batch": n, "policy_loss": float(np.mean(m["pl"])), "value_loss": float(np.mean(m["vl"])),
               "entropy": float(np.mean(m["ent"])), "approx_kl": float(np.mean(m["kl"])), "clipfrac": float(np.mean(m["clipfrac"])),
               "explained_var": ev, "winrate_vs_heuristic": float(np.mean(hw)) if hw else None, "n_heur_games": len(hw),
               "mean_return": float(np.mean([t.rew.sum() for t in trajs])), "elo": elo_now, "by_archetype": by_arch,
               "tera_by_turn": tera_by_turn, "ts": time.time(), "trajectories": len(trajs),
               **{k: sum(int(t.meta.get(k, 0)) for t in trajs) for k in ("illegal", "rejected", "truncated")},
               "worker_rss_mb": max(t.meta.get("rss_mb", 0) for t in trajs), "learner_peak_mb": peak_mb()}
        if self.telemetry:
            self.telemetry.learner_update(out, self.bus.lag(), by_arch, tera_by_turn)
        if self.log_path:
            self.log_path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.log_path, "a") as f:
                f.write(json.dumps(out) + "\n")
        return out

    def run(self, updates: int, stop=None, horizon: int | None = None):
        """`horizon`: actualizaciones en las que la entropía baja hasta su valor final. Cuenta las anteriores a una
        reanudación. Hace falta cuando `updates` no tiene fin (A9); sin él, la bajada ocupa esta ejecución."""
        for u in range(updates):
            if stop and stop.is_set():
                break
            trajs = self.collect(self.cfg.batch_steps)
            if not trajs:
                log.warning("sin datos en el bus")
                continue
            progress = min(self.updates_done / max(horizon - 1, 1), 1.0) if horizon else u / max(updates - 1, 1)
            r = self.update(trajs, progress)
            log.info("v%d steps=%d H=%.2f vl=%.3f kl=%.3f ev=%.2f heurWR=%s", r["version"], r["steps"], r["entropy"], r["value_loss"], r["approx_kl"],
                     r["explained_var"], None if r["winrate_vs_heuristic"] is None else round(r["winrate_vs_heuristic"], 2))
