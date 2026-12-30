# Working on Overheard

Where things are, and how to change the engine or add a source, is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Before every push

1. Once per copy of the project: `git config core.hooksPath .githooks`. It switches on the push guard.
2. Run `bash scripts/check.sh`. It is the same command GitHub runs. If it fails here, it fails there.
3. Push a branch and open a pull request. `main` is locked and takes nothing else.

Never use `git push --no-verify`.

## When GitHub fails

- Reproduce it here first, then push the fix. Do not push to find out whether something works.
- After two failed rounds on the same pull request, stop and tell Mehul what fails and why.

## Tests

- No test may depend on a live website, or fail because a machine is slow. Leave a wide margin on any time limit.
- Do not raise a limit, skip a test or add a retry to get a pass, unless you say so in the pull request.

## Before merging

`main` waits for `check` only. A pull request can also start jobs for Windows, Firefox and Safari's engine: wait for those
too, and do not merge while one is red. The weekly "Are the sources working?" is the only thing that asks the real services.
