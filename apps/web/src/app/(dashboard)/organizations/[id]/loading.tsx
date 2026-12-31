import { Skeleton } from '@/components/ui/skeleton'
import { TableSkeleton } from '@/components/ui/table-skeleton'

export default function OrganizationLoading() {
  return (
    <div className="space-y-6">
      <div>
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-2 h-8 w-72" />
      </div>
      <Skeleton className="h-24 w-full" />
      <TableSkeleton columns={7} rows={4} />
      <TableSkeleton columns={4} rows={4} />
    </div>
  )
}
