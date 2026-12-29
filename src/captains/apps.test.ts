import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { appsServer, canUseApps, isOtherServer, withApps } from "./access";
import { appLogo, appName, APPS, appsInCall, findApps, slugOf } from "./apps";
import { withoutGrants } from "./appsStore";
import { captainGroup, crewOf } from "./captains.logic";
import { COMPOSIO_URL, readAccounts, readConnections, readReply } from "./composio";
import { EnvironmentId, type ScheduledTask, ThreadId } from "./contracts";
import { draftFor, RECIPES } from "./recipes";
import { DEFAULT_ROUTINE, draftOf, routinePrompt, routineSchedule } from "./routines";
import { STARTERS } from "./starters";
import { canWatchOn, isWatchValid, readWatch, type Watch, watchScript } from "./watches";

describe("the app list", () => {
  it("finds an app by name first, then by what it does", () => {
    expect(findApps("mail", null).map((app) => app.slug)).toEqual(
      expect.arrayContaining(["gmail", "mailchimp", "outlook"]),
    );
    expect(findApps("mail", null)[0]!.slug).toBe("mailchimp");
    expect(findApps("google cal", null).map((app) => app.slug)).toEqual(["googlecalendar"]);
    expect(findApps("nothing like this", null)).toEqual([]);
  });

  it("puts connected apps first, also those outside the list", () => {
    expect(
      findApps("", null, ["stripe", "google_maps"])
        .slice(0, 2)
        .map((app) => app.name),
    ).toEqual(["Stripe", "Google Maps"]);
    expect(findApps("", "Code", ["stripe"]).every((app) => app.group === "Code")).toBe(true);
  });

  it("has each app once, and every app a recipe or starter needs", () => {
    const slugs = APPS.map((app) => app.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const { apps } of [...RECIPES, ...STARTERS])
      for (const slug of apps) expect(slugs).toContain(slug);
  });

  it("turns what the user typed into a name Composio could know", () => {
    expect(slugOf(" Google Maps ")).toBe("google_maps");
    expect(slugOf("cal.com")).toBe("cal_com");
    expect(slugOf("../x")).toBeNull();
    expect(slugOf("")).toBeNull();
  });

  it("names the apps in a tool call", () => {
    const call = (...tools: string[]) => ({ tools: tools.map((tool_slug) => ({ tool_slug })) });
    expect(appsInCall(call("GMAIL_FETCH_EMAILS", "GMAIL_CREATE_DRAFT"))).toEqual(["Gmail"]);
    expect(appsInCall(call("ONE_DRIVE_FIND_FILE", "SPOTIFY_PLAY"))).toEqual([
      "OneDrive",
      "Spotify",
    ]);
    expect(appsInCall({ tools: "x" })).toEqual([]);
    expect(appsInCall(null)).toEqual([]);
    expect(appName("google_maps")).toBe("Google Maps");
  });
});

describe("Composio's answers", () => {
  const answer = (inner: unknown) => ({
    result: { content: [{ type: "text", text: JSON.stringify(inner) }] },
  });

  it("reads the last event of a stream, and plain JSON", () => {
    const stream = 'event: message\ndata: {"method":"ping"}\n\ndata: {"result":\ndata: 1}\n\n';
    expect(readReply("text/event-stream; charset=utf-8", stream)).toEqual({ result: 1 });
    expect(readReply("application/json", '{"result":2}')).toEqual({ result: 2 });
  });

  it("reads accounts, and says what went wrong", () => {
    const results = readConnections(
      answer({
        successful: true,
        data: {
          results: {
            gmail: {
              status: "active",
              accounts: [{ id: "gmail_a", status: "ACTIVE", user_info: { email: "a@b.c" } }],
            },
            slack: { status: "initiated", accounts: [] },
          },
        },
      }),
    );
    expect(readAccounts(results.gmail)).toEqual([
      { id: "gmail_a", label: "a@b.c", status: "active" },
    ]);
    expect(readAccounts(results.slack)).toEqual([]);
    expect(() => readConnections({ error: { message: "No such tool" } })).toThrow("No such tool");
    expect(() => readConnections(answer({ error: "Out of calls" }))).toThrow("Out of calls");
    expect(() => readConnections(undefined)).toThrow();
  });
});

describe("who can use the apps", () => {
  const settings = (enabled: boolean) => ({
    mcpServers: { composio: { ...appsServer("key", null), enabled } },
  });

  it("leaves them off for the machine and on for a picked captain", () => {
    expect(appsServer("key", { mcpServers: {} }).enabled).toBe(false);
    expect(canUseApps(undefined, settings(false))).toBe(false);
    expect(canUseApps(withApps(undefined, true), settings(false))).toBe(true);
    expect(canUseApps(withApps(undefined, false), settings(true))).toBe(false);
    expect(canUseApps(withApps(undefined, true), { mcpServers: {} })).toBe(false);
  });

  it("keeps the thread's other switches", () => {
    expect(withApps({ mcpServers: { linear: false }, skills: { a: true } }, true)).toEqual({
      mcpServers: { linear: false, composio: true },
      skills: { a: true },
    });
  });

  it("does not take over another server with that name", () => {
    const other = {
      mcpServers: {
        composio: {
          enabled: true,
          transport: { type: "http" as const, url: "https://example.com/mcp", headers: [] },
        },
      },
    };
    expect(isOtherServer(other)).toBe(true);
    expect(isOtherServer(settings(true))).toBe(false);
    expect(appsServer("key", null).transport).toMatchObject({ url: COMPOSIO_URL });
  });
});

describe("taking the apps away", () => {
  const look = { name: "cat", color: "violet" } as const;
  const traits = { name: "review", role: "", look, tile: true, section: null };
  const machine = EnvironmentId.make("studio");
  const thread = (id: string, parent: string | null = null, group: string | null = null) => ({
    environmentId: machine,
    id: ThreadId.make(id),
    group: group === null ? null : captainGroup(ThreadId.make(group), traits),
    lineage: {
      parentThreadId: parent === null ? null : ThreadId.make(parent),
      relationshipToParent: parent === null ? null : ("subagent" as const),
      rootThreadId: ThreadId.make(parent ?? id),
    },
  });

  it("reaches the threads a captain started, and what those started", () => {
    const captain = thread("captain", null, "captain");
    const threads = [
      thread("deep", "helper"),
      thread("helper", "worker"),
      thread("worker", null, "captain"),
      captain,
      thread("moved out", "captain"),
      thread("other", null, "someone else"),
      { ...thread("elsewhere", null, "captain"), environmentId: EnvironmentId.make("laptop") },
    ];
    expect(crewOf(captain, threads).map(({ id }) => id)).toEqual([
      "deep",
      "helper",
      "worker",
      "moved out",
    ]);
  });

  it("drops access that was still to be given when the key goes", () => {
    const off = { on: false, tell: false };
    expect(withoutGrants({ a: { on: true, tell: true }, b: off })).toEqual({ b: off });
  });
});

describe("saved routines", () => {
  const saved = (draft: typeof DEFAULT_ROUTINE, gateScript?: string) => {
    return {
      prompt: routinePrompt(draft),
      schedule: routineSchedule(draft),
      ...(gateScript === undefined ? {} : { gateScript }),
    } as ScheduledTask;
  };

  it("opens in the form as it was saved", () => {
    for (const { draft } of RECIPES) {
      const script = draft.watch ? watchScript(draft.watch, "id") : undefined;
      const back = draftOf(saved(draft, script))!;
      expect(routineSchedule(back)).toEqual(routineSchedule(draft));
      expect(back.prompt).toBe(draft.prompt);
      expect(back.watch).toEqual(draft.watch);
    }
    const hook = { ...DEFAULT_ROUTINE, cadence: "webhook" as const, prompt: "Look at this" };
    expect(routinePrompt(hook)).toContain("{{body}}");
    expect(draftOf(saved(hook))).toMatchObject({ cadence: "webhook", prompt: "Look at this" });
  });

  it("leaves what the form can't show to T3 Code's own page", () => {
    const task = saved(DEFAULT_ROUTINE);
    expect(draftOf({ ...task, threadMode: "fresh_session" })).toBeNull();
    const hook = { type: "webhook", signature: null } as const;
    expect(draftOf({ ...task, schedule: { ...hook, maxDeliveryAgeMinutes: null } })).not.toBeNull();
    expect(draftOf({ ...task, schedule: { ...hook, maxDeliveryAgeMinutes: 5 } })).toBeNull();
    expect(draftOf({ ...task, gateScript: "exit 1" })).toBeNull();
    expect(draftOf({ ...task, schedule: { type: "interval", everyMs: 90_000 } })).toBeNull();
    expect(
      draftOf({ ...task, schedule: { type: "fixed_time", timeOfDay: "9:00", weekdays: [1, 3] } }),
    ).toBeNull();
    expect(draftOf({ ...task, schedule: { type: "fixed_time", timeOfDay: "9:00" } })).toMatchObject(
      { cadence: "daily", timeOfDay: "09:00" },
    );
  });

  it("runs less often on a machine that can't check for news", () => {
    const pulls = RECIPES.find((recipe) => recipe.draft.watch?.kind === "pulls")!;
    expect(draftFor(pulls.draft, false)).toMatchObject({ cadence: "hourly", watch: null });
    expect(draftFor(pulls.draft, true)).toBe(pulls.draft);
    const machine = (os: string, scheduledTaskGateScripts?: boolean) => ({
      platform: { os },
      capabilities: { scheduledTaskGateScripts },
    });
    expect(canWatchOn(machine("darwin", true))).toBe(true);
    expect(canWatchOn(machine("windows", true))).toBe(false);
    expect(canWatchOn(machine("linux"))).toBe(false);
    expect(canWatchOn(undefined)).toBe(false);
  });
});

describe.skipIf(process.platform === "win32")("watches, in a real shell", () => {
  const home = mkdtempSync(join(tmpdir(), "captains-watch-"));
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, "bin");
  mkdirSync(bin);
  const fake = (name: string, body: string) =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

  /** Runs the check like T3 Code does. True when the captain would wake. */
  const wakes = (watch: Watch, id: string) => {
    try {
      execFileSync("/bin/sh", ["-c", watchScript(watch, id)], {
        env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
        stdio: "pipe",
      });
      return true;
    } catch {
      return false;
    }
  };

  it("wakes the first time, and then only for something new", () => {
    const file = join(home, "it's a file.txt");
    writeFileSync(file, "one");
    const watch: Watch = { kind: "command", value: `cat "${file}"` };
    expect(wakes(watch, "a")).toBe(true);
    expect(wakes(watch, "a")).toBe(false);
    writeFileSync(file, "two");
    expect(wakes(watch, "a")).toBe(true);
    expect(wakes(watch, "a")).toBe(false);
    expect(wakes(watch, "b")).toBe(true);
  });

  it("takes a command that exits with 1 or can't be read as output", () => {
    expect(wakes({ kind: "command", value: "echo same; exit 1" }, "c")).toBe(true);
    expect(wakes({ kind: "command", value: "echo same; exit 1" }, "c")).toBe(false);
    expect(wakes({ kind: "command", value: "echo it's" }, "d")).toBe(true);
    expect(wakes({ kind: "command", value: "echo it's" }, "d")).toBe(false);
  });

  it("ignores a page's scripts and tags, and passes the address as one word", () => {
    const page: Watch = { kind: "page", value: "https://example.com/?a='$(touch pwned)'" };
    fake("curl", `echo "$@" >> "$HOME/args"; echo '<p>Price: 10</p><script>var n=1</script>'`);
    expect(wakes(page, "p")).toBe(true);
    fake("curl", `echo '<p class="x">Price: 10</p><script>\nvar n=2</script>'`);
    expect(wakes(page, "p")).toBe(false);
    fake("curl", `echo '<p>Price: 12</p>'`);
    expect(wakes(page, "p")).toBe(true);
    expect(readdirSync(home)).not.toContain("pwned");
  });

  it("stays quiet while offline, and wakes once when a watch stays broken", () => {
    const pulls: Watch = { kind: "pulls", value: "" };
    fake("gh", "echo '[1]'");
    expect(wakes(pulls, "g")).toBe(true);
    fake("gh", "echo 'not signed in' >&2; exit 4");
    expect([1, 2, 3, 4, 5].map(() => wakes(pulls, "g"))).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);
    fake("gh", "echo '[1]'");
    expect(wakes(pulls, "g")).toBe(false);
    fake("gh", "echo '[1,2]'");
    expect(wakes(pulls, "g")).toBe(true);
  });

  it("reads its own checks back, and no others", () => {
    const watch: Watch = { kind: "command", value: "echo 'a'\necho b" };
    expect(readWatch(watchScript(watch, "x"))).toEqual({ ...watch, id: "x" });
    expect(readWatch("gh pr list")).toBeNull();
    expect(readWatch("# captains-watch {broken")).toBeNull();
    expect(readWatch(undefined)).toBeNull();
    expect(isWatchValid({ kind: "page", value: "example.com" })).toBe(false);
    expect(isWatchValid({ kind: "command", value: " " })).toBe(false);
    expect(isWatchValid({ kind: "pulls", value: "" })).toBe(true);
  });
});

it("asks for the logo that can be seen on dark", () => {
  expect(appLogo("github")).toBe("https://logos.composio.dev/api/github");
  expect(appLogo("github", true)).toBe("https://logos.composio.dev/api/github?theme=dark");
});
