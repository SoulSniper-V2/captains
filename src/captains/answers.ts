import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

/** What the user did with a card, by the card's id. Kept here, because a message can't change. */
const Answers = Schema.Record(Schema.String, Schema.String);
const NONE: Readonly<Record<string, string>> = {};
const KEPT = 300;

export function useAnswer(id: string) {
  const [answers, setAnswers] = useLocalStorage("t3code:captains:answers:v1", NONE, Answers);
  return [
    answers[id] ?? null,
    (answer: string) =>
      setAnswers((current) =>
        Object.fromEntries([...Object.entries(current), [id, answer]].slice(-KEPT)),
      ),
  ] as const;
}
