'use client'

import { isEcosystemBannerSurface } from '@/lib/ecosystem-banner-surfaces'
import { EcosystemBanner } from '@/vendor/ecosystem-banner'
import { usePathname } from 'next/navigation'

/**
 * The only mount of the ecosystem banner. It renders on the landing paths in
 * `lib/ecosystem-banner-surfaces.ts` and nowhere else: never on a dashboard
 * screen, the sign-in page or the client portal.
 */
export function EcosystemBannerClient() {
  const pathname = usePathname()
  if (!isEcosystemBannerSurface(pathname)) return null
  return (
    <>
      {/* Room for the fixed banner, so it never covers the end of the landing page. */}
      <div aria-hidden="true" className="h-8" />
      <EcosystemBanner testId="ecosystem-banner" />
    </>
  )
}
