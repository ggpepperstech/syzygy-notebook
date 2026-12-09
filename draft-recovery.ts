import { createNonSecureContextUuid } from './uuid'

const prefix = 'notebook-mcp:draft:'

export const draftRecoveryMarkup = `
  <div id="recovery-warning" role="alert" hidden></div>
  <details id="draft-recovery" hidden>
    <summary>Saved cell drafts</summary>
    <p>These copies can come from any notebook in this Orca profile. Verify the destination before pasting a draft.</p>
    <div class="recovered-drafts"></div>
  </details>
`

export async function createDraftRecovery() {
  const details = document.querySelector<HTMLDetailsElement>('#draft-recovery')!
  const warning = document.querySelector<HTMLElement>('#recovery-warning')!
  const owner = prefix + createNonSecureContextUuid()
  const unavailable =
    'Draft recovery is unavailable. Resolve conflicts and save before switching views.'
  const unprotected = new Set<string>()
  const list = details.querySelector<HTMLElement>('.recovered-drafts')!
  let locked = false
  try {
    if (navigator.locks) {
      locked = await new Promise<boolean>((resolve) => {
        void navigator.locks
          .request(owner, () => {
            resolve(true)
            // Keep this frame's backups protected until the editor frame is destroyed.
            return new Promise<void>(() => {})
          })
          .catch(() => resolve(false))
      })
    }
  } catch {
    locked = false
  }
  if (!locked) {
    warning.textContent = unavailable
    warning.hidden = false
  }

  function refresh() {
    try {
      const keys = Object.keys(localStorage).filter(
        (key) => key.startsWith(prefix) && !key.startsWith(`${owner}/`)
      )
      details.hidden = keys.length === 0
      if (!details.open) {
        return
      }
      list.replaceChildren()
      for (const key of keys) {
        const source = localStorage.getItem(key)
        if (source === null) {
          continue
        }
        const separator = key.indexOf('/')
        const label = document.createElement('label')
        label.textContent = `Cell ${key.slice(separator + 1)}`
        const text = document.createElement('textarea')
        text.readOnly = true
        text.spellcheck = false
        text.value = source
        label.append(text)
        const discard = document.createElement('button')
        discard.type = 'button'
        discard.textContent = 'Discard copy'
        discard.disabled = !locked
        const status = document.createElement('span')
        status.setAttribute('role', 'status')
        discard.addEventListener('click', () => {
          void navigator.locks
            .request(key.slice(0, separator), { ifAvailable: true }, (lock) => {
              if (!lock) {
                status.textContent = ' This draft is open in another editor.'
              } else if (localStorage.getItem(key) === source) {
                localStorage.removeItem(key)
              }
            })
            .then(() => {
              if (!status.textContent) {
                refresh()
              }
            })
            .catch(() => {
              status.textContent = ' Could not discard the draft copy.'
            })
        })
        const entry = document.createElement('div')
        entry.append(label, discard, status)
        list.append(entry)
      }
    } catch {
      details.hidden = true
      warning.textContent = unavailable
      warning.hidden = false
    }
  }

  details.addEventListener('toggle', refresh)
  window.addEventListener('storage', (event) => {
    if ((!details.open || details.hidden) && (!event.key || event.key.startsWith(prefix))) {
      refresh()
    }
  })
  refresh()

  return (id: string, source?: string) => {
    if (!locked) {
      return
    }
    try {
      const key = `${owner}/${id}`
      if (source === undefined) {
        localStorage.removeItem(key)
      } else {
        localStorage.setItem(key, source)
      }
      unprotected.delete(id)
    } catch {
      unprotected.add(id)
    }
    warning.textContent =
      'Draft recovery could not update its local copy. Resolve conflicts and save before switching views.'
    warning.hidden = unprotected.size === 0
  }
}
