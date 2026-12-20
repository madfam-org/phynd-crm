import { cn } from '@/lib/utils'
import Link from 'next/link'

const VIEWS = [
  { id: 'all', label: 'All leads', href: '/leads' },
  { id: 'waiting', label: 'Waiting longest', href: '/leads/waiting' },
] as const

/** The two ways to read the leads: the list, and who has waited longest. */
export function LeadsNav({ current }: { current: (typeof VIEWS)[number]['id'] }) {
  return (
    <nav aria-label="Lead views" className="flex gap-6 border-b">
      {VIEWS.map((view) => (
        <Link
          key={view.id}
          href={view.href}
          aria-current={view.id === current ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-1 pb-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            view.id === current
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {view.label}
        </Link>
      ))}
    </nav>
  )
}
