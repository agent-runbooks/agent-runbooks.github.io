# Fix

## v1: The README test encodes the root with a different safe set than the engine

Fixed. `tests/test_readme.py:32` now builds the prefix it strips the way `_links` builds a link: `urllib.parse.quote((ROOT + os.sep).replace(os.sep, '/'), safe='/:')`. Beyond the `safe='/:'` that verify asked for, it also replaces `os.sep` with `/`, so on Windows the prefix matches the engine's forward-slash link too. Checked with `python3 -c` on `/home/u/a:b/repo`: the prefix is `/home/u/a:b/repo/` and the engine-style link is `/home/u/a:b/repo/x`, so the prefix strips cleanly.

No engine change, so `agent_runbooks.py`, its copy and the changelog are untouched in this round.

## Checks

Command: `uv run --frozen ruff check && uv run --frozen ruff format --check && uv run --frozen pyright && uv build && (cd skills/agent-runbook-authoring/references && python3 -m unittest test_runbook -v) && (cd skills/runbook-viewer && python3 -m unittest test_view -v) && python3 -m unittest tests.test_readme -v && (cd skills/agent-runbook-authoring/references/runbook-review-loop && cmp ../agent_runbooks.py agent_runbooks.py && python3 flow.py --check)`

Exit code: 0. ruff: all checks passed, 10 files already formatted. pyright: 0 errors. `uv build` built agent_runbooks-2.2.2. test_runbook: 127 tests OK (skipped=1). test_view: 43 OK. test_readme: 2 OK. cmp clean, `flow.py is consistent.` No tracked files changed by the checks.
