import { expect, test } from '@playwright/test'

// The seed has three open leads with an owner; other tests may change or add
// some, so these check what the page does, not how many leads it finds.
test.describe('Waiting longest', () => {
  test('opens from the leads list and lists open leads with their wait', async ({ page }) => {
    await page.goto('/leads')
    await expect(page.getByRole('columnheader', { name: 'Created' })).toBeVisible()
    await page.getByRole('link', { name: 'Waiting longest' }).click()
    await expect(page).toHaveURL(/\/leads\/waiting$/)

    const table = page.getByRole('table', { name: 'Open leads, longest wait first' })
    for (const name of ['Waiting', 'Lead', 'Source', 'Created', 'Owner', 'Open task', 'Status']) {
      await expect(table.getByRole('columnheader', { name, exact: true })).toBeVisible()
    }
    const firstRow = table.getByRole('row').nth(1)
    await expect(firstRow).toContainText(/\d+ (day|hour)s?|under 1 hour/)

    await firstRow.getByRole('link').click()
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { name: 'Lead Detail' })).toBeVisible()
  })

  test('each count opens the leads it counts', async ({ page }) => {
    for (const [label, filter] of [
      ['No owner', 'unassigned'],
      ['No activity yet', 'untouched'],
      ['Overdue task', 'overdue'],
    ] as const) {
      await page.goto('/leads/waiting')
      const filters = page.getByRole('navigation', { name: 'Filter open leads' })
      const link = filters.getByRole('link', { name: new RegExp(`^${label}`) })
      const count = Number((await link.innerText()).match(/\d+$/)?.[0])
      await link.click()
      await expect(page).toHaveURL(new RegExp(`filter=${filter}$`))
      await expect(link).toHaveAttribute('aria-current', 'true')
      // No header row to subtract when the view is empty: it says so instead.
      const rows = page.getByRole('table').getByRole('row')
      await expect(rows).toHaveCount(count === 0 ? 0 : Math.min(count, 50) + 1)
    }
  })

  test('an unknown filter or page falls back instead of failing', async ({ page }) => {
    const response = await page.goto('/leads/waiting?filter=nope&page=-3')
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('link', { name: /^All open/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })
})
