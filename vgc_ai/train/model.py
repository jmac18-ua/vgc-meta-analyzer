"""Red política-valor: tokens por Pokémon (embeddings + features) -> self-attention ligera -> cabezas.

Política autorregresiva: slot A ~ π(·|s) enmascarado; slot B ~ π(·|s, a_A) con máscara condicional
(sin doble Tera ni misma reserva). Team Preview: 4 elecciones sin reemplazo (Plackett-Luce).
La invariancia al orden de la banca se obtiene sin codificación posicional (las posiciones útiles
entran como one-hot en las features del token).
"""
from __future__ import annotations
import math

import torch
import torch.nn as nn
import torch.nn.functional as F

from ..sim.obs import N_CLOCK, N_FIELD, N_FLT, N_FX, N_IDS, N_TOK, OBS_DIMS, OBS_VERSION, vocab_sizes
from ..sim.actions import N_ACT, PASS, SW0, TERA_LO, TERA_HI

NEG = -1e9


class PolicyValueNet(nn.Module):
    def __init__(self, d: int = 96, layers: int = 2, heads: int = 4, obs_version: int = OBS_VERSION):
        super().__init__()
        vs = vocab_sizes()
        self.d = d
        self.obs_version = obs_version          # usa solo el comienzo de la observación que conoce
        fx, clock = (N_FX, N_CLOCK) if obs_version >= 2 else (0, 0)
        self.e_species = nn.Embedding(vs["species"], 32, padding_idx=0)
        self.e_item = nn.Embedding(vs["item"], 12, padding_idx=0)
        self.e_ability = nn.Embedding(vs["ability"], 12, padding_idx=0)
        self.e_move = nn.Embedding(vs["move"], 16, padding_idx=0)
        self.e_type = nn.Embedding(vs["type"], 8, padding_idx=0)
        tok_in = 32 + 12 + 12 + 4 * 16 + 8 + 16 + N_FLT + fx
        self.tok = nn.Sequential(nn.Linear(tok_in, d), nn.LayerNorm(d), nn.SiLU())
        self.side = nn.Parameter(torch.zeros(2, d))
        self.field = nn.Sequential(nn.Linear(N_FIELD + clock, d), nn.LayerNorm(d), nn.SiLU())
        layer = nn.TransformerEncoderLayer(d, heads, 2 * d, dropout=0.0, activation="gelu", batch_first=True, norm_first=True)
        self.enc = nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)
        self.glob = nn.Sequential(nn.Linear(2 * d, d), nn.SiLU())
        self.value = nn.Sequential(nn.Linear(d, d), nn.SiLU(), nn.Linear(d, 1))
        self.head_a = nn.Sequential(nn.Linear(2 * d, d), nn.SiLU(), nn.Linear(d, N_ACT))
        self.e_act = nn.Embedding(N_ACT, 16)
        self.head_b = nn.Sequential(nn.Linear(2 * d + 16, d), nn.SiLU(), nn.Linear(d, N_ACT))
        self.q_sw = nn.Linear(2 * d, d, bias=False)
        self.head_pick = nn.Sequential(nn.Linear(2 * d, d), nn.SiLU(), nn.Linear(d, 1))
        for h in (self.head_a[-1], self.head_b[-1], self.head_pick[-1]):
            nn.init.zeros_(h.weight); nn.init.zeros_(h.bias)   # política inicial uniforme sobre lo legal

    # ---- tronco ------------------------------------------------------------
    def trunk(self, obs: torch.Tensor):
        B = obs.shape[0]
        ids = obs[:, : N_TOK * N_IDS].reshape(B, N_TOK, N_IDS).long()
        flt = obs[:, N_TOK * N_IDS: N_TOK * N_IDS + N_TOK * N_FLT].reshape(B, N_TOK, N_FLT)
        v1 = OBS_DIMS[1]
        fld = obs[:, v1 - N_FIELD:v1]
        if self.obs_version >= 2:
            flt = torch.cat([flt, obs[:, v1:v1 + N_TOK * N_FX].reshape(B, N_TOK, N_FX)], -1)
            fld = torch.cat([fld, obs[:, v1 + N_TOK * N_FX:OBS_DIMS[2]]], -1)
        x = torch.cat([self.e_species(ids[..., 0]), self.e_item(ids[..., 1]), self.e_ability(ids[..., 2]),
                       self.e_move(ids[..., 3:7]).flatten(2), self.e_type(ids[..., 7]), self.e_move(ids[..., 8]), flt], -1)
        h = self.tok(x)
        side = torch.zeros(N_TOK, dtype=torch.long, device=obs.device)
        side[6:] = 1
        h = h + self.side[side]
        pad = flt[..., 0] < 0.5
        f = self.field(fld).unsqueeze(1)
        seq = torch.cat([h, f], 1)
        pad = torch.cat([pad, torch.zeros(B, 1, dtype=torch.bool, device=obs.device)], 1)
        seq = self.enc(seq, src_key_padding_mask=pad)
        tokens, ft = seq[:, :N_TOK], seq[:, N_TOK]
        keep = (~pad[:, :N_TOK]).float().unsqueeze(-1)
        mean = (tokens * keep).sum(1) / keep.sum(1).clamp(min=1)
        g = self.glob(torch.cat([mean, ft], -1))
        return tokens, g, self.value(g).squeeze(-1)

    def logits_a(self, tokens, g):
        feat = torch.cat([tokens[:, 0], g], -1)
        lg = self.head_a(feat)
        sw = (self.q_sw(feat).unsqueeze(1) * tokens[:, 2:4]).sum(-1) / math.sqrt(self.d)
        return torch.cat([lg[:, :SW0], lg[:, SW0:SW0 + 2] + sw, lg[:, SW0 + 2:]], 1)

    def logits_b(self, tokens, g, a):
        feat = torch.cat([tokens[:, 1], g], -1)
        lg = self.head_b(torch.cat([feat, self.e_act(a)], -1))
        sw = (self.q_sw(feat).unsqueeze(1) * tokens[:, 2:4]).sum(-1) / math.sqrt(self.d)
        return torch.cat([lg[:, :SW0], lg[:, SW0:SW0 + 2] + sw, lg[:, SW0 + 2:]], 1)

    def logits_pick(self, tokens, g):
        return self.head_pick(torch.cat([tokens[:, :6], g.unsqueeze(1).expand(-1, 6, -1)], -1)).squeeze(-1)


def obs_version_of(state: dict) -> int:
    """Versión de la observación con la que se entrenaron estos pesos, según el tamaño de su entrada."""
    size = int(state["field.0.weight"].shape[1])
    for version, dim in ((1, N_FIELD), (2, N_FIELD + N_CLOCK)):
        if size == dim:
            return version
    raise ValueError(f"Pesos de una observación desconocida (campo de {size})")


def cond_mask_b(mask_b: torch.Tensor, a: torch.Tensor, ctx: torch.Tensor) -> torch.Tensor:
    """Versión torch de actions.conditional_b (vectorizada)."""
    m = mask_b.clone()
    is_tera = (a >= TERA_LO) & (a < TERA_HI)
    m[:, TERA_LO:TERA_HI] = m[:, TERA_LO:TERA_HI] * (~is_tera).float().unsqueeze(1)
    for sw in (SW0, SW0 + 1):
        same = (a == sw).float()
        m[:, sw] = m[:, sw] * (1 - same)
    is_sw = ((a == SW0) | (a == SW0 + 1)).float()
    m[:, PASS] = torch.maximum(m[:, PASS], is_sw * ctx[:, 0])
    empty = (m.sum(1) == 0).float()
    m[:, PASS] = torch.maximum(m[:, PASS], empty)
    return m


def _cat(logits, mask, a=None, deterministic=False):
    logits = logits.masked_fill(mask < 0.5, NEG)
    dist = torch.distributions.Categorical(logits=logits)
    if a is None:
        a = logits.argmax(-1) if deterministic else dist.sample()
    return a, dist.log_prob(a), dist.entropy()


def policy_step(net: PolicyValueNet, obs, mask_a, mask_b, ctx, pick_mask, kind, actions=None, deterministic=False):
    """kind: 0 preview, 1 move, 2 switch. actions: [B,4] long (preview: 4 picks; resto: a, b, 0, 0).

    Devuelve (actions[B,4], logp[B], entropy[B], value[B]).
    """
    B = obs.shape[0]
    tokens, g, value = net.trunk(obs)
    is_prev = (kind == 0)
    # --- movimientos
    ma = torch.where(is_prev.unsqueeze(1), torch.ones_like(mask_a), mask_a)
    mb0 = torch.where(is_prev.unsqueeze(1), torch.ones_like(mask_b), mask_b)
    a, lpa, ea = _cat(net.logits_a(tokens, g), ma, None if actions is None else torch.where(is_prev, torch.zeros_like(actions[:, 0]), actions[:, 0]), deterministic)
    mb = cond_mask_b(mb0, a, ctx)
    b, lpb, eb = _cat(net.logits_b(tokens, g, a), mb, None if actions is None else torch.where(is_prev, torch.zeros_like(actions[:, 1]), actions[:, 1]), deterministic)
    # --- team preview (Plackett-Luce, 4 elecciones)
    pl = net.logits_pick(tokens, g)
    avail = torch.where(is_prev.unsqueeze(1), pick_mask, torch.ones_like(pick_mask))
    picks, lpp, ep = [], torch.zeros(B), torch.zeros(B)
    avail = avail.clone()
    for i in range(4):
        pi, lp, e = _cat(pl, avail, None if actions is None else torch.where(is_prev, actions[:, i], torch.zeros_like(actions[:, i])), deterministic)
        picks.append(pi)
        lpp, ep = lpp + lp, ep + e
        avail = avail.scatter(1, pi.unsqueeze(1), 0.0)
        avail = torch.where(avail.sum(1, keepdim=True) == 0, torch.ones_like(avail), avail)
    acts = torch.where(is_prev.unsqueeze(1), torch.stack(picks, 1), torch.stack([a, b, torch.zeros_like(a), torch.zeros_like(a)], 1))
    logp = torch.where(is_prev, lpp, lpa + lpb)
    ent = torch.where(is_prev, ep, ea + eb)
    return acts, logp, ent, value
