export const reviewLifetime = 120_000

// Wall time counts sleep. Monotonic time prevents clock changes from
// extending the deadline. Check synchronously at the decision as well.
export function reviewRemaining() {
  const wall = Date.now() + reviewLifetime
  const steady = performance.now() + reviewLifetime
  return () => Math.min(wall - Date.now(), steady - performance.now())
}
