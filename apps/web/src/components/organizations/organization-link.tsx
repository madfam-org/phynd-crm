import { cn } from '@/lib/utils'
import Link from 'next/link'

interface OrganizationLinkProps {
  company: string
  /** Null when the company text names no organization («n/a», «independiente»). */
  companyKey: string | null
  className?: string
}

/** A company name that opens its organization, or the plain text when it has none. */
export function OrganizationLink({ company, companyKey, className }: OrganizationLinkProps) {
  if (!companyKey) return <>{company}</>
  return (
    <Link
      href={`/organizations/${companyKey}`}
      className={cn(
        'rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {company}
    </Link>
  )
}
