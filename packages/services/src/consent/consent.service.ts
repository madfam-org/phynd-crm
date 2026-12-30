import { consentAudit, consentRecords, contacts } from '@phynd/db/schema'
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { ServiceContext } from '../context'
import { NotFoundError, ValidationError } from '../errors'
import { actorIdOf } from '../identity/actor'
import {
  type ConsentAction,
  type ConsentChannel,
  type ConsentStatus,
  isConsentChannel,
  nextConsentStatus,
  normalizeConsentIdentifier,
} from './consent-state-machine'
import {
  DOUBLE_OPT_IN_TTL_MS,
  generateDoubleOptInToken,
  hashDoubleOptInToken,
} from './double-opt-in-token'
import { SuppressionService } from './suppression.service'

export type ConsentRecord = typeof consentRecords.$inferSelect

/** `consent_records.product` of a person's general answer, for every product. */
export const CONSENT_ALL_PRODUCTS = 'all'

/** A yes to one product, and what it came with: it ends when that is deleted. */
export type ProductGrant = { product: string; reference: string }

export type CaptureConsentInput = {
  identifier: string
  channel: ConsentChannel
  /**
   * The one product a `grant` is for, when the words the person agreed to name
   * it. Each is kept apart from the others and from the general answer, which
   * it never changes. Omitted: the general answer. A withdrawal always covers
   * every product.
   */
  only?: ProductGrant
  action: ConsentAction
  source: string
  evidence?: string
  contactId?: string
  actor?: string
  metadata?: Record<string, unknown>
  /**
   * When the person acted, as the capture surface states it. With it, a grant
   * or opt-in request made before the recorded withdrawal and delivered (or
   * retried) after it changes nothing.
   */
  occurredAt?: Date
}

export type CaptureConsentResult = {
  record: ConsentRecord
  /** Present only when `action` was `request_double_opt_in`. */
  doubleOptIn?: { token: string; expiresAt: Date }
}

export type ConsentPermission = {
  identifier: string
  channel: ConsentChannel
  consentStatus: ConsentStatus | null
  suppressed: boolean
  suppressionReasons: string[]
  /** True only when consent is granted AND the identifier is not suppressed. */
  permitted: boolean
}

/** Whether `input` is a grant or opt-in request older than the recorded withdrawal. */
function precedesWithdrawal(existing: ConsentRecord | null, input: CaptureConsentInput): boolean {
  if (!existing?.revokedAt || existing.status !== 'revoked') return false
  if (input.action === 'revoke' || !input.occurredAt) return false
  return input.occurredAt.getTime() <= existing.revokedAt.getTime()
}

function issueDoubleOptIn(
  action: ConsentAction,
  now: Date,
): {
  tokenHash: string | null
  tokenExpiresAt: Date | null
  doubleOptIn?: CaptureConsentResult['doubleOptIn']
} {
  if (action !== 'request_double_opt_in') {
    return { tokenHash: null, tokenExpiresAt: null }
  }
  const generated = generateDoubleOptInToken()
  const tokenExpiresAt = new Date(now.getTime() + DOUBLE_OPT_IN_TTL_MS)
  return {
    tokenHash: generated.tokenHash,
    tokenExpiresAt,
    doubleOptIn: { token: generated.token, expiresAt: tokenExpiresAt },
  }
}

function resolveConsentTimestamps(
  newStatus: ConsentStatus,
  currentStatus: ConsentStatus | null,
  existing: ConsentRecord | null,
  now: Date,
): { grantedAt: Date | null; revokedAt: Date | null } {
  // A (re-)grant refreshes grantedAt when transitioning into granted
  const grantedAt =
    newStatus === 'granted'
      ? currentStatus === 'granted'
        ? (existing?.grantedAt ?? now)
        : now
      : (existing?.grantedAt ?? null)
  return { grantedAt, revokedAt: newStatus === 'revoked' ? now : null }
}

function assertProductGrant(only: ProductGrant, action: ConsentAction): void {
  if (action !== 'grant') {
    throw new ValidationError(`Only a grant can be for one product, not ${action}`)
  }
  if (!only.product || only.product === CONSENT_ALL_PRODUCTS || !only.reference) {
    throw new ValidationError('A yes to one product needs that product and what it came with')
  }
}

/** Withdraws, with its own audit row, each yes the person gave to a single product. */
async function withdrawProductGrants(
  tx: Pick<ServiceContext['db'], 'insert' | 'update'>,
  identifier: string,
  input: CaptureConsentInput,
  actor: string | null,
  now: Date,
): Promise<void> {
  const withdrawn = await tx
    .update(consentRecords)
    .set({
      status: 'revoked',
      revokedAt: now,
      source: input.source,
      evidence: input.evidence ?? null,
    })
    .where(
      and(
        eq(consentRecords.identifier, identifier),
        eq(consentRecords.channel, input.channel),
        ne(consentRecords.product, CONSENT_ALL_PRODUCTS),
        eq(consentRecords.status, 'granted'),
        isNull(consentRecords.deletedAt),
      ),
    )
    .returning({ id: consentRecords.id })
  if (withdrawn.length === 0) return
  await tx.insert(consentAudit).values(
    withdrawn.map(({ id }) => ({
      consentRecordId: id,
      action: input.action,
      previousStatus: 'granted',
      newStatus: 'revoked',
      source: input.source,
      evidence: input.evidence ?? null,
      actor,
    })),
  )
}

/**
 * Channel-scoped marketing consent (LFPDPPP Art. 7) with double opt-in and a
 * full audit trail. Suppression (SuppressionService) always wins over any
 * consent status — see `checkPermission`.
 */
export class ConsentService {
  constructor(private readonly ctx: ServiceContext) {}

  /** The person's general answer or, with `only`, that one yes to a single product. */
  async getConsent(
    identifier: string,
    channel: ConsentChannel,
    only?: ProductGrant,
  ): Promise<ConsentRecord | null> {
    const normalized = normalizeConsentIdentifier(identifier)
    const [record] = await this.ctx.db
      .select()
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.identifier, normalized),
          eq(consentRecords.channel, channel),
          eq(consentRecords.product, only?.product ?? CONSENT_ALL_PRODUCTS),
          eq(consentRecords.reference, only?.reference ?? ''),
          isNull(consentRecords.deletedAt),
        ),
      )
      .limit(1)
    return record ?? null
  }

  /**
   * The record that decides whether `product` may write to the person: the
   * latest yes to that product when there is one, else the general answer. A
   * general withdrawal also withdraws every product's yes (`capture`), so a yes
   * found here was given after it.
   */
  async getConsentForProduct(
    identifier: string,
    channel: ConsentChannel,
    product: string | null,
  ): Promise<ConsentRecord | null> {
    if (product) {
      const [own] = await this.ctx.db
        .select()
        .from(consentRecords)
        .where(
          and(
            eq(consentRecords.identifier, normalizeConsentIdentifier(identifier)),
            eq(consentRecords.channel, channel),
            eq(consentRecords.product, product),
            eq(consentRecords.status, 'granted'),
            isNull(consentRecords.deletedAt),
          ),
        )
        .orderBy(desc(consentRecords.grantedAt))
        .limit(1)
      if (own) return own
    }
    return this.getConsent(identifier, channel)
  }

  /**
   * Ends each yes to a product that came with something its source has now
   * deleted. The record is blocked (`deleted_at`), not erased: it is the proof
   * that emails already sent were asked for. A withdrawal is not a yes, so it
   * stays. Returns how many ended; a second call ends none.
   */
  async endProductGrants(
    only: ProductGrant,
    by: { source: string; actor: string },
  ): Promise<number> {
    return this.ctx.db.transaction(async (tx) => {
      const ended = await tx
        .update(consentRecords)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(consentRecords.product, only.product),
            eq(consentRecords.reference, only.reference),
            eq(consentRecords.status, 'granted'),
            isNull(consentRecords.deletedAt),
          ),
        )
        .returning({ id: consentRecords.id })
      if (ended.length === 0) return 0
      await tx.insert(consentAudit).values(
        ended.map(({ id }) => ({
          consentRecordId: id,
          action: 'delete',
          previousStatus: 'granted',
          newStatus: 'deleted',
          ...by,
        })),
      )
      return ended.length
    })
  }

  /** Recorded withdrawals that a yes to `product` could be older than. */
  private async withdrawalsFor(
    identifier: string,
    channel: ConsentChannel,
    product: string,
  ): Promise<ConsentRecord[]> {
    return this.ctx.db
      .select()
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.identifier, identifier),
          eq(consentRecords.channel, channel),
          inArray(consentRecords.product, [CONSENT_ALL_PRODUCTS, product]),
          eq(consentRecords.status, 'revoked'),
        ),
      )
  }

  async listForContact(contactId: string): Promise<ConsentRecord[]> {
    return this.ctx.db
      .select()
      .from(consentRecords)
      .where(and(eq(consentRecords.contactId, contactId), isNull(consentRecords.deletedAt)))
      .orderBy(consentRecords.channel)
  }

  /**
   * Applies a consent transition. Invalid transitions (per the state
   * machine) throw ValidationError. For `request_double_opt_in` the raw
   * confirmation token is returned so the caller can deliver it — only its
   * hash is persisted. A dated grant or opt-in request that precedes the
   * recorded withdrawal returns the revoked record unchanged, with no token.
   * A `revoke` also withdraws every yes the person gave to a single product.
   */
  async capture(input: CaptureConsentInput): Promise<CaptureConsentResult> {
    const identifier = normalizeConsentIdentifier(input.identifier)
    if (!identifier) {
      throw new ValidationError('Consent identifier is required')
    }
    if (!isConsentChannel(input.channel)) {
      throw new ValidationError(`Invalid consent channel: ${input.channel}`)
    }
    if (!input.source) {
      throw new ValidationError('Consent source is required')
    }
    const { only } = input
    if (only) assertProductGrant(only, input.action)

    const existing = await this.getConsent(identifier, input.channel, only)
    const withdrawals = only
      ? await this.withdrawalsFor(identifier, input.channel, only.product)
      : [existing]
    const later = withdrawals.find((record) => precedesWithdrawal(record, input))
    if (later) return { record: later }
    const currentStatus = (existing?.status as ConsentStatus | undefined) ?? null
    const newStatus = nextConsentStatus(currentStatus, input.action)
    if (!newStatus) {
      throw new ValidationError(
        `Invalid consent transition: ${input.action} from ${currentStatus ?? 'none'}`,
      )
    }

    const now = new Date()
    const actor = input.actor ?? (actorIdOf(this.ctx.auth) || null)
    const issued = issueDoubleOptIn(input.action, now)
    const doubleOptIn = issued.doubleOptIn

    const contactId =
      input.contactId ??
      existing?.contactId ??
      (input.channel === 'email' ? await this.findContactIdByEmail(identifier) : null)

    const values = {
      identifier,
      channel: input.channel,
      product: only?.product ?? CONSENT_ALL_PRODUCTS,
      reference: only?.reference ?? '',
      status: newStatus,
      source: input.source,
      evidence: input.evidence ?? null,
      contactId,
      // A revocation (or a fresh grant) invalidates any outstanding token.
      doubleOptInTokenHash: issued.tokenHash,
      doubleOptInExpiresAt: issued.tokenExpiresAt,
      ...resolveConsentTimestamps(newStatus, currentStatus, existing, now),
      metadata: input.metadata ?? existing?.metadata ?? {},
    }

    const record = await this.ctx.db.transaction(async (tx) => {
      let row: ConsentRecord | undefined
      if (existing) {
        const [updated] = await tx
          .update(consentRecords)
          .set(values)
          .where(eq(consentRecords.id, existing.id))
          .returning()
        row = updated
      } else {
        const [inserted] = await tx.insert(consentRecords).values(values).returning()
        row = inserted
      }
      if (!row) {
        throw new ValidationError('Consent record write failed')
      }

      await tx.insert(consentAudit).values({
        consentRecordId: row.id,
        action: input.action,
        previousStatus: currentStatus,
        newStatus,
        source: input.source,
        evidence: input.evidence ?? null,
        actor,
      })
      if (input.action === 'revoke') await withdrawProductGrants(tx, identifier, input, actor, now)

      return row
    })

    return { record, doubleOptIn }
  }

  /**
   * Double-opt-in confirmation endpoint backing. The raw token is the
   * credential — no session required. Confirming an already-granted record
   * with its (still stored) token is an idempotent success.
   */
  async confirmDoubleOptIn(
    token: string,
    options?: { actor?: string },
  ): Promise<{ record: ConsentRecord; alreadyConfirmed: boolean }> {
    const tokenHash = hashDoubleOptInToken(token)
    const [record] = await this.ctx.db
      .select()
      .from(consentRecords)
      .where(eq(consentRecords.doubleOptInTokenHash, tokenHash))
      .limit(1)

    if (!record) {
      throw new NotFoundError('ConsentRecord', 'double-opt-in token')
    }

    if (record.status === 'granted') {
      return { record, alreadyConfirmed: true }
    }

    if (record.status !== 'pending_double_opt_in') {
      throw new ValidationError('Consent is no longer pending confirmation')
    }
    if (record.doubleOptInExpiresAt && record.doubleOptInExpiresAt.getTime() < Date.now()) {
      throw new ValidationError('Double opt-in token expired')
    }

    const now = new Date()
    const updated = await this.ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .update(consentRecords)
        .set({ status: 'granted', grantedAt: now, revokedAt: null })
        .where(eq(consentRecords.id, record.id))
        .returning()

      await tx.insert(consentAudit).values({
        consentRecordId: record.id,
        action: 'confirm_double_opt_in',
        previousStatus: record.status,
        newStatus: 'granted',
        source: record.source,
        evidence: 'Double opt-in link confirmed',
        actor: options?.actor ?? 'subject',
      })

      return row
    })

    return { record: updated ?? { ...record, status: 'granted' }, alreadyConfirmed: false }
  }

  /**
   * Combined permission check: suppression first (it always wins), then the
   * general consent record of the channel: a yes to a single product is not
   * a yes to the product that asks here. Legacy fallback to
   * `contacts.marketingConsent` is handled by the campaign send gate, not
   * here — this reflects only the explicit consent model.
   */
  async checkPermission(identifier: string, channel: ConsentChannel): Promise<ConsentPermission> {
    const normalized = normalizeConsentIdentifier(identifier)
    const suppressionService = new SuppressionService(this.ctx)
    const [suppression, record] = [
      await suppressionService.check(normalized, channel),
      await this.getConsent(normalized, channel),
    ]

    const consentStatus = (record?.status as ConsentStatus | undefined) ?? null
    return {
      identifier: normalized,
      channel,
      consentStatus,
      suppressed: suppression.suppressed,
      suppressionReasons: suppression.entries.map((entry) => entry.reason),
      permitted: !suppression.suppressed && consentStatus === 'granted',
    }
  }

  private async findContactIdByEmail(email: string): Promise<string | null> {
    const [contact] = await this.ctx.db
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.email, email), isNull(contacts.deletedAt)))
      .limit(1)
    return contact?.id ?? null
  }
}
