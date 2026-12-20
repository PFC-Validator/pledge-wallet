import { test } from "node:test"
import assert from "node:assert/strict"
import { bech32 } from "bech32"
import { base64 } from "../account.ts"
import { suggestion, networkFor, rehearsalId } from "../networks.ts"
import { chainAccount } from "../chainAccount.ts"
import { buildSignDoc } from "../transaction.ts"
import { reviewDirect } from "../direct.ts"
import { SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
const currency = { coinDenom: "SAMPLE", coinMinimalDenom: "usample", coinDecimals: 6 }
const info = {
  chainId: "sample-7",
  chainName: "Sample",
  stakeCurrency: currency,
  feeCurrencies: [currency, { ...currency, coinMinimalDenom: "ufee" }],
  bip44: { coinType: 118 },
  bech32Config: { bech32PrefixAccAddr: "sample", bech32PrefixValAddr: "samplevaloper" },
}
test("non-Terra Direct review uses the selected path and exact fee and transfer units", () => {
  const profile = suggestion(info.chainId, info)
  let approved
  const account = {
    address: bech32.encode("cosmos", bech32.toWords(new Uint8Array(20))),
    coinType: 118,
    algo: "secp256k1",
    publicKey: new Uint8Array(33),
    sign(bytes) {
      approved = SignDoc.decode(bytes)
      return new Uint8Array(64)
    },
  }
  const selected = chainAccount(account, profile)
  assert.match(selected.address, /^sample1/)
  assert.equal(chainAccount({ ...account, coinType: 330 }, profile), undefined)
  const draft = {
    action: "Send",
    target: bech32.encode("sample", bech32.toWords(new Uint8Array(20).fill(2))),
    amount: "4",
    fee: "5",
    feeDenom: "ufee",
    gas: "100000",
    sequence: "7",
    memo: "",
    accountNumber: "2",
  }
  const doc = buildSignDoc(selected, draft, profile.id, false, profile)
  const request = {
    chainId: profile.id,
    signer: selected.address,
    bodyBytes: base64(doc.bodyBytes),
    authInfoBytes: base64(doc.authInfoBytes),
    accountNumber: "2",
  }
  const review = reviewDirect(selected, request, profile)
  assert.equal(review.draft.denom, "usample")
  assert.equal(review.draft.feeDenom, "ufee")
  assert.equal(approved, undefined)
  review.approve()
  assert.equal(approved.chainId, profile.id)
  assert.deepEqual(approved.bodyBytes, doc.bodyBytes)
  assert.deepEqual(approved.authInfoBytes, doc.authInfoBytes)
  assert.throws(() => reviewDirect(selected, request))
  assert.throws(() =>
    buildSignDoc(
      selected,
      { ...draft, feeDenom: "unknown" },
      profile.id,
      false,
      profile,
    ),
  )
})
test("chain registration reserves built-ins and refuses unsupported metadata", () => {
  for (const chainId of [rehearsalId, "phoenix-1", "cosmoshub-4", "xion-mainnet-1"])
    assert.throws(() => suggestion(chainId, { ...info, chainId }))
  for (const change of [
    { chainId: "another" },
    { bip44: { coinType: 60 } },
    { features: ["eth-address-gen"] },
    { feeCurrencies: [] },
    { feeCurrencies: [{ ...currency, coinDecimals: 9 }] },
  ])
    assert.throws(() => suggestion(info.chainId, { ...info, ...change }))
  assert.equal(networkFor("phoenix-1").denom, "uluna")
})
