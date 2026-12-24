import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, gotoDashboard, requireAuthBypass, test } from './fixtures/auth'

// One more than a page (LIST_PAGE_SIZE), so with the seed there is always a second page.
const PAGE_SIZE = 200
const EXTRA_CONTACTS = PAGE_SIZE + 1

interface Contact {
  id: string
  name: string
  email: string | null
  company: string | null
}

async function createContacts(request: APIRequestContext, contacts: Omit<Contact, 'id'>[]) {
  const response = await request.post('/api/trpc/contacts.bulkCreate', { data: { json: contacts } })
  expect(response.ok(), `contacts.bulkCreate: ${response.status()}`).toBe(true)
  return (await response.json()).result.data.json as Contact[]
}

/** One batched request: a request per contact would use up the API rate limit. */
async function deleteContacts(request: APIRequestContext, ids: string[]) {
  const response = await request.post(
    `/api/trpc/${ids.map(() => 'contacts.delete').join(',')}?batch=1`,
    { data: Object.fromEntries(ids.map((id, i) => [i, { json: { id } }])) },
  )
  expect(response.ok(), `contacts.delete: ${response.status()}`).toBe(true)
}

async function listContacts(request: APIRequestContext, cursor?: string) {
  const input = encodeURIComponent(JSON.stringify({ json: { limit: PAGE_SIZE, cursor } }))
  const response = await request.get(`/api/trpc/contacts.list?input=${input}`)
  expect(response.ok()).toBe(true)
  return (await response.json()).result.data.json as {
    items: Contact[]
    nextCursor: string | null
  }
}

function contactRow(page: Page, contact: Contact) {
  return page.getByRole('row').filter({ hasText: contact.email ?? contact.name })
}

test.describe('Contacts past the first page', () => {
  const run = `e2e-${Date.now()}`
  let created: Contact[] = []
  let hidden: Contact

  test.beforeAll(async ({ request }) => {
    requireAuthBypass()
    created = await createContacts(
      request,
      Array.from({ length: EXTRA_CONTACTS }, (_, i) => ({
        name: `Persona Ficticia ${run} ${i}`,
        email: `persona-${i}@${run}.example.com`,
        company: `Empresa ${run}`,
      })),
    )
    const first = await listContacts(request)
    expect(first.nextCursor).not.toBeNull()
    const second = await listContacts(request, first.nextCursor ?? undefined)
    const found = second.items.find((contact) => contact.email?.endsWith(`@${run}.example.com`))
    if (!found) throw new Error('No created contact landed past the first page')
    hidden = found
  })

  test.afterAll(async ({ request }) => {
    const ids = created.map(({ id }) => id)
    for (let i = 0; i < ids.length; i += 100) await deleteContacts(request, ids.slice(i, i + 100))
  })

  test('says there are more, and shows them on request', async ({ page }) => {
    await gotoDashboard(page, '/contacts')
    await expect(page.getByText(`This list shows ${PAGE_SIZE} contacts`)).toBeVisible()
    await expect(contactRow(page, hidden)).toHaveCount(0)

    await page.getByRole('button', { name: 'Show more' }).click()
    await expect(contactRow(page, hidden)).toBeVisible()
  })

  test('finds one by email and exports it after the search is cleared', async ({ page }) => {
    await gotoDashboard(page, '/contacts')
    const search = page.getByLabel('Search contacts by name, email or company')
    await search.fill(hidden.email ?? '')
    await expect(contactRow(page, hidden)).toBeVisible()
    await expect(page.getByRole('row')).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0)

    await page.getByLabel(`Select row ${hidden.id}`).click()
    await search.fill('')
    await expect(contactRow(page, hidden)).toHaveCount(0)
    await expect(page.getByText('1 selected')).toBeVisible()

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export CSV' }).click()
    const csv = await readFile(await (await download).path(), 'utf8')
    expect(csv).toContain(hidden.id)
    expect(csv.trim().split('\n')).toHaveLength(2)
  })

  test('counts them in the dashboard total', async ({ page }) => {
    await gotoDashboard(page, '/overview')
    const total = page.getByText('Total contacts').locator('xpath=preceding-sibling::div[1]')
    expect(Number(await total.textContent())).toBeGreaterThan(PAGE_SIZE)
  })

  test('can be chosen for a new quote with the keyboard', async ({ page }) => {
    await page.route('**/api/trpc/quotes.create*', (route) => route.abort())
    await gotoDashboard(page, '/quotes')
    await page.getByRole('button', { name: 'Create Quote' }).click()
    const dialog = page.getByRole('dialog')
    const contact = dialog.getByRole('combobox', { name: 'Contact' })
    await contact.focus()
    await page.keyboard.press('ArrowDown')
    await expect(dialog.getByRole('option').first()).toBeVisible()
    await expect(dialog.getByText('There are more contacts.')).toBeVisible()

    await page.keyboard.type('nobody has this name')
    await expect(dialog.getByText('No contacts match')).toBeVisible()
    await contact.fill(hidden.email ?? '')
    await expect(dialog.getByRole('option')).toHaveCount(1)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('button', { name: `Change: ${hidden.name}` })).toBeFocused()

    await dialog.getByLabel('Quote Number').fill('E2E-CONTACT')
    const request = page.waitForRequest('**/api/trpc/quotes.create*')
    await dialog.getByRole('button', { name: 'Create' }).click()
    expect((await request).postData()).toContain(hidden.id)
  })
})

test('a long contact name does not stretch the dialog on a phone', async ({ page, request }) => {
  requireAuthBypass()
  const name = `Constanza Maximiliana de la Fuente y Rodríguez-Echeverría ${Date.now()}`
  const [contact] = await createContacts(request, [
    { name, email: 'constanza@example.com', company: 'Empresa Ejemplo' },
  ])
  if (!contact) throw new Error('The contact was not created')
  try {
    await page.setViewportSize({ width: 375, height: 700 })
    await gotoDashboard(page, '/cases')
    await page.getByRole('button', { name: 'Abrir caso' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'Contacto' }).fill(name)
    await dialog.getByRole('option').click()
    // Reachable only while the dialog is as wide as the screen.
    await dialog.getByRole('button', { name: `Cambiar: ${name}` }).click()
    await expect(dialog.getByRole('combobox', { name: 'Contacto' })).toBeFocused()
  } finally {
    await deleteContacts(request, [contact.id])
  }
})
