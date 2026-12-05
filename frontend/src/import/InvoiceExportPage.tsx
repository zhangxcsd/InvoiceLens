import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../components/Card'
import { LicenseGateBanner } from '../components/LicenseGateBanner'
import { PrototypePageHeader } from '../components/PrototypePageHeader'
import {
  fetchExportInvoicesCount,
  fetchExportInvoicesMeta,
  fetchLevel1EnterpriseYearList,
  fetchLevel1EnterpriseYearMembers,
  postExportInvoices,
  type InvoiceExportMemberMode,
  type InvoiceExportParams,
  type InvoiceExportPartySide,
  type Level1EnterpriseYearMemberRow,
  type Level1EnterpriseYearRow,
} from '../config/localApi'
import { zhCN as t } from '../copy/zh-CN'
import type { NavKey } from '../types'
import { navigateWithQuery, readNavQueryParams } from '../utils/navHelpers'
import { useLicense } from '../settings/useLicense'

function normTax(v: string): string {
  return v.replace(/[\s-]+/g, '').toUpperCase()
}

/** 导出范围：集团本部始终置顶纳入（花名册无下属时也可导出本部）。 */
function withGroupHeadquarters(
  rows: Level1EnterpriseYearMemberRow[],
  group: Level1EnterpriseYearRow | undefined,
  groupId: string,
): Level1EnterpriseYearMemberRow[] {
  const gid = normTax(groupId)
  if (!gid) return rows
  const hqName = (group?.level1_enterprise_name || '').trim() || gid
  const idx = rows.findIndex((m) => normTax(m.enterprise_id) === gid)
  if (idx >= 0) {
    const existing = rows[idx]
    const hq: Level1EnterpriseYearMemberRow = {
      ...existing,
      enterprise_id: gid,
      enterprise_name: (existing.enterprise_name || '').trim() || hqName,
      is_member: true,
      is_group_hq: true,
    }
    return [hq, ...rows.filter((_, i) => i !== idx)]
  }
  return [
    {
      enterprise_id: gid,
      enterprise_name: hqName,
      is_member: true,
      is_group_hq: true,
      state_investor: hqName,
      state_investor_unified_credit_code: gid,
    },
    ...rows,
  ]
}

export function InvoiceExportPage(props: { onNav?: (k: NavKey) => void }) {
  const ui = t.invoiceExportUi
  const license = useLicense()
  const initialQuery = useMemo(() => readNavQueryParams(), [])
  const sellerTaxNo = initialQuery.seller_tax_no?.trim() || ''
  const urlEntityId = initialQuery.entity_id?.trim() || ''

  const [rosterYears, setRosterYears] = useState<string[]>([])
  const [rosterYear, setRosterYear] = useState('')
  const [groups, setGroups] = useState<Level1EnterpriseYearRow[]>([])
  const [groupId, setGroupId] = useState('')
  const [memberMode, setMemberMode] = useState<InvoiceExportMemberMode>('all')
  const [members, setMembers] = useState<Level1EnterpriseYearMemberRow[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [memberFilter, setMemberFilter] = useState('')
  const [partySide, setPartySide] = useState<InvoiceExportPartySide>('both')
  const [dateFrom, setDateFrom] = useState(initialQuery.date_from ?? '')
  const [dateTo, setDateTo] = useState(initialQuery.date_to ?? '')
  const [fpzt, setFpzt] = useState(initialQuery.fpzt ?? '全部')
  const [format, setFormat] = useState<'csv' | 'xlsx'>('csv')
  const [statusOptions, setStatusOptions] = useState<string[]>(['全部'])
  const [totalHeaders, setTotalHeaders] = useState(0)
  const [rowsPerFile, setRowsPerFile] = useState(1_000_000)
  const [previewCount, setPreviewCount] = useState<number | null>(null)
  const [previewFiles, setPreviewFiles] = useState<number | null>(null)
  const [previewMsg, setPreviewMsg] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [groupsLoading, setGroupsLoading] = useState(false)
  const [membersLoading, setMembersLoading] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const exportAllowed = license.exportAllowed
  const licenseHint = license.trialHint

  const openRelatedDim = (nav: NavKey) => {
    if (!props.onNav) return
    navigateWithQuery(props.onNav, nav, {
      stat_year: rosterYear || undefined,
    })
  }

  const flagContextHint = useMemo(() => {
    if (!sellerTaxNo) return null
    return ui.flagContextSellerHint.replace('{id}', sellerTaxNo)
  }, [sellerTaxNo, ui])

  const activeMembers = useMemo(() => members.filter((m) => m.is_member !== false), [members])

  const filteredMembers = useMemo(() => {
    const kw = memberFilter.trim().toLowerCase()
    if (!kw) return activeMembers
    return activeMembers.filter((m) => {
      const name = (m.enterprise_name || '').toLowerCase()
      const id = (m.enterprise_id || '').toLowerCase()
      return name.includes(kw) || id.includes(kw)
    })
  }, [activeMembers, memberFilter])

  const buildParams = useCallback((): InvoiceExportParams | null => {
    if (!rosterYear.trim() || !groupId.trim()) return null
    if (memberMode === 'selected' && selectedIds.length === 0) return null
    return {
      rosterYear: rosterYear.trim(),
      groupId: groupId.trim(),
      memberMode,
      entityIds: memberMode === 'selected' ? selectedIds : undefined,
      partySide,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      fpzt: fpzt === '全部' ? undefined : fpzt,
      sellerTaxNo: sellerTaxNo || undefined,
      format,
    }
  }, [
    rosterYear,
    groupId,
    memberMode,
    selectedIds,
    partySide,
    dateFrom,
    dateTo,
    fpzt,
    sellerTaxNo,
    format,
  ])

  const loadMeta = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setErr(null)
      try {
        const res = await fetchExportInvoicesMeta(signal)
        if (signal?.aborted || res.aborted) return
        if (!res.ok) {
          setErr(res.error?.message ?? ui.loadFailed)
          return
        }
        setStatusOptions(res.invoice_status_options ?? ['全部'])
        setTotalHeaders(res.total_headers ?? 0)
        setRowsPerFile(res.rows_per_file ?? 1_000_000)
        const years = res.roster_years?.length ? res.roster_years : res.stat_years ?? []
        setRosterYears(years)
        const fromUrl = initialQuery.stat_year?.trim()
        const nextYear =
          (fromUrl && years.includes(fromUrl) ? fromUrl : null) ||
          res.default_roster_year ||
          years[0] ||
          ''
        setRosterYear((prev) => prev || nextYear)
      } finally {
        setLoading(false)
      }
    },
    [ui.loadFailed, initialQuery.stat_year],
  )

  useEffect(() => {
    const ac = new AbortController()
    void loadMeta(ac.signal)
    return () => ac.abort()
  }, [loadMeta])

  useEffect(() => {
    if (!rosterYear) {
      setGroups([])
      setGroupId('')
      return
    }
    const ac = new AbortController()
    setGroupsLoading(true)
    void fetchLevel1EnterpriseYearList({ statYear: rosterYear, activeOnly: true }, ac.signal)
      .then((res) => {
        if (ac.signal.aborted) return
        if (!res.ok) {
          setGroups([])
          setErr(res.error?.message ?? ui.loadFailed)
          return
        }
        const rows = res.rows ?? []
        setGroups(rows)
        setGroupId((prev) => {
          if (prev && rows.some((r) => normTax(r.level1_enterprise_id) === normTax(prev))) return prev
          return rows[0]?.level1_enterprise_id ?? ''
        })
      })
      .finally(() => {
        if (!ac.signal.aborted) setGroupsLoading(false)
      })
    return () => ac.abort()
  }, [rosterYear, ui.loadFailed])

  useEffect(() => {
    if (!rosterYear || !groupId) {
      setMembers([])
      setSelectedIds([])
      return
    }
    const ac = new AbortController()
    setMembersLoading(true)
    void fetchLevel1EnterpriseYearMembers(
      { statYear: rosterYear, level1EnterpriseId: groupId },
      ac.signal,
    )
      .then((res) => {
        if (ac.signal.aborted) return
        if (!res.ok) {
          setMembers([])
          setSelectedIds([])
          setErr(res.error?.message ?? ui.loadFailed)
          return
        }
        const rows = withGroupHeadquarters(res.members ?? [], groups.find((g) => normTax(g.level1_enterprise_id) === normTax(groupId)), groupId)
        setMembers(rows)
        const active = rows.filter((m) => m.is_member !== false).map((m) => normTax(m.enterprise_id))
        setSelectedIds((prev) => {
          const keep = prev.filter((id) => active.includes(normTax(id)))
          if (keep.length) return keep
          const urlNorm = normTax(urlEntityId)
          if (urlNorm && active.includes(urlNorm)) {
            setMemberMode('selected')
            return [urlNorm]
          }
          return []
        })
      })
      .finally(() => {
        if (!ac.signal.aborted) setMembersLoading(false)
      })
    return () => ac.abort()
  }, [rosterYear, groupId, groups, ui.loadFailed, urlEntityId])

  const loadPreview = useCallback(
    async (signal?: AbortSignal) => {
      const params = buildParams()
      if (!params) {
        setPreviewCount(null)
        setPreviewFiles(null)
        setPreviewMsg(null)
        return
      }
      setPreviewLoading(true)
      try {
        const res = await fetchExportInvoicesCount(params, signal)
        if (signal?.aborted || res.aborted) return
        if (!res.ok) {
          setPreviewCount(null)
          setPreviewFiles(null)
          setPreviewMsg(res.error?.message ?? null)
          return
        }
        setPreviewCount(res.rowCount ?? 0)
        setPreviewFiles(res.fileCount ?? 0)
        setPreviewMsg(res.message ?? null)
      } finally {
        setPreviewLoading(false)
      }
    },
    [buildParams],
  )

  useEffect(() => {
    const ac = new AbortController()
    const tmr = window.setTimeout(() => void loadPreview(ac.signal), 300)
    return () => {
      ac.abort()
      window.clearTimeout(tmr)
    }
  }, [loadPreview])

  const toggleMember = (enterpriseId: string) => {
    const id = normTax(enterpriseId)
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const selectAllFiltered = () => {
    const ids = filteredMembers.map((m) => normTax(m.enterprise_id)).filter(Boolean)
    setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])))
  }

  const onExport = async () => {
    const params = buildParams()
    if (!params) {
      setErr(
        !rosterYear || !groupId
          ? ui.previewNeedGroup
          : memberMode === 'selected'
            ? ui.previewNeedMembers
            : ui.exportFailed,
      )
      return
    }
    setExportBusy(true)
    setMsg(null)
    setErr(null)
    try {
      const res = await postExportInvoices(params)
      if (!res.ok) {
        setErr(res.error?.message ?? ui.exportFailed)
        return
      }
      if (res.blob) {
        const url = URL.createObjectURL(res.blob)
        const a = document.createElement('a')
        a.href = url
        a.download = res.fileName ?? `invoice_export.${format === 'xlsx' ? 'xlsx' : 'csv'}`
        a.click()
        URL.revokeObjectURL(url)
        setMsg(ui.exportSuccess)
      }
    } finally {
      setExportBusy(false)
    }
  }

  const hasExportScope =
    !!rosterYear &&
    !!groupId &&
    (memberMode === 'selected' ? selectedIds.length > 0 : activeMembers.length > 0)

  const canExport = exportAllowed && hasExportScope && !exportBusy

  const exportDisabledReason = !exportAllowed
    ? licenseHint || ui.exportLicenseDenied
    : !rosterYear
      ? ui.previewNeedGroup
      : groups.length === 0
        ? ui.groupEmpty
        : !groupId
          ? ui.previewNeedGroup
          : memberMode === 'selected' && selectedIds.length === 0
            ? ui.previewNeedMembers
            : activeMembers.length === 0
              ? ui.memberEmpty
              : null

  const selectedGroup = groups.find((g) => g.level1_enterprise_id === groupId)
  const selectedGroupTitle = selectedGroup
    ? `${selectedGroup.level1_enterprise_name || selectedGroup.level1_enterprise_id}（${selectedGroup.level1_enterprise_id}）`
    : undefined

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PrototypePageHeader title={ui.pageTitle} description={ui.pageDesc} />
      {flagContextHint ? (
        <div className="rounded-sm border border-warn/30 bg-warn/5 px-3 py-2 text-sm text-text-2">{flagContextHint}</div>
      ) : null}
      <LicenseGateBanner hint={licenseHint} />
      {loading ? <p className="text-sm text-text-2">{ui.loading}</p> : null}
      {err ? <p className="text-sm text-danger">{err}</p> : null}
      {msg ? <p className="text-sm text-success">{msg}</p> : null}

      <Card title={ui.filterTitle}>
        <p className="mb-3 text-il-meta text-text-3">{ui.summaryLine.replace('{count}', String(totalHeaders))}</p>

        {/* ① 组织范围 */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="min-w-0 flex-1">
              <h3 className="text-il-card-title font-semibold text-text">{ui.sectionOrg}</h3>
              <p className="mt-0.5 text-il-meta text-text-3">{ui.sectionOrgHint}</p>
            </div>
            {props.onNav ? (
              <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-il-meta">
                <span className="text-text-3">{ui.orgRelatedLinksHint}</span>
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() => openRelatedDim('dim_enterprise_year_roster')}
                >
                  {ui.linkRoster}
                </button>
                <span className="text-border" aria-hidden>
                  ·
                </span>
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() => openRelatedDim('dim_level1_enterprise_year')}
                >
                  {ui.linkLevel1}
                </button>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-end gap-x-2 gap-y-1.5">
            <label className="flex w-[4.75rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.rosterYearLabel}</span>
              <select
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={rosterYear}
                onChange={(e) => setRosterYear(e.target.value)}
              >
                {rosterYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-[10rem] max-w-sm flex-1 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.groupLabel}</span>
              <select
                className="w-full truncate rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={groupId}
                disabled={groupsLoading || groups.length === 0}
                onChange={(e) => setGroupId(e.target.value)}
                title={selectedGroupTitle}
              >
                {groups.length === 0 ? (
                  <option value="">{groupsLoading ? ui.loading : ui.groupEmpty}</option>
                ) : (
                  groups.map((g) => (
                    <option key={g.level1_enterprise_id} value={g.level1_enterprise_id}>
                      {g.level1_enterprise_name || g.level1_enterprise_id}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label className="flex w-[4.5rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.memberModeLabel}</span>
              <select
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={memberMode}
                disabled={groups.length === 0}
                onChange={(e) => setMemberMode(e.target.value as InvoiceExportMemberMode)}
              >
                <option value="all">{ui.memberModeAll}</option>
                <option value="selected">{ui.memberModeSelected}</option>
              </select>
            </label>
          </div>

          {groups.length === 0 && !groupsLoading ? (
            <p className="text-il-meta text-warn">
              {ui.groupEmpty}
              {props.onNav ? (
                <>
                  {' '}
                  <button
                    type="button"
                    className="text-accent hover:underline"
                    onClick={() => openRelatedDim('dim_level1_enterprise_year')}
                  >
                    {ui.groupEmptyOpenLevel1}
                  </button>
                </>
              ) : null}
            </p>
          ) : memberMode === 'selected' ? (
            <div className="max-w-2xl rounded border border-border-light bg-bg/40 px-2 py-1.5">
              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                <span className="text-il-label text-text-2">{ui.memberListLabel}</span>
                <span className="text-il-meta text-text-3">
                  {ui.memberSelectedHint
                    .replace('{n}', String(selectedIds.length))
                    .replace('{total}', String(activeMembers.length))}
                </span>
                <input
                  className="min-w-[8rem] max-w-xs flex-1 rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                  placeholder={ui.memberFilterPlaceholder}
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                />
                <button
                  type="button"
                  className="rounded border border-border px-2 py-1 text-il-btn text-text-2"
                  onClick={selectAllFiltered}
                >
                  {ui.selectAllMembers}
                </button>
                <button
                  type="button"
                  className="rounded border border-border px-2 py-1 text-il-btn text-text-2"
                  onClick={() => setSelectedIds([])}
                >
                  {ui.clearSelectedMembers}
                </button>
              </div>
              {membersLoading ? (
                <p className="text-il-meta text-text-3">{ui.loading}</p>
              ) : filteredMembers.length === 0 ? (
                <p className="text-il-meta text-warn">{ui.memberEmpty}</p>
              ) : (
                <ul className="max-h-32 overflow-auto rounded border border-border-light bg-white">
                  {filteredMembers.map((m) => {
                    const id = normTax(m.enterprise_id)
                    const checked = selectedIds.includes(id)
                    return (
                      <li key={id} className="border-b border-border-light last:border-b-0">
                        <label className="flex cursor-pointer items-center gap-1.5 px-1.5 py-0.5 text-il-input hover:bg-surface">
                          <input type="checkbox" checked={checked} onChange={() => toggleMember(id)} />
                          <span className="min-w-0 truncate">
                            <span className="text-text">{m.enterprise_name || id}</span>
                            {m.is_group_hq ? (
                              <span className="ml-1.5 text-text-2">{ui.groupHqBadge}</span>
                            ) : null}
                            <span className="ml-1.5 font-mono text-il-meta text-text-3">{m.enterprise_id}</span>
                            {m.quality_status === 'conflict' ? (
                              <span className="ml-1.5 text-warn">{ui.qualityConflictBadge}</span>
                            ) : null}
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          ) : groupId && !membersLoading ? (
            <p className={`text-il-meta ${activeMembers.length ? 'text-text-3' : 'text-warn'}`}>
              {activeMembers.length
                ? ui.memberAllHint.replace('{n}', String(activeMembers.length))
                : ui.memberEmpty}
            </p>
          ) : membersLoading ? (
            <p className="text-il-meta text-text-3">{ui.loading}</p>
          ) : null}
        </section>

        {/* ② 发票条件 */}
        <section className="mt-4 space-y-2 border-t border-border-light pt-3">
          <div>
            <h3 className="text-il-card-title font-semibold text-text">{ui.sectionInvoice}</h3>
            <p className="mt-0.5 text-il-meta text-text-3">{ui.sectionInvoiceHint}</p>
          </div>
          <div className="flex flex-wrap items-end gap-x-2 gap-y-1.5">
            <label className="flex w-[5rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.partySideLabel}</span>
              <select
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={partySide}
                onChange={(e) => setPartySide(e.target.value as InvoiceExportPartySide)}
              >
                <option value="both">{ui.partySideBoth}</option>
                <option value="buyer">{ui.partySideBuyer}</option>
                <option value="seller">{ui.partySideSeller}</option>
              </select>
            </label>
            <label className="flex w-[4.75rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.statusLabel}</span>
              <select
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={fpzt}
                onChange={(e) => setFpzt(e.target.value)}
              >
                {statusOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex w-[9.25rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.dateFromLabel}</span>
              <input
                type="date"
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              />
            </label>
            <label className="flex w-[9.25rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">
                {ui.dateToLabel}
                <span className="ml-1 font-normal text-text-3">（{ui.dateOptionalHint}）</span>
              </span>
              <input
                type="date"
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </label>
          </div>
        </section>

        {/* ③ 导出 */}
        <section className="mt-4 space-y-2 border-t border-border pt-3">
          <div>
            <h3 className="text-il-card-title font-semibold text-text">{ui.sectionExport}</h3>
            <p className="mt-0.5 text-il-meta text-text-3">{ui.sectionExportHint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex w-[4.5rem] shrink-0 flex-col gap-0.5">
              <span className="text-il-label font-medium text-text-2">{ui.formatLabel}</span>
              <select
                className="rounded border border-border bg-surface px-1.5 py-1 text-il-input"
                value={format}
                onChange={(e) => setFormat(e.target.value as 'csv' | 'xlsx')}
              >
                <option value="csv">CSV</option>
                <option value="xlsx">XLSX</option>
              </select>
            </label>
            <button
              type="button"
              disabled={!canExport}
              className="min-w-[7.5rem] self-end rounded-[7px] border border-accent bg-accent px-6 py-2.5 text-il-btn font-semibold text-white shadow-sm hover:bg-accent-mid disabled:cursor-not-allowed disabled:border-border disabled:bg-border disabled:text-text-3 disabled:opacity-100"
              onClick={() => void onExport()}
              title={canExport ? undefined : exportDisabledReason || undefined}
            >
              {exportBusy ? ui.exportBusy : ui.exportBtn}
            </button>
            <div className="min-w-0 flex-1 self-end pb-1.5 text-il-meta">
              {!canExport && exportDisabledReason ? (
                <span className="text-warn">{exportDisabledReason}</span>
              ) : previewLoading ? (
                <span className="text-text-3">{ui.previewLoading}</span>
              ) : previewCount != null ? (
                <span className="text-text-2">
                  {ui.previewCount.replace('{count}', previewCount.toLocaleString('zh-CN'))}
                  {previewFiles != null && previewFiles > 0
                    ? ui.previewFiles
                        .replace('{n}', String(previewFiles))
                        .replace('{max}', rowsPerFile.toLocaleString('zh-CN'))
                    : ''}
                  {previewMsg ? <span className="ml-1.5 text-text-3">{previewMsg}</span> : null}
                </span>
              ) : null}
            </div>
          </div>
        </section>
      </Card>
    </div>
  )
}
