import { MsgEditValidator } from "cosmjs-types/cosmos/staking/v1beta1/tx"

// MsgEditValidator uses a sentinel for existing description fields. Empty strings
// instead clear fields. Quote supplied values so "Unchanged" cannot mimic a status.
const fields = [
  ["moniker", "Moniker", 70],
  ["identity", "Logo identity", 3000],
  ["website", "Website", 140],
  ["securityContact", "Security contact", 140],
  ["details", "About", 280],
] as const

// The wire value is an integer in 10^-18 units. Never round a proposed rate.
export function commissionPercent(rate: string) {
  if (rate === "") return "Unchanged"
  if (!/^(0|[1-9][0-9]{0,18})$/.test(rate) || BigInt(rate) > 10n ** 18n)
    throw Error("Invalid validator commission rate.")
  const digits = rate.padStart(17, "0")
  const fraction = digits.slice(-16).replace(/0+$/, "")
  return digits.slice(0, -16) + (fraction ? "." + fraction : "") + "%"
}

export function validatorRows(edit: MsgEditValidator) {
  if (edit.minSelfDelegation !== "")
    throw Error("Changing minimum self-delegation is not supported in profile edits.")
  const rows: [string, string][] = [
    ["Commission rate", commissionPercent(edit.commissionRate)],
  ]
  for (const [key, label, limit] of fields) {
    const value = edit.description[key]
    if (new TextEncoder().encode(value).length > limit)
      throw Error(label + " exceeds " + limit + " bytes.")
    // Permit line breaks in descriptions, but render them as explicit escapes.
    if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value.replace(/[\r\n\t]/g, "")))
      throw Error("Remove hidden characters from " + label + ".")
    rows.push([
      label,
      value === "[do-not-modify]"
        ? "Unchanged"
        : value === ""
          ? "Clear field"
          : JSON.stringify(value),
    ])
  }
  return rows
}
