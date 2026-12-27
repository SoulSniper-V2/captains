/*
 * Composio signs in to apps and runs their tools. Agents reach it as an MCP server that T3 Code
 * gives them. This file is the other half: it asks the same server which apps are connected and
 * for links to connect more, so that no agent has to run for it.
 */

export const COMPOSIO_URL = "https://connect.composio.dev/mcp";
export const COMPOSIO_KEY_HEADER = "x-consumer-api-key";
export const COMPOSIO_DASHBOARD = "https://dashboard.composio.dev";

export interface AppAccount {
  readonly id: string;
  /** An email address or a workspace, when the app says. */
  readonly label: string | null;
  /** "active", or what is wrong with it. */
  readonly status: string;
}

export type ComposioProblem = "key" | "offline" | "refused";

export class ComposioError extends Error {
  readonly problem: ComposioProblem;
  constructor(problem: ComposioProblem, message: string) {
    super(message);
    this.name = "ComposioError";
    this.problem = problem;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

/** The JSON-RPC reply in a response, which may come as one event of a stream. */
export function readReply(contentType: string, body: string): unknown {
  if (!contentType.includes("text/event-stream")) return JSON.parse(body);
  const events = body
    .split(/\r?\n\r?\n/u)
    .map((event) =>
      event
        .split(/\r?\n/u)
        .flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : []))
        .join("\n"),
    )
    .filter(Boolean)
    .map((data) => JSON.parse(data) as unknown);
  return events.findLast((event) => isRecord(event) && ("result" in event || "error" in event));
}

/** The `results` of a connections call, by app. Throws what Composio says went wrong. */
export function readConnections(reply: unknown): Record<string, Record<string, unknown>> {
  if (!isRecord(reply)) throw new ComposioError("refused", "Composio sent an empty answer.");
  if (isRecord(reply.error))
    throw new ComposioError("refused", textOf(reply.error.message) ?? "Composio refused.");
  const content = isRecord(reply.result) ? reply.result.content : undefined;
  const text = Array.isArray(content)
    ? content.flatMap((part) => (isRecord(part) && textOf(part.text)) || [])[0]
    : undefined;
  let answer: unknown;
  try {
    answer = JSON.parse(text ?? "");
  } catch {
    throw new ComposioError("refused", text?.slice(0, 200) ?? "Composio sent an empty answer.");
  }
  const results = isRecord(answer) && isRecord(answer.data) ? answer.data.results : undefined;
  if (!isRecord(results))
    throw new ComposioError(
      "refused",
      (isRecord(answer) && textOf(answer.error)) || "Composio sent an answer I can't read.",
    );
  return Object.fromEntries(
    Object.entries(results).filter((entry) => isRecord(entry[1])),
  ) as Record<string, Record<string, unknown>>;
}

export function readAccounts(result: Record<string, unknown> | undefined): AppAccount[] {
  const accounts = Array.isArray(result?.accounts) ? result.accounts : [];
  return accounts.flatMap((account) => {
    if (!isRecord(account)) return [];
    const id = textOf(account.id);
    if (id === null) return [];
    const info = isRecord(account.user_info) ? account.user_info : {};
    const label =
      textOf(account.alias) ??
      textOf(info.workspace_name) ??
      textOf(info.email) ??
      textOf(info.login) ??
      textOf(info.username) ??
      textOf(info.name);
    return [{ id, label, status: textOf(account.status)?.toLowerCase() ?? "unknown" }];
  });
}

type Operation =
  | { readonly name: string; readonly action: "list" | "add" }
  | { readonly name: string; readonly action: "remove"; readonly account_id: string };

async function manage(key: string, toolkits: ReadonlyArray<Operation>) {
  let response: Response;
  let body: string;
  try {
    response = await fetch(COMPOSIO_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        [COMPOSIO_KEY_HEADER]: key,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "COMPOSIO_MANAGE_CONNECTIONS", arguments: { toolkits } },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    body = await response.text();
  } catch {
    throw new ComposioError("offline", "Can't reach Composio. Check your connection.");
  }
  if (response.status === 401 || response.status === 403)
    throw new ComposioError("key", "Composio doesn't know this key.");
  if (!response.ok)
    throw new ComposioError("offline", `Composio has a problem right now (${response.status}).`);
  let reply: unknown;
  try {
    reply = readReply(response.headers.get("content-type") ?? "", body);
  } catch {
    throw new ComposioError("refused", "Composio sent an answer I can't read.");
  }
  return readConnections(reply);
}

/** Accounts by app, for the apps that have any. Changes nothing. */
export async function listAccounts(
  key: string,
  slugs: ReadonlyArray<string>,
): Promise<Record<string, ReadonlyArray<AppAccount>>> {
  const results = await manage(
    key,
    slugs.map((name) => ({ name, action: "list" })),
  );
  return Object.fromEntries(
    slugs.map((slug) => [
      slug,
      // Composio keeps sign-ins that nobody finished.
      readAccounts(results[slug]).filter((account) => !/^initi/u.test(account.status)),
    ]),
  );
}

/** Starts a sign-in and returns the page where the user finishes it. */
export async function startConnection(key: string, slug: string): Promise<string> {
  const result = (await manage(key, [{ name: slug, action: "add" }]))[slug];
  const link = textOf(result?.redirect_url);
  if (link === null || !/^https:\/\//u.test(link))
    throw new ComposioError(
      "refused",
      textOf(result?.error_message) ??
        textOf(result?.error) ??
        "Composio has no sign-in for this app.",
    );
  return link;
}

export async function removeAccount(key: string, slug: string, id: string): Promise<void> {
  await manage(key, [{ name: slug, action: "remove", account_id: id }]);
}
