# RamSpan local development. Everything here is local and simulated; nothing touches a real chain.
SHELL := /bin/bash
export RAMSPAN_ENV ?= demo

.PHONY: help setup db api controller worker web dev seed reset test test-all lint fmt openapi e2e stop

help:
	@grep -E '^[a-z-]+:.*?##' $(MAKEFILE_LIST) | sed 's/:.*##/\t/' | column -t -s $$'\t'

setup: ## install Python and web dependencies
	uv sync
	cd apps/web && npm install

db: ## start PostgreSQL and apply migrations
	docker compose -f infra/docker-compose.yml up -d
	@until docker compose -f infra/docker-compose.yml exec -T postgres pg_isready -U ramspan -d ramspan >/dev/null 2>&1; do sleep 1; done
	uv run ramspan-ctl migrate

seed: ## seed the labelled demo dataset
	uv run ramspan-ctl seed

reset: ## drop, migrate and reseed the demo dataset
	uv run ramspan-ctl reset

api: ## run the API on :8787
	uv run ramspan-api

controller: ## run the controller loop
	uv run ramspan-controller

worker: ## run one simulated evaluation worker (w-op-1)
	RAMSPAN_WORKER_ID=w-op-1 RAMSPAN_WORKER_KEY_URI=//RamSpanDemoWorkerOne uv run ramspan-worker

worker2: ## run a second simulated worker (w-op-2)
	RAMSPAN_WORKER_ID=w-op-2 RAMSPAN_WORKER_KEY_URI=//RamSpanDemoWorkerTwo uv run ramspan-worker

web: ## run the web app on :3787
	cd apps/web && npm run dev

dev: ## start everything in the background (logs in var/log)
	@mkdir -p var/log
	@$(MAKE) db
	@$(MAKE) seed || true
	@(uv run ramspan-api > var/log/api.log 2>&1 &) ; sleep 2
	@(uv run ramspan-controller > var/log/controller.log 2>&1 &)
	@(RAMSPAN_WORKER_ID=w-op-1 RAMSPAN_WORKER_KEY_URI=//RamSpanDemoWorkerOne uv run ramspan-worker > var/log/worker1.log 2>&1 &)
	@(RAMSPAN_WORKER_ID=w-op-2 RAMSPAN_WORKER_KEY_URI=//RamSpanDemoWorkerTwo uv run ramspan-worker > var/log/worker2.log 2>&1 &)
	@(cd apps/web && npm run dev > ../../var/log/web.log 2>&1 &)
	@echo "API http://127.0.0.1:8787  ·  Web http://localhost:3787  ·  logs in var/log"

stop: ## stop background development processes
	-pkill -f "ramspan_api|ramspan-api|ramspan_controller|ramspan-controller|ramspan_worker|ramspan-worker" || true
	-pkill -f "next dev -p 3787" || true

openapi: ## export the OpenAPI document
	uv run ramspan-ctl openapi

test: ## unit tests only (no database required)
	uv run pytest -q tests/unit

test-all: ## unit and database-backed integration tests
	uv run pytest -q tests/unit tests/integration

e2e: ## browser tests against a running stack
	cd apps/web && npx playwright test

lint: ## lint and type-check
	uv run ruff check .
	cd apps/web && npm run lint && npm run typecheck

fmt: ## format
	uv run ruff format packages services miner_cli tests
