import { DEFAULT_ROUTINE, type RoutineDraft } from "./routines";

/** A routine that is ready to add. */
export interface Recipe {
  readonly label: string;
  /** Apps it needs, by slug. The form offers to connect the ones that are missing. */
  readonly apps: ReadonlyArray<string>;
  /** Looks at the captain's repository. */
  readonly needsRepo: boolean;
  readonly draft: RoutineDraft;
}

const recipe = (
  label: string,
  draft: Partial<RoutineDraft> & { readonly prompt: string },
  extra: Partial<Pick<Recipe, "apps" | "needsRepo">> = {},
): Recipe => ({
  label,
  apps: [],
  needsRepo: false,
  ...extra,
  draft: { ...DEFAULT_ROUTINE, ...draft },
});

export const MORNING_BRIEF = recipe(
  "Morning brief",
  {
    timeOfDay: "08:00",
    prompt:
      "Morning brief. Read today's calendar and the email that came in since yesterday. In a few lines: what is on today, what needs a reply from me, and what can wait. Draft the replies. Do not send anything.",
  },
  { apps: ["gmail", "googlecalendar"] },
);

export const INBOX_SWEEP = recipe(
  "Inbox sweep",
  {
    cadence: "hourly",
    everyHours: 3,
    prompt:
      "Look at the email that came in since your last run. Draft a reply where I owe one and tell me which ones. Skip newsletters and receipts. Do not send, archive or delete anything.",
  },
  { apps: ["gmail"] },
);

export const RECIPES: ReadonlyArray<Recipe> = [
  MORNING_BRIEF,
  INBOX_SWEEP,
  recipe(
    "Meeting prep",
    {
      timeOfDay: "08:30",
      prompt:
        "For each meeting today with someone else in it: who they are, what we last wrote about, and one thing to bring up. If there are no meetings, say so in one line.",
    },
    { apps: ["googlecalendar", "gmail"] },
  ),
  recipe(
    "New pull requests",
    {
      cadence: "minutes",
      everyMinutes: 10,
      watch: { kind: "pulls", value: "" },
      prompt:
        "A pull request in this project is new or has new commits. Review what changed since you last looked. Look for real bugs and missing tests, not style. Tell me what you found. Do not merge or comment on GitHub.",
    },
    { needsRepo: true },
  ),
  recipe(
    "Broken builds",
    {
      cadence: "minutes",
      everyMinutes: 10,
      watch: { kind: "checks", value: "" },
      prompt:
        "A GitHub Actions run in this project failed. Find out why. If the code is wrong, start a thread that fixes it on a branch and tell me. If it only needs another try, say so in one line.",
    },
    { needsRepo: true },
  ),
  recipe("Watch a page", {
    cadence: "hourly",
    everyHours: 1,
    watch: { kind: "page", value: "" },
    prompt:
      "The page you watch changed. Read it, compare it with what your notes say about it, and tell me what is different. Then update your notes.",
  }),
  recipe("End of day", {
    timeOfDay: "17:30",
    prompt:
      "End of day. In a few lines: what got done today, what is still running, and what I should start with tomorrow.",
  }),
];

/** The routine for a machine. One that can't check for news gets fewer runs instead. */
export const recipeDraft = (
  { draft }: { readonly draft: RoutineDraft },
  canWatch: boolean,
): RoutineDraft =>
  canWatch || draft.watch === null
    ? draft
    : { ...draft, watch: null, ...(draft.cadence === "minutes" ? { cadence: "hourly" } : {}) };
