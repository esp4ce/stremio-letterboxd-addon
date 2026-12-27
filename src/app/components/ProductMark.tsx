import type { ProductId } from "../../lib/sites";

/**
 * Each product's mark: Stremboxd's three dots on a dark tile, Unseen's, the same mark in negative,
 * and Traktboxd's, the three dots on a grey tile set as a tick and joined by a line: a play, seen.
 */
const ROW: Spots = [
  [8, 16],
  [16, 16],
  [24, 16],
];
type Spots = readonly [readonly [number, number], readonly [number, number], readonly [number, number]];
const MARKS: Record<ProductId, { tile: string; dots: readonly [string, string, string]; at?: Spots; line?: { stroke: string; d: string } }> = {
  stremboxd: { tile: "#0a0a0a", dots: ["#ffffff", "#e4e4e7", "#a1a1aa"] },
  unseen: { tile: "#f2f2f4", dots: ["#a1a1aa", "#52525b", "#0a0a0a"] },
  traktboxd: {
    tile: "#3f3f46",
    dots: ["#a1a1aa", "#d4d4d8", "#fafafa"],
    at: [
      [8, 16.5],
      [14, 22.5],
      [24, 10],
    ],
    line: { stroke: "#71717a", d: "M8 16.5 14 22.5 24 10" },
  },
};

/**
 * A product's mark as a square tile, the same in both themes. Unseen's light tile gets a thin ring
 * so it stays visible on the light theme.
 * Same component on Stremboxd, Unseen and Traktboxd, copied, not shared.
 */
export default function ProductMark({ product, size = 40 }: { product: ProductId; size?: number }) {
  const { tile, dots, line, at = ROW } = MARKS[product];
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={`shrink-0 rounded-[25%] ${product === "unseen" ? "ring-1 ring-line-strong" : ""}`}
    >
      <rect width="32" height="32" rx="8" fill={tile} />
      {line && <path d={line.d} fill="none" stroke={line.stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
      {dots.map((fill, index) => (
        <circle key={fill} cx={at[index][0]} cy={at[index][1]} r="3" fill={fill} />
      ))}
    </svg>
  );
}
