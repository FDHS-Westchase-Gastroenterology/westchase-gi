import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  countWords,
  nameParts,
  requestPrefill,
  SEARCH_MIN,
  standingLine,
  startOffer,
} from "@/portal/parts/finder/finder-model";

const marked = (name: string, query: string) =>
  nameParts(name, query)
    .map(({ text, matched }) => (matched ? `[${text}]` : text))
    .join("");

void describe("Find patient: what a result shows", () => {
  void it("marks the start of each word of the name the query matched", () => {
    assert.equal(marked("Lorraine Lewandowski", "lew"), "Lorraine [Lew]andowski");
    assert.equal(marked("Lorraine Lewandowski", "lor lew"), "[Lor]raine [Lew]andowski");
    assert.equal(marked("Mary-Ann Hollis", "ann"), "Mary-[Ann] Hollis");
  });

  void it("matches without accents, case or apostrophes, and keeps the name as written", () => {
    assert.equal(marked("José Hernández", "hernan"), "José [Hernán]dez");
    assert.equal(marked("Siobhan O’Neill", "oneill"), "Siobhan [O’Neill]");
    assert.equal(marked("Siobhan O'Neill", "O'NE"), "Siobhan [O'Ne]ill");
  });

  void it("marks nothing for a phone number, or for a query that is not in the name", () => {
    assert.equal(marked("Lorraine Lewandowski", "(407) 555-0155"), "Lorraine Lewandowski");
    assert.equal(marked("Lorraine Lewandowski", "zz"), "Lorraine Lewandowski");
  });

  void it("says where somebody with no visit stands", () => {
    assert.deepEqual(standingLine({ kind: "none", lastVisitAt: null }), {
      text: "No visits yet",
      tone: "quiet",
    });
  });

  void it("counts in words", () => {
    assert.equal(countWords(1), "1 patient");
    assert.equal(countWords(3), "3 patients");
  });
});

void describe("Find patient: a query that finds nobody starts a request", () => {
  void it("offers the name as the request will spell it", () => {
    assert.deepEqual(startOffer("  mary ann hollis "), {
      lead: "No patient matches “mary ann hollis”",
      action: "Start a request for Mary Ann Hollis",
    });
    assert.deepEqual(requestPrefill("  mary ann hollis "), { name: "Mary Ann Hollis" });
  });

  void it("offers a typed number as the phone, not the name", () => {
    assert.equal(startOffer("813 555 0142").action, "Start a request with this number");
    assert.deepEqual(requestPrefill("813 555 0142"), { phone: "813 555 0142" });
  });

  void it("opens an empty form for an empty query", () => {
    assert.deepEqual(requestPrefill("   "), {});
  });

  void it("waits for two characters", () => {
    assert.equal(SEARCH_MIN, 2);
  });
});
