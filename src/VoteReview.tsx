import { useId, useState } from "react";
import { ChartPie, ChevronDown, Coins, Globe2, Hash, WalletMinimal } from "lucide-react";
import type { VoteEntry } from "./chainTypes";
import { walletCopy as copy } from "./shared/wallet-ops/copy";
import { nativeTicker } from "./shared/wallet-ops/ticker";
import type { Review } from "./shared/wallet-ops/transferSession";
import { ValidatorBadge } from "./ValidatorBadge";
import { safeText } from "./walletData";
import { formatShare } from "./WalletPages";
import { VoteRing, voteSlices } from "./WalletVoteSplit";
import "./vote-review.css";

export type VoteContext = {
  validators: readonly { name: string; address: string }[];
  replacesVote: boolean;
};

type VoteReviewProps = VoteContext & { review: Extract<Review, { kind: "transaction" }> };

export function VoteReview({ review, validators, replacesVote }: VoteReviewProps) {
  const [expanded, setExpanded] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const listId = useId();
  const { preview, shown } = review;
  // The vote operation has already checked these entries against the selection.
  // Keep the native draft order and exact shares, even when the picker was sorted differently.
  const { entries } = preview.operation as { entries: readonly VoteEntry[] };
  const addresses = new Map(validators.map(({ name, address }) => [name, address]));
  const slices = voteSlices(entries);
  const shares = entries.map(entry => entry.basisPoints);
  const low = Math.min(...shares);
  const high = Math.max(...shares);
  const ticker = nativeTicker(preview);

  return <section className="vote-review" aria-label={copy.reviewLabel}>
    <div className="vote-overview">
      <VoteRing slices={slices} highlight={highlight} setHighlight={setHighlight} />
      <div className="vote-stat">
        <span><ChartPie aria-hidden="true" />Vote split</span>
        <strong>{formatShare(low)}{low !== high && `–${formatShare(high)}`} <small>per validator</small></strong>
        <button className="vote-breakdown-toggle" type="button" aria-expanded={expanded} aria-controls={listId}
          onClick={() => { setExpanded(!expanded); setHighlight(null); }}>
          <span className="vote-stack" aria-hidden="true">
            {slices.slice(0, 5).map(({ validator }) => <ValidatorBadge key={validator} address={addresses.get(validator) ?? validator} />)}
          </span>
          {expanded ? "Hide validators" : `View all ${entries.length} validators`}
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>
      <div className="vote-stat vote-cost">
        <span><Coins aria-hidden="true" />Total cost</span>
        <strong>{shown.total} <small>{ticker}</small></strong>
        <p>{shown.total === shown.fee ? "Network fee only" : `Network fee · ${shown.fee} ${ticker}`}</p>
      </div>
    </div>

    <div id={listId} hidden={!expanded} className="vote-breakdown" role="region" aria-label="Validator shares and addresses"
      tabIndex={0} onMouseLeave={() => setHighlight(null)}>
      {expanded && <ul>{slices.map(slice => {
        const address = addresses.get(slice.validator);
        return <li key={slice.validator} className={highlight === slice.validator ? "highlighted" : ""}
          onMouseEnter={() => setHighlight(slice.validator)}>
          <ValidatorBadge address={address ?? slice.validator} />
          <strong>{slice.name}</strong>
          <code>{address ? safeText(address) : "Address unavailable"}</code>
          <span>{slice.percent}</span>
          <small>{slice.basisPoints} basis points</small>
        </li>;
      })}</ul>}
    </div>

    <dl className="vote-facts">
      <div><dt><WalletMinimal aria-hidden="true" />From</dt><dd><code>{safeText(preview.sender)}</code></dd></div>
      <div><dt><Globe2 aria-hidden="true" />Network</dt><dd>{safeText(preview.network)} · Chain {preview.chainId}</dd></div>
      {preview.memo && <div><dt>Memo</dt><dd>{safeText(preview.memo)}</dd></div>}
      <div><dt><Hash aria-hidden="true" />Transaction ID</dt><dd><code>{preview.id}</code></dd></div>
    </dl>
    <div className="vote-footnote">
      <span>{replacesVote ? "This replaces your current vote." : review.details.title}</span>
      <span>Nonce {preview.nonce}</span>
    </div>
  </section>;
}
