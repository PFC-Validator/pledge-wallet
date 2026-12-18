import { bech32 } from "bech32"
import { QueryClientImpl as Gov } from "cosmjs-types/cosmos/gov/v1/query"
import { QueryClientImpl as Staking } from "cosmjs-types/cosmos/staking/v1beta1/query"
import type {
  PageRequest,
  PageResponse,
} from "cosmjs-types/cosmos/base/query/v1beta1/pagination"
import { formatAmount } from "./balances.ts"
import { ballotWeights, type Choice, type Proposal } from "./governance.ts"
import { destination } from "./transaction.ts"

const scale = 10n ** 18n
function fraction(value: string) {
  if (!/^(?:0(?:\.\d{1,18})?|1(?:\.0{1,18})?)$/.test(value))
    throw Error("Invalid threshold.")
  const [n, decimal = ""] = value.split(".")
  return BigInt(n + decimal.padEnd(18, "0"))
}

export function estimate(
  tally: NonNullable<Proposal["tally"]>,
  bondedTokens: string,
  rules: { quorum: string; threshold: string; vetoThreshold: string },
) {
  if (!/^[1-9]\d{0,77}$/.test(bondedTokens)) throw Error("Invalid staking pool.")
  const bonded = BigInt(bondedTokens)
  const [yes, no, abstain, veto] = tally.map((r) => r.units)
  const deciding = yes + no + veto
  const cast = deciding + abstain
  if (cast > bonded) throw Error("Inconsistent voting power.")
  const quorum = fraction(rules.quorum)
  const threshold = fraction(rules.threshold)
  const vetoThreshold = fraction(rules.vetoThreshold)
  const label =
    cast * scale < bonded * quorum
      ? "Quorum not met"
      : !deciding
        ? "No deciding votes"
        : veto * scale > cast * vetoThreshold
          ? "Veto threshold exceeded"
          : yes * scale > deciding * threshold
            ? "Passing"
            : "Not passing"
  const percent = (a: bigint, b: bigint) =>
    formatAmount(String((a * 10000n + b / 2n) / b), 2) + "%"
  return {
    label,
    turnout: percent(cast, bonded),
    quorum: formatAmount(String(quorum), 16) + "%",
    support: deciding ? percent(yes, deciding) : "—",
    threshold: formatAmount(String(threshold), 16) + "%",
    veto: formatAmount(String(vetoThreshold), 16) + "%",
  }
}

export async function outcome(p: Proposal) {
  const [{ params, tallyParams }, { pool }] = await Promise.all([
    new Gov(p.session.transport).Params({ paramsType: "tallying" }),
    new Staking(p.session.transport).Pool({}),
  ])
  const rules = params ?? tallyParams
  if (!rules || !pool || !p.tally) throw Error("Missing voting rules.")
  return estimate(p.tally, pool.bondedTokens, {
    ...rules,
    threshold: p.expedited ? (params?.expeditedThreshold ?? "") : rules.threshold,
  })
}

async function pages<T>(
  read: (pagination: PageRequest) => Promise<{ rows: T[]; pagination?: PageResponse }>,
  visit: (row: T) => void,
  limit: number,
) {
  let key: Uint8Array = new Uint8Array()
  for (let i = 0; i < 30; i++) {
    const { rows, pagination } = await read({
      key,
      limit: BigInt(limit),
      offset: 0n,
      countTotal: false,
      reverse: false,
    })
    if (rows.length > limit || (!rows.length && !pagination))
      throw Error("Invalid page.")
    rows.forEach(visit)
    key = pagination?.nextKey ?? new Uint8Array()
    if (!key.length) return
    if (key.length > 1024) break
  }
  throw Error("Incomplete validator results.")
}

type Entry = { name: string; operator: string; weight: string }
export async function validatorVotes(p: Proposal) {
  const staking = new Staking(p.session.transport)
  const gov = new Gov(p.session.transport)
  const validators = new Map<string, Omit<Entry, "weight">>()
  await pages(
    async (pagination) => {
      const { validators: rows, pagination: next } = await staking.Validators({
        status: "BOND_STATUS_BONDED",
        pagination,
      })
      return { rows, pagination: next }
    },
    (v) => {
      const operator = destination(v.operatorAddress, "terravaloper")
      const voter = bech32.encode("terra", bech32.decode(operator).words)
      if (v.status !== 3 || validators.has(voter)) throw Error("Unexpected validator.")
      const name = v.description.moniker
        .replace(/[\p{Cc}\p{Cf}]/gu, " ")
        .trim()
        .slice(0, 70)
      validators.set(voter, { name: name || "Unnamed validator", operator })
    },
    100,
  )
  if (!validators.size) throw Error("Missing validator set.")
  const result = new Map<Choice, Entry[]>()
  const seen = new Set<string>()
  const proposalId = BigInt(p.id)
  await pages(
    async (pagination) => {
      const { votes: rows, pagination: next } = await gov.Votes({
        proposalId,
        pagination,
      })
      return { rows, pagination: next }
    },
    (vote) => {
      if (vote.proposalId !== proposalId || seen.has(vote.voter))
        throw Error("Unexpected vote.")
      seen.add(destination(vote.voter, "terra"))
      const validator = validators.get(vote.voter)
      if (!validator) return
      for (const { choice, weight } of ballotWeights(vote.options)) {
        const list = result.get(choice) ?? []
        list.push({ ...validator, weight })
        result.set(choice, list)
      }
    },
    500,
  )
  if (!seen.size && p.tally?.some((r) => r.units)) throw Error("Missing votes.")
  for (const list of result.values()) list.sort((a, b) => a.name.localeCompare(b.name))
  return result
}
