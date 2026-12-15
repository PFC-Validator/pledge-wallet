import test from "node:test"
import assert from "node:assert/strict"
import {
  destinations,
  targets,
  osmoUsdc,
  mintRecipient,
  recipient,
  terraAssets,
} from "../bridgeNetworks.ts"
import { parseBridge, verifiedMessage } from "../skip.ts"
import { skipRelay, bridgeRead } from "../registry-relay.ts"

const base = destinations.find((d) => d.id === "8453")
const sol = destinations.find((d) => d.id === "solana")
const wallet = "0x" + "17".repeat(20)
test("Network-specific addresses and Solana USDC associated token account", () => {
  assert.equal(
    recipient(base, "0x52908400098527886e0f7030069857d2e4169ee7"),
    "0x52908400098527886E0F7030069857D2E4169EE7",
  )
  for (const a of [
    "0x" + "00".repeat(20),
    "0x52908400098527886e0F7030069857D2E4169EE7",
    "0x1234",
  ])
    assert.throws(() => recipient(base, a))
  assert.throws(() => recipient(sol, wallet))
  assert.throws(() =>
    recipient(destinations[0], "cosmos1qurswpc8qurswpc8qurswpc8qurswpc8nn86qp"),
  )
  assert.equal(
    mintRecipient(sol, "9xQeWvG816bUx9EPfEZHwMkG7FZyeJWPbH1GPvNoex86"),
    "bEw/PmSQOgko9a1Q3dV4JqXgosfSi5HnSRzJrFwm7yc=",
  )
})
test("Terra to Base exact USDC route binds the recipient, relay fee, domain and entry address", () => {
  const coin = "USDC.n",
    denom = terraAssets[coin],
    amount = "100000000",
    output = "99978558",
    source = "phoenix-1"
  const fee = "1442",
    payment = "noble1h7al2ky08phtcuwk9tyljcynr3kj2ac7w5jt5a"
  const relay = {
    fee_amount: fee,
    fee_payment_address: payment,
    expiration: new Date(Date.now() + 900000).toISOString(),
    fee_denom: "uusdc",
    relayer_address: "0x965540fd2232b7798A795BFF93833B2a5fEed2E5",
  }
  const route = {
    source_asset_chain_id: source,
    source_asset_denom: denom,
    dest_asset_chain_id: base.id,
    dest_asset_denom: base.denom,
    amount_in: amount,
    amount_out: output,
    estimated_amount_out: output,
    does_swap: false,
    txs_required: 1,
    estimated_fees: [{ amount: fee }],
    chain_ids: [source, "noble-1", base.id],
    required_chain_addresses: [source, base.id],
    operations: [
      {
        transfer: {
          channel: "channel-253",
          port: "transfer",
          bridge_id: "IBC",
          from_chain_id: source,
          to_chain_id: "noble-1",
          denom_in: denom,
          denom_out: "uusdc",
        },
        tx_index: 0,
        amount_in: amount,
        amount_out: amount,
      },
      {
        cctp_transfer: {
          from_chain_id: "noble-1",
          to_chain_id: base.id,
          burn_token: "uusdc",
          denom_out: base.denom,
          bridge_id: "CCTP",
          smart_relay: true,
          smart_relay_fee_quote: relay,
        },
        tx_index: 0,
        amount_in: amount,
        amount_out: output,
      },
    ],
  }
  const parse = (r) => parseBridge(r, coin, base, BigInt(amount))
  const q = parse(route)
  for (const changes of [
    { txs_required: 2 },
    { warning: {} },
    { source_asset_chain_id: "pledgeway-rehearsal-1" },
    { dest_asset_chain_id: "1" },
    { amount_in: "1" },
    { estimated_fees: [] },
  ])
    assert.throws(() => parse({ ...route, ...changes }))
  const sender = "terra1qurswpc8qurswpc8qurswpc8qurswpc8qurswpc84ha6zp"
  const memo = {
    orbiter: {
      pre_actions: [
        {
          id: "ACTION_FEE",
          attributes: {
            "@type": "/noble.orbiter.controller.action.v2.FeeAttributes",
            fees_info: [{ recipient: payment, amount: { value: fee } }],
          },
        },
      ],
      forwarding: {
        protocol_id: "PROTOCOL_CCTP",
        attributes: {
          "@type": "/noble.orbiter.controller.forwarding.v1.CCTPAttributes",
          destination_domain: 6,
          mint_recipient: "AAAAAAAAAAAAAAAAFxcXFxcXFxcXFxcXFxcXFxcXFxc=",
          destination_caller: "AAAAAAAAAAAAAAAAllVA/SIyt3mKeVv/k4M7Kl/u0uU=",
        },
        passthrough_payload: "",
      },
    },
  }
  const check = (a, extra = {}) =>
    verifiedMessage(q, sender, a, {
      txs: [
        {
          cosmos_tx: {
            chain_id: source,
            signer_address: sender,
            msgs: [
              {
                msg_type_url: "/ibc.applications.transfer.v1.MsgTransfer",
                msg: JSON.stringify({
                  sender,
                  receiver: "noble15xt7kx5mles58vkkfxvf0lq78sw04jajvfgd4d",
                  token: { denom, amount },
                  source_port: "transfer",
                  source_channel: "channel-253",
                  timeout_timestamp: (Date.now() + 600000) * 1e6,
                  memo: JSON.stringify(memo),
                  ...extra,
                }),
              },
            ],
          },
        },
      ],
    })
  assert.deepEqual(JSON.parse(check(wallet).transfer.memo), memo)
  assert.throws(() => check("0x" + "18".repeat(20)))
  assert.throws(() => check(wallet, { receiver: sender }))
  // For ATOM routed via Osmosis the post-swap hook must bind both the
  // Noble transfer and recovery to the source account's 118 key.
  const hub = "cosmoshub-4",
    osm = "osmosis-1"
  const fromHub = targets.cosmoshub.find((d) => d.id === base.id)
  const atom = terraAssets.ATOM
  const hubSender = "cosmos1qurswpc8qurswpc8qurswpc8qurswpc8nn86qp"
  const recovery = "osmo1qurswpc8qurswpc8qurswpc8qurswpc8mg52kn"
  const entry = "osmo10a3k4hvk37cc4hnxctw4p95fhscd2z6h2rmx0aukc6rm8u9qqx9smfsh7u"
  const transfer = route.operations[0]
  const hops = [{ pool: "3505", denom_in: atom, denom_out: osmoUsdc }]
  const forwarded = {
    ...route,
    source_asset_chain_id: hub,
    source_asset_denom: "uatom",
    does_swap: true,
    chain_ids: [hub, osm, "noble-1", base.id],
    required_chain_addresses: [hub, osm, base.id],
    operations: [
      {
        ...transfer,
        transfer: {
          ...transfer.transfer,
          channel: "channel-141",
          from_chain_id: hub,
          to_chain_id: osm,
          denom_in: "uatom",
          denom_out: atom,
        },
      },
      {
        tx_index: 0,
        amount_in: amount,
        amount_out: amount,
        swap: {
          swap_in: {
            swap_venue: { name: "osmosis-poolmanager", chain_id: osm },
            swap_amount_in: amount,
            estimated_amount_out: amount,
            swap_operations: hops,
          },
        },
      },
      {
        ...transfer,
        transfer: {
          ...transfer.transfer,
          channel: "channel-750",
          from_chain_id: osm,
          denom_in: osmoUsdc,
        },
      },
      route.operations[1],
    ],
  }
  const parseForward = () =>
    parseBridge(forwarded, "ATOM", fromHub, BigInt(amount), "cosmoshub")
  const fq = parseForward()
  const stamp = (Date.now() + 600000) * 1e6
  const info = {
    source_channel: "channel-750",
    receiver: "noble15xt7kx5mles58vkkfxvf0lq78sw04jajvfgd4d",
    memo: JSON.stringify(memo),
    recover_address: recovery,
  }
  const hook = {
    wasm: {
      contract: entry,
      msg: {
        swap_and_action: {
          user_swap: {
            swap_exact_asset_in: {
              swap_venue_name: "osmosis-poolmanager",
              operations: hops,
            },
          },
          min_asset: { native: { denom: osmoUsdc, amount: "99500000" } },
          timeout_timestamp: stamp,
          post_swap_action: { ibc_transfer: { ibc_info: info } },
          affiliates: [],
        },
      },
    },
  }
  const checked = (dest = wallet) =>
    verifiedMessage(fq, hubSender, dest, {
      txs: [
        {
          cosmos_tx: {
            chain_id: hub,
            signer_address: hubSender,
            msgs: [
              {
                msg_type_url: "/ibc.applications.transfer.v1.MsgTransfer",
                msg: JSON.stringify({
                  sender: hubSender,
                  receiver: entry,
                  token: { denom: "uatom", amount },
                  source_port: "transfer",
                  source_channel: "channel-141",
                  timeout_timestamp: stamp,
                  memo: JSON.stringify(hook),
                }),
              },
            ],
          },
        },
      ],
    })
  assert.equal(checked().transfer.sourceChannel, "channel-141")
  assert.throws(() => checked("0x" + "18".repeat(20)))
  info.recover_address = entry
  assert.throws(() => checked())
  forwarded.operations[2].transfer.channel = "channel-1"
  assert.throws(parseForward)
  memo.orbiter.forwarding.attributes.destination_domain = 0
  assert.throws(() => check(wallet))
  memo.orbiter.forwarding.attributes.destination_domain = 6
  memo.orbiter.pre_actions[0].attributes.fees_info[0].amount.value = "1443"
  assert.throws(() => check(wallet))
})
test("Skip relay only accepts configured calls and checks source", async () => {
  await assert.rejects(skipRelay("tx/submit", { chain_id: "unknown-1", tx: "AQID" }))
  await assert.rejects(
    skipRelay("fungible/route", { source_asset_chain_id: "pledgeway-rehearsal-1" }),
  )
  await assert.rejects(skipRelay("other", {}))
  await assert.rejects(bridgeRead("osmosis", "/"))
  await assert.rejects(bridgeRead("pledge-2", "/status"))
})
