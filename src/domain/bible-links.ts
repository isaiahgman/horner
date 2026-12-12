import { READING_LISTS, type ChapterReference } from "./lists.js";

const books = new Set(READING_LISTS.flatMap((list) => list.chapters.map(({ book }) => book)));

export function bibleLinkFor(reference: Pick<ChapterReference, "book" | "chapter">) {
  if (!books.has(reference.book)) {
    throw new RangeError(`Unknown Bible book: ${reference.book}`);
  }
  if (!Number.isSafeInteger(reference.chapter) || reference.chapter < 1) {
    throw new RangeError(`Invalid Bible chapter: ${reference.chapter}`);
  }
  const passage = encodeURIComponent(`${reference.book} ${reference.chapter}`).replaceAll("%20", "+");
  return {
    href: `https://www.esv.org/${passage}/`,
    target: "_blank",
    rel: "noopener noreferrer",
  };
}
