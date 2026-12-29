# herdr-mod-plannotator-thread

A [Herdr App](https://github.com/herdrdev/herdr-app) mod that opens the
[Plannotator Inbox](https://plannotator.ai) thread of the agent in the selected terminal.

Run `Open Plannotator Inbox thread` from the command palette. The thread opens in the
browser of the computer running the app (macOS or Linux).

## Requirements

On the terminal's machine:

- Linux, with `python3`
- `plannotator` on `PATH` with its Inbox running. For a remote machine, the Inbox must
  be published over Tailscale.
- Claude Code, Codex, or Antigravity CLI in the terminal

## Install

```bash
git clone https://github.com/takeaship/herdr-mod-plannotator-thread.git
mkdir -p ~/.config/herdr-app/mods
cp -R herdr-mod-plannotator-thread/mods/plannotator-thread ~/.config/herdr-app/mods/
```

## Development

`node test.mjs`

[gadenbuie/herdr-mod-plannotator](https://github.com/gadenbuie/herdr-mod-plannotator)
was a reference for this mod.
