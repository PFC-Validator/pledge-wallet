// Shared by the page provider and wallet. ADR-36 deliberately leaves chain_id empty.
export const maxMessageBytes = 8192

export function messageDoc(signer: string, data: string) {
  return {
    chain_id: "",
    account_number: "0",
    sequence: "0",
    fee: { gas: "0", amount: [] },
    memo: "",
    msgs: [{ type: "sign/MsgSignData", value: { signer, data } }],
  }
}
