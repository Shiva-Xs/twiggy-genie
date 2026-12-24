import type { VegType } from "../shared/types.ts";

const LABELS: Record<VegType, string> = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

/** The mark printed on every packet and menu in India: a green dot for veg, a brown triangle for non-veg. */
export function VegMark({ type }: { type: VegType }) {
  return (
    <svg className={`mark mark-${type}`} viewBox="0 0 16 16" role="img" aria-label={LABELS[type]}>
      <rect x="1" y="1" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {type === "nonveg" ? <path d="M8 4.2 12 11.5H4Z" fill="currentColor" /> : <circle cx="8" cy="8" r="3.6" fill="currentColor" />}
    </svg>
  );
}
