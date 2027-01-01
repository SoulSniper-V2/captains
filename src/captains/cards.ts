import { APPS } from "./apps";

/*
 * Cards that agents put in the chat. Each one is plain Markdown, a link or a code block, so the
 * same message still works in the phone app and in T3 Code without Captains.
 */

export const REPO = "https://github.com/SoulSniper-V2/captains";

export interface Draft {
  readonly app: string | null;
  /** "To", "Subject" and so on, as the agent wrote them. */
  readonly fields: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly text: string;
}

export type ChatCard =
  | {
      readonly kind: "connect";
      readonly slug: string;
      /** A sign-in page the agent already made. It lasts ten minutes. */
      readonly link: string | null;
    }
  | { readonly kind: "machine"; readonly name: string }
  | { readonly kind: "trigger"; readonly name: string }
  | { readonly kind: "ask"; readonly number: number }
  | { readonly kind: "work" }
  | { readonly kind: "draft"; readonly draft: Draft }
  | { readonly kind: "learned"; readonly lesson: string };

export type ChatPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "card"; readonly card: ChatCard };

const LINK_LINE = /^\s*(?:[-*]\s+)?(?:\*\*)?\[([^\]]+)\]\((https:\/\/[^\s)]+)\)(?:\*\*)?[.!]?\s*$/u;
const LEARNED_LINE = /^\s*(?:[-*>]\s+)?\*\*Learned:?\*\*:?\s+(\S.*)$/u;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/u;
const FIELD = /^([A-Za-z][A-Za-z ]{0,19}):\s*(.*)$/u;

const slugFrom = (text: string) => text.toLowerCase().replace(/[^a-z0-9_]/gu, "");

/** "Connect Google Calendar" is about the app "googlecalendar". */
function slugFromLabel(label: string): string {
  const name = slugFrom(label.replace(/^\s*(?:re)?(?:connect|authorize|sign in to|link)\s+/iu, ""));
  return APPS.find((app) => app.slug === name || slugFrom(app.name) === name)?.slug ?? name;
}

function cardFromLink(label: string, address: string): ChatCard | null {
  let url: URL;
  let text: string;
  try {
    url = new URL(address);
    text = decodeURIComponent(url.hash.split("=")[1] ?? "");
  } catch {
    return null;
  }
  if (url.origin + url.pathname.replace(/\/$/u, "") === REPO) {
    const name = url.hash.slice(1).split("=")[0];
    if (name === "connect" && slugFrom(text)) return { kind: "connect", slug: slugFrom(text), link: null };
    if (name === "machine" && /^[\w-]{1,64}$/u.test(text)) return { kind: "machine", name: text };
    return null;
  }
  if (url.hostname === "connect.composio.dev" && url.pathname.startsWith("/link/")) {
    const slug = slugFromLabel(label);
    return slug ? { kind: "connect", slug, link: address } : null;
  }
  return null;
}

export function readDraft(body: string): Draft {
  const lines = body.split("\n");
  const fields: Array<{ name: string; value: string }> = [];
  let at = 0;
  for (; at < lines.length; at++) {
    const field = FIELD.exec(lines[at]!);
    if (!field) break;
    fields.push({ name: field[1]!.trim(), value: field[2]!.trim() });
  }
  // A line between the fields and the text.
  while (at < lines.length && /^\s*(?:-{3,})?\s*$/u.test(lines[at]!)) at++;
  const app = fields.find(({ name }) => name.toLowerCase() === "app")?.value;
  return {
    app: app ? slugFrom(app) || null : null,
    fields: fields.filter(({ name, value }) => name.toLowerCase() !== "app" && value !== ""),
    text: lines.slice(at).join("\n").trimEnd(),
  };
}

const MAY_HOLD_CARD = /captains#|connect\.composio\.dev\/link\/|draft|[`~]{3} *(?:trigger|ask|work)\b|\*\*Learned/u;

/** Splits a message at its cards. `isDone` is false while the message still grows. */
export function readChat(message: string, isDone = true): ReadonlyArray<ChatPart> {
  if (!MAY_HOLD_CARD.test(message)) return [{ kind: "text", text: message }];
  const parts: ChatPart[] = [];
  let text: string[] = [];
  const flush = () => {
    if (text.some((line) => line.trim() !== ""))
      parts.push({ kind: "text", text: text.join("\n") });
    text = [];
  };
  const add = (card: ChatCard) => {
    flush();
    parts.push({ kind: "card", card });
  };
  const lines = message.split(/\r?\n/u);
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1]!;
      const closes = (entry: string) =>
        new RegExp(`^ {0,3}${mark[0]}{${mark.length},}\\s*$`, "u").test(entry);
      const end = lines.findIndex((entry, index) => index > at && closes(entry));
      const language = fence[2]!.toLowerCase();
      const isDraft = language === "draft";
      const trigger = language === "trigger" ? lines[at + 1]?.trim() : undefined;
      // Half a draft has no buttons to press yet, so it stays a code block until it is whole.
      if (isDraft && end > 0) add({ kind: "draft", draft: readDraft(lines.slice(at + 1, end).join("\n")) });
      else if (trigger && end > 0 && /^[a-z0-9][a-z0-9-]{0,39}$/u.test(trigger))
        add({ kind: "trigger", name: trigger });
      else if (language === "ask" && end > 0 && /^\s*\??\d{1,6}\s*$/u.test(lines[at + 1]!))
        add({ kind: "ask", number: Number(lines[at + 1]!.replace("?", "")) });
      // Only when it is empty. Somebody's own block with that name stays as it is.
      else if (language === "work" && end > 0 && lines.slice(at + 1, end).join("").trim() === "")
        add({ kind: "work" });
      else text.push(...lines.slice(at, end < 0 ? undefined : end + 1));
      if (end < 0) break;
      at = end;
      continue;
    }
    // The last line may still grow into something else.
    const settled = isDone || at < lines.length - 1;
    const link = settled ? LINK_LINE.exec(line) : null;
    const card = link && cardFromLink(link[1]!, link[2]!);
    const learned = settled ? LEARNED_LINE.exec(line)?.[1] : undefined;
    if (card) add(card);
    else if (learned) add({ kind: "learned", lesson: learned.trim() });
    else text.push(line);
  }
  flush();
  return parts.length > 0 ? parts : [{ kind: "text", text: message }];
}

const AGENT_MARK = "\n\n---\n*For your agent, from the Captains sidebar:*\n\n";

/** A message the sidebar sends for the user: what they did, then what the agent has to know. */
export const withAgentNote = (said: string, note: string) => `${said}${AGENT_MARK}${note}`;

/** The two halves again. The chat shows the first one and folds the second. */
export function splitAgentNote(message: string): {
  readonly said: string;
  readonly note: string | null;
} {
  const at = message.indexOf(AGENT_MARK);
  return at < 0
    ? { said: message, note: null }
    : { said: message.slice(0, at), note: message.slice(at + AGENT_MARK.length) };
}

function quoteDraft({ fields, text }: Draft): string {
  const lines = [...fields.map(({ name, value }) => `${name}: ${value}`), "", text].join("\n").trim();
  // Longer than any fence in the draft itself.
  const fence = "`".repeat(
    Math.max(3, ...[...lines.matchAll(/`{3,}/gu)].map(([mark]) => mark.length + 1)),
  );
  return `${fence}\n${lines}\n${fence}`;
}

/**
 * Whether a later message of the user settles a draft. What the user writes does, because it may be
 * the answer. What the sidebar sends for them only does when it is about this draft.
 */
export function settlesDraft(message: string, draft: Draft): boolean {
  const { note } = splitAgentNote(message);
  return note === null || note.includes(quoteDraft(draft));
}

/**
 * What the captain hears when the user answers a draft. A message can hold several, so each answer
 * says which one it is about. Without `after`, the user dropped it.
 */
export function draftAnswer(before: Draft, after: Draft | null): string {
  const same =
    after !== null &&
    before.text === after.text &&
    before.fields.every(({ value }, index) => value === after.fields[index]?.value);
  const said =
    after === null
      ? "No, don't send that one."
      : same
        ? "Yes, send it exactly as you wrote it."
        : `Yes, but send my version, word for word:\n\n${quoteDraft(after)}`;
  return withAgentNote(
    said,
    `This is only about this draft${before.app === null ? "" : ` for ${before.app}`}, as you wrote it:\n\n${quoteDraft(before)}`,
  );
}
