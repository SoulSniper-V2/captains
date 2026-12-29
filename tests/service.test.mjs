/*
 * The real background service, with a stand-in for `t3`. It installs and removes one for this user,
 * so it only runs when asked: CAPTAINS_SERVICE_TEST=1 node --test tests/service.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../skills/captains/scripts/triggers.mjs", import.meta.url));
const windows = process.platform === "win32";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("starts, comes back after a crash, and leaves nothing behind", { skip: !process.env.CAPTAINS_SERVICE_TEST }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "captains service "));
  const at = (...parts) => path.join(dir, ...parts);
  fs.writeFileSync(at("t3.mjs"), `import fs from "node:fs";
if (process.argv[3] === "show") console.log('{"thread":{"status":"idle","pendingRequestCount":0}}');
else fs.appendFileSync(${JSON.stringify(at("sent"))}, fs.readFileSync(0, "utf8") + "\\n====\\n");
`);
  const t3 = at(windows ? "t3.cmd" : "t3");
  fs.writeFileSync(t3, windows ? `@"${process.execPath}" "${at("t3.mjs")}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${at("t3.mjs")}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(at("watch.mjs"), `import fs from "node:fs"; fs.readFile(${JSON.stringify(at("value"))}, "utf8", (error, text) => console.log(error ? "nothing" : text));`);
  const env = { ...process.env, CAPTAINS_HOME: at("home") };
  const run = (...args) => execFileSync(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" });
  const lookout = () => {
    try {
      const { pid } = JSON.parse(fs.readFileSync(at("home", "lookout.json"), "utf8"));
      process.kill(pid, 0);
      return pid;
    } catch {
      return null;
    }
  };
  const until = async (check, what, seconds) => {
    for (let tries = 0; tries < seconds * 5; tries++) {
      if (check()) return;
      await pause(200);
    }
    assert.fail(`${what}\n${fs.existsSync(at("home", "lookout.log")) ? fs.readFileSync(at("home", "lookout.log"), "utf8") : "no log"}`);
  };
  const sent = () => (fs.existsSync(at("sent")) ? fs.readFileSync(at("sent"), "utf8").split("====").length - 1 : 0);

  run("add", "watch", "--title", "It changed", "--do", "Tell me", "--thread", "t", "--t3", t3, "--every", "5", "--", process.execPath, at("watch.mjs"));
  const first = lookout();
  assert.ok(first);
  const managed =
    process.platform === "darwin"
      ? execFileSync("launchctl", ["list"], { encoding: "utf8" }).includes("sh.captains.lookout")
      : !windows && fs.existsSync(path.join(os.homedir(), ".config/systemd/user/captains-lookout.service"));
  console.log(`kept alive by ${managed ? "the system" : "itself"}`);
  if (process.platform === "darwin") assert.ok(managed);
  await pause(3_000);
  fs.writeFileSync(at("value"), "first");
  await until(() => sent() === 1, "it wakes the captain", 40);

  if (managed) {
    process.kill(first, "SIGKILL");
    await until(() => lookout() !== null && lookout() !== first, "it comes back", 40);
    fs.writeFileSync(at("value"), "second");
    await until(() => sent() === 2, "it still works, and forgot nothing", 40);
  }
  run("rm", "watch");
  await until(() => lookout() === null, "it goes when nothing is left", 90);
  await pause(1_000);
  if (process.platform === "darwin") {
    assert.ok(!execFileSync("launchctl", ["list"], { encoding: "utf8" }).includes("sh.captains.lookout"));
    assert.ok(!fs.existsSync(path.join(os.homedir(), "Library/LaunchAgents/sh.captains.lookout.plist")));
  }
  if (managed && process.platform === "linux")
    assert.ok(!fs.existsSync(path.join(os.homedir(), ".config/systemd/user/captains-lookout.service")));
});
