// Generate unsigned first-listing drafts for the on-chain owner. No signer or broadcast.
import { registry, terraRegistry } from "./registry-pin.ts"
import { rpc } from "./registry-rpc.ts"
import { address } from "./portfolio/model.ts"
import { collectionProfile, nftReader, boundedMap } from "./portfolio/nfts.ts"
import { stationCollections } from "./portfolio/stationCollections.ts"

const [network, ...inputs] = process.argv.slice(2)
const chain = [registry, terraRegistry].find((c) => c.home === network)
if (!chain || !inputs.length)
  throw Error(
    "Use terra2 or pledge-2 followed by CW721 contract addresses or --station.",
  )
const ids =
  inputs.length === 1 && inputs[0] === "--station"
    ? stationCollections.map((x) => x.id)
    : inputs.map(address)
if (ids.length > 30 || new Set(ids).size !== ids.length)
  throw Error("Supply up to 30 distinct contracts.")
const signal = AbortSignal.timeout(120000)
const reader = rpc(chain, signal)
const height = String(
  await reader.pin(chain.address, chain.code, chain.checksum, chain.anchor, chain.hash),
)
const smart = async (id, q) => JSON.parse(await reader.smartText(id, q))
const { owner } = await smart(chain.address, { config: {} })
const sender = address(owner)
const { supply, tokens } = nftReader(chain, smart)
const drafts = await boundedMap(ids, signal, async (id) => {
  const subject = { chain_name: network, kind: "collection", id }
  const { state, publisher_revision } = await smart(chain.address, {
    listing_status: { subject, publisher: sender },
  })
  if (
    state.blocked !== false ||
    state.sequence !== 0 ||
    state.decision !== 0 ||
    publisher_revision !== 0
  )
    return { id, skipped: "Registry history exists. Review before editing." }
  const { name } = await smart(id, { contract_info: {} })
  const profile = collectionProfile(id, name)
  const count = await supply(id)
  const page = await tokens(id, "")
  if (page.length > count || (!page.length && count))
    throw Error("Inconsistent CW721 enumeration for " + id)
  const document = Buffer.from(JSON.stringify(profile)).toString("base64")
  return {
    profile,
    count,
    msg: {
      submit_listing: {
        subject,
        expected_revision: publisher_revision,
        expected_decision: state.decision,
        document,
      },
    },
  }
})
console.log(
  JSON.stringify(
    { network, chain_id: chain.id, registry: chain.address, height, sender, drafts },
    null,
    2,
  ),
)
