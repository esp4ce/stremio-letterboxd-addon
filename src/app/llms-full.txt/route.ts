import { SECTIONS } from "../faq/data";
import { stremboxdLlmsTxt } from "../../lib/llms";

export const dynamic = "force-static";

/** Stremboxd's whole FAQ as text, for language models. */
export function GET() {
  return new Response(stremboxdLlmsTxt(SECTIONS, true), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
