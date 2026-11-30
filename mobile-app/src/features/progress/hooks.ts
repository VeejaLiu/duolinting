import { createEmptyStore, type StudyStore } from '@duolinting/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { ApiClientError } from '@duolinting/api-client'
import { apiClient } from '@/lib/apiClient'
import { useAuthStore } from '@/stores/authStore'
import { useStudyStore } from '@/stores/studyStore'
import { progressStorage } from '@/services/progressStorage'

const isUnauthorizedError = (error: unknown) =>
  error instanceof ApiClientError && error.status === 401

type ProgressWrite = { userId: number; authToken: string; store: StudyStore }

function isCurrentProgressOwner(write: ProgressWrite) {
  const { authToken, authUser } = useAuthStore.getState()
  return authToken === write.authToken && authUser?.id === write.userId
}

function useProgressSyncSaveMutation() {
  const userId = useAuthStore((state) => state.authUser?.id)
  const queryClient = useQueryClient()
  return useMutation({
    // The API replaces a full snapshot. Send writes for each learner in order.
    scope: { id: `study-progress:${userId}` },
    mutationFn: async (write: ProgressWrite) => {
      await queryClient.cancelQueries({ queryKey: ['progress', write.userId] })
      if (!isCurrentProgressOwner(write) || useAuthStore.getState().sessionStatus !== 'verified') {
        throw new Error('Progress write cancelled')
      }
      return apiClient.saveProgress(write.store, write.authToken)
    },
    onSuccess: async (_response, write) => {
      if (!isCurrentProgressOwner(write)) return
      // A foreground refresh may have started while the write was in flight.
      // Drop that response before advancing the local baseline to the saved value.
      await queryClient.cancelQueries({ queryKey: ['progress', write.userId] })
      if (!isCurrentProgressOwner(write)) return
      const { store, setLastSyncedStoreSnapshot, setSyncStatus } = useStudyStore.getState()
      const baseline = serializeStore(write.store)
      setLastSyncedStoreSnapshot(baseline)
      setSyncStatus(serializeStore(store) === baseline ? 'synced' : 'pending')
      useAuthStore.getState().setAccountStatus('account.progressSynced')
      void progressStorage.saveStudyStore(String(write.userId), store, baseline).catch(() => undefined)
    },
    onError: (error, write) => {
      const auth = useAuthStore.getState()
      if (!isCurrentProgressOwner(write)) return
      if (isUnauthorizedError(error)) {
        useStudyStore.getState().setSyncStatus('local')
        void auth.expireSession()
        return
      }
      if (auth.sessionStatus !== 'verified') return
      useStudyStore.getState().setSyncStatus('error')
      auth.setAccountStatus('account.cloudSaveFailed')
      void auth.restoreSession()
    },
  })
}

const serializeStore = (store: StudyStore) => JSON.stringify(store)

export function useRemoteProgressSync() {
  const authToken = useAuthStore((state) => state.authToken)
  const userId = useAuthStore((state) => state.authUser?.id)
  const verified = useAuthStore((state) => state.sessionStatus === 'verified')
  const hydrated = useStudyStore((state) => state.hydrated)
  const expireSession = useAuthStore((state) => state.expireSession)
  const setAccountStatus = useAuthStore((state) => state.setAccountStatus)
  const setStore = useStudyStore((state) => state.setStore)
  const setSyncReady = useStudyStore((state) => state.setSyncReady)
  const setSyncStatus = useStudyStore((state) => state.setSyncStatus)
  const setLastSyncedStoreSnapshot = useStudyStore(
    (state) => state.setLastSyncedStoreSnapshot,
  )
  const store = useStudyStore((state) => state.store)
  const syncReady = useStudyStore((state) => state.syncReady)
  const syncStatus = useStudyStore((state) => state.syncStatus)
  const lastSyncedStoreSnapshot = useStudyStore(
    (state) => state.lastSyncedStoreSnapshot,
  )
  const skipNextSaveRef = useRef(false)
  const handledRemoteRef = useRef('')
  const pendingSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveMutation = useProgressSyncSaveMutation()
  const { mutateAsync: saveProgress } = saveMutation
  const serializedStore = serializeStore(store)

  const progressQuery = useQuery({
    queryKey: ['progress', userId],
    queryFn: () => apiClient.getProgress(authToken),
    enabled: Boolean(verified && authToken && userId && hydrated),
    // A temporary progress-specific failure can outlast a healthy auth response.
    refetchInterval: (query) => query.state.status === 'error' || syncStatus === 'error' ? 30_000 : false,
  })

  useEffect(() => {
    if (!verified || !authToken || !userId || !hydrated) {
      setSyncReady(false)
      setSyncStatus('local')
      setAccountStatus('account.localMode')
      return
    }

    if (progressQuery.isError) {
      if (isUnauthorizedError(progressQuery.error)) {
        setSyncReady(false)
        setSyncStatus('local')
        void expireSession()
        return
      }

      setSyncStatus('error')
      setAccountStatus('account.cloudLoadFailed')
      void useAuthStore.getState().restoreSession()
      return
    }

    if (!progressQuery.data) {
      return
    }
    const remoteVersion = `${userId}:${progressQuery.dataUpdatedAt}`
    if (handledRemoteRef.current === remoteVersion && syncReady) return
    handledRemoteRef.current = remoteVersion

    // A local store that differs from its last confirmed cloud baseline is pending.
    // Keep it until it has been uploaded; an older GET must not erase offline work.
    if (serializedStore !== lastSyncedStoreSnapshot) {
      setSyncReady(true)
      setSyncStatus('pending')
      return
    }

    if (progressQuery.data.store) {
      const remoteSerializedStore = serializeStore(progressQuery.data.store)
      setLastSyncedStoreSnapshot(remoteSerializedStore)
      skipNextSaveRef.current = true
      setStore(progressQuery.data.store)
      setSyncStatus('synced')
      setAccountStatus('account.progressLoaded')
    } else {
      setLastSyncedStoreSnapshot(serializeStore(createEmptyStore()))
      setSyncStatus('synced')
      setAccountStatus('account.noProgress')
    }

    setSyncReady(true)
  }, [
    authToken,
    userId,
    verified,
    syncReady,
    hydrated,
    serializedStore,
    lastSyncedStoreSnapshot,
    progressQuery.data,
    progressQuery.dataUpdatedAt,
    progressQuery.error,
    progressQuery.isError,
    expireSession,
    setAccountStatus,
    setLastSyncedStoreSnapshot,
    setStore,
    setSyncReady,
    setSyncStatus,
  ])

  const flushProgressToCloud = () => {
    if (!userId || !authToken || !syncReady) return
    const write = { userId, authToken, store: useStudyStore.getState().store }
    if (!isCurrentProgressOwner(write) || useAuthStore.getState().sessionStatus !== 'verified') return
    setSyncStatus('syncing')
    void saveProgress(write).catch(() => undefined)
  }

  useEffect(() => {
    if (!verified || !authToken || !syncReady || progressQuery.isError) {
      return
    }

    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false
      return
    }

    if (serializedStore === lastSyncedStoreSnapshot) {
      if (pendingSaveTimeoutRef.current) {
        clearTimeout(pendingSaveTimeoutRef.current)
        pendingSaveTimeoutRef.current = null
      }
      return
    }

    setSyncStatus('pending')
    pendingSaveTimeoutRef.current = setTimeout(() => {
      pendingSaveTimeoutRef.current = null
      flushProgressToCloud()
    }, 800)

    return () => {
      if (pendingSaveTimeoutRef.current) {
        clearTimeout(pendingSaveTimeoutRef.current)
        pendingSaveTimeoutRef.current = null
      }
    }
  }, [authToken, userId, lastSyncedStoreSnapshot, saveProgress, serializedStore, syncReady, verified, progressQuery.isError, progressQuery.dataUpdatedAt])

  return {
    flushProgressToCloud,
    progressQuery,
    saveMutation,
  }
}

export function useProgressSyncActions() {
  const saveMutation = useProgressSyncSaveMutation()

  const flushProgressToCloud = () => {
    const { authToken, authUser, sessionStatus } = useAuthStore.getState()
    const study = useStudyStore.getState()
    if (!authUser || !authToken || sessionStatus !== 'verified' || !study.syncReady) return
    study.setSyncStatus('syncing')
    void saveMutation.mutateAsync({ userId: authUser.id, authToken, store: study.store }).catch(() => undefined)
  }

  return { flushProgressToCloud, isSyncing: saveMutation.isPending }
}
