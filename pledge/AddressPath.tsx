import type { Algorithm, CoinType } from "./algorithms"

export type AddressPath = CoinType | "hub"
export const coinFor = (value: AddressPath) => (value === "hub" ? 118 : value)

export function AddressPathPicker({
  value,
  change,
  disabledHub = false,
}: {
  value: AddressPath
  change: (path: AddressPath) => void
  disabledHub?: boolean
}) {
  return (
    <label>
      Address path
      <select
        value={value}
        onChange={(e) =>
          change(e.target.value === "hub" ? "hub" : (Number(e.target.value) as CoinType))
        }
      >
        <option value={330}>Terra · 330</option>
        <option value="hub" disabled={disabledHub}>
          Cosmos Hub · 118
        </option>
        <option value={118}>Terra legacy · 118</option>
      </select>
    </label>
  )
}

export function KeyTypePicker({
  algo,
  change,
  legacyOnly,
}: {
  algo: Algorithm
  change: (algo: Algorithm) => void
  legacyOnly: boolean
}) {
  return (
    <label>
      Key type
      <select value={algo} onChange={(e) => change(e.target.value as Algorithm)}>
        <option disabled={legacyOnly} value="ml_dsa_65">
          ML-DSA-65
        </option>
        <option value="secp256k1">secp256k1</option>
      </select>
    </label>
  )
}
