import { visitTermsMode } from '@phynd/config/visits'
import { getDb } from '@phynd/db'
import { createLogger } from '@phynd/logging'
import { VisitTermsService, createServiceContext } from '@phynd/services'

const logger = createLogger('worker:visit-terms')

/**
 * Once a day: forgets which browser a person used, a day after the last visit
 * that could join them, and counts or deletes the visits past their term. The
 * mode is read on every run; with it off, no visit is counted or deleted.
 */
export async function processVisitTerms(): Promise<void> {
  const mode = visitTermsMode()
  const service = new VisitTermsService(
    createServiceContext(getDb(), {} as never, {
      userId: 'system:visit-terms',
      tenantId: 'madfam',
      roles: ['service'],
      scopes: [],
      accessToken: '',
    }),
  )
  logger.info({ browsersForgotten: await service.forgetBrowsers() }, 'Browsers forgotten')
  if (mode === 'off') return
  const count = mode === 'delete' ? await service.apply() : await service.report()
  logger.info({ mode, ...count }, 'Visits past their term')
}
