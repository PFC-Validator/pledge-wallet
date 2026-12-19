import { useState } from "react"
import { ArrowDown, Landmark } from "lucide-react"
import {
  decimal,
  deposit,
  limit,
  units,
  uint,
  vault,
  withdrawal,
  quote,
  creda,
  type Position,
} from "./model.ts"
import {
  Amount,
  Info,
  Export,
  Load,
  message,
  useExpiry,
  type Context,
} from "./shared.tsx"

export function Creda(ctx: Context) {
  if (!ctx.a) return <p>Choose an address to see its Creda position.</p>
  return (
    <Load retry={ctx.refresh} read={() => ctx.api.position(ctx.a)}>
      {(p) => <PositionView {...ctx} p={p} />}
    </Load>
  )
}
function PositionView({ p, a, c, api, refresh }: Context & { p: Position }) {
  const [input, set] = useState(""),
    [review, show] = useState(false)
  const expired = useExpiry(),
    max = limit(p)
  let action,
    err = ""
  try {
    action = withdrawal(p, units(input))
  } catch (e) {
    err = message(e)
  }
  return (
    <>
      <div className="eyebrow">
        <Landmark />
        {a === vault ? "PF Vault · DAO approval" : "Watched position · Read only"}
      </div>
      <Amount value={decimal(p.supplied)} label="Supplied to Creda" />
      <Info name="Borrowed">{decimal(p.borrowed)} LUNA</Info>
      <Info name="Liquid receipts">{decimal(p.receipts)} vcaluna</Info>
      <Info name="Market liquidity">{decimal(p.cash)} LUNA</Info>
      {p.blocked ? (
        <p className="notice">{p.blocked}</p>
      ) : (
        <>
          <Info name="Withdrawal limit (est.)">{decimal(max)} LUNA</Info>
          <progress
            aria-label="Liquid share of supply"
            max="10000"
            value={p.supplied ? Number((max * 10000n) / p.supplied) : 0}
          />
          {a === vault && !api.canReview("creda.v1") && (
            <p>Withdrawal reviews are disabled in this network’s menu.</p>
          )}
          {a === vault && api.canReview("creda.v1") && max > 0n && (
            <>
              <label htmlFor="withdraw">Withdraw LUNA</label>
              <div className="field">
                <input
                  id="withdraw"
                  inputMode="decimal"
                  value={input}
                  placeholder="0.00"
                  onChange={(e) => {
                    set(e.target.value)
                    show(false)
                  }}
                />
                <button
                  onClick={() => {
                    set(decimal(max, false))
                    show(false)
                  }}
                >
                  Maximum
                </button>
              </div>
              {input && err && <p role="alert">{err}</p>}
              {expired ? (
                <button onClick={refresh}>Quote expired · Refresh</button>
              ) : review && action ? (
                <section className="review">
                  <h3>Unsigned DAO action</h3>
                  {!c.demo && (
                    <p className="notice">
                      {c.home === "pledge-2" ? "Pledge-2 rehearsal" : "Terra mainnet"}
                      {" · "}Use this action only on the selected network.
                    </p>
                  )}
                  <p>
                    Withdraw {input} LUNA to PF Vault. The DAO must approve execution.
                    Recheck liquidity before proposing. Network gas is separate.
                  </p>
                  <Info name="Receipts needed (est.)">
                    {decimal(action.required)} vcaluna
                  </Info>
                  <small>Creda contract</small>
                  <code>{creda}</code>
                  <small>Vault</small>
                  <code>{vault}</code>
                  {c.demo ? (
                    <p>Preview only. Export is disabled.</p>
                  ) : (
                    <>
                      <Export name="Raw CosmosMsg" value={action.raw} />
                      <Export name="DAO DAO Custom Action" value={action.custom} />
                    </>
                  )}
                  <button onClick={() => show(false)}>Close review</button>
                </section>
              ) : (
                <button
                  className="primary"
                  disabled={!action}
                  onClick={() => show(true)}
                >
                  Review LUNA withdrawal
                </button>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}
export function Liquid(ctx: Context) {
  if (!ctx.api.liquid) return <p>Liquid staking unavailable.</p>
  if (!ctx.a) return <p>Watch an address to see xLUNA balances.</p>
  return (
    <Load retry={ctx.refresh} read={() => ctx.api.balances(ctx.a, true)}>
      {(balances) => <Stake {...ctx} balances={balances} />}
    </Load>
  )
}
function Stake({
  api,
  a,
  c,
  refresh,
  balances,
}: Context & {
  balances: { luna: bigint; xluna: bigint }
}) {
  const { pool, params } = api.liquid!
  const [input, set] = useState(""),
    [op, review] = useState("")
  const expired = useExpiry()
  const enabled = !params.deposits_disabled && !pool.pause.paused
  let amount = 0n,
    q,
    err = ""
  try {
    amount = units(input)
    q = quote(pool, params, amount)
  } catch (e) {
    err = message(e)
  }
  const d = op && q ? deposit(a, amount, q.minimum, api.height, op) : undefined
  return (
    <>
      <Info name="Pool backing">{decimal(uint(pool.backing))} LUNA</Info>
      <Info name="Shares issued">{decimal(uint(pool.supply))} xLUNA</Info>
      <Info name="Wallet balance">{decimal(balances.luna)} LUNA</Info>
      <Info name="Shares held">{decimal(balances.xluna)} xLUNA</Info>
      {!api.canReview("xluna.v1") ? (
        <p>Deposit reviews are disabled in this network’s menu.</p>
      ) : !enabled ? (
        <p className="notice">Deposits unavailable. {pool.pause.reason}</p>
      ) : (
        <>
          <label htmlFor="stake">Deposit LUNA</label>
          <div className="field">
            <input
              id="stake"
              inputMode="decimal"
              placeholder="0.00"
              value={input}
              disabled={!!op}
              onChange={(e) => set(e.target.value)}
            />
            <b>LUNA</b>
          </div>
          {pool.supply === "0" && (
            <p>
              First deposit minimum {decimal(uint(params.min_initial_deposit))} LUNA.
              The module keeps {decimal(uint(params.min_locked_shares))} xLUNA locked
              permanently.
            </p>
          )}
          {input && err && <p role="alert">{err}</p>}
          {q && (
            <>
              <ArrowDown />
              <Amount
                label="Estimated receipt"
                value={decimal(q.estimate)}
                unit="xLUNA"
              />
              <Info name="Minimum · 0.5% tolerance">{decimal(q.minimum)} xLUNA</Info>
              <p>The module settles rewards before minting. Final shares can change.</p>
            </>
          )}
          {q && amount > balances.luna && (
            <p className="notice">Balance below deposit amount.</p>
          )}
          {expired ? (
            <button onClick={refresh}>Quote expired · Refresh</button>
          ) : !d ? (
            <button
              className="primary"
              disabled={!q || amount > balances.luna}
              onClick={() => review(crypto.randomUUID())}
            >
              Review deposit
            </button>
          ) : (
            <section className="review">
              <h3>Unsigned deposit review</h3>
              <p>{c.demo ? "Offline example" : c.name + " · " + c.id}</p>
              <Info name="Deposit amount">{decimal(amount)} LUNA</Info>
              <Info name="Valid before block">{d.deadline_height}</Info>
              <small>Signer and recipient</small>
              <code>{a}</code>
              {!c.demo && <Export name="Unsigned MsgDeposit" value={d} />}
              <p className="notice">
                {c.demo
                  ? "Preview only. Export is disabled."
                  : "Unsigned review only. This page cannot sign or submit a deposit."}
              </p>
              <button onClick={() => review("")}>Cancel</button>
            </section>
          )}
        </>
      )}
    </>
  )
}
