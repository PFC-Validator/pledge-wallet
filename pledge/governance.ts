import { QueryClientImpl as Gov } from "cosmjs-types/cosmos/gov/v1/query"
import { QueryClientImpl as Bank } from "cosmjs-types/cosmos/bank/v1beta1/query"
import type { TallyResult, WeightedVoteOption } from "cosmjs-types/cosmos/gov/v1/gov"
import type { Account } from "./account.ts"
import { QueryClientImpl as Auth } from "cosmjs-types/cosmos/auth/v1beta1/query"
import { terraRegistry } from "./registry-pin.ts"
import { chains, type Chain, openRegistry, type Session } from "./publicRegistry.ts"
import { parseTabs } from "./walletTabs.ts"
import { rpc, MissingVote } from "./registry-rpc.ts"
import { votes } from "./transaction.ts"
import { reviewRemaining } from "./reviewTime.ts"
import { voteTx, submitTx } from "./contractTx.ts"
import { formatAmount } from "./balances.ts"

export const choices = Object.keys(votes) as (keyof typeof votes)[]
export type Choice = keyof typeof votes
export const statuses = [
  "Unknown",
  "Deposit period",
  "Voting",
  "Passed",
  "Rejected",
  "Failed",
]
export const gas = 500000n,
  fee = "12500"
export class VoteError extends Error {}
export function validId(id: string) {
  return /^[1-9]\d{0,19}$/.test(id) && BigInt(id) < 1n << 64n
}
export function tallyRows(tally: TallyResult) {
  const values = [
    tally.yesCount,
    tally.noCount,
    tally.abstainCount,
    tally.noWithVetoCount,
  ].map((n) => {
    if (typeof n !== "string" || !/^(0|[1-9]\d{0,77})$/.test(n))
      throw Error("Invalid tally.")
    return BigInt(n)
  })
  const total = values.reduce((a, b) => a + b, 0n)
  return choices.map((choice, i) => ({
    choice,
    units: values[i],
    power: formatAmount(String(values[i]), 6),
    percent: total ? Number((values[i] * 10000n + total / 2n) / total) / 100 : 0,
  }))
}
export function ballotWeights(options: WeightedVoteOption[]) {
  if (!Array.isArray(options) || !options.length || options.length > 4)
    throw Error("Unexpected vote.")
  const seen = new Set<number>()
  let sum = 0n
  const labels = options.map(({ option, weight }) => {
    const choice = choices.find((key) => votes[key] === option)
    if (
      !choice ||
      seen.has(option) ||
      typeof weight !== "string" ||
      !/^[01](\.\d{1,18})?$/.test(weight)
    )
      throw Error("Invalid vote.")
    seen.add(option)
    const [a, b = ""] = weight.split(".")
    const n = BigInt(a + b.padEnd(18, "0"))
    if (n <= 0n) throw Error("Invalid weight.")
    sum += n
    return { choice, weight: formatAmount(String(n), 16) + "%" }
  })
  if (sum !== 10n ** 18n) throw Error("Incomplete vote.")
  return labels
}
export function ballot(options: WeightedVoteOption[]) {
  return ballotWeights(options)
    .map(({ choice, weight }) =>
      options.length === 1 ? choice : choice + " " + weight,
    )
    .join(" · ")
}

type SearchResult = {
  txs?:
    | {
        height: string
        tx_result: {
          code: number
          events: { type: string; attributes: { key: string; value: string }[] }[]
        }
      }[]
    | null
}
// Comet returns transactions in reverse order. The last matching event in
// the newest successful transaction represents the most recent indexed vote.
export function historicalVote(
  result: SearchResult,
  id: string,
  voter: string,
  height: bigint,
) {
  if (result.txs === null) return
  if (!Array.isArray(result.txs) || result.txs.length > 10)
    throw Error("Missing vote index.")
  for (const tx of result.txs) {
    if (tx.tx_result.code !== 0 || !validId(tx.height) || BigInt(tx.height) > height)
      continue
    for (const event of tx.tx_result.events.slice().reverse()) {
      if (event.type !== "proposal_vote") continue
      const fields = new Map(event.attributes.map((a) => [a.key, a.value]))
      if (fields.get("proposal_id") !== id || fields.get("voter") !== voter) continue
      return ballot(JSON.parse(fields.get("option") ?? "null"))
    }
  }
}
async function currentVote(s: Pick<Session, "transport">, id: string, voter: string) {
  try {
    const { vote } = await new Gov(s.transport).Vote({ proposalId: BigInt(id), voter })
    if (!vote || String(vote.proposalId) !== id || vote.voter !== voter)
      throw Error("Unexpected ballot.")
    return ballot(vote.options)
  } catch (e) {
    if (e instanceof MissingVote && e.voter === voter && e.proposal === id)
      return undefined
    throw e
  }
}
export async function accountVote(p: Proposal, address: string) {
  if (p.status === 2)
    return (await currentVote(p.session, p.id, address)) ?? "No direct vote"
  const reply = await chrome.runtime.sendMessage({
    kind: "vote-history",
    slug: p.chain,
    proposal: p.id,
    voter: address,
  })
  if (!reply?.result) throw Error("Missing history.")
  const label = historicalVote(reply.result, p.id, address, p.session.height)
  return label ? label + " (indexed)" : "No indexed vote found"
}

export async function governanceSession(chain: Chain, signal: AbortSignal) {
  if (chain === "terra2") {
    const client = rpc(terraRegistry, signal, async (path) => {
      signal.throwIfAborted()
      const response = await chrome.runtime.sendMessage({
        kind: "terra-governance",
        path,
      })
      if (!response?.result) throw Error("Terra governance unavailable.")
      return response.result
    })
    const height = await client.head()
    return { height, transport: client.transport, auth: new Auth(client.transport) }
  }
  if (chain !== "pledge-2") throw Error("Unsupported network.")
  const session = await openRegistry(signal)
  if (!parseTabs(session.wallet).tabs.includes("gov.v1"))
    throw Error("Governance unavailable.")
  return session
}
export async function proposal(chain: Chain, id: string, signal: AbortSignal) {
  if (!validId(id)) throw Error("Invalid proposal number.")
  const session = await governanceSession(chain, signal)
  const gov = new Gov(session.transport)
  const { proposal: p } = await gov.Proposal({ proposalId: BigInt(id) })
  if (!p || p.id !== BigInt(id) || !statuses[p.status] || p.status < 1)
    throw Error("Unexpected proposal.")
  const end = p.votingEndTime ? Number(p.votingEndTime.seconds) * 1000 : 0
  if ((p.status === 2 && !end) || end < 0 || end > 8640000000000000)
    throw Error("Invalid deadline.")
  const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim()
  const title = clean(p.title) || "Untitled proposal"
  if (title.length > 1024) throw Error("Oversized title.")
  const tally =
    p.status === 2
      ? (await gov.TallyResult({ proposalId: p.id })).tally
      : p.finalTallyResult
  return {
    chain,
    id,
    session,
    title,
    expedited: p.expedited,
    forum: forumTopic(p.metadata, p.summary),
    summary: clean(p.summary).slice(0, 5000),
    end,
    status: p.status,
    tally: p.status === 1 || !tally ? undefined : tallyRows(tally),
  }
}
export type Proposal = Awaited<ReturnType<typeof proposal>>
// Keep node errors and decoder details out of the review screen.
async function reviewRead<T>(request: Promise<T>, subject: string): Promise<T> {
  try {
    return await request
  } catch {
    throw new VoteError("Could not verify " + subject + ". Refresh to retry.")
  }
}
export async function prepareVote(
  view: Proposal,
  choice: Choice,
  account: Account,
  signal: AbortSignal,
) {
  if (
    (view.chain === "terra2" && account.algo !== "secp256k1") ||
    view.status !== 2 ||
    view.end <= Date.now() ||
    !Object.hasOwn(votes, choice) ||
    account.hub ||
    account.custom ||
    !account.address.startsWith("terra1")
  )
    throw new VoteError("A voting proposal and a compatible account are required.")
  const p = await reviewRead(proposal(view.chain, view.id, signal), "the proposal")
  if (
    p.status !== 2 ||
    p.end !== view.end ||
    p.title !== view.title ||
    p.summary !== view.summary ||
    p.forum !== view.forum ||
    p.expedited !== view.expedited ||
    p.session.height < view.session.height
  )
    throw new VoteError("Proposal changed or voting closed. Refresh the proposal.")
  const address = account.address
  const s = p.session
  const [previous, { info }, { balance }] = await Promise.all([
    reviewRead(currentVote(s, p.id, address), "your current vote"),
    reviewRead(s.auth.AccountInfo({ address }), "your account"),
    reviewRead(
      new Bank(s.transport).SpendableBalanceByDenom({ address, denom: "uluna" }),
      "your spendable LUNA balance",
    ),
  ])
  if (!info || info.address !== address)
    throw new VoteError(
      "Could not confirm this account on " + chains[p.chain].name + ".",
    )
  if (!balance || balance.denom !== "uluna" || !/^\d{1,78}$/.test(balance.amount))
    throw new VoteError(
      "Could not verify your spendable LUNA balance. Refresh to retry.",
    )
  if (BigInt(balance.amount) < BigInt(fee))
    throw new VoteError("You need 0.0125 spendable LUNA for the vote fee.")
  signal.throwIfAborted()
  const deadline = reviewRemaining()
  const remaining = () =>
    signal.aborted ? 0 : Math.min(deadline(), p.end - Date.now())
  if (remaining() <= 0) throw new VoteError("Voting closed.")
  const tx = voteTx(
    account,
    { info, gas, fee, timeoutHeight: s.height + 25n, remaining },
    BigInt(p.id),
    votes[choice],
    p.chain,
  )
  return {
    choice,
    previous,
    remaining,
    timeout: tx.timeoutHeight,
    number: tx.accountNumber,
    sequence: tx.sequence,
    submit() {
      const signed = tx.sign()
      return { hash: signed.hash, confirmation: send(signed) }
    },
  }
  async function send(signed: { hash: string; tx: string }) {
    let confirmed: string | undefined
    const message = await submitTx(
      signed,
      signal,
      async (path, tx) => {
        const response = await chrome.runtime.sendMessage({
          kind: "vote",
          slug: p.chain,
          path,
          tx,
        })
        if (!response?.result) throw Error("Unknown vote result.")
        return response.result
      },
      chains[p.chain].name,
      (height) => {
        confirmed = height
      },
    )
    return { message, confirmed }
  }
}

// Proposal text is untrusted. Only expose direct topic URLs on known forums.
// Never resolve remote metadata, render Markdown, or pass through query strings.
export function forumTopic(metadata: string, summary: string) {
  let field = metadata.trim()
  if (field.startsWith("{")) {
    try {
      const data = JSON.parse(field)
      field = data.forum ?? data.discussion
    } catch {
      field = ""
    }
  }
  const topic =
    /^https:\/\/(?:(?:forum\.phoenix\.money|agora\.terra\.money)\/t\/(?:[\w-]+\/)?\d+(?:\/\d+)?|agora\.terra\.money\/discussion\/[\w-]+)\/?$/i
  const candidates = [field, ...(summary.match(/https:\/\/[^\s<>()\[\]"']+/gi) ?? [])]
  for (const value of candidates) {
    if (typeof value !== "string" || value.length > 512) continue
    const url = value.replace(/[.,!]+$/, "")
    if (topic.test(url)) return new URL(url).href
  }
}

export function countdown(seconds: number) {
  if (seconds <= 0) return "Voting ended"
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return Math.floor(hours / 24) + "d " + (hours % 24) + "h left"
  if (hours) return hours + "h " + (minutes % 60) + "m left"
  return (minutes ? minutes + "m " : "") + (seconds % 60) + "s left"
}
