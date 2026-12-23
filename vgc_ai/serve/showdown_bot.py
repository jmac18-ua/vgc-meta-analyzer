"""Modo Bot Autónomo: cliente WebSocket de Pokémon Showdown que juega con la política ONNX.

Protocolo (resumen): el servidor envía bloques '>roomid\\n|lineas...'; para decidir se responde
'roomid|/choose <choice>|<rqid>'. El lado (p1/p2) se descubre con '|player|pX|<nombre>|'.
Desafíos: '|pm|rival|nosotros|/challenge <formato>' -> '/accept'. Sin servidor local no se prueba en CI:
la lógica de mensajes está cubierta por tests con transcripciones.
"""
from __future__ import annotations
import argparse
import asyncio
import logging
import urllib.parse
import urllib.request

import websockets

from .. import config
from ..data.dex import to_id
from .policy import OnnxPolicy
from .session import Session
from . import metrics as M

log = logging.getLogger("bot")


class RoomPlayer:
    def __init__(self, policy: OnnxPolicy, username: str, sampler=None):
        self.policy, self.username, self.sampler = policy, to_id(username), sampler
        self.sessions: dict[str, Session] = {}
        self.pending: dict[str, list[str]] = {}

    def on_block(self, room: str, lines: list[str]) -> list[str]:
        """Procesa un bloque de líneas de una sala; devuelve mensajes a enviar al servidor."""
        out = []
        for l in lines:
            if l.startswith("|player|") and room not in self.sessions:
                p = l.split("|")
                if len(p) > 3 and to_id(p[3]) == self.username:
                    self.sessions[room] = Session(self.policy, p[2], self.sampler, k=1)
                    self.sessions[room].tr.feed(self.pending.pop(room, []))
            elif room not in self.sessions:
                self.pending.setdefault(room, []).append(l)
        s = self.sessions.get(room)
        if not s:
            return out
        res = s.feed(lines)
        if res and res["type"] == "suggestion":
            out.append(f"{room}|/choose {res['options'][0]['choice']}|{res.get('rqid', '')}")
        elif res and res["type"] == "rejected":      # A11: no quedarse parado tras un rechazo
            retry = res.get("retry")
            play = retry["options"][0]["choice"] if retry and retry["options"] else "default"
            log.warning("%s: Showdown rechazó la jugada (%s); se envía %s", room, res["error"], play)
            out.append(f"{room}|/choose {play}|{(retry or res).get('rqid') or ''}")
        elif res and res["type"] == "end":
            won = res["winner"] and to_id(res["winner"]) == self.username
            M.BOT_GAMES.labels("win" if won else "loss" if res["winner"] else "tie").inc()
            log.info("%s terminada: %s", room, "victoria" if won else "derrota" if res["winner"] else "empate")
            out.append(f"|/leave {room}")
            self.sessions.pop(room, None)
        return out


def get_assertion(user: str, challstr: str) -> str:
    q = urllib.parse.urlencode({"act": "getassertion", "userid": to_id(user), "challstr": challstr})
    with urllib.request.urlopen(f"https://play.pokemonshowdown.com/action.php?{q}", timeout=15) as r:
        return r.read().decode().strip()


def is_local(url: str) -> bool:
    return urllib.parse.urlparse(url).hostname in ("localhost", "127.0.0.1", "::1")


def login_message(url: str, username: str, challstr: str) -> str:
    """En un servidor local (`start --no-security`) se entra sin token y sin hablar con play.pokemonshowdown.com."""
    return f"|/trn {username},0,{'' if is_local(url) else get_assertion(username, challstr)}"


def challenger(line: str, username: str) -> str | None:
    """Quién nos desafía en una línea `|pm|origen|destino|/challenge formato|...`; None si no es un desafío ajeno."""
    p = line.split("|")
    if len(p) > 4 and p[4].startswith("/challenge ") and to_id(p[2]) != to_id(username):
        return to_id(p[2])
    return None


async def run(url: str, username: str, model_dir: str, fmt: str, team: str | None = None, challenge: str | None = None):
    from ..data.validation import validate
    config.require_ai(fmt)
    if team:
        validate([team], fmt)
    player = RoomPlayer(OnnxPolicy(model_dir), username)
    async with websockets.connect(url) as ws:
        async for raw in ws:
            room = ""
            lines = raw.split("\n")
            if lines[0].startswith(">"):
                room, lines = lines[0][1:], lines[1:]
            for l in lines:
                if l.startswith("|challstr|"):
                    ch = l[len("|challstr|"):]
                    await ws.send(login_message(url, username, ch))
                elif l.startswith("|updateuser|") and to_id(l.split("|")[2]) == to_id(username):
                    log.info("sesión iniciada como %s; esperando desafíos", username)
                    if team:
                        await ws.send(f"|/utm {team}")
                    if challenge:
                        await ws.send(f"|/challenge {challenge}, {fmt}")
                elif l.startswith("|pm|") and challenger(l, username) and l.split("|")[4] == f"/challenge {fmt}":
                    log.info("desafío de %s: aceptado", challenger(l, username))
                    if team:
                        await ws.send(f"|/utm {team}")
                    await ws.send(f"|/accept {challenger(l, username)}")
            if room.startswith(f"battle-{fmt}-"):
                for msg in player.on_block(room, lines):
                    await ws.send(msg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="ws://localhost:8000/showdown/websocket")
    ap.add_argument("--user", default="vgc-ai-bot"); ap.add_argument("--model", default="models/latest")
    ap.add_argument("--format", default=config.DEFAULT_FORMAT); ap.add_argument("--team", help="equipo en formato empaquetado")
    ap.add_argument("--pool-team", type=int, metavar="N", help="usar el equipo N de data/pool.json en lugar de --team")
    ap.add_argument("--challenge")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    team = a.team
    if a.pool_team is not None:
        from ..data.validation import read_pool
        team = read_pool(config.POOL_PATH)[a.pool_team][1]
    asyncio.run(run(a.url, a.user, a.model, a.format, team, a.challenge))


if __name__ == "__main__":
    main()
