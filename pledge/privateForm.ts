// Keep the submitted values only for the pending operation. Never repopulate
// password fields after a failed, interrupted or cancelled attempt.
export function takeFormData(form: HTMLFormElement) {
  const data = new FormData(form)
  for (const element of form.querySelectorAll<HTMLInputElement>(
    'input[type="password"]',
  ))
    element.value = ""
  return data
}
