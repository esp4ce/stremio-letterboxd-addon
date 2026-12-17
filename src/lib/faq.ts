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
}

export interface FAQSection {
  title: string;
  items: FAQItem[];
}

/** The answer as plain text: the written-out text, or the answer itself when it is a string. */
export const answerText = (item: FAQItem) => item.aText ?? (typeof item.a === "string" ? item.a : "");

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
