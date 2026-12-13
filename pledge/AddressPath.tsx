import { validCoinType, type Algorithm } from "./algorithms"

export type AddressPath = 118 | 330 | "hub" | { custom: string }
export function cosmosPath(coin: number): AddressPath {
  return coin === 118 ? "hub" : coin === 330 ? 330 : { custom: String(coin) }
}
export function coinFor(value: AddressPath) {
  if (typeof value !== "object") return value === "hub" ? 118 : value
  const coin = Number(value.custom)
  return validCoinType(coin) &&
    String(coin) === value.custom &&
    coin !== 118 &&
    coin !== 330
    ? coin
    : NaN
}

export function CustomCoin({
  value,
  change,
}: {
  value: string
  change: (path: AddressPath) => void
}) {
  return (
    <label>
      BIP44 coin type
      <input
        inputMode="numeric"
        maxLength={10}
        value={value}
        onChange={(e) => change({ custom: e.target.value })}
      />
      {!Number.isFinite(coinFor({ custom: value })) && (
        <small>
          Enter a non-EVM coin type from 0 to 2147483647. For 118 or 330 use a preset.
        </small>
      )}
    </label>
  )
}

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
    <>
      <label>
        Address path
        <select
          value={typeof value === "object" ? "custom" : value}
          onChange={(e) => {
            const selected = e.target.value
            if (selected === "custom") change({ custom: "" })
            else if (selected === "hub") change("hub")
            else change(selected === "118" ? 118 : 330)
          }}
        >
          <option value={330}>Terra · 330</option>
          <option value="hub" disabled={disabledHub}>
            Cosmos Hub · 118
          </option>
          <option value={118}>Terra legacy · 118</option>
          <option value="custom" disabled={disabledHub}>
            Custom Cosmos
          </option>
        </select>
      </label>
      {typeof value === "object" && <CustomCoin value={value.custom} change={change} />}
    </>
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
