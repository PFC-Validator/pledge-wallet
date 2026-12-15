import { useCallback, useLayoutEffect, useRef, useState } from "react"

export const idleMinutes = 15
const idleMs = idleMinutes * 60_000
const warningMs = 60_000

// Check both clocks. The wall clock catches sleep on systems whose monotonic
// clock pauses. The monotonic clock keeps a clock change from extending access.
export function useIdleLock(unlocked: boolean, lock: () => void) {
  const [warning, setWarning] = useState(false)
  const lockNow = useRef(lock)
  const check = useRef<() => boolean>(() => false)
  const expireIfIdle = useCallback(() => check.current(), [])

  useLayoutEffect(() => {
    lockNow.current = lock
  })

  useLayoutEffect(() => {
    if (!unlocked) return
    let deadline = 0
    let monotonicDeadline = 0
    let timer: number
    let expired = false

    function remaining() {
      return Math.min(deadline - Date.now(), monotonicDeadline - performance.now())
    }

    function expire() {
      if (expired) return true
      if (remaining() > 0) return false
      expired = true
      clearTimeout(timer)
      lockNow.current()
      return true
    }

    function schedule() {
      clearTimeout(timer)
      if (expire()) return
      const left = remaining()
      const near = left <= warningMs
      setWarning(near)
      timer = window.setTimeout(schedule, near ? left : left - warningMs)
    }

    function reset() {
      deadline = Date.now() + idleMs
      monotonicDeadline = performance.now() + idleMs
      schedule()
    }

    function activity(event: Event) {
      if (expire()) {
        event.preventDefault()
        event.stopImmediatePropagation()
      } else if (event.isTrusted && !document.hidden) {
        reset()
      }
    }

    // Only deliberate wallet input extends the session. Focusing the wallet
    // (including a site opening a prompt) only rechecks the deadline.
    const inputs = ["click", "keydown", "input", "wheel", "touchstart"]
    check.current = expire
    reset()
    for (const type of inputs)
      window.addEventListener(type, activity, { capture: true, passive: false })
    window.addEventListener("focus", schedule)
    document.addEventListener("visibilitychange", schedule)
    return () => {
      clearTimeout(timer)
      check.current = () => false
      for (const type of inputs) window.removeEventListener(type, activity, true)
      window.removeEventListener("focus", schedule)
      document.removeEventListener("visibilitychange", schedule)
    }
  }, [unlocked])
  return { warning: unlocked && warning, expireIfIdle }
}
