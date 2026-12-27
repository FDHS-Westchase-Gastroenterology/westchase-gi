// Where the online-form links lead in each mode. A wrong answer here would
// Send a patient to a simulated form or to someone else's site.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  effectiveExternalFormsMode,
  resolveAppointmentFormLink,
  resolveHealowBookingUrl,
  resolveNewPatientPacketLinks,
} from "@/domains/practice/external-forms";
import { locales, site } from "@/domains/practice/site";
import type { ExternalFormsConfig } from "@/domains/practice/site";

const NONE = { en: null, es: null } as const;
const EN_URL = "https://hushforms.com/fictional-request-en";
const ES_URL = "https://hushforms.com/fictional-request-es";

function config(overrides: Partial<ExternalFormsConfig>): ExternalFormsConfig {
  return {
    mode: "live",
    appointmentRequest: NONE,
    newPatientPacket: NONE,
    healowOpenAccessUrl: null,
    ...overrides,
  };
}

void describe("external forms", () => {
  void it("turns the simulated forms off on Production and nowhere else", () => {
    const preview = config({ mode: "preview-poc" });
    assert.equal(effectiveExternalFormsMode(preview, "production"), "disabled");
    for (const environment of [undefined, "development", "preview"]) {
      assert.equal(effectiveExternalFormsMode(preview, environment), "preview-poc");
    }
    for (const mode of ["live", "disabled"] as const) {
      for (const environment of [undefined, "preview", "production"]) {
        assert.equal(effectiveExternalFormsMode(config({ mode }), environment), mode);
      }
    }
  });

  void it("links to the simulated forms and says when the language is a fallback", () => {
    const preview = config({ mode: "preview-poc" });
    for (const locale of locales) {
      const formLocale = locale === "es" ? "es" : "en";
      const isFallbackLanguage = locale !== "en" && locale !== "es";
      const shared = { formLocale, isFallbackLanguage, isPreviewPoc: true, isExternal: false };
      assert.deepEqual(resolveAppointmentFormLink(locale, preview, undefined), {
        href: `/preview/forms/appointment-request/${formLocale}`,
        ...shared,
      });
      const packets = resolveNewPatientPacketLinks(locale, preview, "preview");
      assert.equal(packets.en?.href, "/preview/forms/new-patient/en");
      assert.equal(packets.es?.href, "/preview/forms/new-patient/es");
      assert.deepEqual(packets.preferredForNav, {
        href: `/preview/forms/new-patient/${formLocale}`,
        ...shared,
      });
    }
  });

  void it("offers no form at all when disabled, in any language", () => {
    const urls = { en: EN_URL, es: ES_URL };
    const off = config({ mode: "disabled", appointmentRequest: urls, newPatientPacket: urls });
    const cases = [
      [off, undefined],
      [config({ mode: "preview-poc" }), "production"],
    ] as const;
    for (const [forms, environment] of cases) {
      for (const locale of locales) {
        assert.equal(resolveAppointmentFormLink(locale, forms, environment), null);
        assert.deepEqual(resolveNewPatientPacketLinks(locale, forms, environment), {
          en: null,
          es: null,
          preferredForNav: null,
        });
      }
    }
  });

  void it("accepts only https Hushforms addresses in live mode", () => {
    const refused = [
      "http://hushforms.com/fictional",
      "javascript:alert(1)",
      "https://example.com/hushforms.com",
      "https://hushforms.com.example.com/fictional",
      "https://nothushforms.com/fictional",
      "not a url",
      "",
    ];
    for (const en of refused) {
      const forms = config({ appointmentRequest: { en, es: null } });
      assert.equal(resolveAppointmentFormLink("en", forms, "production"), null, en);
    }
    const forms = config({ appointmentRequest: { en: EN_URL, es: null } });
    assert.deepEqual(resolveAppointmentFormLink("en", forms, "production"), {
      href: EN_URL,
      formLocale: "en",
      isFallbackLanguage: false,
      isPreviewPoc: false,
      isExternal: true,
    });
  });

  void it("turns each live form and language on by itself", () => {
    const spanishOnly = config({ appointmentRequest: { en: null, es: ES_URL } });
    assert.equal(resolveAppointmentFormLink("es", spanishOnly, "production")?.href, ES_URL);
    for (const locale of ["en", "vi", "ko", "ar"] as const) {
      const link = resolveAppointmentFormLink(locale, spanishOnly, "production");
      assert.equal(link?.href, ES_URL);
      assert.equal(link.isFallbackLanguage, true, locale);
    }
    assert.equal(resolveNewPatientPacketLinks("es", spanishOnly, "production").es, null);

    const englishPacket = config({ newPatientPacket: { en: EN_URL, es: null } });
    const packets = resolveNewPatientPacketLinks("es", englishPacket, "production");
    assert.equal(packets.es, null);
    assert.equal(packets.preferredForNav?.href, EN_URL);
    assert.equal(packets.preferredForNav.isFallbackLanguage, true);
    assert.equal(resolveAppointmentFormLink("en", englishPacket, "production"), null);
  });

  void it("offers a healow booking page only over https", () => {
    const booking = (healowOpenAccessUrl: string | null) =>
      resolveHealowBookingUrl(config({ healowOpenAccessUrl }));
    assert.equal(booking("https://healow.com/fictional"), "https://healow.com/fictional");
    for (const url of [null, "", "http://healow.com/fictional", "javascript:alert(1)"]) {
      assert.equal(booking(url), null);
    }
  });

  void it("ships with no live address until the clinic verifies one", () => {
    if (site.externalForms.mode === "live") return;
    const { appointmentRequest, newPatientPacket } = site.externalForms;
    assert.deepEqual([appointmentRequest, newPatientPacket], [NONE, NONE]);
  });
});
