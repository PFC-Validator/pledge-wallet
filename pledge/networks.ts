import { validCoinType } from "./algorithms.ts"

// Build-time values. Web pages cannot opt a release into rehearsal signing.
declare const __PLEDGE_ID__: string
export const chainId = typeof __PLEDGE_ID__ === "string" ? __PLEDGE_ID__ : ""
export const rehearsalId = "pledgeway-rehearsal-1"
export const terraChain = "phoenix-1"
export const hubChain = "cosmoshub-4"

interface Currency {
  coinDenom: string
  coinMinimalDenom: string
  coinDecimals: number
}
export interface Network {
  id: string
  name: string
  prefix: string
  validatorPrefix: string
  coin: number
  denom: string
  fees: string[]
  stakeCurrency: Currency
  feeCurrencies: Currency[]
  custom?: boolean
  readOnly?: boolean
}

function builtin(id: string, name: string, hub = false): Network {
  const prefix = hub ? "cosmos" : "terra"
  const denom = hub ? "uatom" : "uluna"
  const stakeCurrency = {
    coinDenom: hub ? "ATOM" : "LUNA",
    coinMinimalDenom: denom,
    coinDecimals: 6,
  }
  return {
    id,
    name,
    prefix,
    validatorPrefix: prefix + "valoper",
    coin: hub ? 118 : 330,
    denom,
    fees: [denom],
    stakeCurrency,
    feeCurrencies: [stakeCurrency],
  }
}
export const builtins = new Map<string, Network>()
if (chainId)
  builtins.set(
    chainId,
    builtin(chainId, chainId === rehearsalId ? "Pledge rehearsal" : "Pledge"),
  )
builtins.set(terraChain, builtin(terraChain, "Terra"))
builtins.set(hubChain, builtin(hubChain, "Cosmos Hub", true))

// A release can share a public account with the Pledge explorer after
// approval. This network is never added to the signing network list.
export function explorerRead(origin: string, id: string): Network | undefined {
  if (
    chainId !== rehearsalId &&
    origin === "https://ping.pledge.pfc.zone" &&
    id === rehearsalId
  )
    return { ...builtin(id, "Pledge rehearsal"), readOnly: true }
}

export function networkFor(id: string, suggested?: Network) {
  const network = builtins.get(id) ?? suggested
  if (!network || network.id !== id || (id === rehearsalId && id !== chainId))
    throw Error("Wrong chain or unsupported network.")
  return network
}

function field(value: unknown, pattern: RegExp) {
  if (typeof value !== "string" || !pattern.test(value))
    throw Error("Invalid chain metadata.")
  return value
}
function record(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected chain metadata.")
  return value as Record<string, unknown>
}
function currency(value: unknown): Currency {
  const { coinDenom, coinMinimalDenom, coinDecimals } = record(value)
  if (
    typeof coinDecimals !== "number" ||
    !Number.isInteger(coinDecimals) ||
    coinDecimals < 0 ||
    coinDecimals > 30
  )
    throw Error("Invalid currency decimals.")
  return {
    coinDenom: field(coinDenom, /^[A-Za-z0-9._+-]{1,32}$/),
    coinMinimalDenom: field(coinMinimalDenom, /^[A-Za-z][A-Za-z0-9/:._-]{2,127}$/),
    coinDecimals,
  }
}

// Keep only fields used by the offline signer. A site cannot supply RPC clients,
// replace built-ins, or select an Ethereum address/signing algorithm.
export function suggestion(id: string, raw: unknown): Network {
  const info = record(raw)
  if (
    id !== info.chainId ||
    builtins.has(id) ||
    id === rehearsalId ||
    /^pledge(?:way)?-rehe(a)?rsal-/i.test(id)
  )
    throw Error("Reserved or inconsistent chain ID.")
  field(id, /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
  const name = field(info.chainName, /^[A-Za-z0-9][A-Za-z0-9 ()._+-]{0,62}$/)
  const coin = record(info.bip44).coinType
  if (
    typeof coin !== "number" ||
    !validCoinType(coin) ||
    info.evm ||
    info.evmChainId ||
    (info.features !== undefined &&
      (!Array.isArray(info.features) ||
        info.features.length > 64 ||
        info.features.some(
          (f) =>
            typeof f !== "string" ||
            f.length > 128 ||
            /evm|ethaddress|eth-key|eth-key-sign|eth-address|ethermint/i.test(f),
        )))
  )
    throw Error("Choose a non-EVM Cosmos chain.")
  const config = record(info.bech32Config)
  const prefix = field(config.bech32PrefixAccAddr, /^[a-z][a-z0-9]{0,23}$/)
  const validatorPrefix = field(config.bech32PrefixValAddr, /^[a-z][a-z0-9]{0,31}$/)
  if (prefix === validatorPrefix) throw Error("Invalid validator prefix.")
  const stakeCurrency = currency(info.stakeCurrency)
  const denom = stakeCurrency.coinMinimalDenom
  if (
    !Array.isArray(info.feeCurrencies) ||
    !info.feeCurrencies.length ||
    info.feeCurrencies.length > 16
  )
    throw Error("Expected fee currencies.")
  const feeCurrencies = Array.from(info.feeCurrencies, currency)
  const fees = feeCurrencies.map((c) => c.coinMinimalDenom)
  if (
    new Set(fees).size !== fees.length ||
    feeCurrencies.some(
      (c) =>
        c.coinMinimalDenom === denom &&
        (c.coinDecimals !== stakeCurrency.coinDecimals ||
          c.coinDenom !== stakeCurrency.coinDenom),
    )
  )
    throw Error("Inconsistent currency metadata.")
  return {
    id,
    name,
    coin,
    prefix,
    validatorPrefix,
    denom,
    fees,
    stakeCurrency,
    feeCurrencies,
    custom: true,
  }
}

// Only these reviewed fields are sent to the next extension context.
export function suggestionInfo(network: Network) {
  return {
    chainId: network.id,
    chainName: network.name,
    bip44: { coinType: network.coin },
    bech32Config: {
      bech32PrefixAccAddr: network.prefix,
      bech32PrefixValAddr: network.validatorPrefix,
    },
    stakeCurrency: network.stakeCurrency,
    feeCurrencies: network.feeCurrencies,
  }
}
