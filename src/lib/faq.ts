import type { ReactNode } from "react";

export interface FAQItem {
  q: string;
  a: ReactNode;
  /**
   * Plain-text answer used for the schema.org FAQPage JSON-LD and the search. Required only when
   * `a` is JSX: a React element cannot be serialised into readable structured data. Items whose
   * `a` is already a string omit it.
   */
  aText?: string;
  /** Set on a question that is linked directly: /faq#<id> opens it. Must differ from every section's slug. */
  id?: string;
}

export interface FAQSection {
  title: string;
  items: FAQItem[];
}

/** The answer as plain text: the written-out text, or the answer itself when it is a string. */
export const answerText = (item: FAQItem) => item.aText ?? (typeof item.a === "string" ? item.a : "");

/** A section's anchor, from its title. */
export const sectionSlug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** What a URL hash points to: a section, or a question in its section. The first section when it matches nothing. */
export function faqAnchor(sections: FAQSection[], hash: string): { section: number; item: number | null } {
  const section = sections.findIndex(({ title }) => sectionSlug(title) === hash);
  if (section >= 0) return { section, item: null };
  for (const [index, { items }] of sections.entries()) {
    const item = items.findIndex(({ id }) => id !== undefined && id === hash);
    if (item >= 0) return { section: index, item };
  }
  return { section: 0, item: null };
}

/** A question as the page lists it: `index` is its place among the questions shown, null when it is not shown. */
export interface FAQEntry {
  item: FAQItem;
  category: string;
  index: number | null;
}

/**
 * Every question of every section, in order: the page serves them all, so a search engine reads
 * the whole FAQ in its HTML. The ones shown are the current section's or, under a search, the
 * matches of every section.
 */
export function faqEntries(sections: FAQSection[], current: number, query: string): FAQEntry[] {
  const q = query.trim().toLowerCase();
  let shown = 0;
  return sections.flatMap((section, sectionIndex) =>
    section.items.map((item) => {
      const visible = q ? `${item.q} ${answerText(item)}`.toLowerCase().includes(q) : sectionIndex === current;
      return { item, category: section.title, index: visible ? shown++ : null };
    }),
  );
}

/** A site's FAQ as schema.org FAQPage structured data, every question of every section. */
export function faqJsonLd(sections: FAQSection[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: sections.flatMap((section) =>
      section.items.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: answerText(item) },
      })),
    ),
  };
}
