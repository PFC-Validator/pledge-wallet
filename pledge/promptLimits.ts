// Only the wallet admits a review. All pages and networks of a Chrome-verified
// origin share a budget, even after a tab navigates or disconnects.
const minute = 60_000
const pauseMs = 30_000
const maxOrigins = 128
const promptsPerMinute = 12
type Budget = { starts: number[]; pausedUntil: number }

export function promptLimits(now = () => performance.now()) {
  const budgets = new Map<string, Budget>()
  return {
    start(origin: string, activated: boolean) {
      const time = now()
      for (const [key, record] of budgets) {
        while (record.starts.length && record.starts[0] <= time - minute)
          record.starts.shift()
        if (!record.starts.length && record.pausedUntil <= time) budgets.delete(key)
      }
      const record = budgets.get(origin) ?? { starts: [], pausedUntil: 0 }
      const retry = Math.max(
        record.pausedUntil,
        record.starts.length >= promptsPerMinute ? record.starts[0] + minute : 0,
      )
      if (time < retry) {
        const seconds = Math.ceil((retry - time) / 1000)
        const wait = seconds === 1 ? "1 second" : seconds + " seconds"
        throw Error("Wallet prompts paused for this site. Try again in " + wait + ".")
      }
      if (!activated) throw Error("Interact with the site to request wallet approval.")
      if (!budgets.has(origin) && budgets.size >= maxOrigins)
        throw Error("Too many sites requesting wallet approval. Try again later.")
      record.starts.push(time)
      budgets.set(origin, record)
    },
    pause(origin: string) {
      const record = budgets.get(origin)
      if (record) record.pausedUntil = now() + pauseMs
    },
  }
}
