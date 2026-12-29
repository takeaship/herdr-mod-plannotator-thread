// Opens the focused terminal's Plannotator Inbox thread in this computer's browser.
import { View, div } from "gpui-kit";
import { checking, closeOverlay, exec, focused, notify, props } from "herdr";

// Prints the Inbox thread of the agent session in a terminal. Runs on the terminal's
// machine, so that the mod needs nothing installed there but Python. It reads the
// Inbox's log, because `plannotator inbox agents` forgets ended and old sessions.
const THREAD_OF_TERMINAL = String.raw`
import contextlib, json, os, re, sys
from datetime import datetime
from pathlib import Path

UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
LOCK = re.compile(rf"/antigravity-cli/presence/({UUID})\.lock$")


def sessions_of(proc):
    """Return the sessions of an agent process in the terminal, or None."""
    files = []
    try:
        argv = (proc / "cmdline").read_text().split("\0")
        kind = os.path.basename(argv[0])
        if kind not in ("claude", "codex", "agy"):
            return None
        environ = (proc / "environ").read_text().split("\0")
        if "HC_TERMINAL_ID=" + sys.argv[1] not in environ:
            return None
        for fd in (proc / "fd").iterdir():
            with contextlib.suppress(FileNotFoundError):
                files.append(os.readlink(fd))
    except OSError:
        return None
    try:
        if kind == "claude":
            record = Path.home() / ".claude/sessions" / (proc.name + ".json")
            return {json.loads(record.read_text())["sessionId"]}
        if kind == "agy":
            return {m[1] for m in map(LOCK.search, files) if m}
        sessions = set()
        for file in files:
            if "/rollout-" in file and file.endswith(".jsonl"):
                with open(file) as lines:
                    meta = json.loads(lines.readline())["payload"]
                # A subagent's source is an object that names its parent.
                if meta["source"] in ("cli", "exec"):
                    sessions.add(meta["id"])
        # Codex can switch sessions after it starts, which leaves its arguments behind.
        if not {a for a in argv if re.fullmatch(UUID, a)} <= sessions:
            return set()
        return sessions
    except (OSError, KeyError, TypeError, ValueError):
        return set()


procs = Path(os.environ.get("PROC_ROOT", "/proc")).glob("[0-9]*")
found = [s for s in map(sessions_of, procs) if s is not None]
if len(found) != 1 or len(found[0]) != 1:
    sys.exit("No single agent session in this terminal")
(session,) = found[0]

latest = {}
for log in Path(sys.argv[2]).glob("inbox/projects/*/messages.jsonl"):
    with open(log) as lines:
        for line in lines:
            # The Inbox may be appending the last line.
            if line.endswith("\n"):
                entry = json.loads(line)
                latest[entry["id"]] = entry["record"]


def session_of(message):
    """Return the session that wrote a message, or that a person's message goes to."""
    if message["author"]["kind"] != "person":
        return message["author"]["session"]
    if message.get("to"):
        return message["to"]["session"]
    if message["reply_to"]:
        return latest[message["reply_to"]]["author"].get("session")
    return None


own = [m for m in latest.values() if session_of(m) == session]
if not own:
    sys.exit("This session has no Inbox thread yet")
newest = max(own, key=lambda m: datetime.fromisoformat(m["created_at"].replace("Z", "+00:00")))
print(newest["thread_id"])
`;

export default class PlannotatorThread extends View {
  init(_props, cx) {
    // `herdr-app check` runs init and must not open a browser.
    if (checking()) return;
    cx.spawn(async () => {
      try {
        await openThread();
      } catch (error) {
        notify({
          title: "Plannotator",
          body: String(error?.message ?? error),
          level: "error",
        });
      }
      // Closing earlier would cancel the pending commands.
      closeOverlay(props().overlay);
    });
  }

  render() {
    return div();
  }
}

async function openThread() {
  const focus = focused();
  // `shown` is an agent switched into the pane in place of its own terminal.
  const address = focus?.shown ?? focus?.terminal;
  if (!address) throw new Error("Select an agent's terminal first");
  // Another machine's terminal is `machine/address`.
  const parts = address.split("/");
  const terminal = parts.pop();
  // Undefined means this computer.
  const on = parts[0];
  const where = on ?? "this computer";
  const status = await exec("plannotator", ["inbox", "status", "--json"], {
    on,
  });
  // A stopped Inbox exits 1 and still prints its status.
  if (!status.stdout)
    throw new Error(status.stderr || "plannotator inbox status failed");
  const { running, url, tailnet_url, data_dir } = JSON.parse(status.stdout);
  // `url` is a localhost address, which only works on the machine that serves it.
  const base = tailnet_url || (on ? null : url);
  if (!running || !base)
    throw new Error(`No running Inbox to open on ${where}`);

  const found = await exec(
    "python3",
    ["-c", THREAD_OF_TERMINAL, terminal, data_dir],
    { on },
  );
  if (found.code !== 0)
    throw new Error(found.stderr || `Could not read terminals on ${where}`);

  // A browser started here would hold the output pipes open, and exec waits for them.
  // Linux can have an unrelated `open`, so try xdg-open first.
  const script =
    'if command -v xdg-open >/dev/null; then xdg-open "$1"; else open "$1"; fi >/dev/null 2>&1';
  const opened = await exec("sh", [
    "-c",
    script,
    "sh",
    `${base}#thread=${found.stdout.trim()}`,
  ]);
  if (opened.code !== 0) throw new Error("Could not open the browser");
}
