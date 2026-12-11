import { bech32 } from "bech32"

export function addressFromBytes(bytes: Uint8Array, prefix = "terra") {
  return bech32.encode(prefix, bech32.toWords(bytes))
}
