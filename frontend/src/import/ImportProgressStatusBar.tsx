import { zhCN as t } from '../copy/zh-CN'
import type { ImportLiveSummary } from './deriveImportLiveSummary'
import { formatElapsedZh } from './deriveImportLiveSummary'

type Props = {
  summary: ImportLiveSummary
  compact?: boolean
}

export function ImportProgressStatusBar({ summary, compact }: Props) {
  const elapsed = formatElapsedZh(summary.elapsedSec)
  const active =
    summary.lastActiveSecAgo != null
      ? t.importUpload.importLiveLastActive.replace('{sec}', String(summary.lastActiveSecAgo))
      : t.importUpload.importLiveLastActiveUnknown

  return (
    <div
      className={[
        'rounded-[7px] border px-3 py-2',
        summary.stalled ? 'border-warn/50 bg-[#fffbeb]' : 'border-accent/30 bg-[#f0f7ff]',
        compact ? 'text-[11px]' : 'text-il-meta',
      ].join(' ')}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-medium text-accent-mid">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
          {t.importUpload.importLiveRunning.replace('{elapsed}', elapsed)}
        </span>
        <span className="text-text-2">{active}</span>
      </div>
      {summary.progressLine ? (
        <div className="mt-1 break-all leading-snug text-text-2">{summary.progressLine}</div>
      ) : null}
      {summary.stalled ? (
        <div className="mt-1 leading-snug text-warn">{t.importUpload.importLiveStalledHint}</div>
      ) : null}
      {!compact ? (
        <div className="mt-1 leading-snug text-text-3">{t.importUpload.importBackgroundHint}</div>
      ) : null}
    </div>
  )
}
