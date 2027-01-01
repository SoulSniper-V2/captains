import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { BrainIcon, CheckIcon, CloudIcon, SendHorizontalIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { connectPairing } from "~/connection/onboarding";
import { cn } from "~/lib/utils";
import { readLocalApi } from "../../localApi";
import { readThreadShell, useThreadVisibleTurnItems } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { useAnswer } from "./answers";
import { appName } from "./apps";
import { AppLogo, AppsDialog } from "./AppsDialog";
import { cancelConnect, connectApp, connectedApps, refreshApps, useApps } from "./appsStore";
import { type Captain, connectedNote, isCaptainAt } from "./captains.logic";
import { type ChatCard, type Draft, draftAnswer, settlesDraft } from "./cards";
import { aboutApp, loadMachine, type NewMachine } from "./cloud";
import { EnvironmentId, type ScopedThreadRef } from "./contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { MoveIn } from "./MoveIn";
import { PixelAvatar } from "./PixelAvatar";
import { open, useCaptainList } from "./requests";
import { TriggerCard } from "./TriggerViews";
import { AskCard, WorkCard } from "./WorkViews";
import { useCaptainActions } from "./useCaptainActions";

interface CardProps {
  readonly id: string;
  readonly messageId: string | null;
  readonly threadRef: ScopedThreadRef;
}

export function ChatCardView(props: CardProps & { readonly card: ChatCard }) {
  const { card } = props;
  switch (card.kind) {
    case "connect":
      return <ConnectCard {...props} slug={card.slug} link={card.link} />;
    case "draft":
      return <DraftCard {...props} draft={card.draft} />;
    case "machine":
      return <MachineCard {...props} name={card.name} />;
    case "trigger":
      return <TriggerCard threadRef={props.threadRef} name={card.name} />;
    case "ask":
      return <AskCard threadRef={props.threadRef} number={card.number} />;
    case "work":
      return <WorkCard threadRef={props.threadRef} />;
    case "learned":
      return <Learned {...props} lesson={card.lesson} />;
  }
}

function useCardCaptain(threadRef: ScopedThreadRef): Captain | null {
  const key = scopedThreadKey(threadRef);
  return useCaptainList((state) =>
    state.captains.find((captain) => isCaptainAt(captain, key)) ?? null,
  );
}

/** Whether the user answered a draft in some other way, here or on another device. */
function useIsOver({ threadRef, messageId }: CardProps, draft: Draft): boolean {
  const items = useThreadVisibleTurnItems(threadRef);
  const at = items.findIndex(
    ({ item }) => item.type === "assistant_message" && item.messageId === messageId,
  );
  return at >= 0 && items.slice(at + 1).some(({ item }) => item.type === "user_message" && settlesDraft(item.text, draft));
}

function Card(props: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly about?: ReactNode;
  readonly action?: ReactNode;
  readonly isDone?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <section
      aria-label={props.label}
      className={cn(
        "captain-card-in w-full max-w-lg rounded-xl border border-border/60 bg-card p-3",
        props.isDone && "border-emerald-500/30 bg-emerald-500/6",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {props.icon}
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium text-foreground text-sm">{props.title}</h3>
          {props.about ? (
            <p className="text-pretty text-muted-foreground text-xs">{props.about}</p>
          ) : null}
        </div>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

const Done = ({ children }: { children: ReactNode }) => (
  <span className="flex shrink-0 items-center gap-1.5 text-emerald-600 text-xs dark:text-emerald-400">
    <CheckIcon aria-hidden className="size-4" />
    {children}
  </span>
);

const linkClass = "cursor-pointer underline underline-offset-2 hover:text-foreground";

/** Signs in to an app right here, then sends the agent on with its work. */
function ConnectCard(props: CardProps & { readonly slug: string; readonly link: string | null }) {
  const { slug, threadRef } = props;
  const { key, accounts, pending, error } = useApps();
  const [answer, setAnswer] = useAnswer(props.id);
  const [settingUp, setSettingUp] = useState(false);
  const [wentThere, setWentThere] = useState(false);
  const { carryOn } = useCaptainActions();
  const name = appName(slug);
  const isConnected = connectedApps(accounts).includes(slug);
  const isWaiting = pending[slug] !== undefined;
  // Set by a press on this card, so an old one doesn't wake its captain when it scrolls by.
  const pressed = useRef(false);

  useEffect(() => void refreshApps(), []);
  const goOn = () => {
    if (answer !== null) return;
    setAnswer("connected");
    const thread = readThreadShell(threadRef);
    if (thread) void carryOn(thread, connectedNote(name));
  };
  useEffect(() => {
    if (!isConnected || !pressed.current) return;
    pressed.current = false;
    goOn();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the sign-in is done.
  }, [isConnected]);

  const connect = () => {
    pressed.current = true;
    if (key !== null) return void connectApp(slug);
    if (props.link === null) return setSettingUp(true);
    setWentThere(true);
    void readLocalApi()?.shell.openExternal(props.link);
  };
  const isDone = answer !== null || (isConnected && !isWaiting);
  return (
    <Card
      label={`Connect ${name}`}
      icon={<AppLogo slug={slug} className="size-10 rounded-xl p-2" />}
      title={isDone ? name : `Connect ${name}`}
      about={
        isWaiting
          ? pending[slug]!.link === null
            ? "Opening the sign-in…"
            : "Finish in your browser. This goes on by itself."
          : (aboutApp(slug) ?? "Lets your captain use it")
      }
      isDone={isDone}
      action={
        isDone ? (
          answer === null ? (
            // Connected already, somewhere else. The captain may not know, or may not have access.
            <Button type="button" size="sm" onClick={goOn}>
              Let it use {name}
            </Button>
          ) : (
            <Done>Connected</Done>
          )
        ) : isWaiting ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => cancelConnect(slug)}>
            Cancel
          </Button>
        ) : wentThere ? (
          <Button type="button" size="sm" onClick={goOn}>
            I signed in
          </Button>
        ) : (
          <Button type="button" size="sm" onClick={connect}>
            Connect
          </Button>
        )
      }
    >
      {isWaiting && pending[slug]!.link ? (
        <a
          href={pending[slug]!.link}
          target="_blank"
          rel="noreferrer"
          className={cn(linkClass, "mt-2 block text-muted-foreground text-xs")}
        >
          Page didn't open? Open it here
        </a>
      ) : null}
      {error !== null && !isDone && !isWaiting && pressed.current ? (
        <p role="alert" className="mt-2 text-destructive text-xs">
          {error}
        </p>
      ) : null}
      {settingUp ? (
        <AppsDialog
          onClose={() => {
            setSettingUp(false);
            // The key is there now, so go straight to the app they came for.
            if (useApps.getState().key !== null) void connectApp(slug);
          }}
        />
      ) : null}
    </Card>
  );
}

/** Something the agent wants to send for the user, who can change it first. */
function DraftCard(props: CardProps & { readonly draft: Draft }) {
  const { draft, threadRef } = props;
  const [answer, setAnswer] = useAnswer(props.id);
  const [edited, setEdited] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const isOver = useIsOver(props, draft);
  const { carryOn } = useCaptainActions();
  const shown = edited ?? draft;
  const name = draft.app === null ? null : appName(draft.app);
  const isOpen = answer === null && !isOver;

  const reply = async (text: string, as: string) => {
    const thread = readThreadShell(threadRef);
    if (busy || !thread) return;
    setBusy(true);
    if (await carryOn(thread, text, { access: false })) setAnswer(as);
    setBusy(false);
  };
  const setField = (index: number, value: string) =>
    setEdited({
      ...shown,
      fields: shown.fields.map((field, at) => (at === index ? { ...field, value } : field)),
    });

  return (
    <section
      aria-label={name ? `Draft for ${name}` : "Draft"}
      className={cn(
        "captain-card-in w-full max-w-lg overflow-hidden rounded-xl border border-border/60 bg-card",
        answer === "dropped" && "opacity-60",
      )}
    >
      <div className="grid gap-px bg-border/60">
        {shown.fields.length === 0 && draft.app === null ? null : (
          <div className="grid gap-1 bg-card px-3 py-2.5">
            {draft.app === null ? null : (
              <div className="mb-1 flex items-center gap-2 font-medium text-sm">
                <AppLogo slug={draft.app} className="size-6 rounded-md p-1" />
                {name}
              </div>
            )}
            {shown.fields.map((field, index) => (
              <div key={field.name} className="flex items-center gap-2 text-sm">
                <span className="w-16 shrink-0 text-muted-foreground text-xs capitalize">
                  {field.name}
                </span>
                {edited ? (
                  <Input
                    size="sm"
                    dir="auto"
                    aria-label={field.name}
                    value={field.value}
                    onChange={(event) => setField(index, event.target.value)}
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate text-foreground" dir="auto">
                    {field.value}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="bg-card px-3 py-2.5">
          {edited ? (
            <Textarea
              autoFocus
              dir="auto"
              aria-label="Text"
              rows={Math.min(14, Math.max(4, shown.text.split("\n").length + 1))}
              value={shown.text}
              onChange={(event) => setEdited({ ...shown, text: event.target.value })}
            />
          ) : (
            <p
              className={cn(
                "max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-foreground text-sm leading-relaxed",
                answer === "dropped" && "line-through",
              )}
              dir="auto"
            >
              {draft.text}
            </p>
          )}
        </div>
      </div>
      <div className="flex min-h-11 items-center gap-1.5 border-border/60 border-t px-3 py-2">
        {isOpen ? (
          <>
            <Button
              type="button"
              size="sm"
              disabled={busy || shown.text.trim() === ""}
              onClick={() => void reply(draftAnswer(draft, shown), "sent")}
            >
              <SendHorizontalIcon className="size-3.5" />
              {edited ? "Send mine" : "Send"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setEdited(edited ? null : draft)}
            >
              {edited ? "Undo changes" : "Edit"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              className="ms-auto text-muted-foreground"
              onClick={() => void reply(draftAnswer(draft, null), "dropped")}
            >
              Drop
            </Button>
          </>
        ) : answer === "sent" ? (
          <Done>You said yes</Done>
        ) : (
          <span className="text-muted-foreground text-xs">
            {answer === "dropped" ? "Dropped" : "Answered in the chat"}
          </span>
        )}
      </div>
    </section>
  );
}

/** Marks a machine that is paired while the captain is not there yet. */
const JOINING = "joining:";

/** A machine the captain made for the user. One press adds it, and the captain moves in. */
function MachineCard(props: CardProps & { readonly name: string }) {
  const { threadRef, name } = props;
  const [answer, setAnswer] = useAnswer(props.id);
  const [machine, setMachine] = useState<NewMachine | null | undefined>(undefined);
  const [step, setStep] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const captain = useCardCaptain(threadRef);
  const pair = useAtomCommand(connectPairing, { reportFailure: false, reportDefect: false });
  const { linkMachines } = useCaptainActions();
  const { environmentId } = threadRef;
  useEffect(() => {
    let isGone = false;
    void loadMachine(environmentId, name).then((found) => !isGone && setMachine(found));
    return () => {
      isGone = true;
    };
  }, [environmentId, name]);

  const add = async () => {
    if (!machine || step !== null) return;
    setProblem(null);
    setStep("Connecting…");
    // Read again: the captain may have made a new link since.
    const fresh = (await loadMachine(environmentId, name)) ?? machine;
    const paired = await pair({ pairingUrl: fresh.pairingUrl });
    if (paired._tag === "Failure") {
      const cause = squashAtomCommandFailure(paired);
      setProblem(cause instanceof Error ? cause.message : "Could not reach that machine.");
      return setStep(null);
    }
    const added = EnvironmentId.make(paired.value);
    setStep("Linking your machines…");
    await linkMachines(environmentId, added);
    setStep(null);
    // Kept, because the link works only once and a sign-in may still follow.
    setAnswer(captain ? `${JOINING}${added}` : added);
  };
  const joining = answer?.startsWith(JOINING)
    ? EnvironmentId.make(answer.slice(JOINING.length))
    : null;
  const isDone = answer !== null && joining === null;

  const label = machine?.label ?? name;
  return (
    <Card
      label={`Add ${label}`}
      icon={
        captain ? (
          <PixelAvatar look={captain.look} mood="awake" className="size-10" />
        ) : (
          <CloudIcon aria-hidden className="size-6 shrink-0 text-muted-foreground" />
        )
      }
      title={isDone ? label : `${label} is ready`}
      about={
        machine === null && answer === null
          ? "Its pairing link is gone. Ask for a new one."
          : ([machine?.about, machine?.price].filter(Boolean).join(" · ") ||
            "A machine your captain made")
      }
      isDone={isDone}
      action={
        isDone ? (
          <Done>Added</Done>
        ) : machine && joining === null ? (
          <Button type="button" size="sm" disabled={step !== null} onClick={() => void add()}>
            {step ?? (captain ? "Add and move in" : "Add machine")}
          </Button>
        ) : null
      }
    >
      {problem ? (
        <p role="alert" className="mt-2 text-destructive text-xs">
          {problem}
        </p>
      ) : null}
      {captain && joining ? (
        <MoveIn captain={captain} to={joining} onDone={() => setAnswer(joining)} />
      ) : null}
    </Card>
  );
}

function Learned(props: CardProps & { readonly lesson: string }) {
  const captain = useCardCaptain(props.threadRef);
  const chip = (
    <>
      <BrainIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 text-left" dir="auto">
        <span className="font-medium text-foreground">Learned</span> {props.lesson}
      </span>
    </>
  );
  const className =
    "captain-card-in flex w-fit max-w-full items-start gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-muted-foreground text-xs";
  return captain ? (
    <button
      type="button"
      title={`What ${captain.thread.title} remembers`}
      onClick={() => open({ kind: "memory", captain })}
      className={cn(
        className,
        "cursor-pointer outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {chip}
    </button>
  ) : (
    <div className={className}>{chip}</div>
  );
}
