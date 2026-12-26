/*
 * The field recipe (input-variants.ts) for a value typed one part at a time,
 * worn by TimeInput and DateInput: the ring stands round the whole value while
 * a teal wash marks the part being typed.
 */
export const segmentInputRecipe = [
  "inline-flex min-h-11 w-fit items-center rounded-sm border-[1.5px] border-line-2 bg-white px-3 text-base text-ink tabular-nums",
  "transition-[border-color,box-shadow] duration-200 ease-[ease]",
  "focus-within:border-teal-ink focus-within:ring-3 focus-within:ring-teal/25",
  "data-disabled:pointer-events-none data-disabled:bg-input/50 data-disabled:opacity-50",
  "data-invalid:border-coral-600 data-invalid:ring-3 data-invalid:ring-coral-100",
];

/** One part. `year` takes four figures; every other part takes two. */
export const inputSegmentRecipe = [
  "rounded-xs bg-transparent whitespace-pre outline-none placeholder:text-muted-ink",
  "not-data-[type=literal]:w-[2.25em] not-data-[type=literal]:py-1 not-data-[type=literal]:text-center data-[type=year]:w-[3.25em]",
  "selection:bg-transparent selection:text-inherit focus:bg-teal/20 data-[type=literal]:text-muted-ink",
];
