# syntax=docker/dockerfile:1
# Multi-stage: dependencias de Node (simulador) y de Python se construyen por separado y se copian
# a una imagen final delgada. Targets: worker | learner | server | etl | meta-api
FROM node:20-slim AS sim-deps
WORKDIR /sim
COPY sim/package.json sim/package-lock.json ./
RUN npm ci --omit=dev

FROM python:3.10-slim AS py-deps
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
# El pip de la imagen base rechaza typing_extensions del índice de PyTorch.
RUN pip install --upgrade pip \
 && pip install --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install numpy msgpack requests redis boto3 "psycopg[binary]" fastapi "uvicorn[standard]" websockets \
        prometheus-client onnx onnxruntime onnxscript

FROM python:3.10-slim AS base
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 OMP_NUM_THREADS=1 VGC_SIM_DIR=/app/sim
COPY --from=py-deps /opt/venv /opt/venv
COPY --from=sim-deps /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY sim/bridge.js sim/showdown.cjs sim/validate.js sim/package.json sim/
COPY --from=sim-deps /sim/node_modules sim/node_modules
COPY pyproject.toml ./
COPY vgc_ai vgc_ai
RUN useradd -m app && mkdir -p /data /checkpoints /models && chown -R app /data /checkpoints /models
USER app

FROM base AS worker
CMD ["python", "-m", "vgc_ai.dist.run_worker"]

FROM base AS learner
CMD ["python", "-m", "vgc_ai.train.run_learner"]

FROM base AS etl
CMD ["python", "-m", "vgc_ai.data.etl", "--watch", "24"]

FROM base AS meta-api
EXPOSE 8000
CMD ["uvicorn", "--factory", "vgc_ai.data.api:app", "--host", "0.0.0.0", "--port", "8000"]

FROM base AS server
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request as u;u.urlopen('http://localhost:8001/health')"
CMD ["uvicorn", "--factory", "vgc_ai.serve.server:create_app", "--host", "0.0.0.0", "--port", "8001"]
