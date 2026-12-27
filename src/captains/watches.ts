/*
 * A watch is a check that costs nothing: T3 Code runs it before a timed run, and the captain only
 * wakes if it exits 0. Each one prints what it looks at. The captain wakes when that is not what it
 * was last time. None of them looks at comments or branches, which a captain adds itself.
 */

export type WatchKind = "pulls" | "issues" | "checks" | "commits" | "page" | "command";

export interface Watch {
  readonly kind: WatchKind;
  /** The address for "page", the command for "command". Others need nothing. */
  readonly value: string;
}

interface WatchType {
  readonly kind: WatchKind;
  readonly label: string;
  /** What the user fills in, if anything. */
  readonly asks: { readonly label: string; readonly placeholder: string } | null;
  /** Needs a project with a GitHub repository, and `gh` signed in. */
  readonly needsRepo: boolean;
  readonly command: (value: string) => string;
}

/** For a POSIX shell: one word, whatever is in it. */
export const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** Leaves the words of a page. Its scripts and tags often differ from one visit to the next. */
const PAGE_TEXT = `if command -v perl >/dev/null; then perl -0pe 's/<(script|style|noscript|svg)\\b.*?<\\/\\1>|<!--.*?-->|<[^>]*>/ /gis; s/\\s+/ /g'; else cat; fi`;

export const WATCH_TYPES: ReadonlyArray<WatchType> = [
  {
    kind: "pulls",
    label: "a pull request is new or changed",
    asks: null,
    needsRepo: true,
    command: () =>
      "gh pr list --limit 100 --json number,headRefOid,isDraft --jq 'sort_by(.number)'",
  },
  {
    kind: "issues",
    label: "there is a new issue",
    asks: null,
    needsRepo: true,
    command: () => "gh issue list --state all --limit 1 --json number",
  },
  {
    kind: "checks",
    label: "a GitHub Actions run fails",
    asks: null,
    needsRepo: true,
    command: () => "gh run list --status failure --limit 1 --json databaseId",
  },
  {
    kind: "commits",
    label: "the main branch gets new commits",
    asks: null,
    needsRepo: true,
    command: () => "git ls-remote origin HEAD",
  },
  {
    kind: "page",
    label: "a web page changes",
    asks: { label: "Address of the page", placeholder: "https://example.com/pricing" },
    needsRepo: false,
    command: (value) =>
      `page="$(curl -fsSL --max-time 40 -- ${quoted(value)})" && printf %s "$page" | ${PAGE_TEXT}`,
  },
  {
    kind: "command",
    label: "a command prints something new",
    asks: { label: "Command", placeholder: "npm outdated" },
    needsRepo: false,
    // Many commands exit with 1 when they do find something, so this one never counts as failed.
    // It gets a shell of its own, so that a typing mistake in it is output too.
    command: (value) => `sh -c ${quoted(value)}; true`,
  },
];

export const watchType = (kind: WatchKind) => WATCH_TYPES.find((type) => type.kind === kind)!;

/** Whether a machine can check for news before it wakes a captain. Windows has no `sh`. */
export const canWatchOn = (
  machine:
    | {
        readonly platform: { readonly os: string };
        readonly capabilities: { readonly scheduledTaskGateScripts?: boolean | undefined };
      }
    | undefined,
): boolean =>
  machine?.capabilities.scheduledTaskGateScripts === true && machine.platform.os !== "windows";

export function isWatchValid({ kind, value }: Watch): boolean {
  const text = value.trim();
  if (kind === "page") return /^https?:\/\/[^\s]+$/iu.test(text);
  return watchType(kind).asks === null || text.length > 0;
}

/** Marks a check that Captains wrote, and holds the watch, so the form can open it again. */
const MARK = "# captains-watch ";

/**
 * The check for `watch`. What it saw last time is a checksum in `~/.t3-captains/watches`, under
 * `id`. Being offline for a while is not news, but a watch that broke must not go quiet: the third
 * failure in a row wakes the captain once.
 */
export function watchScript(watch: Watch, id: string): string {
  const command = watchType(watch.kind).command(watch.value.trim());
  return [
    `${MARK}${JSON.stringify({ id, kind: watch.kind, value: watch.value.trim() })}`,
    `mkdir -p "$HOME/.t3-captains/watches"`,
    `file="$HOME/.t3-captains/watches/${id.replace(/[^a-zA-Z0-9_-]/gu, "-")}"`,
    `if now="$( {`,
    command,
    `} 2>&1 )"; then`,
    `  rm -f "$file.failed"`,
    `  sum="$(printf %s "$now" | cksum)"`,
    `  [ "$sum" != "$(cat "$file" 2>/dev/null)" ] && printf '%s\\n' "$sum" > "$file"`,
    `else`,
    `  echo x >> "$file.failed"`,
    `  [ "$(wc -l < "$file.failed")" -eq 3 ]`,
    `fi`,
  ].join("\n");
}

/** The watch in a check that Captains wrote. Null for any other check. */
export function readWatch(script: string | undefined): (Watch & { readonly id: string }) | null {
  const line = script?.split("\n", 1)[0];
  if (!line?.startsWith(MARK)) return null;
  try {
    const { id, kind, value } = JSON.parse(line.slice(MARK.length)) as Record<string, unknown>;
    return typeof id === "string" &&
      typeof value === "string" &&
      WATCH_TYPES.some((type) => type.kind === kind)
      ? { id, kind: kind as WatchKind, value }
      : null;
  } catch {
    return null;
  }
}
