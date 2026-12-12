import { useState } from "react";
import type { VoteEntry } from "./chainTypes";
import { safeText } from "./walletData";
import { formatShare } from "./WalletPages";
import "./wallet-vote-split.css";

// The chart shows the reported basis points, including any small rounding differences.
// Full addresses are available in directory details and the expanded review.
export function voteSlices(entries: readonly VoteEntry[]) {
  let offset = 0;
  return entries.map(({ validator, basisPoints }, index) => {
    const start = offset;
    offset += basisPoints;
    const gap = Math.min(32, basisPoints * 0.16);
    const hue = (188 + index * 360 / entries.length) % 360;
    return {
      validator, basisPoints, name: safeText(validator), percent: formatShare(basisPoints),
      color: `hsl(${hue} 78% 67%)`, length: basisPoints - gap, start: start + gap / 2,
    };
  });
}

export function VoteRing({ slices, highlight, setHighlight, showShare }: {
  slices: ReturnType<typeof voteSlices>;
  highlight: string | null;
  setHighlight: (name: string | null) => void;
  showShare?: boolean;
}) {
  const active = slices.find(slice => slice.validator === highlight);
  return <div className="split-chart" aria-hidden="true" onMouseLeave={() => setHighlight(null)}>
    <svg viewBox="0 0 200 200" fill="none" strokeWidth={18}>
      <circle r="85" cx="100" cy="100" stroke="var(--line)" />
      {slices.map(slice => <circle key={slice.validator} cx="100" cy="100" r="85"
        transform="rotate(-90 100 100)" pathLength={10000}
        stroke={slice.color} strokeDasharray={`${slice.length} 10000`} strokeDashoffset={-slice.start}
        strokeWidth={slice === active ? 23 : 18} opacity={!active || slice === active ? 1 : 0.25}
        onMouseEnter={() => setHighlight(slice.validator)} />)}
    </svg>
    <div className="split-total">
      <strong>{active?.percent ?? slices.length}</strong>
      <span>{active?.name ?? (slices.length === 1 ? "Validator" : "Validators")}</span>
      {!active && showShare && <small>{slices[0].percent} each</small>}
    </div>
  </div>;
}

export function WalletVoteSplit({ entries }: { entries: readonly VoteEntry[] }) {
  const [highlight, setHighlight] = useState<string | null>(null);
  if (!entries.length) return <p>This wallet does not vote.</p>;

  const slices = voteSlices(entries);
  const even = entries.every(entry => entry.basisPoints === entries[0].basisPoints);
  return <div className="vote-split">
    <VoteRing slices={slices} highlight={highlight} setHighlight={setHighlight} showShare={even} />
    <ul aria-label="Vote allocation" className="split-legend" onMouseLeave={() => setHighlight(null)}>
      {slices.map(slice => <li key={slice.validator} className={highlight === slice.validator ? "highlighted" : ""}
        onMouseEnter={() => setHighlight(slice.validator)}>
        <i aria-hidden="true" style={{ background: slice.color }} />
        <span>{slice.name}</span><strong>{slice.percent}</strong>
      </li>)}
    </ul>
  </div>;
}
