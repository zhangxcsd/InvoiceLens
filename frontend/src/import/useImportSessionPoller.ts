import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchImportSessionEvents } from '../config/localApi'
import type { ImportEvent } from './eventTypes'
import { zhCN as t } from '../copy/zh-CN'

export type ImportSessionPollState = {
  sessionId: string | null
  events: ImportEvent[]
  finished: boolean
  streamError: string | null
  userStopped: boolean
}

function apiEventToImportEvent(raw: {
  import_session_id: string
  event_id: number
  ts: string
  type: string
  payload: Record<string, unknown>
}): ImportEvent {
  return {
    import_session_id: raw.import_session_id,
    event_id: Number(raw.event_id),
    ts: raw.ts,
    type: raw.type,
    payload: raw.payload,
  } as ImportEvent
}

const initial: ImportSessionPollState = {
  sessionId: null,
  events: [],
  finished: false,
  streamError: null,
  userStopped: false,
}

/** App 级导入事件轮询：离开数据导入页仍可持续拉取同一会话事件 */
export function useImportSessionPoller() {
  const [state, setState] = useState<ImportSessionPollState>(initial)
  const afterRef = useRef(0)
  const stopRef = useRef(false)
  const finishedRef = useRef(false)
  const streamErrorRef = useRef<string | null>(null)
  const onEventRef = useRef<((ev: ImportEvent) => void) | null>(null)
  const sessionIdRef = useRef<string | null>(null)

  const reset = useCallback(() => {
    stopRef.current = false
    afterRef.current = 0
    finishedRef.current = false
    streamErrorRef.current = null
    sessionIdRef.current = null
    onEventRef.current = null
    setState(initial)
  }, [])

  const requestStop = useCallback(() => {
    stopRef.current = true
    setState((s) => ({ ...s, userStopped: true }))
  }, [])

  const begin = useCallback(
    (sessionId: string, opts?: { onEvent?: (ev: ImportEvent) => void }) => {
      stopRef.current = false
      afterRef.current = 0
      finishedRef.current = false
      streamErrorRef.current = null
      sessionIdRef.current = sessionId
      onEventRef.current = opts?.onEvent ?? null
      setState({
        sessionId,
        events: [],
        finished: false,
        streamError: null,
        userStopped: false,
      })
    },
    [],
  )

  useEffect(() => {
    const sid = sessionIdRef.current
    if (!sid) return

    let cancelled = false

    const tick = async () => {
      while (!cancelled && !stopRef.current && !finishedRef.current) {
        const pack = await fetchImportSessionEvents(sid, afterRef.current)
        if (cancelled || stopRef.current) break
        if (!pack.ok) {
          const msg = pack.error?.message ?? t.importUpload.importEventsStreamError
          streamErrorRef.current = msg
          setState((s) => ({ ...s, streamError: msg }))
          break
        }
        afterRef.current = pack.next_after_event_id
        if (pack.events.length) {
          const mapped = pack.events.map(apiEventToImportEvent)
          for (const ev of mapped) onEventRef.current?.(ev)
          setState((s) => ({
            ...s,
            events: [...s.events, ...mapped].slice(-2000),
          }))
        }
        if (pack.finished) {
          finishedRef.current = true
          setState((s) => ({ ...s, finished: true }))
          break
        }
        await new Promise((r) => setTimeout(r, 280))
      }
    }

    void tick()
    return () => {
      cancelled = true
    }
  }, [state.sessionId])

  return { state, begin, reset, requestStop, stopRef, finishedRef, streamErrorRef }
}
