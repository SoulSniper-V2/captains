import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, PlusIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { useEnvironments } from "../../state/environments";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { cn } from "~/lib/utils";
import { canUseApps, useSwitches } from "./access";
import {
  type App,
  APP_GROUPS,
  type AppGroup,
  appLogo,
  appName,
  appNamed,
  findApps,
  slugOf,
} from "./apps";
import {
  cancelConnect,
  connectApp,
  connectedApps,
  disconnectAccount,
  forgetKey,
  refreshApps,
  tryKey,
  useApps,
} from "./appsStore";
import { type Captain, threadKeyOf } from "./captains.logic";
import { COMPOSIO_DASHBOARD } from "./composio";
import { PixelAvatar } from "./PixelAvatar";
import { useCaptainActions } from "./useCaptainActions";

export function AppLogo({ slug, className }: { slug: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const { resolvedTheme } = useTheme();
  // Those in the list can all be seen on dark. Any other may be black, so it stays on white.
  const isDark = resolvedTheme === "dark" && appNamed(slug) !== undefined;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg p-1.5 ring-1",
        isDark ? "bg-foreground/8 ring-foreground/10" : "bg-white ring-black/8 dark:ring-white/10",
        className,
      )}
    >
      {failed ? (
        <span className={cn("font-semibold text-xs", !isDark && "text-neutral-700")}>
          {appName(slug)[0]}
        </span>
      ) : (
        <img
          src={appLogo(slug, isDark)}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          className="size-full object-contain"
        />
      )}
    </span>
  );
}

/** Reads what is connected, again each time the window comes back from a sign-in page. */
function useFreshApps() {
  useEffect(() => {
    void refreshApps();
    const onFocus = () => void refreshApps();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
}

const link = "cursor-pointer underline underline-offset-2 hover:text-foreground";

function KeyCard() {
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useApps((state) => state.status === "loading");
  const { renewAppsKey } = useCaptainActions();
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || typed.trim() === "") return;
        void tryKey(typed).then((found) => {
          setProblem(found);
          if (found === null) void renewAppsKey(typed.trim());
        });
      }}
    >
      <div aria-hidden className="flex justify-center gap-2 py-3">
        {["gmail", "googlecalendar", "slack", "notion", "github", "linear", "stripe"].map(
          (slug) => (
            <AppLogo key={slug} slug={slug} className="size-10 rounded-xl p-2" />
          ),
        )}
      </div>
      <p className="text-sm">
        Sign-ins go through{" "}
        <a href={COMPOSIO_DASHBOARD} target="_blank" rel="noreferrer" className={link}>
          Composio
        </a>
        , which has a free plan. Make an account there, copy your key for AI clients, and paste it
        here. You do this once.
      </p>
      <div className="flex gap-2">
        <Input
          type="password"
          autoFocus
          autoComplete="off"
          aria-label="Composio key"
          placeholder="Your Composio key"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Button type="submit" disabled={busy || typed.trim() === ""}>
          {busy ? "Checking…" : "Continue"}
        </Button>
      </div>
      {problem ? (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">
        The key stays on this device and on the machines whose captains use it.
      </p>
    </form>
  );
}

function ConnectControl({ slug, isConnected }: { slug: string; isConnected: boolean }) {
  const pending = useApps((state) => state.pending[slug]);
  if (pending)
    return (
      <Button type="button" size="xs" variant="ghost" onClick={() => cancelConnect(slug)}>
        Cancel
      </Button>
    );
  if (isConnected) return <CheckIcon aria-label="Connected" className="size-4 text-emerald-500" />;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      aria-label={`Connect ${appName(slug)}`}
      onClick={() => void connectApp(slug)}
    >
      Connect
    </Button>
  );
}

function AppCard(props: {
  readonly app: App;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const { slug, name, about } = props.app;
  const accounts = useApps((state) => state.accounts[slug]) ?? [];
  const pending = useApps((state) => state.pending[slug]);
  const isConnected = accounts.some((account) => account.status === "active");
  const hasAccounts = accounts.length > 0;
  const [leaving, setLeaving] = useState<string | null>(null);
  const summary = (
    <>
      <AppLogo slug={slug} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate font-medium text-sm">{name}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {pending
            ? pending.link === null
              ? "Opening the sign-in…"
              : "Finish in your browser"
            : hasAccounts && !isConnected
              ? "Sign in again"
              : about}
        </span>
      </span>
    </>
  );
  return (
    <li
      className={cn(
        "rounded-xl border px-2.5 py-2",
        isConnected && "border-emerald-500/30 bg-emerald-500/6",
        props.isOpen && hasAccounts && "sm:col-span-2",
      )}
    >
      <div className="flex items-center gap-2.5">
        {hasAccounts ? (
          <button
            type="button"
            aria-expanded={props.isOpen}
            onClick={props.onToggle}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {summary}
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2.5">{summary}</span>
        )}
        <ConnectControl slug={slug} isConnected={isConnected} />
      </div>
      {pending?.link ? (
        <a
          href={pending.link}
          target="_blank"
          rel="noreferrer"
          className={cn(link, "mt-1.5 block text-muted-foreground text-xs")}
        >
          Page didn't open? Open it here
        </a>
      ) : null}
      {props.isOpen && hasAccounts ? (
        <div className="mt-2 grid gap-1 border-t pt-2">
          {accounts.map((account) => (
            <div key={account.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate" dir="auto">
                {account.label ?? "Your account"}
                {account.status === "active" ? null : (
                  <span className="text-destructive"> · {account.status}</span>
                )}
              </span>
              <Button
                type="button"
                size="xs"
                variant={leaving === account.id ? "destructive" : "ghost"}
                onBlur={() => setLeaving(null)}
                onClick={() => {
                  if (leaving !== account.id) return setLeaving(account.id);
                  setLeaving(null);
                  void disconnectAccount(slug, account.id);
                }}
              >
                {leaving === account.id ? "Really disconnect?" : "Disconnect"}
              </Button>
            </div>
          ))}
          {pending ? null : (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="justify-self-start"
              onClick={() => void connectApp(slug)}
            >
              <PlusIcon className="size-3.5" />
              Add another account
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Whether a captain can use the user's apps, or will be able to once it stops working. */
export function useAppAccess() {
  const { environments } = useEnvironments();
  const wanted = useApps((state) => state.wanted);
  const switchesOf = useSwitches(environments.map((entry) => entry.environmentId));
  return (captain: Captain) => {
    const settings = environments.find(
      (entry) => entry.environmentId === captain.thread.environmentId,
    )?.serverConfig?.settings;
    const has = canUseApps(switchesOf(captain.thread), settings);
    const next = wanted[threadKeyOf(captain.thread)]?.on;
    return { on: next ?? has, isWaiting: next !== undefined && next !== has };
  };
}

function CaptainAccess({ captains }: { captains: ReadonlyArray<Captain> }) {
  const accessOf = useAppAccess();
  const { chooseAccess } = useCaptainActions();
  if (captains.length === 0)
    return (
      <p className="text-muted-foreground text-xs">Make a captain, and you can let it use these.</p>
    );
  const waiting = captains.filter((captain) => accessOf(captain).isWaiting);
  const nobody = !captains.some((captain) => accessOf(captain).on);
  return (
    <div className="grid gap-1.5">
      <p className="text-sm">
        <span className="font-medium">Who can use them</span>
        {nobody ? (
          <span className="text-amber-600 dark:text-amber-400"> · nobody yet, pick a captain</span>
        ) : null}
      </p>
      <div role="group" aria-label="Who can use them" className="flex flex-wrap gap-1.5">
        {captains.map((captain) => {
          const { on } = accessOf(captain);
          return (
            <button
              key={captain.key}
              type="button"
              aria-pressed={on}
              onClick={() => chooseAccess(captain.thread, !on)}
              className="group/access flex max-w-44 cursor-pointer items-center gap-1.5 rounded-lg border py-1 ps-1 pe-2 text-xs opacity-60 outline-none hover:bg-accent hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-emerald-500/40 aria-pressed:bg-emerald-500/10 aria-pressed:opacity-100"
            >
              <PixelAvatar look={captain.look} className="size-5" />
              <span className="truncate" dir="auto">
                {captain.thread.title}
              </span>
              <CheckIcon className="hidden size-3.5 shrink-0 text-emerald-500 group-aria-pressed/access:block" />
            </button>
          );
        })}
      </div>
      <p className="text-muted-foreground text-xs">
        {waiting.length > 0
          ? `Changes for ${waiting.map((captain) => captain.thread.title).join(", ")} when it finishes what it is doing.`
          : "A captain's own threads get the same. Your other threads can't see your apps."}
      </p>
    </div>
  );
}

/** Signs in to apps, and picks the captains that can use them. */
export function AppsDialog(props: {
  /** Leave out where access is decided elsewhere, such as in the form for a new captain. */
  readonly captains?: ReadonlyArray<Captain>;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const { removeApps } = useCaptainActions();
  const { key, accounts, status, error } = useApps();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<AppGroup | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  useFreshApps();
  const connected = connectedApps(accounts);
  const known = Object.keys(accounts).filter((slug) => accounts[slug]!.length > 0);
  const found = findApps(query, query.trim() === "" ? group : null, known);
  const typed = slugOf(query);
  const pill =
    "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-transparent aria-pressed:bg-foreground aria-pressed:text-background";
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className={key === null ? "sm:max-w-lg" : "sm:max-w-2xl"}>
        <DialogHeader>
          <DialogTitle>Connect apps</DialogTitle>
          <DialogDescription>
            {connected.length === 0
              ? "Let your captains read your mail, check your calendar and more."
              : `${connected.length} connected`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {key === null ? (
            <KeyCard />
          ) : (
            <div className="grid gap-3">
              {props.captains ? <CaptainAccess captains={props.captains} /> : null}
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoFocus
                  aria-label="Search apps"
                  placeholder="Search apps"
                  className="*:ps-8"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              {query.trim() === "" ? (
                <div role="group" aria-label="Kind of app" className="flex flex-wrap gap-1">
                  {[null, ...APP_GROUPS].map((entry) => (
                    <button
                      key={entry ?? "all"}
                      type="button"
                      aria-pressed={group === entry}
                      onClick={() => setGroup(entry)}
                      className={pill}
                    >
                      {entry ?? "All"}
                    </button>
                  ))}
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-destructive text-xs">
                  {error}
                </p>
              ) : null}
              <ul
                aria-busy={status === "loading" && connected.length === 0}
                className="grid h-88 max-h-[50vh] auto-rows-min grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2"
              >
                {found.map((app) => (
                  <AppCard
                    key={app.slug}
                    app={app}
                    isOpen={opened === app.slug}
                    onToggle={() =>
                      setOpened((current) => (current === app.slug ? null : app.slug))
                    }
                  />
                ))}
                {query.trim() !== "" && found.length < 3 && typed !== null && !appNamed(typed) ? (
                  <li className="flex items-center gap-2.5 rounded-xl border border-dashed px-2.5 py-2">
                    <AppLogo key={typed} slug={typed} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-sm">{appName(typed)}</span>
                      <span className="block text-muted-foreground text-xs">
                        Not in the list, but Composio may have it
                      </span>
                    </span>
                    <ConnectControl slug={typed} isConnected={false} />
                  </li>
                ) : null}
              </ul>
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <span className="me-auto flex items-center gap-3 self-center text-muted-foreground text-xs">
            <button
              type="button"
              className={link}
              onClick={() => {
                props.onClose();
                void navigate({ to: "/settings/tools" });
              }}
            >
              Add your own MCP server
            </button>
            {key === null ? null : (
              <button
                type="button"
                className={cn(link, leaving && "text-destructive")}
                onBlur={() => setLeaving(false)}
                onClick={() => {
                  if (!leaving) return setLeaving(true);
                  setLeaving(false);
                  void removeApps().then((done) => done && forgetKey());
                }}
              >
                {leaving ? "Really remove the key?" : "Remove key"}
              </button>
            )}
          </span>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The apps something needs, with a button for each one that is not connected. */
export function AppsNeeded(props: { readonly slugs: ReadonlyArray<string>; children?: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const { key, accounts, status, pending } = useApps();
  useFreshApps();
  if (props.slugs.length === 0) return null;
  const connected = connectedApps(accounts);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Uses</span>
      {props.slugs.map((slug) => {
        const isConnected = connected.includes(slug);
        return (
          <span
            key={slug}
            className={cn(
              "flex items-center gap-1.5 rounded-lg border py-0.5 ps-0.5 pe-1.5",
              isConnected && "border-emerald-500/30 bg-emerald-500/6",
            )}
          >
            <AppLogo slug={slug} className="size-5 rounded-md p-0.5" />
            {appName(slug)}
            {isConnected ? (
              <CheckIcon aria-label="connected" className="size-3.5 text-emerald-500" />
            ) : key !== null && (status === "ready" || pending[slug]) ? (
              <button
                type="button"
                className={cn(link, "font-medium")}
                onClick={() => (pending[slug] ? cancelConnect(slug) : void connectApp(slug))}
              >
                {pending[slug] ? "Waiting… cancel" : "Connect"}
              </button>
            ) : null}
          </span>
        );
      })}
      {key === null ? (
        <Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
          Set up apps
        </Button>
      ) : null}
      {props.children}
      {isOpen ? <AppsDialog onClose={() => setOpen(false)} /> : null}
    </div>
  );
}
