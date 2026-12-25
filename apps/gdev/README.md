# gdev

Run from the repository root with Blood 0.0.22 on PATH. Run `blood pkg fetch` once after checkout. Keep the committed lock file and use `blood pkg lock` only for intentional dependency changes.

- `blood run gdev.main -- spec` runs only the [GraphQL conformance cases](../../pkg/graft/conformance_tests.blood) in the same temporary package as `core`. Use the specification section number in each test name to locate the rule.
- `blood run gdev.main -- core` copies the flat package in `pkg/graft` into a fresh temporary directory. It runs native tests, type checking and lint there without the workspace, SQL packages or shared lock file. Keep TMPDIR outside this checkout and leave BLOOD_DB unset for isolation.
- `blood run gdev.main -- verify` runs the isolated check, verifies locked dependencies offline, runs all workspace tests, checks the workspace, lints first-party code and runs the viewer example. A failed stage stops the run. No database server or Rust checkout is required.
- `blood test pkg/graft/` runs just the core tests inside the workspace during development.

For CI or a clean local run on POSIX, use the same command with cached test verdicts disabled.

```sh
BLOOD_NO_VERDICT_CACHE=1 blood run gdev.main -- verify
```

[CI](../../.github/workflows/ci.yml) runs that command on every pull request and on pushes to master. The other jobs run the PostgreSQL and subscription checks in [tools](../../tools/), build and test the [website](../../site/), and build the [explorer](../explorer/) and [examples/library](../../examples/library/). CI installs the Blood version that `workspace.blood` names.

The optional live comparison harness depends on external services and stays outside this suite.

## Regression ratchet

The [baseline](tests.txt) records fully qualified workspace test names. Verification runs the native suite and compares Blood's JSON report with that file. Every selected test must pass, including any cached verdicts. A removed or renamed test fails the gate even if the total count increases.

After adding tests, run `blood run gdev.main -- ratchet`. It runs the workspace suite, refuses to drop any protected name, and atomically updates the baseline on success. Review the additions alongside the tests and run `verify`. For an intentional rename, change the corresponding baseline entry in the same reviewed diff. The gate protects test identities and verdicts. Reviewers still need to check assertion quality.
