# Fix

## a1: On Windows the encoded link points nowhere

Fixed as triage proposed.

- `skills/agent-runbook-authoring/references/agent_runbooks.py:1675-1676`: `_links` replaces `os.sep` with `/` in the joined target, then encodes it with `urllib.parse.quote(target, safe="/:")`. On POSIX the replace does nothing and the only change is that `:` stays as is. On Windows `C:\Users\max\run\01-a.md` gives `C:/Users/max/run/01-a.md`. Docstring at line 1671 now mentions the `/` separators.
- `skills/agent-runbook-authoring/references/runbook-review-loop/agent_runbooks.py`: copied from the source, `cmp` is clean.
- `skills/agent-runbook-authoring/references/test_runbook.py:2192`: new `test_a_windows_link_has_forward_slashes_and_keeps_the_drive` calls `_links` with `os.sep` patched to `\` and `os.path.join` patched to `ntpath.join`. It expects `[00-b.md](C:/Users/max/my%20run/00-b.md)`, so the space is encoded too. Added `import ntpath`. The `link` helper and the expected link in `test_links_are_absolute_and_url_encoded` now quote with `safe="/:"`, matching the engine.
- `skills/agent-runbook-authoring/CHANGELOG.md:10`: new bullet under 2.2.2 saying that on Windows the link uses `/` instead of `\` and keeps the drive.

## Checks

Command: `uv run --frozen ruff check && uv run --frozen ruff format --check && uv run --frozen pyright && uv build && (cd skills/agent-runbook-authoring/references && python3 -m unittest test_runbook -v) && (cd skills/runbook-viewer && python3 -m unittest test_view -v) && python3 -m unittest tests.test_readme -v && (cd skills/agent-runbook-authoring/references/runbook-review-loop && cmp ../agent_runbooks.py agent_runbooks.py && python3 flow.py --check)`

Exit code: 0. ruff: all checks passed, 10 files already formatted. pyright: 0 errors. `uv build` built agent_runbooks-2.2.2. test_runbook: 127 tests OK (1 skipped, the measurement). test_view: 43 OK. test_readme: 2 OK. cmp clean, `flow.py is consistent.`
