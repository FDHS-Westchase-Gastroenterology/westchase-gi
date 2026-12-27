import type { FormLocale } from "@/domains/practice/external-forms";

import { readableAnswer, visibleFields } from "./fields";
import type { Answers, FormSection } from "./fields";

interface AnswerListProps {
  section: FormSection;
  answers: Answers;
  lang: FormLocale;
}

/** A section's questions beside what was answered. Blank ones are left out. */
export function AnswerList({ section, answers, lang }: Readonly<AnswerListProps>) {
  return (
    <dl className="divide-y divide-line text-[0.92rem]">
      {visibleFields(section, answers).map((field) => {
        const answer = readableAnswer(field, answers, lang);
        return answer === "" ? null : (
          <div key={field.id} className="grid gap-x-4 py-2 sm:grid-cols-[2fr_3fr]">
            <dt className="text-muted-ink">{field.label[lang]}</dt>
            <dd className="min-w-0 font-semibold wrap-anywhere text-ink">{answer}</dd>
          </div>
        );
      })}
    </dl>
  );
}
