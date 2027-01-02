'use client'

import { useEffect, useRef, useState } from 'react'

function ManualSignIn() {
  return (
    <a
      href="/login?next=%2F"
      className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-primary-foreground hover:bg-primary/90"
    >
      Return to sign in
    </a>
  )
}

/**
 * Submit the native server action once, with the usual same-origin POST.
 * Remove the opt-in before leaving so Back and Reload are manual sign-ins.
 */
export function AutomaticSignIn({ action }: { action: () => Promise<void> }) {
  const started = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const [stalled, setStalled] = useState(false)

  useEffect(() => {
    const recover = () => setStalled(true)
    const timer = window.setTimeout(recover, 15_000)
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) recover()
    }
    window.addEventListener('pageshow', onShow)
    if (!started.current) {
      started.current = true
      try {
        window.history.replaceState(window.history.state, '', '/login')
        if (window.top === window && !('prerendering' in document && document.prerendering)) {
          form.current?.requestSubmit()
        } else recover()
      } catch {
        recover()
      }
    }
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pageshow', onShow)
    }
  }, [])

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <form ref={form} action={action} className="flex flex-col items-center gap-4">
        <output>{stalled ? 'Sign-in is taking longer than expected.' : 'Opening the CRM…'}</output>
        <noscript>
          <ManualSignIn />
        </noscript>
      </form>
      {stalled && <ManualSignIn />}
    </main>
  )
}
