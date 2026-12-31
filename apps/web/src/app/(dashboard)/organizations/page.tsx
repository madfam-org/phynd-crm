import { OrganizationsList } from '@/components/organizations/organizations-list'
import { getServerCaller } from '@/lib/trpc/server'

interface OrganizationsPageProps {
  searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>
}

function readPage(value: unknown): number {
  const page = Number(value)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

export default async function OrganizationsPage({ searchParams }: OrganizationsPageProps) {
  const params = await searchParams
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 255) : ''
  const caller = await getServerCaller()
  const data = await caller.organizations.list({ query, page: readPage(params.page) })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Organizations</h1>
        <p className="max-w-prose text-muted-foreground">
          Contacts grouped by the company they gave, latest activity first. To move someone, correct
          the company on their contact.
        </p>
      </div>
      <OrganizationsList data={data} query={query} />
    </div>
  )
}
