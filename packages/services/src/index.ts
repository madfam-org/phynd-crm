export { ActivitiesService } from './activities/activities.service'
export { AiKanbanService } from './ai-kanban/ai-kanban.service'
export { AnalyticsService } from './analytics/analytics.service'
export { CampaignsService } from './campaigns/campaigns.service'
export {
  CampaignAuthorizationService,
  buildAuthorizationPayload,
  composeCampaignAuthorizationSnapshot,
  hashAuthorizationPayload,
  loadCampaignVariants,
  loadConsentCoverage,
  renderSnapshotVariant,
  stableStringify,
  type AuthorizationDecision,
  type AuthorizedVariantPayload,
  type CampaignAuthorizationContext,
  type CampaignAuthorizationPayload,
  type CampaignAuthorizationSnapshot,
  type ConsentCoverage,
} from './campaigns/campaign-authorization.service'
export { assertCampaignSendAuthorized } from './campaigns/campaign-authorization-gate'
export { resolveCampaignPrivacyUrl } from './campaigns/campaign-privacy'
export { CampaignBuyerSignalService } from './campaigns/campaign-buyer-signal.service'
export {
  CampaignEmailEventService,
  type EmailEventType,
  type IngestResult,
  type RecordEmailEventInput,
  type ResendWebhookEvent,
} from './campaigns/campaign-email-event.service'
export {
  campaignProduct,
  checkCampaignSendEligibility,
  consentChannelForOutreach,
  evaluateContactEligibility,
  type CampaignSendEligibility,
  type ConsentGateInput,
} from './campaigns/campaign-send-gate'
export {
  CONSENT_ALL_PRODUCTS,
  ConsentService,
  type CaptureConsentInput,
  type CaptureConsentResult,
  type ConsentPermission,
  type ConsentRecord,
  type ProductGrant,
} from './consent/consent.service'
export {
  CONSENT_ACTIONS,
  CONSENT_CHANNELS,
  CONSENT_STATUSES,
  isConsentAction,
  isConsentChannel,
  nextConsentStatus,
  normalizeConsentIdentifier,
  type ConsentAction,
  type ConsentChannel,
  type ConsentStatus,
} from './consent/consent-state-machine'
export {
  buildConsentConfirmUrl,
  generateDoubleOptInToken,
  hashDoubleOptInToken,
} from './consent/double-opt-in-token'
export {
  SUPPRESSION_CHANNELS,
  SUPPRESSION_REASONS,
  SuppressionService,
  type AddSuppressionInput,
  type SuppressionChannel,
  type SuppressionCheckResult,
  type SuppressionReason,
} from './consent/suppression.service'
export { TulanaCampaignImportService } from './campaigns/tulana-import.service'
export {
  tulanaCampaignImportSchema,
  structuredDraftVariantSchema,
  draftVariantSchema,
  normalizeDraftVariant,
  type DraftVariantInput,
  type StructuredDraftVariantInput,
  type NormalizedDraftVariant,
} from './campaigns/tulana-import.schema'
export { CampaignDraftVariantService } from './campaigns/campaign-draft-variant.service'
export {
  isBuyerSignalPushConfigured,
  pushBuyerSignalsToSelva,
  type BuyerSignalPushResult,
} from './campaigns/buyer-signal-pusher.service'
export { RedditBotService, type BotCampaignPayload } from './campaigns/reddit-bot'
export { RedditClient, createRedditClientFromEnv, type RedditPost } from './campaigns/reddit-client'
export { postRedditComment, extractPostId } from './campaigns/reddit-poster'
export {
  type CaseListFilters,
  type CaseWithContact,
  CasesService,
  type CreateCaseInput,
  type UpdateCaseInput,
} from './cases/cases.service'
export {
  CASE_DEFAULT_DUE_BUSINESS_DAYS,
  addBusinessDaysEndOfDay,
  defaultCaseDueAt,
  isCaseOverdue,
} from './cases/case-deadlines'
export { ContactsService, type ContactWithHealth } from './contacts/contacts.service'
export {
  CUSTOMER_HEALTHS,
  type CustomerHealth,
  FAILED_PAYMENT_CONVERSION_TYPES,
  PAID_PAYMENT_CONVERSION_TYPES,
  deriveCustomerHealth,
} from './contacts/customer-health'
export {
  ACTIVE_PAID_ORDER_STATES,
  type StageChange,
  markCustomer,
  markFormerCustomer,
} from './contacts/customer-stage'
export { ConversionsService } from './conversions/conversions.service'
export {
  canonicalKarafielMilestone,
  canonicalSelvaMilestone,
  karafielPortalStatus,
  selvaPortalStatus,
} from './engagements/engagement-milestone.helpers'
export {
  type ClientTimelineEntry,
  type CotizaEngagementEmitter,
  EngagementsService,
  type EngagementTimelineEntry,
  type EngagementWithNames,
} from './engagements/engagements.service'
export {
  CLIENT_VISIBLE_EVENT_TYPES,
  defaultEventVisibility,
  ENGAGEMENT_EVENT_VISIBILITY_VALUES,
  isEngagementEventVisibility,
} from './engagements/event-visibility'
export {
  PublishQuoteToPortalService,
  type PublishQuoteToPortalInput,
  type PublishQuoteToPortalResult,
} from './engagements/publish-quote-to-portal.service'
export {
  EngagementRecoveryService,
  type DeliveryTrack as EngagementDeliveryTrack,
} from './engagements/engagement-recovery.service'
export {
  type CotizaEngagementEvent,
  type CotizaEngagementEventType,
  dispatchCotizaEngagementEvent,
  emitCotizaEngagementEvent,
} from './engagements/cotiza-engagement-emitter.service'
export {
  type ClientEngagementItem,
  completedAtFor,
  type EngagementItemInput,
  type EngagementItemPatch,
  EngagementItemsService,
} from './engagement-items/engagement-items.service'
export { EngagementContactsService } from './engagement-items/engagement-contacts.service'
export {
  normalizeEmail,
  type PortalAccess,
  type PortalEngagement,
  type PortalViewer,
  resolvePortalAccess,
} from './engagement-portal/portal-access'
export {
  type ClientPaymentEvidence,
  canViewEvidence,
  type EvidenceViewer,
  type PaymentEvidenceInput,
  type PaymentEvidencePatch,
  PaymentEvidenceService,
  paymentReceivedMessage,
  validateRecord as validatePaymentEvidenceRecord,
} from './payment-evidence/payment-evidence.service'
export {
  describeBalance,
  type Reconciliation,
  reconcile,
} from './payment-evidence/reconciliation'
export { EngagementPortalMagicLinkService } from './engagement-portal/magic-link.service'
export { EngagementPortalSignoffService } from './engagement-portal/signoff.service'
export {
  createServiceContext,
  type ServiceContext,
  type Transaction,
  withTransaction,
} from './context'
export { GrantsService } from './grants/grants.service'
export { LeadScoringService } from './lead-scoring/lead-scoring.service'
export { type LeadTierResult, LeadTiersService } from './lead-scoring/lead-tiers.service'
export {
  LEAD_TIER_RULES,
  type LeadTier,
  type LeadTierRule,
  areLeadTiersEnabled,
} from './lead-scoring/tier-rules'
export {
  LEAD_ATTRIBUTION_MAX_LENGTH,
  LEAD_ATTRIBUTION_URL_MAX_LENGTH,
  sanitizeLeadAttribution,
} from './leads/lead-attribution'
export {
  LEAD_OWNER_FORBIDDEN_MESSAGE,
  type LeadOwnerChangeVia,
} from './leads/lead-owner'
export {
  LEAD_TRANSFER_REASON_MAX_LENGTH,
  LEAD_TRANSFER_STALE_MESSAGE,
  type LeadTransferPerson,
  type LeadTransferView,
  LeadTransfersService,
} from './leads/lead-transfers.service'
export { LeadsService } from './leads/leads.service'
export {
  WAITING_LEAD_FILTERS,
  type WaitingLead,
  type WaitingLeadFilter,
  type WaitingLeadsCounts,
  type WaitingLeadsPage,
  WaitingLeadsService,
} from './leads/waiting-leads.service'
export { NotesService } from './notes/notes.service'
export { NotificationsService } from './notifications/notifications.service'
export { OffersService } from './offers/offers.service'
export {
  type OrganizationDay,
  type OrganizationDetail,
  type OrganizationPerson,
  type OrganizationPlanChange,
  type OrganizationRequest,
  type OrganizationsPage,
  ORGANIZATION_ROWS_SHOWN,
  OrganizationsService,
  type OrganizationSummary,
  type PlanChange,
} from './organizations/organizations.service'
export {
  ClientProjectOnboardingService,
  type ClientProjectDeliveryTrack,
  type ClientProjectKind,
  type ClientProjectOnboardingInput,
  type ClientProjectOnboardingResult,
} from './onboarding/client-project-onboarding.service'
export { OpportunitiesService } from './opportunities/opportunities.service'
export { OpsEventsService, type OpsEventIngestResult } from './ops-events/ops-events.service'
export {
  MASKED_VALUE,
  maskEmail,
  maskFreeText,
  maskPersonName,
  maskPhone,
  maskWholeValue,
  shouldMaskPiiForAgent,
} from './pii/mask'
export { OrdersService } from './orders/orders.service'
export {
  type CreateDhanamCheckoutInput,
  DhanamCheckoutService,
  type DhanamCheckoutResult,
} from './payments/dhanam-checkout.service'
export {
  type DhanamPaymentLifecycle,
  type DhanamPaymentLifecycleInput,
  type DhanamPaymentReconciliationInput,
  type PaymentReconciliationResult,
  reconcileDhanamPayment,
  reconcileDhanamPaymentLifecycle,
} from './payments/payment-reconciliation.service'
export { PipelinesService } from './pipelines/pipelines.service'
export {
  type ProductionDispatchIntentInput,
  recordProductionDispatchIntent,
} from './production/production-dispatch.service'
export {
  dispatchPendingProductionDispatches,
  dispatchProductionDispatchReference,
  listPendingProductionDispatchReferenceIds,
  type DispatchProductionOptions,
  type DispatchProductionResult,
  type DispatchProductionSummary,
} from './production/production-dispatch-http.service'
export {
  type AcceptQuoteInput,
  type AcceptQuoteResult,
  QuotesService,
} from './quotes/quotes.service'
export {
  COTIZA_QUOTE_LIFECYCLE_STATES,
  CotizaQuoteLifecycleService,
  type CotizaQuoteLifecycleResult,
  type CotizaQuoteLifecycleState,
  type CotizaQuoteReflection,
  cotizaQuoteLifecycleState,
  isCotizaQuoteLifecycleEvent,
} from './quotes/cotiza-quote-lifecycle.service'
export { ReferralService } from './referrals/referrals.service'
export { PreferencesService } from './preferences/preferences.service'
export { SearchService, type SearchResult } from './search/search.service'
export { TagsService } from './tags/tags.service'
export { TimelineService, type TimelineEntry } from './timeline/timeline.service'
export { UnifiedProfileService } from './unified-profile/profile.service'
export { type StaffDirectoryEntry, UsersService } from './users/users.service'
export {
  CRM_USER_CACHE_TTL_MS,
  CrmUserResolver,
  actorIdOf,
  crmUserResolver,
  requireCrmUserId,
} from './identity'
export {
  VISIT_JOIN_DAYS,
  VisitorTrackingService,
} from './visitor-tracking/visitor-tracking.service'
export {
  type PersonVisit,
  type PersonVisits,
  PersonVisitsService,
} from './visitor-tracking/person-visits.service'
export { VisitErasureService } from './visitor-tracking/visit-erasure.service'
export {
  VISIT_TERMS,
  type VisitTermsCount,
  VisitTermsService,
} from './visitor-tracking/visit-terms.service'
export { EmailService, resolveSenderIdentity } from './email/email.service'
