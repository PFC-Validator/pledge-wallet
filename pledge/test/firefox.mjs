import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx"
import { PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys"
import { AuthInfo, TxBody, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { secp256k1 } from "@noble/curves/secp256k1.js"
import { createServer } from "node:https"
import { spawn, execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { resolve, join } from "node:path"
import { once } from "node:events"
import { setTimeout as sleep } from "node:timers/promises"
import assert from "node:assert/strict"

// WebDriver BiDi installs the release build into a fresh profile. The self-signed
// HTTPS fixture stays on loopback. A public registry read is opt-in.
const profile = await mkdtemp(join(tmpdir(), "pledge-firefox-"))
await writeFile(
  join(profile, "user.js"),
  'user_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("browser.startup.homepage_override.mstone","ignore");\nuser_pref("browser.aboutwelcome.enabled", false);\n',
)
const key = join(profile, "key.pem"),
  cert = join(profile, "cert.pem")
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=127.0.0.1",
    "-keyout",
    key,
    "-out",
    cert,
  ],
  { stdio: "ignore" },
)
const server = createServer(
  { key: await readFile(key), cert: await readFile(cert) },
  (_, res) => {
    res.writeHead(200, { "Content-Type": "text/html" })
    res.end("<!doctype html><title>Local test dApp</title>")
  },
)
server.listen(0, "127.0.0.1")
await once(server, "listening")
const app = spawn(
  process.env.FIREFOX_BIN || "firefox",
  ["-headless", "-no-remote", "-profile", profile, "--remote-debugging-port", "0"],
  { stdio: ["ignore", "pipe", "pipe"] },
)
let ws
const deadline = AbortSignal.timeout(
  process.env.PLEDGE_TEST_RPC === "1" ? 180000 : 45000,
)
try {
  const url = await new Promise((ok, fail) => {
    const read = (buf) => {
      const match = buf.toString().match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/)
      if (match) ok(match[1])
    }
    app.stderr.on("data", read)
    app.stdout.on("data", read)
    app.once("error", fail)
    app.once("exit", (code, signal) =>
      fail(Error("Firefox exited " + code + " " + signal)),
    )
    deadline.onabort = () => fail(Error("Firefox startup timed out"))
  })
  ws = new WebSocket(url + "/session")
  await once(ws, "open", { signal: deadline })
  let seq = 0
  const pending = new Map()
  ws.onmessage = (e) => {
    const { id, result, error, message } = JSON.parse(e.data)
    const handler = pending.get(id)
    if (!handler) return
    pending.delete(id)
    if (error) handler.reject(Error(message))
    else handler.resolve(result)
  }
  deadline.onabort = () => {
    for (const h of pending.values()) h.reject(Error("Firefox timeout"))
  }
  function send(method, params = {}) {
    deadline.throwIfAborted()
    return new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  const session = await send("session.new", {
    capabilities: { alwaysMatch: { acceptInsecureCerts: true } },
  })
  console.log("Firefox", session.capabilities.browserVersion)
  const path = resolve(process.argv[2] || "dist/firefox")
  const installed = await send("webExtension.install", {
    extensionData: { type: "path", path },
  })
  console.log(installed)
  const contexts = async () =>
    (await send("browsingContext.getTree", { maxDepth: 0 })).contexts
  const read = async (context, expression) => {
    const r = await send("script.evaluate", {
      expression,
      target: { context },
      awaitPromise: true,
    })
    if (r.type !== "success") throw Error(r.exceptionDetails.text)
    return r.result.value
  }
  assert.equal(installed.extension, "wallet@pledge.pfc.zone")
  const wait = async (fn, description, attempts = 100) => {
    for (let i = 0; i < attempts; i++) {
      const result = await fn()
      if (result) return result
      await sleep(100)
    }
    throw Error("Timed out waiting for " + description)
  }
  const wallets = async () =>
    (await contexts()).filter(
      (t) => t.url.startsWith("moz-extension://") && t.url.endsWith("/wallet.html"),
    )
  const wallet = (await wait(async () => (await wallets())[0], "first install")).context
  const ui = (expression) => read(wallet, expression)
  const click = async (name) =>
    wait(
      () =>
        ui(
          `(()=>{const b=[...document.querySelectorAll("button")].find(b=>(b.innerText.trim()===${JSON.stringify(name)}||b.getAttribute("aria-label")===${JSON.stringify(name)})&&!b.disabled && b.getClientRects().length); if(b){b.click();return true}})()`,
        ),
      name,
    )
  await click("Recover from seed phrase")
  const { entropyToMnemonic } = await import("@scure/bip39")
  const { wordlist } = await import("@scure/bip39/wordlists/english.js")
  const words = entropyToMnemonic(new Uint8Array(16), wordlist)
  await ui(
    `(()=>{const el=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(words)});el.dispatchEvent(new Event("input",{bubbles:true}))})()`,
  )
  await click("Find addresses")
  await wait(
    () =>
      ui(
        `(()=>{const el=[...document.querySelectorAll(".candidate")].find(b=>b.textContent.includes("Terra legacy 118"));if(el){el.click();return true}})()`,
      ),
    "test address",
  )
  await wait(() => ui("!!document.querySelector('.wallet .address')"), "account")
  const fillPassword = () =>
    ui(`(()=>{for(const input of document.querySelectorAll("input[type=password]")){
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,window.testPass)
   input.dispatchEvent(new Event("input",{bubbles:true}))
  }return true})()`)
  await ui("window.testPass=crypto.randomUUID();true")
  await fillPassword()
  await click("Encrypt and save")
  await wait(
    () => ui("document.body.innerText.includes('Wallets encrypted and saved')"),
    "encrypted wallet",
  )
  await click("Change wallet password")
  await wait(
    () => ui("!!document.querySelector('input[name=current]')"),
    "current password",
  )
  assert.equal(await ui("!!document.querySelector('.vault select')"), false)
  await ui(`(()=>{
    document.querySelector('input[name=current]').value=window.testPass
    window.testPass=crypto.randomUUID()
    for (const name of ["password","confirm"]) document.querySelector("input[name="+name+"]").value=window.testPass
    window.savedConfirm=window.confirm
    window.confirm=()=>true
  })()`)
  await click("Change wallet password")
  await wait(
    () => ui("document.body.innerText.includes('Wallet password changed')"),
    "password rotation",
  )
  await ui("window.confirm=window.savedConfirm;delete window.savedConfirm")
  await click("Lock wallet")
  await click("Unlock saved wallets")
  await wait(
    () => ui("!!document.querySelector('input[type=password]')"),
    "password field",
  )
  await fillPassword()
  await click("Unlock account")
  await wait(() => ui("!!document.querySelector('.homeTabs')"), "wallet home")
  await ui("delete window.testPass")
  // Keep the public portfolio smoke check independent of live RPC availability.
  await ui(`window.savedSend = browser.runtime.sendMessage;
    browser.runtime.sendMessage = m => m.kind === "portfolio"
      ? Promise.resolve({error:true})
      : window.savedSend.call(browser.runtime,m)`)
  await click("Portfolio")
  await click("Overview")
  await wait(
    () =>
      ui(
        `document.querySelector(".portfolioDashboard")?.shadowRoot?.textContent.includes("Could not read")`,
      ),
    "portfolio error and retry",
  )
  await click("Wallet")
  await ui("browser.runtime.sendMessage=window.savedSend; delete window.savedSend")
  await wait(() => ui("!!document.querySelector('.homeTabs')"), "back from portfolio")
  if (process.env.PLEDGE_TEST_RPC === "1") {
    await wait(
      () => ui("document.querySelector('.homeTabs').innerText.includes('On-chain')"),
      "live tabs",
    )
    await click("Vote")
    await wait(() => ui("!!document.querySelector('.proposalList')"), "governance")
    await click("All proposals")
    await wait(
      () =>
        ui(
          "(()=>{const p=document.querySelector('.proposalRow'); if(p){p.click();return true}})()",
        ),
      "open proposal",
    )
    await wait(() => ui("!!document.querySelector('.tally')"), "proposal tally")
    await click("Governance")
    await click("Bank")
    await click("Manage chains")
    await wait(
      () =>
        ui(
          "(()=>{const c=document.querySelector('.chainRow input');if(c){c.click();return true}})()",
        ),
      "Pledge-2",
    )
    await click("Done")
    await wait(
      () => ui("document.querySelector('.amount strong')?.innerText.endsWith(' LUNA')"),
      "Pledge-2 spendable balance",
    )
    await wait(
      () =>
        ui(
          "document.querySelector('.amount .bankNative')?.textContent.includes('Registry') && !!document.querySelector('.amount .assetLogo')",
        ),
      "Pledge-2 verified registry asset",
    )
    await click("Swap")
    for (const chain of ["Pledge-2", "Terra"]) {
      await click(chain)
      await wait(() => ui("!!document.querySelector('#pay')"), chain + " pools", 600)
      await click("LUNA / USDC.inj")
      await ui(
        `(()=>{const el=document.querySelector('#pay');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${chain === "Terra" ? 2 : 1}');el.dispatchEvent(new Event("input",{bubbles:true}));return true})()`,
      )
      // A live quote can take several RPC round trips and two read retries.
      await wait(
        async () => {
          if (await ui("!!document.querySelector('.swapPanel [role=alert]')"))
            throw Error(chain + " quote failed")
          return ui("!!document.querySelector('.swapTerms')")
        },
        chain + " quote",
        400,
      )
      await wait(
        () =>
          ui("document.querySelector('.swapPanel').innerText.includes('Review swap')"),
        chain + " review available",
      )
    }
    await click("Wallet")
    await click("Bridge via Skip")
    await wait(() => ui("!!document.querySelector('#bridgePay')"), "Terra bridge")
    await ui(
      `(()=>{const el=document.querySelector('#bridgePay'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'100');el.dispatchEvent(new Event("input",{bubbles:true}));return true})()`,
    )
    await click("Get route")
    await wait(
      () => ui("!!document.querySelector('.bridgePanel .swapTerms')"),
      "Skip quote without addresses",
      300,
    )
    await click("Contacts")
    await click("Add contact")
    await click("Back")
    await click("Back")
    await click("Wallet")
    console.log("Skip Go quote and contacts passed")
    console.log(
      "Firefox encrypted save and unlock, contract tabs, tally, balance and live quotes passed",
    )
  }
  console.log("Wallet opened, synthetic test account recovered")
  const { context } = await send("browsingContext.create", { type: "tab" })
  const origin = "https://127.0.0.1:" + server.address().port
  await send("browsingContext.navigate", { context, url: origin, wait: "complete" })
  const site = (expr) => read(context, expr)
  assert.equal(await site("typeof window.keplr?.enable"), "function")
  // Astroport initializes Keplr, suggests the built-in chain, then connects.
  // An open quote form must not silently reject that request.
  await click("Swap")
  await site(
    `window.keplr.defaultOptions={sign:{preferNoSetFee:true,preferNoSetMemo:true}}
    window.onclick=()=>window.keplr.experimentalSuggestChain({chainId:"phoenix-1",bip44:{coinType:330}})
      .then(()=>window.keplr.enable("phoenix-1"))
      .then(()=>window.done="connected",e=>window.done=e.message);true`,
  )
  const gesture = () =>
    send("input.performActions", {
      context,
      actions: [
        {
          id: "mouse",
          type: "pointer",
          actions: [
            { type: "pointerMove", x: 50, y: 50 },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    })
  await gesture()
  await wait(async () => {
    const error = await site("window.done")
    if (error) throw Error(error)
    return ui(`document.body.innerText.includes("${origin}")`)
  }, "connection review")
  await click("Connect")
  assert.equal(await wait(() => site("window.done"), "permission"), "connected")
  assert.match(
    await site('window.keplr.getKey("phoenix-1").then(k=>k.bech32Address)'),
    /^terra1/,
  )
  assert.equal((await wallets()).length, 1)
  await click("Wallet")
  await site(`window.onclick=async()=>{
 const id="phoenix-1",text="Pledge Wallet Firefox test"
 try {
 const {bech32Address:address}=await window.keplr.getKey(id)
 const signature=await window.keplr.signArbitrary(id,address,text)
 window.proof=await window.keplr.verifyArbitrary(id,address,text,signature)
 }catch(e){window.proof=e.message}
 };true`)
  await gesture()
  await wait(
    () =>
      ui(
        "document.querySelector('.message-body bdi')?.textContent.includes('Pledge Wallet Firefox test')",
      ),
    "ADR-36 review",
  )
  await click("Sign message")
  assert.equal(await wait(() => site("window.proof"), "ADR-36 verification"), true)
  console.log("Local ADR-36 signing and verification passed")
  await site(`window.onclick=async()=>{
   const id="phoenix-1"
   try {
     const {bech32Address}=await window.keplr.getKey(id)
     const doc={chain_id:id,account_number:"0",sequence:"0",memo:"",
       fee:{gas:"125000",amount:[{amount:"25000",denom:"uluna"}]},
       msgs:[{type:"sample/MsgBid",value:{offer:"500",bidder:bech32Address}}]}
     const result=await window.keplr.signAmino(id,bech32Address,doc)
     window.custom=result.signature.signature.length===88
   } catch(e){window.custom=e.message}
  };true`)
  await gesture()
  await wait(
    () => ui("!!document.querySelector('.confirm-message input')"),
    "custom signing review",
  )
  assert.ok(
    await ui("document.querySelector('.approval').innerText.includes('sample/MsgBid')"),
  )
  assert.ok(
    await ui("document.querySelector('.message-body').innerText.includes('500')"),
  )
  const blocked =
    "document.querySelector('.approval .decision button:last-child').disabled"
  await sleep(850)
  assert.ok(await ui(blocked))
  const toggle = "document.querySelector('.confirm-message input').click()"
  await ui(toggle)
  await wait(() => ui("!" + blocked), "enable signing after confirmation")
  await ui("window.dispatchEvent(new Event('blur'))")
  await wait(() => ui(blocked), "reset custom confirmation")
  await ui(toggle)
  await click("Approve & sign")
  assert.equal(await wait(() => site("window.custom"), "custom signing"), true)
  console.log("Local custom Amino review, acknowledgment reset and signing passed")
  const sender = await site('window.keplr.getKey("phoenix-1").then(k=>k.bech32Address)')
  const keyBytes = Buffer.from(
    await site(
      'window.keplr.getKey("phoenix-1").then(k=>btoa(String.fromCharCode(...k.pubKey)))',
    ),
    "base64",
  )
  const contract = "terra1heml6j6ewfmjj845vmhm27a4xt9hfgs67uv8qfsjkyza0auelyksmm6cxv"
  const value = MsgExecuteContract.encode({
    sender,
    contract,
    msg: Buffer.from('{"sample":{"offer":"42"}}'),
    funds: [{ amount: "42", denom: "uluna" }],
  }).finish()
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({ messages: [{ typeUrl: MsgExecuteContract.typeUrl, value }] }),
  ).finish()
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          publicKey: {
            typeUrl: PubKey.typeUrl,
            value: PubKey.encode({ key: keyBytes }).finish(),
          },
          modeInfo: { single: { mode: 1 } },
        },
      ],
      fee: { amount: [{ denom: "uluna", amount: "37500" }], gasLimit: 1500000n },
    }),
  ).finish()
  await site(`window.onclick=async()=>{
    try{
      const doc={chainId:"phoenix-1",accountNumber:1n,bodyBytes:Uint8Array.of(${bodyBytes}),authInfoBytes:Uint8Array.of(${authInfoBytes})}
      window.wasm=(await window.keplr.signDirect(doc.chainId,"${sender}",doc)).signature.signature
    }catch(e){window.wasm=e.message}
  };true`)
  await gesture()
  await wait(async () => {
    const error = await site("window.wasm")
    if (error) throw Error(error)
    return ui("!!document.querySelector('.confirm-message input')")
  }, "contract review")
  for (const field of [MsgExecuteContract.typeUrl, contract, "42 uluna", "sample"]) {
    assert.ok(
      await ui(`document.querySelector('.approval').textContent.includes("${field}")`),
    )
  }
  assert.ok(await ui(blocked))
  await ui(toggle)
  await click("Approve & sign")
  const signature = await wait(() => site("window.wasm"), "contract signature")
  const bytes = SignDoc.encode({
    chainId: "phoenix-1",
    accountNumber: 1n,
    bodyBytes,
    authInfoBytes,
  }).finish()
  assert.ok(secp256k1.verify(Buffer.from(signature, "base64"), bytes, keyBytes))
  console.log("Local MsgExecuteContract review and Direct signature passed")
  if (process.env.PLEDGE_TEST_RPC === "1") {
    await click("My tokens")
    await click("Public registry")
    await click("Terra")
    await click("Load listings")
    for (const chain of ["Terra", "Pledge-2"]) {
      if (chain === "Pledge-2") await click(chain)
      await wait(
        () =>
          ui(
            `!!document.querySelector('.verified') && document.querySelector('.registryPanel').innerText.includes('${chain} block ')`,
          ),
        chain + " verified listing",
        300,
      )
      console.log(chain, "verified listing loaded")
    }
    await click("Back")
    await click("Back")
  }
  await click("Lock wallet")
  await wait(
    () => ui("document.body.innerText.includes('Create test account')"),
    "lock",
  )
  console.log(
    "HTTPS provider, site approval, account sharing, popup reuse and lock passed",
  )
} finally {
  server.close()
  ws?.close()
  if (app.pid && app.exitCode === null) {
    const exited = once(app, "exit")
    app.kill()
    await Promise.race([exited, sleep(2500, undefined, { ref: false })])
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL")
  }
  await rm(profile, { recursive: true, force: true })
}
