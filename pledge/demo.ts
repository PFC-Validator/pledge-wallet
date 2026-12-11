import { algorithms, type Algorithm } from "./algorithms.ts"
// This runs on the site. No seed or private key is passed to the dApp.
import { TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx"
import { buildSignDoc, chainId } from "./transaction.ts"

type SiteAccount = { address: string; pubkey: Uint8Array<ArrayBuffer>; algo: Algorithm }
interface Provider {
  enable(id: string): Promise<void>
  disable(id: string): Promise<void>
  getOfflineSignerAuto(id: string): Promise<{
    getAccounts(): Promise<SiteAccount[]>
    signDirect(
      address: string,
      doc: ReturnType<typeof buildSignDoc>,
    ): Promise<{
      signed: ReturnType<typeof buildSignDoc>
      signature: { signature: string }
    }>
  }>
}
const wallet = (window as Window & { pledgeWallet?: Provider }).pledgeWallet
const button = (id: string) => document.getElementById(id) as HTMLButtonElement
const connect = button("connect"),
  disconnect = button("disconnect"),
  sign = button("sign")
const statusLine = document.querySelector("#status")!
const address = document.querySelector("#address")!
const result = document.querySelector("textarea")!
const form = document.querySelector("form")!
let account: SiteAccount | undefined
function update(next?: SiteAccount) {
  account = next
  document.querySelector("#algorithm")!.textContent = next
    ? algorithms[next.algo].label
    : "Direct"
  document.querySelector("#title")!.textContent = next
    ? "Connected account"
    : "Connect an account"
  address.textContent = next?.address ?? "Review the request in the extension window."
  connect.disabled = !!next
  sign.disabled = disconnect.disabled = !next
  output("")
}
function output(value: string) {
  result.value = value
  document.getElementById("output")!.hidden = !value
}
async function request(action: () => Promise<string>) {
  connect.disabled = sign.disabled = true
  output("")
  statusLine.textContent = "Waiting for approval in Pledge Wallet…"
  try {
    statusLine.textContent = await action()
  } catch (error) {
    statusLine.textContent = (error as Error).message
  } finally {
    connect.disabled = !!account
    sign.disabled = !account
  }
}
update()
if (!wallet) {
  statusLine.textContent =
    "Load the Pledge Wallet extension in this browser and refresh this page."
  connect.disabled = true
} else {
  connect.onclick = () =>
    request(async () => {
      await wallet.enable(chainId)
      const signer = await wallet.getOfflineSignerAuto(chainId)
      const [key] = await signer.getAccounts()
      if (!Object.hasOwn(algorithms, key.algo))
        throw Error("Unsupported Pledge account type.")
      update(key)
      return "Connected. Choose a vote to review."
    })
  disconnect.onclick = () =>
    request(async () => {
      await wallet.disable(chainId)
      update()
      return "Disconnected."
    })
  window.addEventListener("pledge_keystorechange", () => {
    update()
    statusLine.textContent = "Wallet changed. Reconnect to continue."
  })
  form.onsubmit = (event) => {
    event.preventDefault()
    void request(async () => {
      const data = new FormData(form)
      if (!account) throw Error("Connect the wallet first.")
      const { address, pubkey } = account
      const doc = buildSignDoc(
        { address, publicKey: pubkey, algo: account.algo },
        {
          action: "Vote",
          target: String(data.get("proposal")),
          vote: String(data.get("vote")),
          amount: "",
          memo: "Pledge Wallet demo",
          fee: "28000",
          gas: "300000",
          accountNumber: String(data.get("accountNumber")),
          sequence: String(data.get("sequence")),
        },
      )
      const signer = await wallet.getOfflineSignerAuto(chainId)
      const { signed, signature } = await signer.signDirect(address, doc)
      const bytes = Uint8Array.from(atob(signature.signature), (c) => c.charCodeAt(0))
      const raw = TxRaw.encode({
        bodyBytes: signed.bodyBytes,
        authInfoBytes: signed.authInfoBytes,
        signatures: [bytes],
      }).finish()
      output(btoa(String.fromCharCode(...raw)))
      return "Signature received. Nothing was broadcast."
    })
  }
}
