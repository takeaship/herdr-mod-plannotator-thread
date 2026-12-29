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
const SESSION = "01a2bc95-42da-7172-acf4-77893e80133a";
const OTHER = "01a2ba0f-18ca-75d2-8133-51aa5412d6f8";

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
};
async function run(
  focus,
  { status = UP, thread = "msg_1", checking = false } = {},
) {
  const calls = [];
  const exec = (command, args, on) => {
    calls.push([command === "plannotator" ? args[1] : command, on]);
    if (command === "python3") {
      const env = { ...process.env, HOME: dir, PROC_ROOT: join(dir, "proc") };
      const result = spawnSync(command, args, { env, encoding: "utf8" });
      return {
        code: result.status,
        stdout: result.stdout,
        stderr: result.stderr.trim(),
      };
    }
    if (args[1] === "status")
      return { code: status.running ? 0 : 1, stdout: JSON.stringify(status) };
    if (command === "plannotator") {
      calls.push(["session", args[3]]);
      return {
        code: thread ? 0 : 1,
        stdout: JSON.stringify({ agent: { thread: { id: thread } } }),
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

let calls = await run({ terminal: "box/t1" });
assert.equal(value(calls, "status"), "box");
assert.equal(value(calls, "python3"), "box");
assert.equal(value(calls, "session"), SESSION);
assert.equal(value(calls, "url"), "https://t/#thread=msg_1");
assert.equal(value(await run({ terminal: "t2" }), "session"), OTHER);
assert.equal(value(await run({ terminal: "t4" }), "session"), SESSION);
assert.equal(
  value(await run({ terminal: "t2", shown: "t1" }), "session"),
  SESSION,
);
for (const terminal of ["t3", "t9"])
  assert.match(
    value(await run({ terminal }), "notify"),
    /No single agent session/,
  );
assert.match(value(await run({ terminal: null }), "notify"), /Select an agent/);
assert.match(
  value(
    await run({ terminal: "t1" }, { status: { running: false } }),
    "notify",
  ),
  /No running Inbox/,
);
assert.match(
  value(
    await run({ terminal: "box/t1" }, { status: { ...UP, tailnet_url: null } }),
    "notify",
  ),
  /No running Inbox/,
);
assert.equal(
  value(
    await run({ terminal: "t1" }, { status: { ...UP, tailnet_url: null } }),
    "url",
  ),
  `${UP.url}#thread=msg_1`,
);
assert.match(
  value(await run({ terminal: "t1" }, { thread: null }), "notify"),
  /no Inbox thread/,
);
assert.equal((await run({ terminal: "t1" }, { checking: true })).length, 0);
rmSync(dir, { recursive: true });
console.log("ok");
