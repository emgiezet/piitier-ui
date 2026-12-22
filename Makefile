# Optional local link to a Piitier worktree; weights stay in the adjacent checkout.
PIITIER_DIR ?= $(if $(wildcard .piitier/src/piitier),.piitier,../piitier)
BIN := $(PIITIER_DIR)/.venv/bin
export PYTHONPATH := $(PIITIER_DIR)/src
PORT ?= 7860

.PHONY: run lint types test check
run:
	$(BIN)/python server.py --port $(PORT)

lint:
	$(BIN)/ruff check server.py metrics.py tests

types:
	$(BIN)/python -m mypy server.py metrics.py tests

test:
	$(BIN)/python -m pytest -q tests/test_server.py tests/test_metrics.py

check: lint types test
	node --check static/i18n.js
	node --check static/app.js
	node --check static/dashboard.js
