import { test } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { bech32 } from "bech32"
import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { MsgDelegate } from "cosmjs-types/cosmos/staking/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import { createAccount, restoreAccount } from "../account.ts"
import { reviewDirect } from "../direct.ts"
import { buildSignDoc, prepare } from "../transaction.ts"

const target = bech32.encode("terra", bech32.toWords(new Uint8Array(20).fill(7)))
const draft = {
  action: "Send",
  target,
  amount: "9007199254740993",
  memo: "hello",
  fee: "28000",
  gas: "300000",
  accountNumber: "0",
  sequence: "18446744073709551615",
}

test("review binds sender, destination, large integers, fee and memo", async () => {
  const account = await createAccount()
  const input = { ...draft }
  const review = prepare(account, input)
  input.amount = "1"
  const raw = TxRaw.decode(Buffer.from(review.sign().tx_bytes, "base64"))
  const body = TxBody.decode(raw.bodyBytes)
  const auth = AuthInfo.decode(raw.authInfoBytes)
  assert.equal(body.memo, "hello")
  assert.equal(body.messages[0].typeUrl, MsgSend.typeUrl)
  assert.deepEqual(MsgSend.decode(body.messages[0].value), {
    fromAddress: account.address,
    toAddress: target,
    amount: [{ denom: "uluna", amount: draft.amount }],
  })
  assert.equal(auth.signerInfos[0].sequence, BigInt(draft.sequence))
  assert.equal(auth.signerInfos[0].modeInfo.single.mode, 1)
  assert.equal(auth.signerInfos[0].publicKey.typeUrl, "/cosmos.crypto.mldsa65.PubKey")
  assert.equal(auth.fee.gasLimit, 300000n)
  assert.deepEqual(auth.fee.amount, [{ denom: "uluna", amount: "28000" }])
  const doc = {
    bodyBytes: raw.bodyBytes,
    authInfoBytes: raw.authInfoBytes,
    chainId: "pledgeway-rehearsal-1",
    accountNumber: 0n,
  }
  const verify = () =>
    ml_dsa65.verify(raw.signatures[0], SignDoc.encode(doc).finish(), account.publicKey)
  assert.ok(verify())
  doc.accountNumber = 1n
  assert.ok(!verify())
  doc.accountNumber = 0n
  doc.bodyBytes[0] ^= 1
  assert.ok(!verify())
  account.lock()
  assert.throws(() => review.sign(), /Unlock/)
})

test("delegation and governance use the correct signer and type", async () => {
  const account = await createAccount()
  function read(draft) {
    const { tx_bytes } = prepare(account, draft).sign()
    return TxBody.decode(TxRaw.decode(Buffer.from(tx_bytes, "base64")).bodyBytes)
      .messages[0]
  }
  const validatorAddress = bech32.encode("terravaloper", bech32.decode(target).words)
  const delegate = read({ ...draft, action: "Delegate", target: validatorAddress })
  assert.equal(delegate.typeUrl, MsgDelegate.typeUrl)
  assert.equal(MsgDelegate.decode(delegate.value).delegatorAddress, account.address)
  assert.equal(MsgDelegate.decode(delegate.value).validatorAddress, validatorAddress)
  const vote = read({ ...draft, action: "Vote", target: "18", vote: "No with veto" })
  assert.equal(vote.typeUrl, MsgVote.typeUrl)
  assert.deepEqual(MsgVote.decode(vote.value), {
    proposalId: 18n,
    voter: account.address,
    option: 4,
    metadata: "",
  })
})

test("invalid transactions cannot be reviewed", async () => {
  const account = await createAccount()
  for (const changes of [
    { action: "Unknown" },
    { amount: "0" },
    { amount: "4.2" },
    { amount: "-1" },
    { amount: "1e9" },
    { amount: (2n ** 256n).toString() },
    { accountNumber: "" },
    { sequence: "18446744073709551616" },
    { fee: "0" },
    { gas: "-1" },
    { target: target.slice(0, -1) },
    { target: bech32.encode("cosmos", bech32.decode(target).words) },
    { action: "Delegate" },
    { memo: "<x>" },
    { memo: "\u202etest" },
    { memo: "é".repeat(129) },
    { action: "Vote", target: "0", vote: "Yes" },
    { action: "Vote", target: "3", vote: "toString" },
  ]) {
    assert.throws(
      () => prepare(account, { ...draft, ...changes }),
      JSON.stringify(changes),
    )
  }
})

test("backup restore requires the password and an intact wallet file", async () => {
  const account = await createAccount()
  const password = randomUUID()
  const file = await account.backup(password)
  account.lock()
  await assert.rejects(account.backup(password))
  await assert.rejects(restoreAccount(file, randomUUID()))
  const damaged = JSON.parse(file)
  damaged.encrypted =
    (damaged.encrypted.startsWith("A") ? "B" : "A") + damaged.encrypted.slice(1)
  await assert.rejects(restoreAccount(JSON.stringify(damaged), password))
  await assert.rejects(restoreAccount("{}", password))
  const restored = await restoreAccount(file, password)
  assert.equal(restored.address, account.address)
  assert.deepEqual(restored.publicKey, account.publicKey)
})

test("direct reviews reproduce the exact submitted sign document for each action", async () => {
  const account = await createAccount()
  for (const input of [
    draft,
    {
      ...draft,
      action: "Delegate",
      target: bech32.encode("terravaloper", bech32.decode(target).words),
    },
    { ...draft, action: "Vote", target: "42", vote: "Abstain" },
  ]) {
    const doc = buildSignDoc(account, input)
    const review = reviewDirect(account, {
      signer: account.address,
      chainId: doc.chainId,
      accountNumber: input.accountNumber,
      bodyBytes: Buffer.from(doc.bodyBytes).toString("base64"),
      authInfoBytes: Buffer.from(doc.authInfoBytes).toString("base64"),
    })
    assert.equal(review.draft.action, input.action)
    assert.equal(review.draft.target, input.target)
    assert.equal(review.draft.fee, input.fee)
    const result = review.approve()
    assert.equal(result.pub_key.type, "cometbft/PubKeyMlDsa65")
    assert.ok(
      ml_dsa65.verify(
        Buffer.from(result.signature, "base64"),
        SignDoc.encode(doc).finish(),
        account.publicKey,
      ),
    )
  }
})
test("direct signer refuses extra transaction data and mismatched requests", async () => {
  const account = await createAccount()
  const doc = buildSignDoc(account, draft)
  const b64 = (bytes) => Buffer.from(bytes).toString("base64")
  const request = {
    signer: account.address,
    chainId: doc.chainId,
    accountNumber: draft.accountNumber,
    bodyBytes: b64(doc.bodyBytes),
    authInfoBytes: b64(doc.authInfoBytes),
  }
  const body = TxBody.decode(doc.bodyBytes)
  const auth = AuthInfo.decode(doc.authInfoBytes)
  const wrongKey = buildSignDoc(await createAccount(), draft)
  for (const change of [
    { signer: target },
    { chainId: "other" },
    { accountNumber: "-1" },
    {
      bodyBytes: b64(
        TxBody.encode({
          ...body,
          messages: body.messages.concat(body.messages),
        }).finish(),
      ),
    },
    { bodyBytes: b64(TxBody.encode({ ...body, timeoutHeight: 100n }).finish()) },
    { bodyBytes: b64(wrongKey.bodyBytes) },
    { authInfoBytes: b64(wrongKey.authInfoBytes) },
    {
      authInfoBytes: b64(
        AuthInfo.encode({ ...auth, fee: { ...auth.fee, granter: target } }).finish(),
      ),
    },
    {
      authInfoBytes: b64(
        AuthInfo.encode({
          ...auth,
          signerInfos: [...auth.signerInfos, ...auth.signerInfos],
        }).finish(),
      ),
    },
    { bodyBytes: b64([...doc.bodyBytes, 0x58, 1]) },
  ])
    assert.throws(() => reviewDirect(account, { ...request, ...change }))
})
