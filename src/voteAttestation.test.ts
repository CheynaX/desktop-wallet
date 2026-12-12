import { expect, test } from "vitest";
import { HeartwoodReader } from "./shared/wallet-ops/heartwood";
import { RECORDED, RELAY_BASE, replay, type Call } from "./test/heartwoodReplay";
import { readVotingValidators } from "./validatorReads";
import { refusedVote } from "./voteAttestation";

const roster = [
  { name: "alder", address: RECORDED.validators.validators[0].address },
  { name: "birch", address: RECORDED.validators.validators[1].address },
];
const names = ["alder", "birch"];

test("a named refusal or a selected address picks that validator, even if the directory now looks healthy", () => {
  for (const identity of ["birch", roster[1].address]) {
    expect(refusedVote(identity, names, roster)).toEqual({
      flagged: ["birch"],
      message: "birch has not confirmed it is online (no recent attestation), so the network does not accept votes for it right now. Remove it from your vote or try later.",
    });
  }
  expect(refusedVote(roster[1].address, names, []).message).toContain(roster[1].address);
});

test("a code-only refusal considers only signed entries, never guesses between candidates and ignores untrusted text", () => {
  const missing = [...roster, { name: "cedar", address: "third" }].map(item => ({ ...item, noAttestation: true }));
  expect(refusedVote(undefined, ["birch", "alder"], missing).flagged).toEqual(["birch", "alder"]);
  expect(refusedVote(undefined, ["birch"], roster).flagged).toEqual(["birch"]);
  expect(refusedVote(undefined, names, [roster[0], missing[1], missing[2]]).flagged).toEqual(["birch"]);
  for (const value of [undefined, "cedar", "alder\nanother", "tice1bad", {}]) {
    const result = refusedVote(value, names, roster);
    expect(result.flagged).toEqual([]);
    expect(result.message).toContain("did not identify which one");
  }
});

test("only active seats and entrants need a recent attestation, including after pagination", async () => {
  const row = (name: string, seated: boolean, round?: number) => ({
    name, address: name, status: "active", ranking: { round: 12, seated },
    attestation: round == null ? undefined : { round, software_version: "1.0" },
  });
  const { post, calls } = replay({
    "/validator/list": ({ body }: Call) => body.offset === 0 ? {
      validators: [row("alder", true), row("birch", true, 12), row("cedar", true, 11)], next_offset: 3,
    } : {
      validators: [
        { ...row("elm", false), attestation: null }, row("ash", false, 10), row("fir", true),
        { ...row("oak", true), status: "resigned_temporary" },
      ],
    },
    "/finality/validator": ({ body }: Call) => {
      const { address } = body.validator_identifier as { address: string };
      return { enforced: true, eligible: true, seated: ["alder", "ash"].includes(address),
        pending_change: address === "elm" ? { role: "entering" } : null };
    },
  });
  const reader = new HeartwoodReader({ relay: RELAY_BASE, indexer: null }, post);
  const validators = await readVotingValidators(reader);
  expect(validators.map(item => item.name)).toEqual(["alder", "birch", "cedar", "elm", "ash", "fir"]);
  expect(validators.filter(item => item.noAttestation).map(item => item.name)).toEqual(["alder", "elm", "ash"]);
  expect(calls.filter(call => call.route === "/validator/list")[1].body).toMatchObject({ status: ["active"], offset: 3 });
  expect(calls.filter(call => call.route === "/finality/validator")).toHaveLength(4);
});

test.each([{ enforced: false }, new Error("Unavailable")])("ranking is the fallback when seat data is unavailable", async seat => {
  const { post } = replay({
    "/validator/list": { validators: roster.map((item, index) => ({
      ...item, status: "active", ranking: { round: 12, seated: index === 0 }, attestation: null,
    })) },
    "/finality/validator": seat,
  });
  const validators = await readVotingValidators(new HeartwoodReader({ relay: RELAY_BASE, indexer: null }, post));
  expect(validators.map(item => item.noAttestation)).toEqual([true, false]);
});
