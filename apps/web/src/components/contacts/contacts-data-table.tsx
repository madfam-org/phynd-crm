'use client'

import { Badge } from '@/components/ui/badge'
import { BulkActionsToolbar } from '@/components/ui/bulk-actions-toolbar'
import { Button } from '@/components/ui/button'
import type { ColumnDef } from '@/components/ui/data-table'
import { DataTable } from '@/components/ui/data-table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { exportToCsv } from '@/lib/csv-export'
import { trpc } from '@/lib/trpc/client'
import type { AppRouter } from '@phynd/api'
import { keepPreviousData } from '@tanstack/react-query'
import type { inferRouterOutputs } from '@trpc/server'
import { useEffect, useMemo, useState } from 'react'
import { CONTACTS_PAGE_SIZE } from './contacts-page-size'
import { CreateContactDialog } from './create-contact-dialog'
import { CustomerHealthBadge, CustomerStageBadge } from './customer-stage-badges'
import { DeleteContactDialog } from './delete-contact-dialog'
import { EditContactDialog } from './edit-contact-dialog'

type ContactsListOutput = inferRouterOutputs<AppRouter>['contacts']['list']
type ContactRow = ContactsListOutput['items'][number]

const SEARCH_DEBOUNCE_MS = 300

/** The server's search (`ContactsService.list`), for the rows already loaded. */
function matchesSearch(contact: ContactRow, text: string) {
  const needle = text.toLowerCase()
  return [contact.name, contact.email, contact.company].some((value) =>
    value?.toLowerCase().includes(needle),
  )
}

interface ContactsDataTableProps {
  /** The first page, loaded on the server with `CONTACTS_PAGE_SIZE`. */
  initialData: ContactsListOutput
}

export function ContactsDataTable({ initialData }: ContactsDataTableProps) {
  const contactsRouter = trpc.contacts as NonNullable<typeof trpc.contacts>
  const listContacts = contactsRouter.list as NonNullable<typeof contactsRouter.list>
  const [searchText, setSearchText] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchText])

  // The search runs on the server: it finds a contact on any page, loaded or not.
  const { data, fetchNextPage, hasNextPage, isError, isFetchingNextPage, isPlaceholderData } =
    listContacts.useInfiniteQuery(
      { limit: CONTACTS_PAGE_SIZE, query: search || undefined },
      {
        getNextPageParam: (page) => page.nextCursor,
        initialData: search ? undefined : { pages: [initialData], pageParams: [null] },
        placeholderData: keepPreviousData,
        refetchInterval: 120_000,
      },
    )
  const typed = searchText.trim()
  const isSearching = typed !== search || isPlaceholderData
  // Until the answer arrives, narrow the loaded rows, so that "Select all" never
  // takes contacts that the text already rules out.
  const contactItems = useMemo(() => {
    const loaded = data?.pages.flatMap((page) => page.items) ?? []
    return isSearching && typed ? loaded.filter((row) => matchesSearch(row, typed)) : loaded
  }, [data, isSearching, typed])
  const [editContact, setEditContact] = useState<ContactRow | null>(null)
  const [deleteContact, setDeleteContact] = useState<ContactRow | null>(null)
  // Whole rows, not ids: a selected contact may not be in the current search.
  const [selected, setSelected] = useState<Map<string | number, ContactRow>>(new Map())

  function handleSelectionChange(keys: Set<string | number>) {
    const loaded = new Map(contactItems.map((contact) => [contact.id, contact]))
    const next = new Map<string | number, ContactRow>()
    for (const key of keys) {
      const contact = loaded.get(String(key)) ?? selected.get(key)
      if (contact) next.set(key, contact)
    }
    setSelected(next)
  }

  function handleDeleted(id: string) {
    const next = new Map(selected)
    next.delete(id)
    setSelected(next)
  }

  function handleExport() {
    exportToCsv(
      [...selected.values()],
      [
        { key: 'id', header: 'ID' },
        { key: 'name', header: 'Name' },
        { key: 'email', header: 'Email' },
        { key: 'phone', header: 'Phone' },
        { key: 'company', header: 'Company' },
        { key: 'status', header: 'Status' },
        { key: 'lifecycleStage', header: 'Etapa' },
        { key: 'health', header: 'Pagos' },
      ],
      'contacts',
    )
  }

  const columns: ColumnDef<ContactRow>[] = [
    {
      id: 'name',
      header: 'Name',
      cell: (row) => <span className="font-medium">{row.name}</span>,
    },
    { id: 'email', header: 'Email', cell: (row) => row.email ?? '—' },
    { id: 'phone', header: 'Phone', cell: (row) => row.phone ?? '—' },
    { id: 'company', header: 'Company', cell: (row) => row.company ?? '—' },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => {
        const variant =
          row.status === 'active' ? 'success' : row.status === 'archived' ? 'secondary' : 'warning'
        return <Badge variant={variant}>{row.status}</Badge>
      },
    },
    {
      id: 'lifecycleStage',
      header: 'Etapa',
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1">
          <CustomerStageBadge stage={row.lifecycleStage} />
          <CustomerHealthBadge health={row.health} />
        </div>
      ),
    },
    {
      id: 'actions',
      header: '',
      className: 'w-[50px]',
      cell: (row) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              ...
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setEditContact(row)}>Edit</DropdownMenuItem>
            <DropdownMenuItem className="text-destructive" onClick={() => setDeleteContact(row)}>
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <BulkActionsToolbar
          selectedCount={selected.size}
          onExport={handleExport}
          showStatusAction={false}
        />
        <CreateContactDialog />
      </div>
      <div className="flex items-center gap-4">
        <Input
          type="search"
          aria-label="Search contacts by name, email or company"
          placeholder="Search by name, email or company..."
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          className="max-w-sm"
        />
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {isSearching && 'Searching...'}
        </p>
      </div>
      {isError && (
        <p role="alert" className="text-sm text-destructive">
          The contacts could not be loaded. Try again in a moment.
        </p>
      )}
      <DataTable
        columns={columns}
        data={contactItems}
        getRowKey={(row) => row.id}
        selectable
        onSelectionChange={handleSelectionChange}
      />
      {hasNextPage && !isSearching && (
        <div className="flex items-center gap-4">
          <p className="text-sm text-muted-foreground">
            This list shows {contactItems.length} contacts and there are more.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? 'Loading...' : 'Show more'}
          </Button>
        </div>
      )}
      {editContact && (
        <EditContactDialog
          contact={editContact}
          open={!!editContact}
          onOpenChange={(open) => !open && setEditContact(null)}
        />
      )}
      {deleteContact && (
        <DeleteContactDialog
          contactId={deleteContact.id}
          contactName={deleteContact.name}
          open={!!deleteContact}
          onOpenChange={(open) => !open && setDeleteContact(null)}
          onDeleted={handleDeleted}
        />
      )}
    </div>
  )
}
