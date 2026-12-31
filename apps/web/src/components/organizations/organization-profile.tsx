import {
  CustomerHealthBadge,
  CustomerStageBadge,
} from '@/components/contacts/customer-stage-badges'
import { formatLeadDate } from '@/components/leads/lead-dates'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { OrganizationDetail, PlanChange } from '@phynd/services'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { count, formatDay, formatDuration } from './format'

const PLAN_CHANGE_LABELS: Record<PlanChange, string> = {
  started: 'Started',
  changed: 'Changed plan',
  paused: 'Paused',
  resumed: 'Resumed',
  cancelled: 'Cancelled',
  expired: 'Expired',
}

function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <Link
      href={`/clients/${id}`}
      className="rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </Link>
  )
}

interface SectionProps {
  title: string
  columns: string[]
  /** What to say when there is nothing. */
  empty: string
  shown: number
  total: number
  children: ReactNode
}

function Section({ title, columns, empty, shown, total, children }: SectionProps) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        {shown < total && (
          <p className="text-sm tabular-nums text-muted-foreground">
            The newest {shown} of {total}
          </p>
        )}
      </div>
      {shown === 0 ? (
        <p className="rounded-md border px-4 py-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="rounded-md border">
          <Table aria-label={title}>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <TableHead key={column}>{column}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>{children}</TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}

function Fact({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
      {note && <dd className="text-sm text-muted-foreground">{note}</dd>}
    </div>
  )
}

function timeNote({ pages, timedPages }: OrganizationDetail['visits']): string {
  if (pages === 0) return 'no visits yet'
  if (timedPages === pages) return `on ${count(pages, 'page')}`
  return `measured on ${timedPages} of ${count(pages, 'page')}`
}

/** Everything the people of one organization have said and opened. */
export function OrganizationProfile({ organization }: { organization: OrganizationDetail }) {
  const { people, requests, plans, visits } = organization
  const requestTotal = people.reduce((sum, person) => sum + person.requests, 0)
  const personDays = people.reduce((sum, person) => sum + person.days, 0)
  const customers = people.filter((person) => person.lifecycleStage === 'customer').length

  return (
    <div className="space-y-8">
      <dl className="grid gap-4 rounded-lg border bg-card p-6 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="People" value={people.length} note={count(customers, 'customer')} />
        <Fact label="Requests" value={requestTotal} />
        <Fact label="Days with a visit" value={visits.days} />
        <Fact
          label="Time on our pages"
          value={formatDuration(visits.seconds)}
          note={timeNote(visits)}
        />
      </dl>

      <Section
        title="People"
        columns={['Person', 'Etapa', 'Requests', 'Days', 'Time', 'Last visit', 'Owner']}
        empty="No people."
        shown={people.length}
        total={people.length}
      >
        {people.map((person) => (
          <TableRow key={person.id}>
            <TableCell>
              <PersonLink id={person.id} name={person.name} />
              {person.email && (
                <div
                  className="max-w-40 truncate text-muted-foreground sm:max-w-80"
                  title={person.email}
                >
                  {person.email}
                </div>
              )}
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap items-center gap-1">
                <CustomerStageBadge stage={person.lifecycleStage} />
                <CustomerHealthBadge health={person.health} />
              </div>
            </TableCell>
            <TableCell className="tabular-nums">{person.requests}</TableCell>
            {person.visitsRefused ? (
              <TableCell colSpan={3} className="text-muted-foreground">
                Asked us not to link their visits
              </TableCell>
            ) : (
              <>
                <TableCell className="tabular-nums">{person.days}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">
                  {formatDuration(person.seconds)}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {person.lastVisitAt ? formatLeadDate(person.lastVisitAt) : '—'}
                </TableCell>
              </>
            )}
            <TableCell>{person.ownerName ?? '—'}</TableCell>
          </TableRow>
        ))}
      </Section>

      <Section
        title="Requests"
        columns={['Date', 'Person', 'Source', 'Status']}
        empty="None of these people has asked for anything yet."
        shown={requests.length}
        total={requestTotal}
      >
        {requests.map((request) => (
          <TableRow key={request.id}>
            <TableCell className="whitespace-nowrap">
              <Link
                href={`/leads/${request.id}`}
                className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {formatLeadDate(request.createdAt)}
              </Link>
            </TableCell>
            <TableCell>
              <PersonLink id={request.contactId} name={request.contactName} />
            </TableCell>
            <TableCell>{request.source ?? '—'}</TableCell>
            <TableCell>{request.status}</TableCell>
          </TableRow>
        ))}
      </Section>

      <Section
        title="Plans"
        columns={['Date', 'Person', 'Plan', 'What happened']}
        empty="None of these people has started a plan yet."
        shown={plans.length}
        total={plans.length}
      >
        {plans.map((plan) => (
          <TableRow key={plan.id}>
            <TableCell className="whitespace-nowrap">{formatLeadDate(plan.at)}</TableCell>
            <TableCell>
              <PersonLink id={plan.contactId} name={plan.contactName} />
            </TableCell>
            <TableCell>{plan.planId ?? 'Not named'}</TableCell>
            <TableCell>{PLAN_CHANGE_LABELS[plan.change]}</TableCell>
          </TableRow>
        ))}
      </Section>

      <Section
        title="Days and time"
        columns={['Day', 'Person', 'Product', 'Pages', 'Time']}
        empty="No visits are linked to these people. A visit is linked once the person signs in or sends a form."
        shown={visits.recent.length}
        total={Math.max(visits.recent.length, personDays)}
      >
        {visits.recent.map((day) => (
          <TableRow key={`${day.day}:${day.contactId}:${day.product}`}>
            <TableCell className="whitespace-nowrap">{formatDay(day.day)}</TableCell>
            <TableCell>
              <PersonLink id={day.contactId} name={day.contactName} />
            </TableCell>
            <TableCell>{day.product}</TableCell>
            <TableCell className="tabular-nums">{day.pages}</TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">
              {formatDuration(day.seconds)}
            </TableCell>
          </TableRow>
        ))}
      </Section>
    </div>
  )
}
