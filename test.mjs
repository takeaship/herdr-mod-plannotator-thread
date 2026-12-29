// `node test.mjs`: runs the mod against stubbed Herdr modules and a fake /proc.
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "mod-"));
const SESSION = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

function agent(pid, command, terminal, argv = []) {
  const proc = join(dir, "proc", String(pid));
  mkdirSync(join(proc, "fd"), { recursive: true });
  writeFileSync(join(proc, "cmdline"), [command, ...argv, ""].join("\0"));
  writeFileSync(join(proc, "environ"), `A=1\0HC_TERMINAL_ID=${terminal}\0`);
  return proc;
}
mkdirSync(join(dir, ".claude/sessions"), { recursive: true });
writeFileSync(
  join(dir, ".claude/sessions/1.json"),
  JSON.stringify({ sessionId: SESSION }),
);
agent(1, "claude", "t1");
function codex(pid, terminal, argv) {
  const log = join(dir, `rollout-${pid}.jsonl`);
  writeFileSync(
    log,
    JSON.stringify({ payload: { id: OTHER, source: "cli" } }) + "\n",
  );
  symlinkSync(log, join(agent(pid, "codex", terminal, argv), "fd/3"));
}
codex(2, "t2", []);
codex(3, "t3", [SESSION]);
symlinkSync(
  `/x/antigravity-cli/presence/${SESSION}.lock`,
  join(agent(4, "/nix/bin/agy", "t4"), "fd/3"),
);

// The first session wrote in two threads, and a person replied in the older one later.
const message = (id, thread_id, author, created_at, reply_to = null) =>
  JSON.stringify({
    kind: "message",
    id,
    record: { thread_id, author, created_at, reply_to },
  }) + "\n";
const by = (session) => ({ kind: "agent", session });
mkdirSync(join(dir, "data/inbox/projects/p"), { recursive: true });
writeFileSync(
  join(dir, "data/inbox/projects/p/messages.jsonl"),
  message("m1", "older", by(SESSION), "2026-01-01T00:00:00.000Z") +
    message("m2", "newer", by(SESSION), "2026-01-02T00:00:00.000Z") +
    message(
      "m3",
      "older",
      { kind: "person" },
      "2026-01-03T00:00:00.000Z",
      "m1",
    ) +
    message("m4", "other", by(OTHER), "2026-01-04T00:00:00.000Z") +
    "{",
);

writeFileSync(
  join(dir, "kit.mjs"),
  "export class View {}; export const div = () => ({});",
);
writeFileSync(
  join(dir, "herdr.mjs"),
  `const g = globalThis.stub;
   export const checking = () => g.checking, focused = () => g.focus, props = () => ({}),
     closeOverlay = () => {}, notify = (n) => g.calls.push(["notify", n.body]),
     exec = async (command, args, options) => g.exec(command, args, options?.on);`,
);
const source = readFileSync(
  new URL("mods/plannotator-thread/main.js", import.meta.url),
  "utf8",
);
writeFileSync(
  join(dir, "mod.mjs"),
  source
    .replace('"gpui-kit"', '"./kit.mjs"')
    .replace('"herdr"', '"./herdr.mjs"'),
);
const stub = (globalThis.stub = {});
const { default: Mod } = await import(pathToFileURL(join(dir, "mod.mjs")));

const UP = {
  running: true,
  url: "http://localhost:1/",
  tailnet_url: "https://t/",
  data_dir: join(dir, "data"),
};
async function run(focus, { status = UP, checking = false } = {}) {
  const calls = [];
  const exec = (command, args, on) => {
    calls.push([command, on]);
    if (command === "plannotator")
      return { code: status.running ? 0 : 1, stdout: JSON.stringify(status) };
    if (command === "python3") {
      const env = { ...process.env, HOME: dir, PROC_ROOT: join(dir, "proc") };
      const result = spawnSync(command, args, { env, encoding: "utf8" });
      return {
        code: result.status,
        stdout: result.stdout,
        stderr: result.stderr.trim(),
      };
    }
    calls.push(["url", args.at(-1)]);
    return { code: 0 };
  };
  Object.assign(stub, {
    checking,
    focus: { shown: null, ...focus },
    calls,
    exec,
  });
  let done;
  new Mod().init({}, { spawn: (f) => (done = f()) });
  await done;
  return calls;
}
const value = (calls, name) => calls.find((c) => c[0] === name)?.[1];
const url = async (...args) => value(await run(...args), "url");
const notice = async (...args) => value(await run(...args), "notify");

const calls = await run({ terminal: "box/t1" });
assert.equal(value(calls, "plannotator"), "box");
assert.equal(value(calls, "python3"), "box");
assert.equal(value(calls, "url"), "https://t/#thread=older");
assert.equal(await url({ terminal: "t2" }), "https://t/#thread=other");
assert.equal(await url({ terminal: "t4" }), "https://t/#thread=older");
assert.equal(
  await url({ terminal: "t2", shown: "t1" }),
  "https://t/#thread=older",
);
for (const terminal of ["t3", "t9"])
  assert.match(await notice({ terminal }), /No single agent session/);
assert.match(await notice({ terminal: null }), /Select an agent/);
assert.match(
  await notice({ terminal: "t1" }, { status: { running: false } }),
  /No running Inbox/,
);
const local = { status: { ...UP, tailnet_url: null } };
assert.match(await notice({ terminal: "box/t1" }, local), /No running Inbox/);
assert.equal(await url({ terminal: "t1" }, local), `${UP.url}#thread=older`);
assert.match(
  await notice(
    { terminal: "t1" },
    { status: { ...UP, data_dir: join(dir, "empty") } },
  ),
  /no Inbox thread/,
);
assert.equal((await run({ terminal: "t1" }, { checking: true })).length, 0);
rmSync(dir, { recursive: true });
console.log("ok");
