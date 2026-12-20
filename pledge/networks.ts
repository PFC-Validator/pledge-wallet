import { registry, terraRegistry } from "./registry-pin.ts"
import { validCoinType } from "./algorithms.ts"

// Build-time values. Web pages cannot opt a release into rehearsal signing.
declare const __PLEDGE_ID__: string
export const chainId = typeof __PLEDGE_ID__ === "string" ? __PLEDGE_ID__ : ""
export const rehearsalId = registry.id
export const terraChain = terraRegistry.id
export const veronaChain = "xion-mainnet-1"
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
  readOnly?: false
}

function builtin<const S extends string>(
  id: string,
  name: string,
  prefix: string,
  symbol: S,
  denom: string,
  coin: number,
) {
  const stakeCurrency = {
    coinDenom: symbol,
    coinMinimalDenom: denom,
    coinDecimals: 6,
  }
  return {
    id,
    name,
    prefix,
    validatorPrefix: prefix + "valoper",
    coin,
    denom,
    fees: [denom],
    stakeCurrency,
    feeCurrencies: [stakeCurrency],
  }
}
// Bank supports same-chain sends on these profiles. Keep site signing and
// bridge routing as explicit subsets of the supported networks.
const terra = builtin(terraChain, "Terra", "terra", "LUNA", "uluna", 330)
export const bankNetworks = {
  [registry.home]: { ...terra, id: rehearsalId, name: "Pledge-2" },
  [terraRegistry.home]: terra,
  cosmoshub: builtin(hubChain, "Cosmos Hub", "cosmos", "ATOM", "uatom", 118),
  osmosis: builtin("osmosis-1", "Osmosis", "osmo", "OSMO", "uosmo", 118),
  xion: builtin(veronaChain, "Verona", "xion", "VERONA", "uxion", 118),
}
export const bankProfiles: { slug: string; network: Network }[] = Object.entries(
  bankNetworks,
).map(([slug, network]) => ({ slug, network }))
export function bankNetwork(id: string) {
  return bankProfiles.find((p) => p.network.id === id)?.network
}
export function bankFee(slug: string, gas: bigint) {
  return gas / (slug === "osmosis" ? 10n : slug === "xion" ? 1000n : 40n)
}
function bridgeSource<S extends string>({
  id,
  name,
  prefix,
  denom,
  stakeCurrency,
}: Network & { stakeCurrency: { coinDenom: S } }) {
  return { id, name, prefix, denom, symbol: stakeCurrency.coinDenom }
}
export const bridgeNetworks = {
  terra2: bridgeSource(bankNetworks.terra2),
  cosmoshub: bridgeSource(bankNetworks.cosmoshub),
  osmosis: bridgeSource(bankNetworks.osmosis),
}

// The shared ID alone cannot distinguish lanes. Only the rehearsal build registers it.
export const rehearsalInfo = {
  ...bankNetworks[registry.home],
  name: "Pledge v2 · Core upgrade",
}
export const builtins = new Map<string, Network>()
if (chainId)
  builtins.set(
    chainId,
    chainId === rehearsalId ? rehearsalInfo : { ...terra, id: chainId, name: "Pledge" },
  )
for (const network of [bankNetworks.terra2, bankNetworks.cosmoshub, bankNetworks.xion])
  builtins.set(network.id, network)

// A chain ID is sufficient to request the current public account. It never
// supplies signing metadata. The dedicated rehearsal build keeps its demo policy.
export function canRequestAccount(origin: string, id: string) {
  return (
    chainId !== rehearsalId &&
    origin.startsWith("https://") &&
    typeof id === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)
  )
}

export type SiteNetwork =
  | Network
  | {
      readOnly: true
      id: string
      name: string
      custom?: never
      coin?: never
      denom?: never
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
