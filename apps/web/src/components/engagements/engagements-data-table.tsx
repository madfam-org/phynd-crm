'use client'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ColumnDef, FilterOption } from '@/components/ui/data-table'
import { DataTable } from '@/components/ui/data-table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ListLimitNote } from '@/components/ui/list-limit-note'
import { LIST_PAGE_SIZE } from '@/lib/list-page-size'
import { trpc } from '@/lib/trpc/client'
import type { AppRouter } from '@phynd/api'
import type { inferRouterOutputs } from '@trpc/server'
import Link from 'next/link'
import { useState } from 'react'
import { CreateClientProjectDialog } from './create-client-project-dialog'
import { CreateEngagementDialog } from './create-engagement-dialog'
import { DeleteEngagementDialog } from './delete-engagement-dialog'

type EngagementsListOutput = inferRouterOutputs<AppRouter>['engagements']['list']
type EngagementRow = EngagementsListOutput['items'][number]

interface EngagementsDataTableProps {
  initialData: EngagementsListOutput
}

const statusVariant: Record<
  string,
  'default' | 'success' | 'destructive' | 'secondary' | 'warning'
> = {
  active: 'default',
  completed: 'success',
  paused: 'warning',
  cancelled: 'destructive',
}

const STATUS_FILTERS: FilterOption[] = [
  { label: 'Active', value: 'active' },
  { label: 'Completed', value: 'completed' },
  { label: 'Paused', value: 'paused' },
  { label: 'Cancelled', value: 'cancelled' },
]

export function EngagementsDataTable({ initialData }: EngagementsDataTableProps) {
  const [deleteTarget, setDeleteTarget] = useState<EngagementRow | null>(null)

  const engagementsRouter = trpc.engagements as NonNullable<typeof trpc.engagements>
  const listEngagements = engagementsRouter.list as NonNullable<typeof engagementsRouter.list>

  const { data: engagementsData } = listEngagements.useQuery(
    { limit: LIST_PAGE_SIZE },
    { initialData, refetchInterval: 60_000 },
  )
  const engagements = engagementsData as EngagementsListOutput | undefined
  const rows = engagements?.items ?? []

  const columns: ColumnDef<EngagementRow>[] = [
    {
      id: 'projectName',
      header: 'Project',
      cell: (row) => (
        <Link href={`/engagements/${row.id}`} className="font-medium text-primary hover:underline">
          {row.projectName}
        </Link>
      ),
    },
    {
      id: 'contactName',
      header: 'Contact',
      cell: (row) => (
        <Link href={`/clients/${row.contactId}`} className="text-sm hover:underline">
          {row.contactName ?? '—'}
        </Link>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => <Badge variant={statusVariant[row.status] ?? 'default'}>{row.status}</Badge>,
    },
    {
      id: 'opportunityName',
      header: 'Opportunity',
      cell: (row) =>
        row.opportunityId && row.opportunityName ? (
          <Link
            href={`/opportunities/${row.opportunityId}`}
            className="text-sm text-primary hover:underline"
          >
            {row.opportunityName}
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
    {
      id: 'createdAt',
      header: 'Created',
      cell: (row) => (
        <span className="text-sm text-muted-foreground">
          {new Date(row.createdAt).toLocaleDateString()}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '',
      className: 'w-[50px]',
      cell: (row) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" onClick={(e) => e.stopPropagation()}>
              ...
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={`/engagements/${row.id}`}>View</Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-destructive"
              onSelect={(e) => {
                e.preventDefault()
                setDeleteTarget(row)
              }}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <CreateClientProjectDialog />
        <CreateEngagementDialog />
      </div>
      <DataTable
        columns={columns}
        data={rows}
        getRowKey={(row) => row.id}
        searchKey="projectName"
        searchPlaceholder="Search engagements..."
        filterKey="status"
        filterOptions={STATUS_FILTERS}
        tableLabel="Engagements"
      />
      <ListLimitNote page={engagements} noun="engagements" />
      {deleteTarget && (
        <DeleteEngagementDialog
          engagementId={deleteTarget.id}
          projectName={deleteTarget.projectName}
          contactId={deleteTarget.contactId}
          open={!!deleteTarget}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          onDeleted={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}
