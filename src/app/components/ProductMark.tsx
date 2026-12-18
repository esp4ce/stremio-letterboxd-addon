import type { ProductId } from "../../lib/sites";

/** Each product's mark: Stremboxd's three dots on a dark tile, and Unseen's, the same mark in negative. */
const MARKS: Record<ProductId, { tile: string; dots: readonly [string, string, string] }> = {
  stremboxd: { tile: "#0a0a0a", dots: ["#ffffff", "#e4e4e7", "#a1a1aa"] },
  unseen: { tile: "#f2f2f4", dots: ["#a1a1aa", "#52525b", "#0a0a0a"] },
};

/**
 * A product's mark as a square tile, the same in both themes. Unseen's light tile gets a thin ring
 * so it stays visible on the light theme.
 * Same component on Stremboxd and Unseen, copied, not shared.
 */
export default function ProductMark({ product, size = 40 }: { product: ProductId; size?: number }) {
  const { tile, dots } = MARKS[product];
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={`shrink-0 rounded-[25%] ${product === "unseen" ? "ring-1 ring-line-strong" : ""}`}
    >
      <rect width="32" height="32" rx="8" fill={tile} />
      {dots.map((fill, index) => (
        <circle key={fill} cx={8 + index * 8} cy="16" r="3" fill={fill} />
      ))}
    </svg>
  );
}
