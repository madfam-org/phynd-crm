import { visitTermsMode } from '@phynd/config/visits'
import { getDb } from '@phynd/db'
import { createLogger } from '@phynd/logging'
import { VisitTermsService, createServiceContext } from '@phynd/services'

const logger = createLogger('worker:visit-terms')

/**
 * Once a day: the visits past their term. The mode is read on every run, so
 * turning it off stops a run that was already scheduled.
 */
export async function processVisitTerms(): Promise<void> {
  const mode = visitTermsMode()
  if (mode === 'off') return

  const service = new VisitTermsService(
    createServiceContext(getDb(), {} as never, {
      userId: 'system:visit-terms',
      tenantId: 'madfam',
      roles: ['service'],
      scopes: [],
      accessToken: '',
    }),
  )
  const count = mode === 'delete' ? await service.apply() : await service.report()
  logger.info({ mode, ...count }, 'Visits past their term')
}
