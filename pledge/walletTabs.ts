import {
  QueryProposalsRequest,
  QueryProposalsResponse,
} from "cosmjs-types/cosmos/gov/v1/query"
import { registryFor } from "./registry-pin.ts"
import type { Session } from "./publicRegistry.ts"

// The contract can select installed readers, never provide code, destinations or signing rights.
export const tabLabels = {
  "bank.v1": "Bank",
  "gov.v1": "Governance",
  "tla.v1": "TLA",
  "creda.v1": "Creda",
  "xluna.v1": "xLUNA",
}
export type Tab = keyof typeof tabLabels
export const bundledTabs = {
  revision: 1,
  height: "24198861",
  tabs: ["bank.v1", "gov.v1"] as Tab[],
}

export function parseMenu(wallet: unknown, host: Session["host"] = "pledge-2") {
  const registry = registryFor(host)
  const data = wallet as {
    version: number
    revision: number
    chain_id: string
    lane: string
    tabs: { query: Tab; action?: string | null }[]
  }
  const invalid = Error("Unsupported wallet menu.")
  if (
    data?.version !== 1 ||
    data.chain_id !== registry.id ||
    data.lane !== registry.lane ||
    !Number.isSafeInteger(data.revision) ||
    data.revision > 0xffffffff ||
    data.revision < 1 ||
    !Array.isArray(data.tabs) ||
    data.tabs.length < 1 ||
    data.tabs.length > 5
  )
    throw invalid
  const tabs: Tab[] = []
  const actions = new Set<Tab>()
  for (const entry of data.tabs) {
    const q = entry?.query
    if (typeof q !== "string" || !Object.hasOwn(tabLabels, q) || tabs.includes(q))
      throw invalid
    if (
      entry.action != null &&
      !(q === "creda.v1" && entry.action === "withdraw-dao.v1") &&
      !(q === "xluna.v1" && entry.action === "deposit.v1")
    )
      throw invalid
    if (entry.action != null) actions.add(q)
    tabs.push(q)
  }
  return { revision: data.revision, tabs, actions }
}

export function parseTabs(wallet: unknown, host: Session["host"] = "pledge-2") {
  const { revision, tabs } = parseMenu(wallet, host)
  return { revision, tabs }
}

export async function governance(
  session: Pick<Session, "transport">,
  recent = false,
  key: Uint8Array = new Uint8Array(),
) {
  const request = QueryProposalsRequest.encode({
    proposalStatus: recent ? 0 : 2,
    voter: "",
    depositor: "",
    pagination: {
      key,
      limit: 20n,
      offset: 0n,
      countTotal: false,
      reverse: true,
    },
  }).finish()
  const bytes = await session.transport.request(
    "cosmos.gov.v1.Query",
    "Proposals",
    request,
  )
  const { proposals, pagination } = QueryProposalsResponse.decode(bytes)
  if (
    proposals.length > 20 ||
    proposals.some((p) => !p.id || (!recent && p.status !== 2))
  )
    throw Error("Unexpected proposal list.")
  return {
    rows: proposals.map((p) => ({
      id: String(p.id),
      title: p.title.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 180),
      status: p.status,
      end: Number(p.votingEndTime?.seconds ?? 0n) * 1000,
    })),
    next: pagination?.nextKey.length ? pagination.nextKey : undefined,
  }
}
