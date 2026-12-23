import { SECTIONS } from "../faq/data";
import { stremboxdLlmsTxt } from "../../lib/llms";

export const dynamic = "force-static";

/** Stremboxd for language models: what it is, what it costs, where to read more. */
export function GET() {
  return new Response(stremboxdLlmsTxt(SECTIONS, false), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
