# Verify

## Resolved

### a1: On Windows the encoded link points nowhere

- `skills/agent-runbook-authoring/references/agent_runbooks.py:1675`: `target = os.path.join(run_dir, name).replace(os.sep, '/')`, then line 1676 `urllib.parse.quote(target, safe="/:")`. A Windows path `C:\Users\max\run\01-a.md` becomes `C:/Users/max/run/01-a.md`: the drive stays, the separators are `/`. On POSIX the replace does nothing and `:` now stays unencoded, which is valid in a destination that starts with `/`. The four characters from the brief (`#`, `)`, `<`, `%`) are still encoded, since `safe` adds only `:`.
- `skills/agent-runbook-authoring/references/test_runbook.py:2192`: `test_a_windows_link_has_forward_slashes_and_keeps_the_drive` patches `os.sep` to `\` and `os.path.join` to `ntpath.join`, calls `_links('C:\\Users\\max\\my run', ...)` and asserts `[00-b.md](C:/Users/max/my%20run/00-b.md)`. It passes.
- `skills/agent-runbook-authoring/references/test_runbook.py:2081`: the `link` helper, and the expected link at line 2189, quote with `safe="/:"` to match the engine.
- `skills/agent-runbook-authoring/CHANGELOG.md:10`: the 2.2.2 entry says that on Windows the link uses `/` and keeps the drive.
- `references/runbook-review-loop/agent_runbooks.py`: `cmp` with the source is clean.

## Unresolved

### v1: The README test encodes the root with a different safe set than the engine

file: tests/test_readme.py:32

failure_scenario: The repository is checked out under a path with a colon, such as `/home/u/a:b/repo`. The engine writes `/home/u/a:b/repo/...` into the table (`safe="/:"`), but the test strips `urllib.parse.quote(ROOT + os.sep)`, which uses the default `safe='/'` and gives `/home/u/a%3Ab/repo/`. Nothing gets stripped, so `test_final_table_is_the_engines_output` fails on a correct engine. Checked with `python3 -c`: the two calls give `/home/u/a%3Ab/repo/` and `/home/u/a:b/repo/x`.

What is still wrong: the fix changed the engine's `safe` and updated the helpers in `test_runbook.py`, but missed `tests/test_readme.py:32`. Before the fix both sides used `safe='/'` and matched. Fix: `urllib.parse.quote(ROOT + os.sep, safe='/:')`. This is a test-only edge case, with no effect on what the engine outputs.

## Checks

Command: `uv run --frozen ruff check && uv run --frozen ruff format --check && uv run --frozen pyright && uv build && (cd skills/agent-runbook-authoring/references && python3 -m unittest test_runbook -v) && (cd skills/runbook-viewer && python3 -m unittest test_view -v) && python3 -m unittest tests.test_readme -v && (cd skills/agent-runbook-authoring/references/runbook-review-loop && cmp ../agent_runbooks.py agent_runbooks.py && python3 flow.py --check)`

Exit code: 0. ruff: all checks passed, 10 files already formatted. pyright: 0 errors. `uv build` built agent_runbooks-2.2.2. test_runbook: 127 tests OK (skipped=1). test_view: 43 OK. test_readme: 2 OK. cmp clean, `flow.py is consistent.` No tracked files changed.
