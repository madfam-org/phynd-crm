import {
  CustomerHealthBadge,
  CustomerStageBadge,
} from '@/components/contacts/customer-stage-badges'
import { ContactEngagementsPanel } from '@/components/engagements/contact-engagements-panel'
import { FederationHealthBanner } from '@/components/federation/federation-health-banner'
import { KarafielCompliancePanel } from '@/components/federation/karafiel-compliance-panel'
import { NotesPanel } from '@/components/notes/notes-panel'
import { OrganizationLink } from '@/components/organizations/organization-link'
import { TagsPanel } from '@/components/tags/tags-panel'
import { Badge } from '@/components/ui/badge'
import { PersonVisitsCard } from '@/components/visitors/person-visits'
import { getServerCaller } from '@/lib/trpc/server'
import { isFeatureEnabled } from '@phynd/config/features'
import type { FederationProviderName } from '@phynd/types/crm'
import type { ProviderStatus } from '@phynd/types/federation'
import { ContactActivities } from './contact-activities'
import { ContactRelated } from './contact-related'
import { FederationTabs } from './federation-tabs'

interface ClientProfilePageProps {
  params: Promise<{ id: string }>
}

interface FederationPanelConfig {
  provider: FederationProviderName
  title: string
  tabLabel: string
  tabValue: string
  status: ProviderStatus
  data: unknown
  error: string | null
  cachedAt: Date | null
}

type ServerCaller = Awaited<ReturnType<typeof getServerCaller>>
type UnifiedProfile = Awaited<ReturnType<ServerCaller['unifiedProfile']['getProfile']>>

interface ProviderDataSlice {
  data?: unknown
  error?: string | null
  cachedAt?: Date | null
}

interface PanelDescriptor {
  provider: FederationProviderName
  title: string
  tabLabel: string
  tabValue: string
  statusKey: keyof NonNullable<UnifiedProfile['federationStatus']>
  dataKey: keyof UnifiedProfile
  featureFlag?: string
}

const PANEL_DESCRIPTORS: PanelDescriptor[] = [
  {
    provider: 'janua',
    title: 'Identity',
    tabLabel: 'Identity',
    tabValue: 'identity',
    statusKey: 'janua',
    dataKey: 'identity',
  },
  {
    provider: 'dhanam',
    title: 'Billing',
    tabLabel: 'Billing',
    tabValue: 'billing',
    statusKey: 'dhanam',
    dataKey: 'billing',
  },
  {
    provider: 'cotiza',
    title: 'Custom Orders',
    tabLabel: 'Orders',
    tabValue: 'orders',
    statusKey: 'cotiza',
    dataKey: 'manufacturing',
  },
  {
    provider: 'pravara',
    title: 'Fabrication',
    tabLabel: 'Fabrication',
    tabValue: 'fabrication',
    statusKey: 'pravara',
    dataKey: 'fabrication',
  },
  {
    provider: 'forj',
    title: 'Assets',
    tabLabel: 'Assets',
    tabValue: 'assets',
    statusKey: 'forj',
    dataKey: 'assets',
    featureFlag: 'forjEnabled',
  },
]

function resolveProviderSlice(
  profile: UnifiedProfile | null,
  dataKey: keyof UnifiedProfile,
): ProviderDataSlice {
  const slice = profile?.[dataKey]
  if (slice && typeof slice === 'object' && 'data' in slice) {
    return slice as ProviderDataSlice
  }
  return {}
}

function resolveProviderStatus(
  profile: UnifiedProfile | null,
  statusKey: keyof NonNullable<UnifiedProfile['federationStatus']>,
): ProviderStatus {
  return profile?.federationStatus?.[statusKey] ?? 'unavailable'
}

function buildFederationPanels(profile: UnifiedProfile | null): FederationPanelConfig[] {
  return PANEL_DESCRIPTORS.filter((desc) => {
    if (!desc.featureFlag) return true
    return isFeatureEnabled(desc.featureFlag as Parameters<typeof isFeatureEnabled>[0])
  }).map((desc) => {
    const slice = resolveProviderSlice(profile, desc.dataKey)
    return {
      provider: desc.provider,
      title: desc.title,
      tabLabel: desc.tabLabel,
      tabValue: desc.tabValue,
      status: resolveProviderStatus(profile, desc.statusKey),
      data: slice.data ?? null,
      error: slice.error ?? null,
      cachedAt: slice.cachedAt ?? null,
    }
  })
}

// For hand-written comms: the name the person goes by and their Spanish register.
function addressLine(contact: { preferredName?: string | null; spanishFormality?: string | null }) {
  const register =
    contact.spanishFormality === 'tu'
      ? 'Address as tú'
      : contact.spanishFormality === 'usted'
        ? 'Address as usted'
        : 'tú/usted not asked yet (use usted)'
  return contact.preferredName ? `Goes by ${contact.preferredName} · ${register}` : register
}

export default async function ClientProfilePage({ params }: ClientProfilePageProps) {
  const { id } = await params
  const caller = await getServerCaller()

  let profile: UnifiedProfile | null = null
  let profileError: string | null = null

  try {
    profile = await caller.unifiedProfile.getProfile({ contactId: id })
  } catch (err) {
    profileError = err instanceof Error ? err.message : 'Failed to load profile'
  }
  // Stage and payment health: from the CRM's own records, not the federation.
  const standing = profile?.contact ? await caller.contacts.getById({ id }).catch(() => null) : null
  const visits =
    profile?.contact && isFeatureEnabled('visitorTracking')
      ? await caller.visitorTracking.ofPerson({ contactId: id })
      : null

  const contact = profile?.contact
  const panels = buildFederationPanels(profile)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Client Profile</h1>
        <p className="text-muted-foreground">Unified view across all systems</p>
      </div>

      <div className="rounded-lg border bg-card p-6">
        {contact ? (
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">{contact.name}</h2>
              <p className="text-sm text-muted-foreground">
                {contact.email}
                {contact.company && (
                  <>
                    {' | '}
                    <OrganizationLink company={contact.company} companyKey={contact.companyKey} />
                  </>
                )}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{addressLine(contact)}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {standing ? <CustomerStageBadge stage={standing.lifecycleStage} /> : null}
              <CustomerHealthBadge health={standing?.health} />
              <Badge variant={contact.status === 'active' ? 'success' : 'secondary'}>
                {contact.status}
              </Badge>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{profileError ?? `Contact ID: ${id}`}</p>
        )}
      </div>

      <FederationHealthBanner federationStatus={profile?.federationStatus} />

      {profile?.karafielCompliance ? (
        <KarafielCompliancePanel summary={profile.karafielCompliance} />
      ) : null}

      <FederationTabs panels={panels} />

      <div className="rounded-lg border bg-card p-6">
        <h3 className="mb-4 text-lg font-semibold">Engagements</h3>
        <ContactEngagementsPanel contactId={id} />
      </div>

      {visits && <PersonVisitsCard data={visits} />}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <div className="rounded-lg border bg-card p-6">
            <h3 className="mb-4 text-lg font-semibold">Activities</h3>
            <ContactActivities contactId={id} />
          </div>
          <div className="rounded-lg border bg-card p-6">
            <h3 className="mb-4 text-lg font-semibold">Related</h3>
            <ContactRelated contactId={id} />
          </div>
        </div>
        <div className="space-y-6">
          <div className="rounded-lg border bg-card p-6">
            <h3 className="mb-4 text-lg font-semibold">Notes</h3>
            <NotesPanel entityType="contact" entityId={id} />
          </div>
          <div className="rounded-lg border bg-card p-6">
            <h3 className="mb-4 text-lg font-semibold">Tags</h3>
            <TagsPanel entityType="contact" entityId={id} />
          </div>
        </div>
      </div>
    </div>
  )
}
