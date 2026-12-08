#!/usr/bin/env bash
# Start (or restart) the RamSpan evaluation worker w-h100-1 on the H100 host.
#
# Everything the worker uses lives under /workspace/ramspan on that host: code and Python (app/), model
# weights (models/), logs and temp files; the operator's worker door identifies the worker. The worker runs
# as a transient systemd unit, which ends at a reboot, so run this script again after the host restarts.
# Engine containers are started by the worker through Docker.
#
#   bash /workspace/ramspan/app/infra/worker/start-worker-h100.sh          # start or restart
#   systemctl status ramspan-worker-h100                                   # state
#   tail -f /workspace/ramspan/logs/worker.log                             # log
#   systemctl stop ramspan-worker-h100                                     # stop
set -euo pipefail
R=${RAMSPAN_ROOT:-/workspace/ramspan}
UNIT=ramspan-worker-h100
ARGS=$R/app/config/engine_args/ramspan-p1-h100pcie-qwen38-27b-fp8@1.1.0.json

for f in "$R/app/.venv/bin/python" "$ARGS" "$R/models/Qwen3.8-27B-FP8/config.json"; do
  [ -e "$f" ] || { echo "missing $f"; exit 1; }
done
mkdir -p "$R/logs/engine" "$R/tmp"

# The worker serves one network, and the API refuses a request made for another. Ask the API which network
# it serves (the dev chain, the test network or mainnet), unless it is set explicitly.
API=${RAMSPAN_API_ORIGIN:-http://127.0.0.1:8787}
NETWORK=${RAMSPAN_WORKER_NETWORK:-$(curl -fsS --max-time 20 "$API/v1/meta" \
  | "$R/app/.venv/bin/python" -c 'import json,sys; print(json.load(sys.stdin)["network"])')} \
  || { echo "could not read the network from $API/v1/meta; set RAMSPAN_WORKER_NETWORK"; exit 1; }
[ -n "$NETWORK" ] || { echo "no network from $API/v1/meta"; exit 1; }
echo "network: $NETWORK"

# Engines run in gVisor (runsc with nvproxy), registered in Docker as the runtime "runsc" (see the deployment
# runbook); RAMSPAN_ENGINE_RUNTIME=runc runs them in plain hardened containers.
RUNTIME=${RAMSPAN_ENGINE_RUNTIME:-runsc}
docker info --format '{{json .Runtimes}}' | grep -q "\"$RUNTIME\"" \
  || { echo "Docker has no runtime named $RUNTIME; register it first (deployment runbook)"; exit 1; }
echo "engine runtime: $RUNTIME"

systemctl stop "$UNIT" 2>/dev/null || true
systemctl reset-failed "$UNIT" 2>/dev/null || true
# Engines run submitted code. Their private network carries the worker's requests and the engines' answers;
# new connections from the engines' bridge to this host are dropped.
docker network inspect ramspan-eval >/dev/null 2>&1 || docker network create --internal ramspan-eval >/dev/null
BRIDGE="br-$(docker network inspect -f '{{.Id}}' ramspan-eval | cut -c1-12)"
iptables -C INPUT -i "$BRIDGE" -m conntrack --ctstate NEW -j DROP 2>/dev/null \
  || iptables -I INPUT -i "$BRIDGE" -m conntrack --ctstate NEW -j DROP
echo "engine network: $BRIDGE may not open connections to this host"
# The operator's worker door identifies this worker by its private tunnel. A key file is used only where a
# worker signs its requests.
KEYFILE=()
[ -f "$R/secrets/worker.env" ] && KEYFILE=(-p EnvironmentFile="$R/secrets/worker.env")
# an engine the stopped worker started is orphaned and still holds the GPU's memory: remove it first
# (the API releases the job that worker held when the new worker asks for work, and it starts again)
docker ps -aq --filter label=ramspan=engine | xargs -r docker rm -f >/dev/null
systemd-run --unit "$UNIT" \
  --description "RamSpan evaluation worker w-h100-1 (H100 PCIe, engines in $RUNTIME)" \
  --working-directory "$R/app" \
  -p After=docker.service -p Requires=docker.service \
  -p Restart=always -p RestartSec=10 \
  "${KEYFILE[@]}" \
  -p StandardOutput=append:"$R/logs/worker.log" -p StandardError=append:"$R/logs/worker.log" \
  --setenv RAMSPAN_WORKER_ID=w-h100-1 \
  --setenv RAMSPAN_API_ORIGIN="$API" \
  --setenv RAMSPAN_WORKER_NETWORK="$NETWORK" \
  --setenv RAMSPAN_WORKER_PROVIDER=container-gpu \
  --setenv RAMSPAN_ENGINE_IMAGE=vllm/vllm-openai:v0.34.0 \
  --setenv RAMSPAN_ENGINE_RUNTIME="$RUNTIME" \
  --setenv RAMSPAN_ENGINE_ARGS_FILE="$ARGS" \
  --setenv RAMSPAN_MODEL_DIR="$R/models/Qwen3.8-27B-FP8" \
  --setenv RAMSPAN_ENGINE_LOG_DIR="$R/logs/engine" \
  --setenv TMPDIR="$R/tmp" --setenv HF_HOME="$R/cache/hf" --setenv HF_HUB_OFFLINE=1 \
  "$R/app/.venv/bin/python" -m ramspan_worker.main
sleep 3
systemctl is-active "$UNIT"
