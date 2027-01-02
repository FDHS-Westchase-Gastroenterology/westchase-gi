/* Sets of half-open spans of time, `[from, until)`, in epoch milliseconds. Two spans that only
   touch do not overlap, so one visit can start the moment another ends. */

export interface Span {
  readonly from: number;
  readonly until: number;
}

export const overlaps = (a: Span, b: Span) => a.from < b.until && b.from < a.until;

export const holds = (outer: Span, inner: Span) =>
  outer.from <= inner.from && outer.until >= inner.until;

/** The same time as the fewest spans, in order: those that overlap or touch become one. */
export function joined(spans: readonly Span[]): readonly Span[] {
  const result: Span[] = [];
  for (const span of spans.toSorted((a, b) => a.from - b.from)) {
    if (span.until <= span.from) continue;
    const last = result.at(-1);
    if (last === undefined || span.from > last.until) result.push(span);
    else if (span.until > last.until) result[result.length - 1] = { ...last, until: span.until };
  }
  return result;
}

/** What is left of `spans` once `taken` is gone. */
export function without(spans: readonly Span[], taken: readonly Span[]): readonly Span[] {
  const holes = joined(taken);
  return joined(spans).flatMap((span) => {
    const left: Span[] = [];
    let { from } = span;
    for (const hole of holes) {
      if (hole.until <= from) continue;
      if (hole.from >= span.until) break;
      if (hole.from > from) left.push({ from, until: hole.from });
      from = hole.until;
    }
    return from < span.until ? [...left, { from, until: span.until }] : left;
  });
}

/** The time both hold. */
export function shared(a: readonly Span[], b: readonly Span[]): readonly Span[] {
  const others = joined(b);
  return joined(a).flatMap((span) =>
    others
      .filter((other) => overlaps(span, other))
      .map((other) => ({
        from: Math.max(span.from, other.from),
        until: Math.min(span.until, other.until),
      })),
  );
}

export const sameSpans = (a: readonly Span[], b: readonly Span[]) =>
  a.length === b.length &&
  a.every((span, index) => span.from === b[index].from && span.until === b[index].until);
