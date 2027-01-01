# pi-galette

**Collapse [Pi](https://pi.dev)'s thinking blocks and tool calls into quiet
one-line rows**, so the coding agent's transcript reads like a conversation
again. Agent messages stay visible. Everything else is one click away, exactly
as Pi drew it.

![A Pi transcript with thinking and tool calls folded into one-line rows, a failed edit marked ✗](docs/images/folded.png)

## Install

```sh
pi install npm:pi-galette
```

Or install from GitHub:

```sh
pi install git:github.com/campfireshuffle/pi-galette
```

Restart Pi or run `/reload`. To try it for one session without installing it,
run `pi -e npm:pi-galette`.

pi-galette folds thinking through Pi's own setting. Turn it on in
`~/.pi/agent/settings.json`:

```json
{ "hideThinkingBlock": true }
```

## Use

Consecutive steps fold into one run. Agent text always ends a run, so nothing
moves out of order.

- **Click a run** to open it.
- **Click the `▾` line** to fold it again.
- **Press Ctrl+O** (Pi's expand-tools key) to open or fold every run.
  Clicking needs Pi's fullscreen mode; Ctrl+O works everywhere.
- **Inside a run**, Pi works as usual: click a tool to see its full output, or
  click `Thinking...` to read it.

![An open run: Pi's own tool boxes behind a thin rail, with ▾ to fold it](docs/images/open.png)

Each row shows Pi's own header for that step, with a status mark and, when Pi
reports one, its duration:

| Mark | Meaning |
|---|---|
| `✓` | Done |
| `✗` | Failed. Open the run to see Pi's red error box. |
| `…` | Running |
| `∴` | Thinking |

If pi-galette can't read a step's state, or can't fold its header to one clean
line, that step shows Pi's own lines inside the run instead of a row. It never
guesses.

## Uninstall

```sh
pi remove npm:pi-galette
```

If you installed it from GitHub, use `git:github.com/campfireshuffle/pi-galette`.
To see thinking in full again, set `hideThinkingBlock` back to `false`.

## Compatibility

Works with Pi 1.6.0 and later; each change is tested on 1.6.0 and the three
newest releases. When a session starts, pi-galette checks the few Pi
internals it relies on. If they've changed, it steps aside and Pi displays
everything as usual. If drawing a run fails later, it steps aside the same
way. The check covers the shape of those internals, not every detail, so a
smaller change can slip past.

> [!TIP]
> Leave long conversations open? [pi-siesta](https://github.com/campfireshuffle/pi-siesta)
> compacts them just before the prompt cache expires, when that is likely to
> save you money.

## License

[MIT](LICENSE)
