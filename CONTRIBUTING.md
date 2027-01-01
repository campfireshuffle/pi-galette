# Contributing

## Ground rules

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. The rule that matters
most: **wrap Pi's output, never change it.** If a change restyles, strips or
reformats anything Pi renders, it doesn't belong here.

Keep the extension small. Prefer Pi's own behavior (settings, click-to-expand,
previews) over reimplementing it.

## Develop

Load your working copy into a single Pi session:

```sh
pi -e ./
```

Test in a separate Pi profile so your own settings and extensions stay out of
the way. Turn off any other extension that changes how tools render; two
extensions drawing the transcript will fight.

Before opening a pull request, run the checks:

```sh
npm run check           # types, tests on both Pi builds, and unit size (lizard via uvx)
npm run check:matrix    # the tests on Pi 1.6.0 and the three newest releases
npm run check:private   # private Pi uses: only in src/pi-private.ts, listed in private-allowlist.json, which only shrinks
```

check:private fails if the working tree's `private-allowlist.json` has an entry
missing from any of these baselines that exists: HEAD, HEAD~1 when HEAD is on
main (main or origin/main contains it), the merge base with `main`, and the
merge base with `origin/main`. A baseline from before the allowlist existed is
skipped. With no baseline besides HEAD's own commit it fails and names the refs
it tried; fetch main (`git fetch origin main`), and in a shallow clone run
`git fetch --unshallow` or `git fetch --depth=<n> origin main`.

`node scripts/perf.ts [mixed|think|edit]` reports the steady-frame cost
against native Pi, folded and open; it never fails.

Then check by hand:

- the order matches native Pi, step for step
- agent text is never folded
- a failed step is visible while folded
- streaming, cancelling, and resuming a session all work
- with the guard tripped, Pi renders natively

## Commits

Use Conventional Commits: `type(scope): summary`, imperative, 72 characters or
fewer. For example, `fix(run): keep failed steps marked while streaming`.

Don't commit task notes, local paths, screenshots of private sessions, or
anything else you wouldn't want public.

## Releasing

1. In a pull request, set the version with `npm version <version> --no-git-tag-version` and add it to `CHANGELOG.md`.
2. After merging, run `gh release create v<version>`. GitHub then tests it and publishes it to npm.
