import { create } from "zustand";

import { readLocalApi } from "../../localApi";
import { APPS, appNamed } from "./apps";
import {
  type AppAccount,
  ComposioError,
  listAccounts,
  removeAccount,
  startConnection,
} from "./composio";

/** A sign-in the user has not finished. */
interface PendingApp {
  /** Null until Composio has made one. */
  readonly link: string | null;
  /** Accounts that were there before, so another one is noticed. */
  readonly before: ReadonlyArray<string>;
}

/** Access a captain should get or lose as soon as it is not working. */
export interface WantedAccess {
  readonly on: boolean;
  /** Also tell the captain. One that starts with apps reads about them in its brief. */
  readonly tell: boolean;
  /** What to say instead of waiting for the user, such as to go on with what needed an app. */
  readonly then?: string | undefined;
}

interface AppsState {
  /** The user's Composio key. It stays on this device and on the machines whose captains use it. */
  readonly key: string | null;
  readonly accounts: Readonly<Record<string, ReadonlyArray<AppAccount>>>;
  readonly status: "idle" | "loading" | "ready";
  readonly error: string | null;
  readonly pending: Readonly<Record<string, PendingApp>>;
  /** Apps from outside the list that the user connected here. */
  readonly more: ReadonlyArray<string>;
  /** By thread key. */
  readonly wanted: Readonly<Record<string, WantedAccess>>;
}

const STORAGE_KEY = "t3code:captains:apps:v1";
type Saved = Pick<AppsState, "key" | "more" | "wanted">;

function load(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Saved>;
    return {
      key: typeof saved.key === "string" ? saved.key : null,
      more: Array.isArray(saved.more) ? saved.more : [],
      wanted: typeof saved.wanted === "object" && saved.wanted !== null ? saved.wanted : {},
    };
  } catch {
    return { key: null, more: [], wanted: {} };
  }
}

export const useApps = create<AppsState>(() => ({
  ...load(),
  accounts: {},
  status: "idle",
  error: null,
  pending: {},
}));

const { getState: get, setState: set } = useApps;

function save(change: Partial<Saved>) {
  set(change);
  const { key, more, wanted } = get();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ key, more, wanted } satisfies Saved));
  } catch {
    // Without storage, it lasts until the app closes.
  }
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

const isUsable = (account: AppAccount) => account.status === "active";

/** Apps with an account that works, in the order of the list. */
export const connectedApps = (accounts: AppsState["accounts"]): string[] => {
  const slugs = Object.keys(accounts).filter((slug) => accounts[slug]!.some(isUsable));
  const place = (slug: string) => {
    const index = APPS.findIndex((app) => app.slug === slug);
    return index < 0 ? APPS.length : index;
  };
  return slugs.toSorted((a, b) => place(a) - place(b));
};

/** Tries a key, and keeps it when Composio knows it. Returns what is wrong otherwise. */
export async function tryKey(typed: string): Promise<string | null> {
  const key = typed.trim();
  set({ status: "loading", error: null });
  try {
    const accounts = await listAccounts(key, slugsToAsk());
    save({ key });
    set({ accounts, status: "ready" });
    return null;
  } catch (error) {
    set({ status: "idle" });
    return messageOf(error);
  }
}

const slugsToAsk = () => [...APPS.map((app) => app.slug), ...get().more];

export async function refreshApps(): Promise<void> {
  const { key, status } = get();
  if (key === null || status === "loading") return;
  set({ status: "loading" });
  try {
    const accounts = await listAccounts(key, slugsToAsk());
    if (get().key === key) set({ accounts, status: "ready", error: null });
  } catch (error) {
    if (get().key === key) set({ status: "ready", error: messageOf(error) });
  }
}

/** Access still to be taken away. Access still to be given ends with the key it was for. */
export const withoutGrants = (wanted: AppsState["wanted"]): AppsState["wanted"] =>
  Object.fromEntries(Object.entries(wanted).filter(([, access]) => !access.on));

export function forgetKey() {
  save({ key: null, more: [], wanted: withoutGrants(get().wanted) });
  set({ accounts: {}, status: "idle", error: null, pending: {} });
}

const setPending = (slug: string, next: PendingApp | null) =>
  set(({ pending: { [slug]: _, ...rest } }) => ({
    pending: next === null ? rest : { ...rest, [slug]: next },
  }));

const LOOK_AGAIN_MS = 3_000;
/** How long Composio's sign-in links last. */
const LINK_LASTS_MS = 10 * 60_000;

/** Looks until the user has signed in, cancels, or the link runs out. */
async function waitForSignIn(key: string, slug: string, mine: PendingApp) {
  const until = Date.now() + LINK_LASTS_MS;
  while (Date.now() < until) {
    await new Promise((done) => setTimeout(done, LOOK_AGAIN_MS));
    if (get().pending[slug] !== mine || get().key !== key) return;
    const found = await listAccounts(key, [slug]).catch(() => null);
    if (get().pending[slug] !== mine || get().key !== key) return;
    const accounts = found?.[slug] ?? [];
    if (accounts.some((account) => isUsable(account) && !mine.before.includes(account.id))) {
      set((state) => ({ accounts: { ...state.accounts, [slug]: accounts }, error: null }));
      if (!appNamed(slug) && !get().more.includes(slug)) save({ more: [...get().more, slug] });
      setPending(slug, null);
      return;
    }
  }
  setPending(slug, null);
}

/** Opens the app's sign-in page, and waits for the user to finish there. */
export async function connectApp(slug: string): Promise<void> {
  const { key, accounts, pending } = get();
  if (key === null || pending[slug]) return;
  const before = (accounts[slug] ?? []).filter(isUsable).map((account) => account.id);
  const starting: PendingApp = { link: null, before };
  set({ error: null });
  setPending(slug, starting);
  try {
    const link = await startConnection(key, slug);
    if (get().pending[slug] !== starting) return;
    const waiting: PendingApp = { link, before };
    setPending(slug, waiting);
    void waitForSignIn(key, slug, waiting);
    // A browser may block the new tab. The dialog shows the link too.
    await readLocalApi()
      ?.shell.openExternal(link)
      .catch(() => undefined);
  } catch (error) {
    if (get().pending[slug] !== starting) return;
    setPending(slug, null);
    const { message } =
      error instanceof ComposioError ? error : new Error("Could not start the sign-in.");
    set({ error: message });
  }
}

export const cancelConnect = (slug: string) => setPending(slug, null);

export async function disconnectAccount(slug: string, id: string): Promise<void> {
  const { key } = get();
  if (key === null) return;
  try {
    await removeAccount(key, slug, id);
    set((state) => ({
      error: null,
      accounts: {
        ...state.accounts,
        [slug]: (state.accounts[slug] ?? []).filter((account) => account.id !== id),
      },
    }));
  } catch (error) {
    set({ error: messageOf(error) });
  }
}

export const wantAccess = (threadKey: string, access: WantedAccess | null) => {
  const { [threadKey]: _, ...rest } = get().wanted;
  save({ wanted: access === null ? rest : { ...rest, [threadKey]: access } });
};
