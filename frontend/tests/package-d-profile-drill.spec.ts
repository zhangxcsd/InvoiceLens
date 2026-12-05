import { expect, test, type Page } from '@playwright/test'
import { zhCN as t } from '../src/copy/zh-CN'

const profileUi = t.entityProfileUi
const drillUi = t.invoiceDetailDrillUi
const kpiUi = t.kpiHeaderDrillUi
const pagUi = t.dimDataTableUi
const dashUi = t.dwsDashboardUi

const TEST_ENTITY = '91310000MA1BBBBBBB'
const TEST_STAT_YEAR = '2026'
const TEST_SELLER = '91310000MA1AAAAAAA'

async function loginAsAdmin(page: Page, pathWithQuery = '/?nav=entity_profile') {
  await page.goto(pathWithQuery)
  await page.waitForLoadState('domcontentloaded')
  const quickLogin = page.getByRole('button', { name: t.login.demoOneClick })
  if (await quickLogin.isVisible().catch(() => false)) {
    await quickLogin.click()
  } else {
    await page.getByPlaceholder(t.login.accountPlaceholder).fill('')
    await page.getByPlaceholder(t.login.passwordPlaceholder).fill('')
    await page.getByRole('button', { name: t.login.submit, exact: true }).click()
  }
  await expect(page.getByRole('button', { name: t.common.logout })).toBeVisible({ timeout: 30_000 })
}

async function assertDrillPanelShell(page: Page, titleText: string) {
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByRole('heading', { level: 2, name: titleText })).toBeVisible()
  await expect(dialog.getByRole('button', { name: drillUi.closeBtn })).toBeVisible()
  await expect(dialog.locator('th').filter({ hasText: drillUi.colInvoiceNo })).toBeVisible()
  await expect(dialog.locator('th').filter({ hasText: drillUi.colDate })).toBeVisible()
  await expect(dialog.locator('th').filter({ hasText: drillUi.colSeller })).toBeVisible()

  const bodyCell = dialog.locator('tbody td').first()
  await expect(bodyCell).toBeVisible({ timeout: 30_000 })
  const cellText = (await bodyCell.textContent()) ?? ''
  expect([drillUi.emptyRows, pagUi.tableLoading].some((s) => cellText.includes(s)) || cellText.trim().length > 0).toBeTruthy()
}

async function mockOverviewSummary(page: Page) {
  await page.route('**/api/dws/overview/summary**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        total_net_jshj: 0,
        invoice_cnt: 0,
        output_net_jshj: 0,
        input_net_jshj: 0,
        supplier_cnt: 0,
        quality_issue_cnt: 0,
        avg_quality_score: 0,
        red_cnt: 0,
        cancel_cnt: 0,
      }),
    })
  })
}

async function mockSupplierTopOneRow(page: Page) {
  await page.route('**/api/dws/supplier/top**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        rows: [
          {
            supplier_id: TEST_SELLER,
            supplier_name: '测试销方A',
            net_jshj: 400,
            invoice_cnt: 2,
            amount_rank: 1,
            amount_ratio: 0.7,
            cumulative_ratio: 0.7,
            is_new_supplier: true,
          },
        ],
        total: 1,
      }),
    })
  })
}

test.describe('Entity profile page', () => {
  test('loads shell and empty-state hint without entity', async ({ page }) => {
    await loginAsAdmin(page, '/?nav=entity_profile')

    await expect(page.getByRole('heading', { name: profileUi.pageTitle })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(profileUi.filterTitle)).toBeVisible()
    await expect(page.getByText(profileUi.pickEntityHint)).toBeVisible()
  })

  test('accepts entity_id and stat_year from URL params', async ({ page }) => {
    await loginAsAdmin(
      page,
      `/?nav=entity_profile&stat_year=${TEST_STAT_YEAR}&entity_id=${TEST_ENTITY}`,
    )

    await expect(page.getByText(profileUi.pageTitle)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(profileUi.pickEntityHint)).toHaveCount(0)
    await expect(page.getByText(profileUi.filterTitle)).toBeVisible()
  })

  test('navigates from supplier_top via entity profile link', async ({ page }) => {
    await loginAsAdmin(
      page,
      `/?nav=supplier_top&stat_year=${TEST_STAT_YEAR}&entity_id=${TEST_ENTITY}`,
    )

    await expect(page.getByText(dashUi.supplierTopTitle)).toBeVisible({ timeout: 15_000 })
    const profileLink = page.getByRole('button', { name: `${t.sidebar.entityProfile} →` })
    await expect(profileLink).toBeVisible({ timeout: 15_000 })
    await profileLink.click()
    await page.waitForLoadState('domcontentloaded')

    const url = new URL(page.url())
    expect(url.searchParams.get('nav')).toBe('entity_profile')
    expect(url.searchParams.get('entity_id')).toBe(TEST_ENTITY)
    expect(url.searchParams.get('stat_year')).toBe(TEST_STAT_YEAR)
    await expect(page.getByText(profileUi.pageTitle)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(profileUi.pickEntityHint)).toHaveCount(0)
  })
})

test.describe('Invoice detail drill panel', () => {
  test('opens from overview_summary KPI drill button', async ({ page }) => {
    await mockOverviewSummary(page)
    await loginAsAdmin(page, `/?nav=overview_summary&stat_year=${TEST_STAT_YEAR}`)

    await expect(page.getByText(dashUi.overviewSummaryTitle)).toBeVisible({ timeout: 15_000 })
    const drillBtn = page.getByRole('button', { name: drillUi.drillFromSummary })
    await expect(drillBtn).toBeEnabled({ timeout: 30_000 })
    await drillBtn.click()

    await assertDrillPanelShell(page, drillUi.drillFromSummary)

    await page.getByRole('button', { name: drillUi.closeBtn }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('opens red and quality header lists from KPI cards', async ({ page }) => {
    await page.route('**/api/dws/overview/summary**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          total_net_jshj: 100,
          invoice_cnt: 4,
          output_net_jshj: 40,
          input_net_jshj: 60,
          supplier_cnt: 1,
          quality_issue_cnt: 3,
          avg_quality_score: 100,
          red_cnt: 2,
          cancel_cnt: 0,
        }),
      })
    })
    await page.route('**/api/dws/kpi-header/list**', async (route) => {
      const url = new URL(route.request().url())
      const slice = url.searchParams.get('slice')
      const orphan = slice === 'orphan_red'
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          total: orphan ? 1 : 2,
          role_hit_cnt: orphan ? 1 : 2,
          distinct_invoice_cnt: 1,
          unbalanced_role_hit_cnt: 2,
          orphan_role_hit_cnt: 1,
          rows: [
            {
              role_type: orphan ? '进项' : '销项',
              header_uuid: orphan ? 'H-ORPHAN' : 'H-RED',
              sdfphm: orphan ? 'ORPHAN-1' : 'RED-1',
              fpdm: '',
              fphm: '',
              kprq: '2025-03-02',
              fpzt: '正常',
              xfmc: '销方A',
              xfsbh: TEST_SELLER,
              gfmc: '购方B',
              gfsbh: TEST_ENTITY,
              net_jshj: orphan ? -5 : -50,
              jshj: orphan ? -5 : -50,
              is_balanced: orphan ? '平账' : '不平账',
              is_orphan_red: orphan,
            },
          ],
        }),
      })
    })
    await loginAsAdmin(page, `/?nav=overview_summary&stat_year=${TEST_STAT_YEAR}`)
    await expect(page.getByText(dashUi.overviewSummaryTitle)).toBeVisible({ timeout: 15_000 })

    const redCard = page.getByRole('button', { name: new RegExp(dashUi.kpiRedCnt) })
    await expect(redCard).toBeEnabled({ timeout: 30_000 })
    await redCard.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { level: 2, name: kpiUi.redTitle })).toBeVisible()
    await expect(dialog.getByText('RED-1')).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByText(kpiUi.doubleCountHint)).toBeVisible()
    await dialog.getByRole('button', { name: kpiUi.closeBtn }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    const qualityCard = page.getByRole('button', { name: new RegExp(dashUi.kpiQualityIssues) })
    await qualityCard.click()
    await expect(dialog.getByRole('heading', { level: 2, name: kpiUi.qualityTitle })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /不平账/ })).toBeVisible()
    await dialog.getByRole('button', { name: /孤立红票/ }).click()
    await expect(dialog.getByText('ORPHAN-1')).toBeVisible({ timeout: 15_000 })
  })

  test('opens from supplier_top row drill button', async ({ page }) => {
    await mockSupplierTopOneRow(page)
    await loginAsAdmin(
      page,
      `/?nav=supplier_top&stat_year=${TEST_STAT_YEAR}&entity_id=${TEST_ENTITY}`,
    )

    await expect(page.getByText(dashUi.supplierTopTitle)).toBeVisible({ timeout: 15_000 })
    const drillBtn = page.getByRole('button', { name: drillUi.drillFromSupplier })
    await expect(drillBtn).toBeVisible({ timeout: 30_000 })
    await drillBtn.click()

    await assertDrillPanelShell(page, drillUi.drillFromSupplier)
  })
})
