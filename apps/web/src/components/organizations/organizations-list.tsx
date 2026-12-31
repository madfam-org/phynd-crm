import { formatLeadDate } from '@/components/leads/lead-dates'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { OrganizationsPage } from '@phynd/services'
import Link from 'next/link'
import { OrganizationLink } from './organization-link'

interface OrganizationsListProps {
  data: OrganizationsPage
  query: string
}

function pageHref(query: string, page: number): string {
  const params = new URLSearchParams()
  if (query) params.set('q', query)
  if (page > 1) params.set('page', String(page))
  const search = params.toString()
  return search ? `/organizations?${search}` : '/organizations'
}

const pagerLink =
  'rounded-sm font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function OrganizationsList({ data, query }: OrganizationsListProps) {
  return (
    <div className="space-y-4">
      <form action="/organizations" className="flex max-w-md items-center gap-2">
        <Input
          type="search"
          name="q"
          defaultValue={query}
          maxLength={255}
          aria-label="Search organizations by name"
          placeholder="Search by name..."
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      {data.items.length === 0 ? (
        <p className="rounded-md border px-4 py-10 text-center text-sm text-muted-foreground">
          {query
            ? `No organization matches “${query}”.`
            : 'No organizations yet. One appears here as soon as a contact has a company.'}
        </p>
      ) : (
        <div className="rounded-md border">
          <Table aria-label="Organizations, latest activity first">
            <TableHeader>
              <TableRow>
                <TableHead>Organization</TableHead>
                <TableHead className="text-right">People</TableHead>
                <TableHead className="text-right">Customers</TableHead>
                <TableHead className="text-right">Requests</TableHead>
                <TableHead className="pl-8">Last activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((organization) => (
                <TableRow key={organization.id}>
                  <TableCell>
                    <OrganizationLink
                      company={organization.name}
                      companyKey={organization.id}
                      className="font-medium"
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{organization.people}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {organization.customers}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{organization.requests}</TableCell>
                  <TableCell className="whitespace-nowrap pl-8">
                    {organization.lastActivityAt
                      ? formatLeadDate(organization.lastActivityAt)
                      : 'None yet'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data.pageCount > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
          {data.page > 1 && (
            <Link className={pagerLink} href={pageHref(query, data.page - 1)}>
              Previous
            </Link>
          )}
          <span className="tabular-nums text-muted-foreground">
            Page {data.page} of {data.pageCount}
          </span>
          {data.page < data.pageCount && (
            <Link className={pagerLink} href={pageHref(query, data.page + 1)}>
              Next
            </Link>
          )}
        </nav>
      )}
    </div>
  )
}
