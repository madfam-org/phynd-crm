import { describe, expect, it } from 'vitest'
import { planChanges } from '../organizations/organizations.service'

const event = (n: number, type: string, planId: string | null, subscriptionId = 'sub-1') => ({
  id: `event-${n}`,
  contactId: 'contact-1',
  contactName: 'Persona Ficticia',
  type: `dhanam_subscription_${type}`,
  planId,
  subscriptionId,
  at: new Date(Date.UTC(2026, 10, n)),
})
const seen = (events: ReturnType<typeof event>[]) =>
  planChanges(events).map(({ id, change, planId }) => `${id} ${change} ${planId}`)

describe('planChanges', () => {
  it('keeps what changed, newest first', () => {
    expect(
      seen([
        event(1, 'created', 'basic'),
        event(2, 'updated', 'pro'),
        event(3, 'paused', null),
        event(4, 'resumed', null),
        event(5, 'deleted', null),
      ]),
    ).toEqual([
      'event-5 cancelled pro',
      'event-4 resumed pro',
      'event-3 paused pro',
      'event-2 changed pro',
      'event-1 started basic',
    ])
  })

  it('drops the same event told twice and the renewals that change nothing', () => {
    expect(
      seen([
        event(1, 'created', 'basic'),
        event(2, 'created', 'basic'),
        event(3, 'updated', 'basic'),
        event(4, 'updated', null),
        event(5, 'cancelled', 'basic'),
        event(6, 'deleted', null),
      ]),
    ).toEqual(['event-5 cancelled basic', 'event-1 started basic'])
  })

  it('follows each subscription on its own', () => {
    expect(
      seen([event(1, 'created', 'basic', 'sub-1'), event(2, 'created', 'basic', 'sub-2')]),
    ).toHaveLength(2)
  })
})
