import { useCallback, useEffect, useState } from 'react'
import { PrototypePageHeader } from '../components/PrototypePageHeader'
import { zhCN as t } from '../copy/zh-CN'
import { fetchFieldMapping, saveFieldMapping, type FieldMappingConfig as ApiFieldMappingConfig } from '../config/localApi'
import { FieldMappingEditor } from './FieldMappingEditor'
import { cloneMapping, fromFallback } from './fieldMappingEditorModel'

function initialConfigSnapshot(): ApiFieldMappingConfig {
  return cloneMapping(fromFallback())
}

export function FieldMappingConfigPrototype(props: { onNavUpload: () => void }) {
  const [config, setConfig] = useState<ApiFieldMappingConfig>(() => initialConfigSnapshot())
  const [resetKey, setResetKey] = useState('0')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'idle' | 'load'>('idle')

  const bootstrap = useCallback(async () => {
    setBusy('load')
    setLoadError(null)
    const data = await fetchFieldMapping()
    setBusy('idle')
    if (data) {
      const { source: _source, ...rest } = data
      const next = cloneMapping(rest)
      setConfig(next)
      setResetKey((k) => String(Number(k) + 1))
    } else {
      setLoadError(t.fieldMappingUi.loadFromApiFailed)
    }
  }, [])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const handleRefresh = useCallback(async () => {
    setBusy('load')
    setLoadError(null)
    const data = await fetchFieldMapping()
    setBusy('idle')
    if (data) {
      const { source: _source, ...rest } = data
      const next = cloneMapping(rest)
      setConfig(next)
      setResetKey((k) => String(Number(k) + 1))
      return next
    }
    setLoadError(t.fieldMappingUi.refreshFailed)
    return null
  }, [])

  const handleSave = useCallback(async (merged: ApiFieldMappingConfig) => {
    const r = await saveFieldMapping(merged)
    if (r.ok) {
      return {
        ok: true,
        hint: r.saved_to
          ? t.fieldMappingUi.saveSuccessWithPath.replace('{path}', r.saved_to)
          : t.fieldMappingUi.saveSuccess,
      }
    }
    return { ok: false, error: r.error ?? t.fieldMappingUi.saveFailed }
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden p-[22px]">
      <div className="shrink-0">
        <PrototypePageHeader
          title={t.fieldMappingUi.configPageTitle}
          description={t.fieldMappingUi.configPageBody}
          showExpandableNote={false}
        />
        {loadError ? (
          <div className="-mt-3 mb-5 space-y-1.5 text-il-meta">
            <p className="text-danger">{loadError}</p>
            <p className="w-full leading-relaxed text-text-3">{t.fieldMappingUi.apiUnavailableHint}</p>
          </div>
        ) : null}
      </div>

      <FieldMappingEditor
        className="min-h-0 flex-1"
        mode="active"
        initialConfig={config}
        resetKey={resetKey}
        loadError={loadError}
        onRefresh={handleRefresh}
        onSave={handleSave}
        onNavUpload={props.onNavUpload}
      />
      {busy === 'load' ? (
        <span className="sr-only">{t.fieldMappingUi.busyLoading}</span>
      ) : null}
    </div>
  )
}
