#!/usr/bin/env bash
# Start (or restart) the RamSpan evaluation worker w-h100-1 on the H100 host.
#
# Everything the worker uses lives under /workspace/ramspan on that host: code and Python (app/), model
# weights (models/), the worker's secret key (secrets/worker.env, root-only), logs and temp files. Nothing is
# installed into the system: the worker runs as a transient systemd unit, which does not survive a reboot,
# so run this script again after the host restarts. Engine containers are started by the worker through Docker.
#
#   bash /workspace/ramspan/app/infra/worker/start-worker-h100.sh          # start or restart
#   systemctl status ramspan-worker-h100                                   # state
#   tail -f /workspace/ramspan/logs/worker.log                             # log
#   systemctl stop ramspan-worker-h100                                     # stop
set -euo pipefail
R=${RAMSPAN_ROOT:-/workspace/ramspan}
UNIT=ramspan-worker-h100
ARGS=$R/app/config/engine_args/ramspan-p1-h100pcie-qwen38-27b-fp8@1.1.0.json

for f in "$R/secrets/worker.env" "$R/app/.venv/bin/python" "$ARGS" "$R/models/Qwen3.8-27B-FP8/config.json"; do
  [ -e "$f" ] || { echo "missing $f"; exit 1; }
done
mkdir -p "$R/logs/engine" "$R/tmp"

systemctl stop "$UNIT" 2>/dev/null || true
systemctl reset-failed "$UNIT" 2>/dev/null || true
# an engine the stopped worker started is orphaned and still holds the GPU's memory: remove it first
# (the API releases the job that worker held when the new worker asks for work, and it starts again)
docker ps -aq --filter label=ramspan=engine | xargs -r docker rm -f >/dev/null
systemd-run --unit "$UNIT" \
  --description "RamSpan evaluation worker w-h100-1 (H100 PCIe; container isolation, interim)" \
  --working-directory "$R/app" \
  -p After=docker.service -p Requires=docker.service \
  -p Restart=always -p RestartSec=10 \
  -p EnvironmentFile="$R/secrets/worker.env" \
  -p StandardOutput=append:"$R/logs/worker.log" -p StandardError=append:"$R/logs/worker.log" \
  --setenv RAMSPAN_WORKER_ID=w-h100-1 \
  --setenv RAMSPAN_API_ORIGIN=http://127.0.0.1:8787 \
  --setenv RAMSPAN_WORKER_NETWORK=ramspan-devchain \
  --setenv RAMSPAN_WORKER_PROVIDER=container-gpu \
  --setenv RAMSPAN_ENGINE_IMAGE=vllm/vllm-openai:v0.34.0 \
  --setenv RAMSPAN_ENGINE_ARGS_FILE="$ARGS" \
  --setenv RAMSPAN_MODEL_DIR="$R/models/Qwen3.8-27B-FP8" \
  --setenv RAMSPAN_ENGINE_LOG_DIR="$R/logs/engine" \
  --setenv TMPDIR="$R/tmp" --setenv HF_HOME="$R/cache/hf" --setenv HF_HUB_OFFLINE=1 \
  "$R/app/.venv/bin/python" -m ramspan_worker.main
sleep 3
systemctl is-active "$UNIT"
