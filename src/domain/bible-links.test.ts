import { describe, expect, it } from "vitest";

import { READING_LISTS } from "./lists.js";
import { bibleLinkFor } from "./bible-links.js";

describe("Bible chapter links", () => {
  it("opens every reading list reference at its exact ESV chapter", () => {
    for (const list of READING_LISTS) {
      for (const reference of list.chapters) {
        const link = bibleLinkFor(reference);
        expect(link.href).toBe(`https://www.esv.org/${reference.label.replaceAll(" ", "+")}/`);
      }
    }
  });

  it("supports numbered and multiword books and Psalm", () => {
    expect(bibleLinkFor({ book: "1 Corinthians", chapter: 8 }).href).toBe(
      "https://www.esv.org/1+Corinthians+8/",
    );
    expect(bibleLinkFor({ book: "Song of Solomon", chapter: 8 })).toEqual({
      href: "https://www.esv.org/Song+of+Solomon+8/",
      target: "_blank",
      rel: "noopener noreferrer",
    });
    expect(bibleLinkFor({ book: "Psalm", chapter: 119 }).href).toBe(
      "https://www.esv.org/Psalm+119/",
    );
  });

  it("rejects unknown books and invalid chapters", () => {
    expect(() => bibleLinkFor({ book: "Unknown", chapter: 1 })).toThrow(
      /Unknown Bible book/,
    );
    for (const inheritedKey of ["toString", "constructor", "__proto__"]) {
      expect(() => bibleLinkFor({ book: inheritedKey, chapter: 1 })).toThrow(
        /Unknown Bible book/,
      );
    }
    expect(() => bibleLinkFor({ book: "Matthew", chapter: 0 })).toThrow(
      /Invalid Bible chapter/,
    );
    expect(() => bibleLinkFor({ book: "Matthew", chapter: 1.5 })).toThrow(
      /Invalid Bible chapter/,
    );
  });
});
