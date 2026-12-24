"""Almacén de checkpoints versionados: directorio local (atómico) o S3/MinIO."""
from __future__ import annotations
import io
import json
import os
import time
from pathlib import Path

import torch

from .. import config


class CheckpointStore:
    def __init__(self, root: str | Path | None = None, keep: int = 30):
        self.root = Path(root or config.CHECKPOINT_DIR)
        self.root.mkdir(parents=True, exist_ok=True)
        self.keep = keep

    def save(self, state: dict, version: int, meta: dict | None = None) -> Path:
        path = self.root / f"ckpt_{version:06d}.pt"
        tmp = path.with_suffix(".tmp")
        torch.save({"state": state, "version": version, "meta": meta or {}}, tmp)
        os.replace(tmp, path)                       # atómico: los workers nunca leen un fichero a medias
        latest = self.root / "latest.json"
        tmp2 = latest.with_suffix(".tmp")
        tmp2.write_text(json.dumps({"version": version, "file": path.name, "ts": time.time()}))
        os.replace(tmp2, latest)
        for old in self.versions()[:-self.keep]:
            if old != version:                      # `latest.json` apunta a ella: nunca se poda
                (self.root / f"ckpt_{old:06d}.pt").unlink(missing_ok=True)
        return path

    def latest_version(self) -> int | None:
        try:
            return json.loads((self.root / "latest.json").read_text())["version"]
        except (FileNotFoundError, json.JSONDecodeError):
            return None

    def versions(self) -> list[int]:
        return sorted(int(p.stem.split("_")[1]) for p in self.root.glob("ckpt_*.pt"))

    def load(self, version: int | None = None) -> dict | None:
        version = self.latest_version() if version is None else version
        if version is None:
            return None
        return torch.load(self.root / f"ckpt_{version:06d}.pt", map_location="cpu", weights_only=False)

    def save_trainer(self, state: dict, version: int) -> None:
        """Estado del entrenador (A8): solo el último, aparte de los pesos que leen los workers."""
        tmp = self.root / "trainer.tmp"
        torch.save({"version": version, "state": state}, tmp)
        os.replace(tmp, self.root / "trainer.pt")

    def load_trainer(self, version: int) -> dict | None:
        """None si no existe o si corresponde a otra versión de los pesos."""
        path = self.root / "trainer.pt"
        saved = torch.load(path, map_location="cpu", weights_only=True) if path.exists() else None
        return saved["state"] if saved and saved["version"] == version else None


class S3CheckpointStore:
    """Misma interfaz sobre un bucket S3-compatible (MinIO en local, S3 en AWS)."""

    def __init__(self, bucket: str, prefix: str = "ckpt/", endpoint_url: str | None = None, keep: int = 30, client=None):
        if client is None:  # pragma: no cover - requiere MinIO/S3
            import boto3
            client = boto3.client("s3", endpoint_url=endpoint_url or os.environ.get("S3_ENDPOINT"))
        self.s3 = client
        self.bucket, self.prefix, self.keep = bucket, prefix, keep

    def save(self, state: dict, version: int, meta: dict | None = None):
        buf = io.BytesIO()
        torch.save({"state": state, "version": version, "meta": meta or {}}, buf)
        self.s3.put_object(Bucket=self.bucket, Key=f"{self.prefix}ckpt_{version:06d}.pt", Body=buf.getvalue())
        self.s3.put_object(Bucket=self.bucket, Key=f"{self.prefix}latest.json", Body=json.dumps({"version": version}).encode())
        for old in self.versions()[:-self.keep]:    # A10: misma retención que en disco
            if old != version:
                self.s3.delete_object(Bucket=self.bucket, Key=f"{self.prefix}ckpt_{old:06d}.pt")

    def latest_version(self):
        try:
            return json.loads(self.s3.get_object(Bucket=self.bucket, Key=f"{self.prefix}latest.json")["Body"].read())["version"]
        except Exception:
            return None

    def versions(self):
        keys, token = [], {}
        while True:                                 # cada respuesta trae como mucho 1.000 claves
            page = self.s3.list_objects_v2(Bucket=self.bucket, Prefix=self.prefix, **token)
            keys += page.get("Contents", [])
            if not page.get("IsTruncated"):
                break
            token = {"ContinuationToken": page["NextContinuationToken"]}
        return sorted(int(k["Key"].rsplit("_", 1)[1].split(".")[0]) for k in keys if "ckpt_" in k["Key"])

    def load(self, version=None):
        version = self.latest_version() if version is None else version
        if version is None:
            return None
        body = self.s3.get_object(Bucket=self.bucket, Key=f"{self.prefix}ckpt_{version:06d}.pt")["Body"].read()
        return torch.load(io.BytesIO(body), map_location="cpu", weights_only=False)

    def save_trainer(self, state: dict, version: int) -> None:
        buf = io.BytesIO()
        torch.save({"version": version, "state": state}, buf)
        self.s3.put_object(Bucket=self.bucket, Key=f"{self.prefix}trainer.pt", Body=buf.getvalue())

    def load_trainer(self, version: int) -> dict | None:
        if not any(k["Key"] == f"{self.prefix}trainer.pt" for k in self.s3.list_objects_v2(Bucket=self.bucket, Prefix=f"{self.prefix}trainer.pt").get("Contents", [])):
            return None
        saved = torch.load(io.BytesIO(self.s3.get_object(Bucket=self.bucket, Key=f"{self.prefix}trainer.pt")["Body"].read()), map_location="cpu", weights_only=True)
        return saved["state"] if saved["version"] == version else None


def make_store():
    bucket = os.environ.get("S3_BUCKET")
    return S3CheckpointStore(bucket) if bucket else CheckpointStore()
