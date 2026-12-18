import { entropyToMnemonic, validateMnemonic } from "@scure/bip39"
import { wordlist } from "@scure/bip39/wordlists/english.js"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import expected from "./recovery/addresses.json"
import backups from "./recovery/backups-1b1ec8c.json"
import { test } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { bech32 } from "bech32"
import { AuthInfo, SignDoc, TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx"
import { commissionPercent, validatorRows } from "../validatorEdit.ts"
import { MsgDelegate, MsgEditValidator } from "cosmjs-types/cosmos/staking/v1beta1/tx"
import { MsgVote } from "cosmjs-types/cosmos/gov/v1/tx"
import {
  addAccount,
  rootFromPhrase,
  saveCollection,
  restoreCollection,
  lockAll,
  generatePhrase,
  recoverAccounts,
  restoreAccount,
} from "../account.ts"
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

async function createAccount() {
  return (
    await recoverAccounts(generatePhrase(24), 0, "", { algo: "ml_dsa_65", coin: 330 })
  )[0]
}

test("English 12 and 24 word recovery matches Pledge Go addresses for Terra paths and Cosmos Hub", async () => {
  for (const size of [16, 32]) {
    const phrase = entropyToMnemonic(new Uint8Array(size), wordlist)
    const recovered = await recoverAccounts(
      " " + phrase.toUpperCase().split(" ").join("  \n") + " ",
      size === 16 ? 0 : 7,
      size === 16 ? "" : "fixture",
    )
    assert.equal(recovered.length, 5)
    for (const a of recovered) {
      const terra = expected[size + "/" + a.algo + "/" + a.path]
      assert.equal(
        a.address,
        a.hub ? bech32.encode("cosmos", bech32.decode(terra).words) : terra,
      )
      a.lock()
    }
  }
  for (const count of [12, 24]) {
    const phrase = generatePhrase(count)
    assert.equal(phrase.split(" ").length, count)
    assert.ok(validateMnemonic(phrase, wordlist))
  }
})

// Frozen exports from 1b1ec8c using the public inputs in recovery/main.go.
// The pathless v1 file was imported from aa81134 using the 12-word ML-DSA
// 330 child as its standalone key. The Operator group uses the 24-word input.
const fixturePassword = "public-fixture-only"
const terra118 = expected["32/secp256k1/m/44'/118'/0'/0/7"]
const previousAccounts = {
  standalone: {
    address: expected["16/ml_dsa_65/m/44'/330'/0'/0/0"],
    algo: "ml_dsa_65",
    path: undefined,
    hub: false,
  },
  terra: {
    address: terra118,
    algo: "secp256k1",
    path: "m/44'/118'/0'/0/7",
    hub: false,
  },
  hub: {
    address: bech32.encode("cosmos", bech32.decode(terra118).words),
    algo: "secp256k1",
    path: "m/44'/118'/0'/0/7",
    hub: true,
  },
  ml: {
    address: expected["32/ml_dsa_65/m/44'/330'/0'/0/7"],
    algo: "ml_dsa_65",
    path: "m/44'/330'/0'/0/7",
    hub: false,
  },
}

function accountDetails({ address, algo, path, hub }) {
  return { address, algo, path, hub }
}

for (const [name, details] of Object.entries(previousAccounts)) {
  const file = backups[name]
  test("upgrade and re-export " + file.format, async () => {
    const book = await restoreCollection(JSON.stringify(file), fixturePassword)
    assert.equal(book.groups.length, 1)
    assert.equal(book.groups[0].root, undefined)
    assert.deepEqual(book.groups[0].accounts.map(accountDetails), [details])
    assert.equal(book.active, book.groups[0].accounts[0])
    const password = randomUUID()
    const saved = await book.active.backup(password)
    lockAll(book)
    const reopened = await restoreAccount(saved, password)
    assert.deepEqual(accountDetails(reopened), details)
    reopened.lock()
  })
}

test("upgrading a collection preserves the selected Hub account and sibling derivation", async () => {
  function check(book) {
    const { terra, hub, ml, standalone } = previousAccounts
    assert.deepEqual(
      book.groups.map((g) => g.name),
      ["Operator", "Imported"],
    )
    const [operator, imported] = book.groups
    assert.deepEqual(operator.accounts.map(accountDetails), [terra, hub, ml])
    assert.equal(book.active, operator.accounts[1])
    assert.deepEqual(imported.accounts.map(accountDetails), [standalone])
    assert.equal(imported.root, undefined)
    const sibling = operator.root.derive(7, { algo: "secp256k1", coin: 330 })
    assert.equal(sibling.address, expected["32/secp256k1/m/44'/330'/0'/0/7"])
    sibling.lock()
  }
  const book = await restoreCollection(
    JSON.stringify(backups.collection),
    fixturePassword,
  )
  check(book)
  const password = randomUUID()
  const saved = await saveCollection(book, password)
  lockAll(book)
  const reopened = await restoreCollection(saved, password)
  check(reopened)
  lockAll(reopened)
})

test("recovery rejects unsupported lengths, invalid checksums, words, paths and indices", async () => {
  for (const size of [20, 24, 28])
    await assert.rejects(
      recoverAccounts(entropyToMnemonic(new Uint8Array(size), wordlist)),
      /12 or 24/,
    )
  await assert.rejects(recoverAccounts("invalidword ".repeat(24)), /Invalid seed/)
  await assert.rejects(recoverAccounts((wordlist[0] + " ").repeat(12)), /Invalid seed/)
  const phrase = generatePhrase(12)
  for (const index of [-1, 0.5, 1000001])
    await assert.rejects(recoverAccounts(phrase, index), /index/)
  await assert.rejects(
    recoverAccounts(phrase, 0, "", { algo: "secp256k1", coin: 60 }),
    /path/,
  )
})

test("legacy backups preserve type and path, and direct signing uses the SDK key format", async () => {
  const phrase = generatePhrase(12)
  const [account] = await recoverAccounts(phrase, 3, "", {
    algo: "secp256k1",
    coin: 118,
  })
  const password = randomUUID()
  const backup = await account.backup(password)
  assert.ok(!backup.includes(phrase))
  await assert.rejects(
    restoreAccount(backup.replace("secp256k1", "ml_dsa_65"), password),
  )
  await assert.rejects(restoreAccount(backup.replace("118'", "330'"), password))
  const restored = await restoreAccount(backup, password)
  assert.equal(restored.address, account.address)
  assert.equal(restored.path, "m/44'/118'/0'/0/3")
  assert.equal(restored.algo, "secp256k1")
  const doc = buildSignDoc(restored, draft)
  assert.equal(
    AuthInfo.decode(doc.authInfoBytes).signerInfos[0].publicKey.typeUrl,
    "/cosmos.crypto.secp256k1.PubKey",
  )
  const review = reviewDirect(restored, {
    signer: account.address,
    chainId: doc.chainId,
    accountNumber: "0",
    bodyBytes: Buffer.from(doc.bodyBytes).toString("base64"),
    authInfoBytes: Buffer.from(doc.authInfoBytes).toString("base64"),
  })
  const response = review.approve()
  assert.equal(response.pub_key.type, "tendermint/PubKeySecp256k1")
  assert.ok(
    secp256k1.verify(
      Buffer.from(response.signature, "base64"),
      SignDoc.encode(doc).finish(),
      account.publicKey,
    ),
  )
  restored.lock()
  assert.throws(() => review.approve(), /Unlock/)
})

test("Terra direct reviews bind chain, legacy votes and both halves of a validator claim", async () => {
  const [account] = await recoverAccounts(generatePhrase(12), 0, "", {
    algo: "secp256k1",
    coin: 330,
  })
  const claim = {
    ...draft,
    action: "Claim commission and rewards",
    target: bech32.encode("terravaloper", bech32.decode(account.address).words),
  }
  const vote = { ...draft, action: "Vote", target: "17", vote: "Yes" }
  assert.throws(() => buildSignDoc(account, claim, "untrusted"))
  const ml = await createAccount()
  assert.throws(() => buildSignDoc(ml, vote, "phoenix-1"))
  for (const input of [vote, claim]) {
    const doc = buildSignDoc(account, input, "phoenix-1", true)
    const b64 = (bytes) => Buffer.from(bytes).toString("base64")
    const req = {
      chainId: "phoenix-1",
      signer: account.address,
      bodyBytes: b64(doc.bodyBytes),
      authInfoBytes: b64(doc.authInfoBytes),
      accountNumber: "0",
    }
    const body = TxBody.decode(doc.bodyBytes)
    const review = reviewDirect(account, req)
    assert.equal(review.draft.action, input.action)
    assert.equal(review.draft.target, input.target)
    if (input === vote) {
      assert.equal(body.messages[0].typeUrl, "/cosmos.gov.v1beta1.MsgVote")
      assert.equal(review.draft.vote, "Yes")
    } else {
      assert.deepEqual(
        body.messages.map((m) => m.typeUrl),
        [
          "/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission",
          "/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward",
        ],
      )
      const [commission, reward] = body.messages
      for (const messages of [
        [commission],
        [commission, commission],
        [reward, commission],
        [commission, reward, commission],
      ]) {
        assert.throws(() =>
          reviewDirect(account, {
            ...req,
            bodyBytes: b64(TxBody.encode({ ...body, messages }).finish()),
          }),
        )
      }
      assert.throws(() =>
        buildSignDoc(
          account,
          {
            ...input,
            target: bech32.encode("terravaloper", bech32.decode(target).words),
          },
          "phoenix-1",
        ),
      )
    }
    const sig = Buffer.from(review.approve().signature, "base64")
    assert.ok(secp256k1.verify(sig, SignDoc.encode(doc).finish(), account.publicKey))
    assert.ok(
      !secp256k1.verify(
        sig,
        SignDoc.encode({ ...doc, chainId: "pledgeway-rehearsal-1" }).finish(),
        account.publicKey,
      ),
    )
  }
})

test("one seed supports multiple types at the same index and different indexes; repeated imports merge", async () => {
  const words = generatePhrase(24)
  const root = await rootFromPhrase(words, "fixture")
  const ml = { algo: "ml_dsa_65", coin: 330 }
  const legacy = { algo: "secp256k1", coin: 330 }
  let book = addAccount(undefined, root.derive(0, ml), root, "Operator")
  book = addAccount(book, root.derive(0, legacy), root)
  const again = await rootFromPhrase(words, "fixture")
  book = addAccount(book, again.derive(11, legacy), again)
  assert.throws(() => again.derive(0, ml), /Unlock/)
  assert.equal(book.groups.length, 1)
  assert.equal(new Set(book.groups[0].accounts.map((a) => a.address)).size, 3)
  assert.throws(() => addAccount(book, root.derive(11, legacy), root), /already exists/)
  const other = await rootFromPhrase(words, "another passphrase")
  book = addAccount(book, other.derive(0, legacy), other)
  assert.equal(book.groups.length, 2)
  assert.equal(book.groups[0].name, "Operator")
  assert.notEqual(book.active.address, book.groups[0].accounts[1].address)
  const password = randomUUID()
  const single = await book.active.backup(password)
  const file = await saveCollection(book, password)
  for (const text of [password, words, "Operator", book.active.address])
    assert.ok(!file.includes(text))
  lockAll(book)
  for (const group of book.groups) {
    assert.throws(() => group.root.derive(1, ml), /Unlock/)
    for (const account of group.accounts)
      assert.throws(() => account.sign(new Uint8Array(5)), /Unlock/)
  }
  await assert.rejects(saveCollection(book, password))
  await assert.rejects(restoreCollection(file, randomUUID()))
  const envelope = JSON.parse(file)
  assert.equal(envelope.format, "pledge-wallet/collection/v2")
  const wrapped = Buffer.from(envelope.wrapped, "base64")
  assert.equal(wrapped.length, 40)
  wrapped[0] ^= 1
  await assert.rejects(
    restoreCollection(
      JSON.stringify({ ...envelope, wrapped: wrapped.toString("base64") }),
      password,
    ),
  )
  const modified = JSON.parse(file)
  modified.encrypted =
    (modified.encrypted[0] === "a" ? "b" : "a") + modified.encrypted.slice(1)
  await assert.rejects(restoreCollection(JSON.stringify(modified), password))
  const restored = await restoreCollection(file, password)
  assert.equal(restored.active.address, book.active.address)
  assert.equal(restored.groups[0].name, "Operator")
  assert.deepEqual(
    restored.groups.map((g) => g.accounts.map((a) => a.address)),
    book.groups.map((g) => g.accounts.map((a) => a.address)),
  )
  const [expected] = await recoverAccounts(words, 13, "fixture", ml)
  const next = restored.groups[0].root.derive(13, ml)
  assert.equal(next.address, expected.address)
  expected.lock()
  next.lock()
  lockAll(restored)
  const fromFile = await restoreCollection(single, password)
  assert.equal(fromFile.groups[0].root, undefined)
  const repeated = await rootFromPhrase(words, "another passphrase")
  const upgraded = addAccount(fromFile, repeated.derive(0, legacy), repeated)
  assert.equal(upgraded.groups[0].root, repeated)
  assert.equal(upgraded.active.address, fromFile.active.address)
  assert.throws(() => fromFile.active.sign(new Uint8Array(3)), /Unlock/)
  lockAll(upgraded)
})

test("a collection can contain a seed and standalone legacy account files", async () => {
  const password = randomUUID()
  const root = await rootFromPhrase(generatePhrase(12))
  const legacy = await createAccount()
  let book = addAccount(
    undefined,
    root.derive(0, { algo: "secp256k1", coin: 118 }),
    root,
  )
  book = addAccount(book, await restoreAccount(await legacy.backup(password), password))
  const file = await saveCollection(book, password)
  const reopened = await restoreCollection(file, password)
  assert.equal(reopened.groups.length, 2)
  assert.ok(reopened.groups[0].root)
  assert.equal(reopened.groups[1].root, undefined)
  assert.equal(reopened.active.address, legacy.address)
  const bytes = new Uint8Array(4)
  assert.ok(ml_dsa65.verify(reopened.active.sign(bytes), bytes, legacy.publicKey))
  lockAll(reopened)
  lockAll(book)
  legacy.lock()
})

test("Cosmos Hub and legacy Terra share the 118 key and remain distinct in backups", async () => {
  const root = await rootFromPhrase(generatePhrase(12))
  const selection = { algo: "secp256k1", coin: 118, hub: true }
  const hub = root.derive(7, selection)
  const legacy = root.derive(7, { ...selection, hub: false })
  assert.deepEqual(hub.publicKey, legacy.publicKey)
  assert.equal(
    hub.address,
    bech32.encode("cosmos", bech32.decode(legacy.address).words),
  )
  assert.equal(hub.path, "m/44'/118'/0'/0/7")
  assert.throws(() => root.derive(7, { ...selection, coin: 330 }))
  assert.throws(() => root.derive(7, { ...selection, algo: "ml_dsa_65" }))
  assert.throws(() => buildSignDoc(hub, draft), /Terra address/)
  const password = randomUUID()
  const single = await restoreAccount(await hub.backup(password), password)
  assert.equal(single.address, hub.address)
  assert.ok(single.hub)
  const book = addAccount(addAccount(undefined, legacy, root), hub, root)
  const restored = await restoreCollection(
    await saveCollection(book, password),
    password,
  )
  assert.equal(restored.active.address, hub.address)
  assert.deepEqual(
    restored.groups[0].accounts.map((a) => a.hub),
    [false, true],
  )
  lockAll(book)
  lockAll(restored)
  single.lock()
})

test("validator edits distinguish untouched, cleared and literal fields with precise commission", () => {
  for (const [rate, label] of Object.entries({
    "": "Unchanged",
    0: "0%",
    1: "0.0000000000000001%",
    10000000000000000: "1%",
    "123456789012345678": "12.3456789012345678%",
    1000000000000000000: "100%",
  }))
    assert.equal(commissionPercent(rate), label)
  for (const rate of ["1000000000000000001", "-1", "0.01", "1e17", " 0", "00"])
    assert.throws(() => commissionPercent(rate))
  const edit = MsgEditValidator.fromPartial({
    description: {
      moniker: "Unchanged",
      identity: "[do-not-modify]",
      website: "",
      details: "Line 1\nLine 2",
    },
  })
  const rows = Object.fromEntries(validatorRows(edit))
  assert.equal(rows.Moniker, '"Unchanged"')
  assert.equal(rows["Logo identity"], "Unchanged")
  assert.equal(rows.Website, "Clear field")
  assert.equal(rows.About, JSON.stringify(edit.description.details))
})

test("direct validator review checks operator, message, description and fee before signing", async () => {
  const account = await createAccount()
  const validatorAddress = bech32.encode(
    "terravaloper",
    bech32.decode(account.address).words,
  )
  const edit = MsgEditValidator.fromPartial({
    validatorAddress,
    description: { moniker: "Operator", website: "[do-not-modify]" },
    commissionRate: "0",
  })
  const doc = buildSignDoc(account, {
    ...draft,
    action: "Edit validator",
    target: validatorAddress,
    edit,
  })
  const body = TxBody.decode(doc.bodyBytes)
  const msg = body.messages[0]
  const b64 = (bytes) => Buffer.from(bytes).toString("base64")
  const review = (messages, auth = doc.authInfoBytes) =>
    reviewDirect(account, {
      chainId: doc.chainId,
      signer: account.address,
      accountNumber: "0",
      bodyBytes: b64(TxBody.encode({ ...body, messages }).finish()),
      authInfoBytes: b64(auth),
    })
  const checked = review([msg])
  assert.equal(checked.draft.action, "Edit validator")
  assert.equal(checked.draft.target, validatorAddress)
  assert.equal(checked.draft.edit.commissionRate, "0")
  assert.throws(() => {
    checked.draft.edit.description.moniker = "Changed"
  })
  const signature = Buffer.from(checked.approve().signature, "base64")
  assert.ok(ml_dsa65.verify(signature, SignDoc.encode(doc).finish(), account.publicKey))
  for (const changes of [
    { validatorAddress: bech32.encode("terravaloper", bech32.decode(target).words) },
    { commissionRate: "0.05" },
    { minSelfDelegation: "2000000" },
    { description: { ...edit.description, moniker: "\u202eExample" } },
    { description: { ...edit.description, website: "x".repeat(141) } },
  ]) {
    const value = MsgEditValidator.encode({ ...edit, ...changes }).finish()
    assert.throws(() => review([{ ...msg, value }]))
  }
  assert.throws(() => review([msg, msg]))
  assert.throws(() =>
    review([{ ...msg, value: Uint8Array.from([...msg.value, 0x58, 1]) }]),
  )
  const other = review([{ ...msg, typeUrl: "/example.Other" }])
  assert.equal(other.draft.action, "Custom message")
  assert.throws(() => other.approve())
  const auth = AuthInfo.decode(doc.authInfoBytes)
  auth.fee.amount[0].denom = "uatom"
  assert.throws(() => review([msg], AuthInfo.encode(auth).finish()))
  account.lock()
})

import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { denoms } from "../bankAssets.ts"
import { siteSwapMessage, terraEntry } from "../siteSwap.ts"

async function siteFixture() {
  const [account] = await recoverAccounts(generatePhrase(12), 0, "", {
    algo: "secp256k1",
    coin: 330,
  })
  const doc = buildSignDoc(account, { ...draft, feeDenom: "uluna" }, "phoenix-1")
  const b64 = (data) => Buffer.from(data).toString("base64")
  function request(message) {
    const bodyBytes = TxBody.encode(
      TxBody.fromPartial({ messages: [message] }),
    ).finish()
    return {
      signer: account.address,
      chainId: doc.chainId,
      accountNumber: draft.accountNumber,
      authInfoBytes: b64(doc.authInfoBytes),
      bodyBytes: b64(bodyBytes),
    }
  }
  return { account, request, doc }
}
test("custom Direct review signs only the acknowledged, exact message", async () => {
  const { account, request, doc } = await siteFixture()
  const input = request({
    typeUrl: "/chainname.auction.v3.MsgBid",
    value: Uint8Array.of(8, 255, 1),
  })
  const review = reviewDirect(account, input)
  assert.equal(review.draft.custom.data, "CP8B")
  assert.equal(review.draft.custom.type, "/chainname.auction.v3.MsgBid")
  assert.throws(() => review.approve())
  assert.throws(() => review.approve(reviewDirect(account, input).confirmation))
  const signature = review.approve(review.confirmation)
  assert.ok(
    secp256k1.verify(
      Buffer.from(signature.signature, "base64"),
      SignDoc.encode({
        ...doc,
        bodyBytes: Buffer.from(input.bodyBytes, "base64"),
      }).finish(),
      account.publicKey,
    ),
  )
  assert.throws(() => reviewDirect(account, { ...input, accountNumber: "-1" }))
  for (const typeUrl of ["/hidden\u202e", MsgSend.typeUrl, ""])
    assert.throws(() =>
      reviewDirect(account, request({ typeUrl, value: Uint8Array.of(8, 1) })),
    )
})
test("custom Wasm review checks sender, funds and exact JSON", async () => {
  const { account, request } = await siteFixture()
  const review = (change = {}) =>
    reviewDirect(
      account,
      request({
        typeUrl: MsgExecuteContract.typeUrl,
        value: MsgExecuteContract.encode({
          sender: account.address,
          contract: target,
          funds: [{ amount: "8", denom: "uluna" }],
          msg: Buffer.from('{"bid":9007199254740993}'),
          ...change,
        }).finish(),
      }),
    )
  const req = review()
  assert.equal(req.draft.custom.json, '{"bid":9007199254740993}')
  assert.equal(req.draft.custom.funds, "8 uluna")
  assert.equal(req.draft.custom.contract, target)
  assert.throws(() => req.approve())
  assert.throws(() => review({ sender: target }))
  assert.throws(() => review({ funds: [{ amount: "-1", denom: "uluna" }] }))
  assert.throws(() => review({ msg: Buffer.from("omit") }))
})
test("Astroport execution requires verified pools and cannot downgrade changed fields", async () => {
  const { account, request } = await siteFixture()
  const from = denoms.LUNA,
    to = denoms["USDC.inj"]
  const message = siteSwapMessage(account.address, {
    kind: "skip",
    from,
    to,
    hops: [{ pool: terraEntry, denom_in: from, denom_out: to }],
    amount: "1250000",
    minimum: "39801",
    timeout: (Date.now() + 600000) * 1e6,
  })
  const call = MsgExecuteContract.decode(message.value)
  function check(change) {
    const payload = JSON.parse(Buffer.from(call.msg))
    change?.(payload.swap_and_action)
    const msg = Buffer.from(JSON.stringify(payload))
    return reviewDirect(
      account,
      request({
        ...message,
        value: MsgExecuteContract.encode({ ...call, msg }).finish(),
      }),
      undefined,
      "https://app.astroport.fi",
    )
  }
  const r = check()
  assert.equal(r.draft.action, "Astroport swap")
  assert.equal(r.draft.swap.minimum, "39801")
  assert.throws(() => r.approve(), /Unverified/)
  for (const change of [
    (a) => (a.post_swap_action.transfer.to_address = target),
    (a) => a.affiliates.push({ address: target }),
    (a) => (a.min_asset.native.amount = "0"),
    (a) => (a.min_asset.native.denom = from),
    (a) => (a.timeout_timestamp = 1),
    (a) => (a.extra = 1),
  ])
    assert.throws(() => check(change))
})
