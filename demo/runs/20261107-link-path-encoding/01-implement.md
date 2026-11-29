# Implement

## What was done

Fix for issue #13, links in the end table are now URL-encoded.

- `_links` (`skills/agent-runbook-authoring/references/agent_runbooks.py`) writes `[name](urllib.parse.quote(os.path.join(run_dir, name)))`. The `<...>` branch for whitespace is gone: a space is now `%20`. Docstring updated. `import urllib.parse` added.
- `__version__` bumped from 2.2.0 to 2.2.2.
- `CHANGELOG.md`: `## 2.2.2` entry above `## 2.2.0`. No change required in an existing `flow.py`.
- Engine copied byte for byte to `references/runbook-review-loop/agent_runbooks.py`.
- `test_runbook.py`: `test_links_are_absolute_and_go_in_angle_brackets_for_a_path_with_spaces` replaced by `test_links_are_absolute_and_url_encoded`, with subtests over run directories and literal expected encodings:
  - `my run` → `my%20run` (the old space case, kept)
  - `checkout#2` → `checkout%232`
  - `a)b` → `a%29b`
  - `<my run` → `%3Cmy%20run`
  - `x%20y` → `x%2520y`
- `FinalTableTest.link` helper quotes `run_dir` the way the engine now does.

## Changed files

- `skills/agent-runbook-authoring/CHANGELOG.md`
- `skills/agent-runbook-authoring/references/agent_runbooks.py`
- `skills/agent-runbook-authoring/references/runbook-review-loop/agent_runbooks.py`
- `skills/agent-runbook-authoring/references/test_runbook.py`
- `tests/test_readme.py`

No added files.

## Decisions

- `tests/test_readme.py` is not named in the brief. Its README test strips `ROOT + os.sep` from the engine's table to get relative links. It now strips `urllib.parse.quote(ROOT + os.sep)`, so it keeps passing for a checkout whose path has a space or another encoded character. Before the change such a checkout broke it too (`<...>`), so this is a small hardening that comes with the new encoding, not a fix the brief asked for. Easy to revert.
- The expected links in the new test use the literal encoded directory name, and `quote(self.root)` only for the temp dir prefix, so the test pins the encoding rather than re-deriving it from the same function.
- `quote` with its default `safe='/'`, as the brief says. On Windows a path such as `C:\runs\x` becomes `C%3A%5Cruns%5Cx`. CI runs Linux only and the brief asks for plain `quote`. Keeping `\` unencoded would be worse: CommonMark reads `\_`, `\.`, `\-`, `\~` in a destination as escapes and drops the backslash. A Windows-friendly form (a `file:` URL via `pathlib.PurePath.as_uri()`, say) would be a separate decision.
- Version 2.2.2 with no 2.2.1 entry in this tree, as the brief says (2.2.1 lands separately). Merging both will need the two changelog entries ordered 2.2.2, 2.2.1, 2.2.0, and `__version__` resolved to 2.2.2.
- `flow-language.md` and `template.md` unchanged: the `flow.py` API and the Execution rules do not move, and a patch release does not move the `>=2.2.0,<3` pin.

## Deviations from the brief

None, other than the `tests/test_readme.py` adjustment above.

Not verified: rendering of the new links in markdown-it. markdown-it is not installed here, and the rule is to install nothing system-wide. The encoded targets contain only `[A-Za-z0-9_.~/%-]`, so the four issue cases have nothing left for a CommonMark parser to misread.

## Checks

Command: `uv run --frozen ruff check && uv run --frozen ruff format --check && uv run --frozen pyright && uv build && (cd skills/agent-runbook-authoring/references && python3 -m unittest test_runbook -v) && (cd skills/runbook-viewer && python3 -m unittest test_view -v) && python3 -m unittest tests.test_readme -v && (cd skills/agent-runbook-authoring/references/runbook-review-loop && cmp ../agent_runbooks.py agent_runbooks.py && python3 flow.py --check)`

Exit code: 0. ruff: all checks passed, 10 files formatted. pyright: 0 errors. `uv build` built `agent_runbooks-2.2.2`. test_runbook: 126 tests OK (1 skipped, a measurement). test_view: 43 OK. test_readme: 2 OK. `cmp` equal, `flow.py is consistent.`
