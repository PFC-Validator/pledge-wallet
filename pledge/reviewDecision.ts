import { useLayoutEffect, useState } from "react"

// Prevent a click or key repeat meant for the previous screen from approving
// a newly displayed review. Reject and Edit are always available.
export function useReviewReady(review?: object) {
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    setReady(false)
    if (!review) return
    const timer = window.setTimeout(() => setReady(true), 750)
    return () => clearTimeout(timer)
  }, [review])
  return ready
}
