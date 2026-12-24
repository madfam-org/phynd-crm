interface SearchableContact {
  name: string
  email: string | null
  company: string | null
}

/** The server's contact search (`ContactsService.list`), for rows already loaded. */
export function matchesContactSearch(contact: SearchableContact, text: string) {
  const needle = text.toLowerCase()
  return [contact.name, contact.email, contact.company].some((value) =>
    value?.toLowerCase().includes(needle),
  )
}
