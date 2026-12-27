"use client";

import { useState, useSyncExternalStore } from "react";
import type { SyntheticEvent } from "react";

import type { Answers, Copy, FieldSpec } from "./fields";
import { problemWith } from "./validation";

type Problems = Readonly<Partial<Record<string, Copy>>>;

function subscribeToNothing() {
  return () => {
    /* Hydration happens once and never changes back. */
  };
}

/** The control a label, an error message and focus all point at. */
export function controlId(fieldId: string): string {
  return `demo-${fieldId}`;
}

/**
 * A simulated form's answers. They live in this component's memory and
 * nowhere else: a reload or `reset` is the end of them.
 */
export function useDemoForm() {
  const [answers, setAnswers] = useState<Answers>({});
  const [problems, setProblems] = useState<Problems>({});
  /* Until React is listening, a submit would be the browser's own and put
     the answers in the address. The buttons wait for this. */
  const ready = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );

  function setAnswer(fieldId: string, answer: string) {
    setAnswers((current) => ({ ...current, [fieldId]: answer }));
    setProblems((current) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => id !== fieldId)),
    );
  }

  function replaceAnswers(next: Answers) {
    setAnswers(next);
    setProblems({});
  }

  /** Marks what is missing among `fields` and moves focus to the first of it. */
  function check(fields: readonly FieldSpec[]): boolean {
    const found = fields.flatMap((field) => {
      const problem = problemWith(field, answers);
      return problem === null ? [] : [[field.id, problem] as const];
    });
    setProblems(Object.fromEntries(found));
    if (found.length === 0) return true;
    document.getElementById(controlId(found[0][0]))?.focus();
    return false;
  }

  /** Answers a form's submit here, in the page: `onValid` runs when nothing is missing. */
  function submitTo(fields: readonly FieldSpec[], onValid: () => void) {
    return (event: SyntheticEvent) => {
      event.preventDefault();
      if (check(fields)) onValid();
    };
  }

  return { answers, problems, ready, setAnswer, replaceAnswers, submitTo };
}

export type DemoForm = ReturnType<typeof useDemoForm>;
