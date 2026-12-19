# Music build / pytest CI recovery evidence

Captured on 2026-12-19 UTC for repository `zhyzx35607/music-composer-agent`.

## Commit identity

- Local branch: `ai/auto-20280203-music-build-pytest-ci-recovery`
- Local `HEAD`: `69b625447da3a0067b9e801ab09f47d0768de130`
- Remote symbolic `HEAD`: `refs/heads/main`
- Remote `main`: `69b625447da3a0067b9e801ab09f47d0768de130`

The local commit is therefore also the remote default-branch tip at capture time.

## CI workflow

`.github/workflows/ci.yml` defines workflow `CI`. The Python job runs
`python -m pytest agent music_composer_agent` (line 25). The frontend job runs
`npm run build` twice (lines 59-62): once normally and once with
`VITE_DEFAULT_WORKSTATION=true`. Workflow jobs are `CI / python`, `CI / java`,
and `CI / frontend`; `pages` is a conditional deployment job requiring those
three jobs.

The configured GitHub branch-protection required-check list could not be read,
so the workflow job names above are not asserted to be required checks.

## Actions run summaries

The public Actions run summary pages were reviewed on 2026-12-19 after the
initial `gh` lookup failed:

- Run [#197](https://github.com/zhyzx35607/music-composer-agent/actions/runs/50437590572)
  (`50437590572`) was triggered by a push to `main` at 03:26 UTC for target
  commit `69b625447da3a0067b9e801ab09f47d0768de130`. Its overall status is
  **Success**, and all four listed jobs (`python`, `java`, `frontend`, and
  `pages`) passed.
- Run [#194](https://github.com/zhyzx35607/music-composer-agent/actions/runs/50419404579)
  (`50419404579`) was triggered by pull request #84 at 00:37 UTC for commit
  `eb9a24daeb52e00f663a6be7fa8cbe02860a3ea0`. Its overall status is
  **Failure**, with `python` and `frontend` reported as failed. This is a
  different commit from the target and must not be reported as a failure of
  target commit `69b6254`.

The public summary for #194 displays annotations for a Python exit code 2 and
frontend missing-export errors, but these are not raw step logs. No raw logs,
runner environments, or first failing CI steps were retrieved for either run.
The local reproduction in `pytest-eb9a24d-repro.txt` is separate from the
Actions logs and tests the #194 commit only; it does not establish the cause of
the remote Actions failure.

## Local checks

The complete command outputs are preserved in `pytest-eb9a24d-repro.txt`,
`pytest-head-69b6254.txt`, and `ruff-head-69b6254.txt`.

- Replaying `python -m pytest agent music_composer_agent` from commit
  `eb9a24daeb52e00f663a6be7fa8cbe02860a3ea0` exits 2 during collection (286
  collected, one error). Pytest reports an import-file mismatch for
  `music_composer_agent/tap_rhythm/tests/test_core.py`: module `test_core` was
  already imported from
  `music_composer_agent/practice_excerpt/tests/test_core.py`.
- Commit `38b5377` adds `__init__.py` files to those test directories. At
  current `HEAD` (`69b625447da3a0067b9e801ab09f47d0768de130`), the same pytest
  command passes: 288 tests in 74.48 seconds (exit 0).
- `ruff check agent music_composer_agent` at current `HEAD` passes with Ruff
  0.12.12 (exit 0).

These local results do not prove the exact first failing step or root cause of
the remote run; raw Actions logs remain inaccessible.

## CLI/API access notes

`gh auth status`, `gh run list`, and the commit check-runs API request failed
because the CLI has no authenticated GitHub host and no
`GH_TOKEN`/`GITHUB_TOKEN` environment variable. Anonymous REST requests also
returned HTTP 403 rate-limit responses. The public summary pages were readable,
but GitHub requires sign-in to view the run logs. See `first-actionable-error.txt`
for the reproduced local pytest error and the distinction from unavailable
remote step logs; see `gh-*.raw.txt` for captured CLI output.

Git SSH remote access did work and verified the commit identity; that does not
provide GitHub Actions API or log access through `gh`.

The GitHub branch-protection required-check list remains unverified.
