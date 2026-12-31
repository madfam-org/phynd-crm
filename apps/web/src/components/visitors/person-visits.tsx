import { formatLeadMoment } from '@/components/leads/lead-dates'
import { count, formatDuration } from '@/components/organizations/format'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { PersonVisit, PersonVisits } from '@phynd/services'

/** «12 s», and from one minute as on an organization's page: «3 min», «1 h 12 min». */
function formatPageTime(seconds: number | null): string {
  return seconds !== null && seconds < 60 ? `${seconds} s` : formatDuration(seconds)
}

/** The page's own address without its site, or what was searched there. Never a link: a product sent it. */
export function pageLabel(url: string, title: string | null): string {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return title ?? url
  const { pathname, searchParams } = new URL(url)
  const search = searchParams.get('q')
  if (search) return `Searched «${search}»`
  try {
    return decodeURI(pathname)
  } catch {
    return pathname
  }
}

/** «MX» → «Mexico», «es-MX» → «Mexican Spanish»; the code itself when it is not one. */
function codeName(code: string, type: 'region' | 'language'): string {
  try {
    return new Intl.DisplayNames('en', { type }).of(code) ?? code
  } catch {
    return code
  }
}

const siteName = (url: string) =>
  URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : url

/** Label and value for what is known of a visit, in display order. */
function visitFacts(visit: PersonVisit): [label: string, value: string][] {
  const device = [visit.deviceType, visit.browser, visit.os].filter(Boolean).join(', ')
  const place = [visit.ipCity, visit.ipCountry && codeName(visit.ipCountry, 'region')]
  const facts: [string, string][] = [
    ['Device', device.charAt(0).toUpperCase() + device.slice(1)],
    ['Country', place.filter(Boolean).join(', ')],
    ['Language', visit.language ? codeName(visit.language, 'language') : ''],
    ['Came from', visit.referrer ? siteName(visit.referrer) : ''],
    ['Campaign', [visit.utmSource, visit.utmMedium, visit.utmCampaign].filter(Boolean).join(' / ')],
  ]
  return facts.filter(([, value]) => value !== '')
}

function Visit({ visit }: { visit: PersonVisit }) {
  const { pages, pageCount, seconds } = visit
  const time = seconds === null ? '' : `, ${formatPageTime(seconds)}`
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h4 className="font-medium capitalize">{visit.product}</h4>
        <p className="text-sm tabular-nums text-muted-foreground">
          {count(pageCount, 'page')}
          {time}
          {pages.length > 0 && pages.length < pageCount && ` · the newest ${pages.length} shown`}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {visitFacts(visit).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {pages.length > 0 && (
        <div className="rounded-md border">
          <Table aria-label={`Pages opened on ${visit.product}`}>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-24">When</TableHead>
                <TableHead className="w-full">Page</TableHead>
                <TableHead>Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pages.map((page) => (
                <TableRow key={page.id}>
                  <TableCell className="tabular-nums sm:whitespace-nowrap">
                    {formatLeadMoment(page.viewedAt)}
                  </TableCell>
                  <TableCell className="[overflow-wrap:anywhere]">
                    {pageLabel(page.url, page.title)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {formatPageTime(page.seconds)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}

/** Card with what a person opened on our products, newest first. */
export function PersonVisitsCard({ data }: { data: PersonVisits }) {
  return (
    <div className="rounded-lg border bg-card p-6">
      <h3 className="mb-4 text-lg font-semibold">Visits</h3>
      {data.visits.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {data.refused
            ? 'This person asked us not to link their visits.'
            : 'No visits are linked to this person. A visit is linked once they send a form or sign in.'}
        </p>
      ) : (
        <div className="space-y-8">
          {data.visits.map((visit) => (
            <Visit key={visit.id} visit={visit} />
          ))}
        </div>
      )}
    </div>
  )
}
