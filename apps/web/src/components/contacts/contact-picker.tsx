'use client'

import { Input } from '@/components/ui/input'
import { LIST_PAGE_SIZE } from '@/lib/list-page-size'
import { trpc } from '@/lib/trpc/client'
import { cn } from '@/lib/utils'
import type { AppRouter } from '@phynd/api'
import { keepPreviousData } from '@tanstack/react-query'
import type { inferRouterOutputs } from '@trpc/server'
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { matchesContactSearch } from './matches-contact-search'

type ContactsListOutput = inferRouterOutputs<AppRouter>['contacts']['list']
type ContactOption = ContactsListOutput['items'][number]

const SEARCH_DEBOUNCE_MS = 300

export interface PickedContact {
  id: string
  name: string
}

export interface ContactPickerLabels {
  placeholder: string
  change: string
  loading: string
  empty: string
  error: string
  more: string
}

const ENGLISH_LABELS: ContactPickerLabels = {
  placeholder: 'Type a name, email or company',
  change: 'Change',
  loading: 'Searching…',
  empty: 'No contacts match',
  error: 'The contacts could not be loaded. Try again in a moment.',
  more: 'There are more contacts. Type to find one.',
}

interface ContactPickerProps {
  id?: string
  /** Only where no `<Label htmlFor>` names the field. */
  'aria-label'?: string
  value: PickedContact | null
  onChange: (contact: PickedContact | null) => void
  /** Contacts that must not be offered, such as the ones already added. */
  excludeIds?: ReadonlySet<string>
  labels?: ContactPickerLabels
  /** Where the list opens. Use `top` for a field near the end of a dialog. */
  side?: 'top' | 'bottom'
}

/**
 * Pick a contact by typing part of its name, email or company. The search runs
 * on the server, so every contact can be found, not only the first page.
 */
export function ContactPicker({ value, onChange, ...props }: ContactPickerProps) {
  // Picking swaps the text box for the chosen name, and back. The part that
  // appears then takes the focus, which would otherwise be lost. A change that
  // came from outside, such as a form that empties itself, leaves the focus alone.
  const [lastChange, setLastChange] = useState<{ contact: PickedContact | null }>()
  const takesFocus = lastChange !== undefined && lastChange.contact?.id === value?.id
  const change = (contact: PickedContact | null) => {
    setLastChange({ contact })
    onChange(contact)
  }

  return value ? (
    <ChosenContact
      autoFocus={takesFocus}
      contact={value}
      label={(props.labels ?? ENGLISH_LABELS).change}
      onClear={() => change(null)}
    />
  ) : (
    <ContactSearch {...props} autoFocus={takesFocus} onPick={change} />
  )
}

function ChosenContact({
  autoFocus,
  contact,
  label,
  onClear,
}: {
  autoFocus: boolean
  contact: PickedContact
  label: string
  onClear: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useFocusOnMount(ref, autoFocus)

  return (
    // No width of its own: a long name must not stretch the dialog around it.
    <div className="flex min-h-9 w-0 min-w-full items-center justify-between gap-3 rounded-md border px-3 py-1 text-sm">
      <span className="min-w-0 truncate font-medium">{contact.name}</span>
      <button
        ref={ref}
        type="button"
        className="shrink-0 rounded-sm py-1 text-xs text-muted-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${label}: ${contact.name}`}
        onClick={onClear}
      >
        {label}
      </button>
    </div>
  )
}

function ContactSearch({
  id,
  'aria-label': ariaLabel,
  autoFocus,
  excludeIds,
  labels = ENGLISH_LABELS,
  onPick,
  side = 'bottom',
}: Omit<ContactPickerProps, 'value' | 'onChange'> & {
  autoFocus: boolean
  onPick: (contact: PickedContact) => void
}) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  useFocusOnMount(inputRef, autoFocus)
  const [text, setText] = useState('')
  const [isOpen, setIsOpen] = useState(autoFocus)
  const [activeIndex, setActiveIndex] = useState(-1)
  const typed = text.trim()
  const { options, isSearching, message } = useContactOptions(typed, isOpen, labels, excludeIds)
  const activeOption = options[activeIndex]
  const activeId = activeOption && `${listId}-${activeOption.id}`

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  function close() {
    setIsOpen(false)
    setActiveIndex(-1)
    setText('')
  }

  function moveActive(step: 1 | -1) {
    if (!isOpen) return setIsOpen(true)
    if (options.length === 0) return
    const from = activeIndex < 0 && step < 0 ? 0 : activeIndex
    setActiveIndex((from + step + options.length) % options.length)
  }

  function pickWithEnter() {
    const onlyMatch = typed && !isSearching && options.length === 1 ? options[0] : undefined
    const contact = activeOption ?? onlyMatch
    if (contact) onPick({ id: contact.id, name: contact.name })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const action = {
      ArrowDown: () => moveActive(1),
      ArrowUp: () => moveActive(-1),
      Enter: pickWithEnter,
    }[event.key]
    if (!action) return
    // Enter never submits the form: typed text is not a choice yet.
    event.preventDefault()
    action()
  }

  return (
    <div className="relative">
      <Input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        autoComplete="off"
        maxLength={255}
        placeholder={labels.placeholder}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setActiveIndex(-1)
          setIsOpen(true)
        }}
        onClick={() => setIsOpen(true)}
        onKeyDown={handleKeyDown}
        // Text that was not picked must not look like a chosen contact.
        onBlur={close}
      />
      {isOpen && (
        <div
          className={cn(
            'absolute z-50 w-full rounded-md border bg-popover text-popover-foreground shadow-md',
            side === 'top' ? 'bottom-full mb-1' : 'top-full mt-1',
          )}
          // Keeps the focus in the text box, so the list stays open for the click.
          onMouseDown={(event) => event.preventDefault()}
        >
          <div
            id={listId}
            // biome-ignore lint/a11y/useSemanticElements: a native <select> cannot search
            role="listbox"
            aria-label={labels.placeholder}
            tabIndex={-1}
            className={cn('max-h-60 overflow-y-auto', options.length > 0 && 'p-1')}
          >
            {options.map((contact, index) => (
              <ContactOptionRow
                key={contact.id}
                id={`${listId}-${contact.id}`}
                contact={contact}
                isActive={index === activeIndex}
                onPick={onPick}
              />
            ))}
          </div>
          <p
            aria-live="polite"
            className={cn(
              'px-3 text-sm text-muted-foreground',
              message ? 'py-2' : 'sr-only',
              options.length > 0 && 'border-t text-xs',
            )}
          >
            {message}
          </p>
        </div>
      )}
    </div>
  )
}

function ContactOptionRow({
  contact,
  id,
  isActive,
  onPick,
}: {
  contact: ContactOption
  id: string
  isActive: boolean
  onPick: (contact: PickedContact) => void
}) {
  const detail = [contact.email, contact.company].filter(Boolean).join(' · ')
  return (
    <button
      id={id}
      type="button"
      // biome-ignore lint/a11y/useSemanticElements: a native <option> cannot show two lines
      role="option"
      aria-selected={isActive}
      tabIndex={-1}
      className={cn(
        'flex w-full flex-col rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent',
        isActive && 'bg-accent',
      )}
      onClick={() => onPick({ id: contact.id, name: contact.name })}
    >
      <span className="w-full truncate font-medium">{contact.name}</span>
      {detail && <span className="w-full truncate text-xs text-muted-foreground">{detail}</span>}
    </button>
  )
}

/** The contacts to offer for the typed text, and what to say about them. */
function useContactOptions(
  typed: string,
  enabled: boolean,
  labels: ContactPickerLabels,
  excludeIds: ReadonlySet<string> | undefined,
) {
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const contactsRouter = trpc.contacts as NonNullable<typeof trpc.contacts>
  const listContacts = contactsRouter.list as NonNullable<typeof contactsRouter.list>
  const { data, isError, isPlaceholderData } = listContacts.useQuery(
    { limit: LIST_PAGE_SIZE, query: search || undefined },
    { enabled, placeholderData: keepPreviousData },
  )
  const page = data as ContactsListOutput | undefined
  const isSearching = typed !== search || isPlaceholderData || !page
  const options = useMemo(
    () =>
      (page?.items ?? [])
        .filter((contact) => !excludeIds?.has(contact.id))
        // Until the answer arrives, narrow the rows already here.
        .filter((contact) => !isSearching || matchesContactSearch(contact, typed))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [page, excludeIds, isSearching, typed],
  )

  function getMessage() {
    if (isError) return labels.error
    if (options.length > 0) return page?.hasMore && !isSearching ? labels.more : null
    return isSearching ? labels.loading : labels.empty
  }

  return { options, isSearching, message: getMessage() }
}

function useFocusOnMount(ref: React.RefObject<HTMLElement | null>, enabled: boolean) {
  // Only when it appears: `enabled` never changes while it is on screen.
  useEffect(() => {
    if (enabled) ref.current?.focus()
  }, [ref, enabled])
}
