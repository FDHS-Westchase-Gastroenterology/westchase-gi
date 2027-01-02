import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { locales } from "@/domains/practice/site";
import { sendRequest } from "@/site/components/appointment/send-request";
import { getDictionary } from "@/site/localization/i18n";

const FORM = {
  name: "Maria Delgado",
  phone: "813-555-0142",
  email: "",
  location: "any",
  time: "any",
  message: undefined,
  locale: "en",
  sourcePath: "/en/appointment",
  company: "",
  submission: "fictional-identity",
} as const;

const answers = (answer: () => Response) =>
  mock.method(globalThis, "fetch", async () => Promise.resolve().then(answer));
const refusal = (code: string, status: number, more: object = {}) =>
  answers(() => Response.json({ ok: false, code, ...more }, { status }));

afterEach(() => {
  mock.restoreAll();
});

void describe("what the form makes of an answer", () => {
  void it("says saved only when the server said so", async () => {
    answers(() => Response.json({ ok: true }, { status: 201 }));
    assert.deepEqual(await sendRequest(FORM), { kind: "saved" });
    answers(() => Response.json({ ok: true }, { status: 503 }));
    assert.deepEqual(await sendRequest(FORM), { kind: "unknown" });
  });

  const refusals = [
    ["rate_limited", 429, "throttled"],
    ["unavailable", 503, "failed"],
    ["expired", 409, "expired"],
    ["conflict", 409, "conflict"],
    ["pending", 503, "unknown"],
  ] as const;
  for (const [code, status, kind] of refusals) {
    void it(`reads ${code} as ${kind}`, async () => {
      refusal(code, status);
      assert.deepEqual(await sendRequest(FORM), { kind });
    });
  }

  void it("keeps the fields the server names", async () => {
    const fieldErrors = { phone: "phone_invalid" };
    refusal("validation", 400, { fieldErrors });
    assert.deepEqual(await sendRequest(FORM), { kind: "invalid", fieldErrors });
  });

  void it("never takes silence or an answer it cannot read for a refusal", async () => {
    const unreadable: (() => Response)[] = [
      () => {
        throw new TypeError("fetch failed");
      },
      () => new Response("<html>", { status: 502 }),
      () => new Response("<html>", { status: 503 }),
      () => Response.json({ ok: false, code: "surprise" }, { status: 503 }),
    ];
    for (const answer of unreadable) {
      answers(answer);
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      assert.deepEqual(await sendRequest(FORM), { kind: "unknown" });
    }
  });
});

void describe("the words for it", () => {
  void it("are written out in every language", () => {
    const seen = new Set<string>();
    for (const locale of locales) {
      const { appointment, requestReceipt } = getDictionary(locale);
      const { form } = appointment;
      for (const words of [
        form.unknownHeading,
        form.unknownBody,
        form.expiredHeading,
        form.expiredBody,
        form.conflictHeading,
        form.conflictBody,
        requestReceipt.unknownBody,
      ]) {
        assert.ok(words.trim() !== "" && !seen.has(words), "a translation is missing or copied");
        seen.add(words);
      }
    }
  });
});
