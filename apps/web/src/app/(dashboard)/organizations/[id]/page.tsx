import { OrganizationProfile } from '@/components/organizations/organization-profile'
import { getServerCaller } from '@/lib/trpc/server'
import Link from 'next/link'
import { notFound } from 'next/navigation'

interface OrganizationPageProps {
  params: Promise<{ id: string }>
}

export default async function OrganizationPage({ params }: OrganizationPageProps) {
  const { id } = await params
  const caller = await getServerCaller()
  const organization = await caller.organizations.getById({ id })
  if (!organization) notFound()

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/organizations"
          className="rounded-sm text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          All organizations
        </Link>
        <h1 className="mt-2 break-words text-3xl font-bold">{organization.name}</h1>
        {organization.otherNames.length > 0 && (
          <p className="text-muted-foreground">
            Also written as {organization.otherNames.join(', ')}
          </p>
        )}
      </div>
      <OrganizationProfile organization={organization} />
    </div>
  )
}
