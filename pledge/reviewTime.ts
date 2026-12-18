export const reviewLifetime = 120_000

// Wall time counts sleep. Monotonic time prevents clock changes from
// extending the deadline. Check synchronously at the decision as well.
export function reviewRemaining(duration = reviewLifetime) {
  const wall = Date.now() + duration
  const steady = performance.now() + duration
  return () => Math.min(wall - Date.now(), steady - performance.now())
}
