import { answerText, type FAQSection } from "./faq";
import { OFFERS } from "./offers";
import { REDDIT_URL, REPO_URL, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "./seo";
import { traktboxdUrl, unseenUrl } from "./sites";

/** A price as plain text: the site writes it with non-breaking spaces. */
const plain = (text: string) => text.replaceAll("\u00a0", " ");

/**
 * Stremboxd for language models, in the llms.txt format (llmstxt.org): its name, what it does,
 * what it costs and where to read more. /llms.txt lists the questions the FAQ answers;
 * /llms-full.txt (`full`) answers them all, so a model reads the whole FAQ in one request.
 */
export function stremboxdLlmsTxt(sections: FAQSection[], full: boolean): string {
  const { supporter, founder } = OFFERS;
  const lines = [
    `# ${SITE_NAME}`,
    "",
    `> ${SITE_DESCRIPTION}`,
    "",
    "Stremboxd is an addon for Stremio and Nuvio that brings a Letterboxd account into them: watchlist, diary, friends activity, lists and ratings on posters. It is unofficial and source-available, not affiliated with or endorsed by Letterboxd.",
    "",
    `Free to use. ${plain(`Supporter: ${supporter.price} ${supporter.period}, ${supporter.detail}`)}. ${plain(`Founder: ${founder.price} ${founder.period}`)}. One Supporter plan covers Stremboxd, Unseen and Traktboxd.`,
    "",
    "## Pages",
    "",
    `- [Stremboxd](${SITE_URL}): what it does and the Supporter offer`,
    `- [Install](${SITE_URL}/configure): connect Letterboxd, pick the catalogs and install the addon in Stremio or Nuvio`,
    `- [FAQ](${SITE_URL}/faq): ${sections.map((section) => section.title.toLowerCase()).join(", ")}`,
    ...(full ? [] : [`- [The whole FAQ as text](${SITE_URL}/llms-full.txt): every question with its answer`]),
    "",
    "## Related",
    "",
    `- [Unseen](${unseenUrl("/")}): hide watched movies and series from every catalog of every addon, on Stremio and Nuvio`,
    `- [Traktboxd](${traktboxdUrl("/")}): the films you watch on Trakt, in your Letterboxd diary`,
    `- [Stremboxd on GitHub](${REPO_URL}): source and issues`,
    `- [r/stremboxd](${REDDIT_URL}): news and help`,
    "",
    "## FAQ",
    "",
  ];
  for (const section of sections) {
    lines.push(`### ${section.title}`, "");
    if (full) for (const item of section.items) lines.push(`#### ${item.q}`, "", plain(answerText(item)), "");
    else lines.push(...section.items.map((item) => `- ${item.q}`), "");
  }
  return lines.join("\n");
}
