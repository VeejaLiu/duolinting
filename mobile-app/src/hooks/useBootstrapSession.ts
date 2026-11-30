import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { focusManager, useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '@/stores/authStore'

const retryDelaysMs = [2_000, 8_000]

export function useBootstrapSession() {
  const restoreSession = useAuthStore((state) => state.restoreSession)
  const status = useAuthStore((state) => state.sessionStatus)
  const checkingSession = useAuthStore((state) => state.checkingSession)
  const automaticAttempts = useRef(0)
  const previousStatus = useRef(status)
  const queryClient = useQueryClient()

  useEffect(() => {
    void restoreSession()
    const recheck = () => {
      const { sessionStatus } = useAuthStore.getState()
      if (sessionStatus === 'signedOut' || sessionStatus === 'expired') return
      automaticAttempts.current = 0
      void restoreSession().then(() => {
        if (useAuthStore.getState().sessionStatus === 'verified') {
          void queryClient.invalidateQueries({ queryKey: ['progress'] })
        }
      })
    }
    const listener = AppState.addEventListener('change', (state) => {
      if (Platform.OS !== 'web') focusManager.setFocused(state === 'active')
      if (state === 'active') recheck()
    })
    if (Platform.OS === 'web') window.addEventListener('online', recheck)
    return () => {
      listener.remove()
      if (Platform.OS === 'web') window.removeEventListener('online', recheck)
    }
  }, [queryClient, restoreSession])

  useEffect(() => {
    const previous = previousStatus.current
    previousStatus.current = status
    if (status === 'verified') {
      automaticAttempts.current = 0
      if (previous === 'local') {
        // Keep cached content visible while active queries refresh after recovery.
        void queryClient.invalidateQueries({ queryKey: ['catalog'] })
        void queryClient.invalidateQueries({ queryKey: ['exercise'] })
      }
    }
    if (checkingSession || (status !== 'local' && status !== 'unavailable')) return
    // After the two startup retries, an open local session checks less often
    // so pending work can sync even if the learner stays on the same screen.
    const delay = retryDelaysMs[automaticAttempts.current] ?? (status === 'local' ? 30_000 : undefined)
    if (delay === undefined) return
    const timer = setTimeout(() => {
      if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return
      automaticAttempts.current += 1
      void restoreSession()
    }, delay)
    return () => clearTimeout(timer)
  }, [checkingSession, queryClient, restoreSession, status])
}
