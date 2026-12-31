import { activitiesRouter } from './routers/activities'
import { aiKanbanRouter } from './routers/ai-kanban'
import { analyticsRouter } from './routers/analytics'
import { campaignAuthorizationsRouter } from './routers/campaign-authorizations'
import { campaignsRouter } from './routers/campaigns'
import { casesRouter } from './routers/cases'
import { consentRouter } from './routers/consent'
import { contactsRouter } from './routers/contacts'
import { conversionsRouter } from './routers/conversions'
import { engagementContactsRouter, engagementItemsRouter } from './routers/engagement-items'
import { engagementsRouter } from './routers/engagements'
import { federationHealthRouter } from './routers/federation-health'
import { grantsRouter } from './routers/grants'
import { leadScoringRouter } from './routers/lead-scoring'
import { leadTransfersRouter } from './routers/lead-transfers'
import { leadsRouter } from './routers/leads'
import { notesRouter } from './routers/notes'
import { notificationsRouter } from './routers/notifications'
import { offersRouter } from './routers/offers'
import { opportunitiesRouter } from './routers/opportunities'
import { ordersRouter } from './routers/orders'
import { organizationsRouter } from './routers/organizations'
import { paymentEvidenceRouter } from './routers/payment-evidence'
import { pipelinesRouter } from './routers/pipelines'
import { preferencesRouter } from './routers/preferences'
import { quotesRouter } from './routers/quotes'
import { referralsRouter } from './routers/referrals'
import { searchRouter } from './routers/search'
import { tagsRouter } from './routers/tags'
import { timelineRouter } from './routers/timeline'
import { unifiedProfileRouter } from './routers/unified-profile'
import { usersRouter } from './routers/users'
import { visitorTrackingRouter } from './routers/visitor-tracking'
import { router } from './trpc'

export const appRouter = router({
  activities: activitiesRouter,
  cases: casesRouter,
  aiKanban: aiKanbanRouter,
  analytics: analyticsRouter,
  campaignAuthorizations: campaignAuthorizationsRouter,
  campaigns: campaignsRouter,
  consent: consentRouter,
  contacts: contactsRouter,
  conversions: conversionsRouter,
  engagementContacts: engagementContactsRouter,
  engagementItems: engagementItemsRouter,
  engagements: engagementsRouter,
  federationHealth: federationHealthRouter,
  grants: grantsRouter,
  leadScoring: leadScoringRouter,
  leadTransfers: leadTransfersRouter,
  leads: leadsRouter,
  notes: notesRouter,
  notifications: notificationsRouter,
  offers: offersRouter,
  opportunities: opportunitiesRouter,
  orders: ordersRouter,
  organizations: organizationsRouter,
  paymentEvidence: paymentEvidenceRouter,
  pipelines: pipelinesRouter,
  preferences: preferencesRouter,
  quotes: quotesRouter,
  referrals: referralsRouter,
  search: searchRouter,
  tags: tagsRouter,
  timeline: timelineRouter,
  unifiedProfile: unifiedProfileRouter,
  users: usersRouter,
  visitorTracking: visitorTrackingRouter,
})

export type AppRouter = typeof appRouter
