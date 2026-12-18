import { useLayoutEffect, useRef, useState } from "react"
import { Eye, EyeOff, KeyRound } from "lucide-react"
import { generateRecoveryPassword, recoveryMinimum } from "./easyRecovery.ts"

// Keep the password in a masked form field, never in React state or a text input.
// Only the temporary preview contains visible text.
export function RecoveryPassword({
  busy,
  changed,
}: {
  busy: boolean
  changed: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const confirm = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLElement>(null)
  const [generated, setGenerated] = useState(false)
  const [visible, setVisible] = useState(false)

  function resetAcknowledgement() {
    changed()
    const ack =
      input.current?.form?.querySelector<HTMLInputElement>('[name="acknowledge"]')
    if (ack) ack.checked = false
  }
  function hide() {
    preview.current?.replaceChildren()
    setVisible(false)
  }
  useLayoutEffect(() => {
    const field = input.current!
    const repeat = confirm.current!
    const form = field.form!
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide()
    }
    const submitted = () => {
      hide()
      setGenerated(false)
    }
    form.addEventListener("submit", submitted)
    window.addEventListener("keydown", escape)
    window.addEventListener("blur", hide)
    window.addEventListener("pagehide", hide)
    document.addEventListener("visibilitychange", hide)
    return () => {
      field.value = repeat.value = ""
      form.removeEventListener("submit", submitted)
      window.removeEventListener("keydown", escape)
      window.removeEventListener("blur", hide)
      window.removeEventListener("pagehide", hide)
      document.removeEventListener("visibilitychange", hide)
    }
  }, [])
  useLayoutEffect(() => {
    const node = preview.current
    if (!visible || !node) return
    node.textContent = input.current!.value
    const timer = window.setTimeout(hide, 30_000)
    return () => {
      clearTimeout(timer)
      node.replaceChildren()
    }
  }, [visible])

  function generate() {
    const field = input.current!
    if (
      (field.value || confirm.current!.value) &&
      !window.confirm("Replace the password you entered with a new random passphrase?")
    )
      return
    resetAcknowledgement()
    field.value = generateRecoveryPassword()
    confirm.current!.value = ""
    setGenerated(true)
    setVisible(true)
  }

  return (
    <>
      <div className="recoveryChoice">
        <strong>Recovery file password</strong>
        <small id="recoveryHelp">
          Use a unique password. We recommend 20 or more characters. The minimum is{" "}
          {recoveryMinimum}. You can generate ten random words on this device.
        </small>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            generated ? (visible ? hide() : setVisible(true)) : generate()
          }
        >
          {!generated ? <KeyRound /> : visible ? <EyeOff /> : <Eye />}
          {!generated
            ? "Generate and show passphrase"
            : visible
              ? "Hide passphrase"
              : "Show passphrase"}
        </button>
        {visible && <code className="recoveryPreview" ref={preview} translate="no" />}
        {generated && (
          <small>
            Save all ten words with the hyphens, separately from your file. This
            password is separate from your wallet’s seed phrase.
            {visible &&
              " The preview hides after 30 seconds or when you leave this window."}
          </small>
        )}
      </div>
      <label>
        {generated ? "Generated password" : "Or enter your own password"}
        <input
          ref={input}
          name="password"
          aria-describedby="recoveryHelp"
          required
          type="password"
          autoComplete="new-password"
          minLength={recoveryMinimum}
          maxLength={1024}
          placeholder={`At least ${recoveryMinimum} characters`}
          onInput={() => {
            resetAcknowledgement()
            hide()
            setGenerated(false)
          }}
          disabled={busy}
        />
      </label>
      <label>
        Confirm password
        <input
          ref={confirm}
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={recoveryMinimum}
          maxLength={1024}
          disabled={busy}
        />
      </label>
    </>
  )
}
