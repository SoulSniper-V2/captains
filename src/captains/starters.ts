import type { CaptainLook } from "./captains.logic";
import { INBOX_SWEEP, MORNING_BRIEF } from "./recipes";
import { DEFAULT_ROUTINE, type RoutineDraft } from "./routines";

/** A captain that is ready to create: the dialog fills these in, and the user can change them. */
export interface Starter {
  readonly label: string;
  readonly name: string;
  readonly role: string;
  readonly look: CaptainLook;
  readonly job: string;
  /** Its job is about one project, so the dialog asks for one. */
  readonly needsProject: boolean;
  /** Apps its job needs, by slug. */
  readonly apps: ReadonlyArray<string>;
  readonly routine: RoutineDraft | null;
}

export const STARTERS: ReadonlyArray<Starter> = [
  {
    label: "Chief of staff",
    name: "chief",
    role: "Runs the other captains",
    look: { name: "compass", color: "indigo" },
    job: "Be my one point of contact for all the other captains. Know what each of them owns and what they are working on. When I ask for something, give it to the captain whose job it is, follow up until it is done, and bring me the result. If no captain owns it, do it yourself or suggest a new captain. Only bring me decisions that need me.",
    needsProject: false,
    apps: [],
    routine: {
      ...DEFAULT_ROUTINE,
      prompt:
        "Morning briefing. Check on every captain. Tell me in a few lines what got done, what is running, and what needs my answer.",
    },
  },
  {
    label: "Inbox",
    name: "inbox",
    role: "Sorts mail, drafts replies",
    look: { name: "mail", color: "amber" },
    job: "Look after my email. Tell me what needs me and what can wait, and draft the replies I owe in my own way of writing. Learn who matters to me and keep that in your notes. Never send, archive or delete anything unless I say so.",
    needsProject: false,
    apps: INBOX_SWEEP.apps,
    routine: INBOX_SWEEP.draft,
  },
  {
    label: "Day planner",
    name: "planner",
    role: "Knows what today looks like",
    look: { name: "coffee", color: "orange" },
    job: "Look after my day. Know what is on my calendar and what came in by email, tell me what matters, and get me ready for meetings: who is in them, what we last wrote about, and what to bring up. Suggest changes to my calendar, but do not make them unless I say so.",
    needsProject: false,
    apps: MORNING_BRIEF.apps,
    routine: MORNING_BRIEF.draft,
  },
  {
    label: "Bug fixer",
    name: "bugs",
    role: "Fixes what breaks",
    look: { name: "bug", color: "red" },
    job: "Own the bugs in this project. When I report one, reproduce it first, then fix it in its own thread with a test that fails without the fix. Keep a list of open bugs in your notes, worst first.",
    needsProject: true,
    apps: [],
    routine: null,
  },
  {
    label: "Reviewer",
    name: "review",
    role: "Reads every PR",
    look: { name: "cat", color: "violet" },
    job: "Review the open pull requests in this project. Look for real bugs, missing tests and risky changes, not style. Tell me which are good to merge and what is wrong with the rest. Do not merge or comment on GitHub unless I ask.",
    needsProject: true,
    apps: [],
    routine: {
      ...DEFAULT_ROUTINE,
      cadence: "minutes",
      everyMinutes: 10,
      watch: { kind: "pulls", value: "" },
      prompt:
        "Look for pull requests that are new or changed since your last run and review them. If there are none, say so in one line.",
    },
  },
  {
    label: "Changelog",
    name: "changelog",
    role: "Writes what changed",
    look: { name: "megaphone", color: "orange" },
    job: "Keep track of what ships in this project and write it up for the people who use it: short, plain, what they can do now that they could not before. Show me drafts. Do not publish anything unless I ask.",
    needsProject: true,
    apps: [],
    routine: {
      ...DEFAULT_ROUTINE,
      cadence: "weekly",
      weekday: 5,
      timeOfDay: "15:00",
      prompt: "Draft this week's changelog from what was merged since the last one.",
    },
  },
];
