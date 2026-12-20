import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import type { WaitingLead, WaitingLeadFilter, WaitingLeadsPage } from '@phynd/services'
import Link from 'next/link'
import { formatLeadDate, formatWait } from './lead-dates'

interface WaitingLeadsProps {
  data: WaitingLeadsPage
  filter: WaitingLeadFilter
  includeTest: boolean
  now: Date
}

const FILTERS: { id: WaitingLeadFilter; label: string; count: keyof WaitingLeadsPage['counts'] }[] =
  [
    { id: 'all', label: 'All open', count: 'total' },
    { id: 'unassigned', label: 'No owner', count: 'unassigned' },
    { id: 'untouched', label: 'No activity yet', count: 'untouched' },
    { id: 'overdue', label: 'Overdue task', count: 'overdue' },
  ]

const EMPTY: Record<WaitingLeadFilter, string> = {
  all: 'No open leads. New ones appear here as they arrive.',
  unassigned: 'Every open lead has an owner.',
  untouched: 'Someone has acted on every open lead.',
  overdue: 'No open lead has an overdue task.',
}

function viewHref(filter: WaitingLeadFilter, includeTest: boolean, page = 1): string {
  const params = new URLSearchParams()
  if (filter !== 'all') params.set('filter', filter)
  if (includeTest) params.set('tests', 'show')
  if (page > 1) params.set('page', String(page))
  const query = params.toString()
  return query ? `/leads/waiting?${query}` : '/leads/waiting'
}

const linkFocus =
  'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** The counts are the filters: each says how many leads it leaves and links to them. */
function FilterBar({ data, filter, includeTest }: Omit<WaitingLeadsProps, 'now'>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <nav aria-label="Filter open leads" className="flex flex-wrap gap-2">
        {FILTERS.map(({ id, label, count }) => (
          <Link
            key={id}
            href={viewHref(id, includeTest)}
            aria-current={id === filter ? 'true' : undefined}
            className={cn(
              'inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              id === filter
                ? 'border-primary bg-primary text-primary-foreground'
                : 'hover:bg-accent hover:text-accent-foreground',
            )}
          >
            {label}
            <span className="font-semibold tabular-nums">{data.counts[count]}</span>
          </Link>
        ))}
      </nav>
      <Link
        href={viewHref(filter, !includeTest)}
        className={cn(
          'text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground',
          linkFocus,
        )}
      >
        {includeTest ? 'Hide test entries' : 'Show test entries'}
      </Link>
    </div>
  )
}

function OpenTask({ task }: { task: WaitingLead['openTask'] }) {
  if (!task) return <span className="text-muted-foreground">No open task</span>
  return (
    <div className="space-y-1">
      <div className="max-w-64 truncate" title={task.title}>
        {task.title}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        {task.dueAt ? `Due ${formatLeadDate(task.dueAt)}` : 'No due date'}
        {task.overdue && (
          <Badge variant="error" className="text-red-700 dark:text-red-300">
            Overdue
          </Badge>
        )}
      </div>
    </div>
  )
}

function WaitingLeadRow({ lead, now }: { lead: WaitingLead; now: Date }) {
  return (
    <TableRow className="align-top">
      <TableCell className="whitespace-nowrap">
        <div className="font-semibold tabular-nums">{formatWait(lead.waitingSince, now)}</div>
        <div className="text-muted-foreground">
          {lead.lastActivityAt ? `since ${formatLeadDate(lead.lastActivityAt)}` : 'no activity yet'}
        </div>
      </TableCell>
      <TableCell>
        <Link
          href={`/leads/${lead.id}`}
          className={cn('font-medium underline-offset-4 hover:underline', linkFocus)}
        >
          {lead.contactName ?? `Lead ${lead.id.slice(0, 8)}`}
        </Link>
        {lead.company && <div className="text-muted-foreground">{lead.company}</div>}
      </TableCell>
      <TableCell>
        <div>{lead.source ?? '—'}</div>
        {lead.waitlist && <div className="text-muted-foreground">Waitlist, not a sale</div>}
      </TableCell>
      <TableCell className="whitespace-nowrap">{formatLeadDate(lead.createdAt)}</TableCell>
      <TableCell>
        {lead.ownerId ? (
          (lead.ownerName ?? 'Unknown user')
        ) : (
          <Badge variant="outline">No owner</Badge>
        )}
      </TableCell>
      <TableCell>
        <OpenTask task={lead.openTask} />
      </TableCell>
      <TableCell>{lead.status}</TableCell>
    </TableRow>
  )
}

function Pager({ data, filter, includeTest }: Omit<WaitingLeadsProps, 'now'>) {
  if (data.pageCount <= 1) return null
  const className = cn('text-sm font-medium underline underline-offset-4', linkFocus)
  return (
    <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
      {data.page > 1 && (
        <Link className={className} href={viewHref(filter, includeTest, data.page - 1)}>
          Longer waits
        </Link>
      )}
      <span className="tabular-nums text-muted-foreground">
        Page {data.page} of {data.pageCount}
      </span>
      {data.page < data.pageCount && (
        <Link className={className} href={viewHref(filter, includeTest, data.page + 1)}>
          Shorter waits
        </Link>
      )}
    </nav>
  )
}

/** Open leads by how long they have waited for a person, longest first. */
export function WaitingLeads({ data, filter, includeTest, now }: WaitingLeadsProps) {
  return (
    <div className="space-y-4">
      <FilterBar data={data} filter={filter} includeTest={includeTest} />
      {data.items.length === 0 ? (
        <p className="rounded-md border px-4 py-10 text-center text-sm text-muted-foreground">
          {EMPTY[filter]}
        </p>
      ) : (
        <div className="rounded-md border">
          <Table aria-label="Open leads, longest wait first">
            <TableHeader>
              <TableRow>
                <TableHead>Waiting</TableHead>
                <TableHead>Lead</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Open task</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((lead) => (
                <WaitingLeadRow key={lead.id} lead={lead} now={now} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager data={data} filter={filter} includeTest={includeTest} />
    </div>
  )
}
