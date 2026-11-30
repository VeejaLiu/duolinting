import type { AuthResponse, AuthUser } from '@duolinting/domain'
import { ApiClientError } from '@duolinting/api-client'
import { create } from 'zustand'
import { authStorage } from '@/services/authStorage'
import { clearVerifiedUser, readVerifiedUser, saveVerifiedUser } from '@/services/verifiedSession'
import { completePendingAccountCleanup, endLearnerSession, removeDeletedLearnerData, saveSessionSnapshot } from '@/services/sessionCoordinator'
import { apiClient } from '@/lib/apiClient'
import type { MessageKey } from '@/i18n/messages'

export type AccountStatusKey = Extract<MessageKey, `account.${string}`>
type SessionStatus = 'restoring' | 'unavailable' | 'local' | 'verified' | 'signedOut' | 'expired'
const SESSION_RESTORE_TIMEOUT_MS = 8_000
let restoreGeneration = 0
let restoreInFlight: Promise<void> | null = null
let validationRequest: AbortController | null = null
let closingSession: Promise<void> | null = null
let applyingSession: Promise<void> | null = null
let credentialWrites: Promise<void> = Promise.resolve()
let checkedPendingCleanup = false

function withTimeout<T>(operation: Promise<T>, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Session restore timed out'))
      onTimeout?.()
    }, SESSION_RESTORE_TIMEOUT_MS)
  })
  return Promise.race([operation, deadline]).finally(() => clearTimeout(timer))
}

function writeCredentials(operation: () => Promise<void>) {
  // Serialize writes so a delayed snapshot save cannot undo logout or replace a newer account.
  const write = credentialWrites.catch(() => undefined).then(operation)
  credentialWrites = write
  return write
}

async function clearCredentials(expectedToken: string) {
  // Another browser tab may already have signed in as a different learner.
  if (await authStorage.getToken() !== expectedToken) return
  // Attempt both removals. A remaining snapshot cannot unlock data without its matching token.
  const [token] = await Promise.allSettled([authStorage.clearToken(), clearVerifiedUser()])
  if (token.status === 'rejected') throw token.reason
}

function rememberVerifiedUser(token: string, user: AuthUser) {
  void writeCredentials(async () => {
    if (await authStorage.getToken() === token) await saveVerifiedUser(token, user)
  }).catch(() => undefined)
}

type State = {
  authToken: string
  authUser: AuthUser | null
  authReady: boolean
  sessionStatus: SessionStatus
  checkingSession: boolean
  accountStatus: AccountStatusKey
  setAccountStatus: (status: AccountStatusKey) => void
  restoreSession: () => Promise<void>
  applyAuthenticated: (response: AuthResponse) => Promise<void>
  expireSession: (message?: AccountStatusKey) => Promise<void>
  logout: () => Promise<void>
  finishDeletedAccount: (owner: string) => Promise<void>
}

export const useAuthStore = create<State>((set, get) => {
  function closeSession(status: 'expired' | 'signedOut', message: AccountStatusKey, expectedToken: string | null, deleted = false, signedOutByUser = false) {
    if (closingSession) return closingSession
    ++restoreGeneration
    restoreInFlight = null
    validationRequest?.abort()
    const owner = get().authUser?.id
    closingSession = Promise.resolve().then(async () => {
      const clearing = expectedToken ? writeCredentials(() => clearCredentials(expectedToken)) : Promise.resolve()
      // A user-initiated logout must report a failed credential removal.
      if (signedOutByUser) await clearing
      const cleanup = endLearnerSession(owner ? String(owner) : null, deleted, signedOutByUser)
      set({ authToken: '', authUser: null, authReady: false, sessionStatus: 'restoring', checkingSession: false })
      await Promise.allSettled([cleanup, clearing])
      set({ authReady: true, sessionStatus: status, accountStatus: message })
    }).finally(() => {
      closingSession = null
      set({ checkingSession: false })
    })
    return closingSession
  }

  return {
    authToken: '', authUser: null, authReady: false, sessionStatus: 'restoring', checkingSession: false,
    accountStatus: 'account.notLoggedIn',
    setAccountStatus: (accountStatus) => set({ accountStatus }),
    restoreSession: () => {
      if (closingSession) return closingSession
      if (applyingSession) return applyingSession
      if (restoreInFlight) return restoreInFlight
      const version = ++restoreGeneration
      const isCurrent = () => version === restoreGeneration
      const restore = async () => {
        if (!checkedPendingCleanup) {
          try {
            await withTimeout(completePendingAccountCleanup())
            checkedPendingCleanup = true
          } catch { /* Retry cleanup later and withhold cached identity until it completes. */ }
        }
        if (!isCurrent()) return
        let token: string | null
        try { token = await withTimeout(authStorage.getToken()) } catch {
          if (isCurrent()) set({
            authReady: true,
            sessionStatus: get().authUser ? 'local' : 'unavailable',
            accountStatus: 'account.cloudLoadFailed',
          })
          return
        }
        if (!isCurrent()) return
        const current = get()
        if (!token) {
          if (current.authUser) await closeSession('signedOut', 'account.notLoggedIn', null)
          else set({ authReady: true, sessionStatus: 'signedOut', accountStatus: 'account.notLoggedIn' })
          return
        }
        if (current.authUser && current.authToken !== token) {
          await closeSession('expired', 'account.sessionExpired', null)
          return
        }

        const cachedUser = current.authUser
          ? Promise.resolve(current.authUser)
          : checkedPendingCleanup
            ? withTimeout(readVerifiedUser(token)).catch(() => null)
            : Promise.resolve(null)
        const request = new AbortController()
        validationRequest = request
        // A matching local identity can open the learning UI while validation
        // continues. Cloud sync and account security still wait for the result.
        if (!current.authUser) {
          void cachedUser.then((user) => {
            if (user && isCurrent() && get().sessionStatus !== 'verified') {
              set({ authToken: token, authUser: user, authReady: true, sessionStatus: 'local' })
            }
          })
        }
        try {
          const user = await withTimeout(apiClient.getCurrentUser(token, request.signal), () => request.abort())
          if (!isCurrent()) return
          const displayedUser = get().authUser
          if (displayedUser && user.id !== displayedUser.id) {
            await closeSession('expired', 'account.sessionExpired', token)
            return
          }
          set({
            authToken: token, authUser: user, authReady: true, sessionStatus: 'verified',
            accountStatus: current.sessionStatus === 'verified' ? get().accountStatus : 'account.signedIn',
          })
          rememberVerifiedUser(token, user)
        } catch (error) {
          if (!isCurrent()) return
          if (error instanceof ApiClientError && error.status === 401) {
            await closeSession('expired', 'account.sessionExpired', token)
            return
          }
          const user = await cachedUser
          if (!isCurrent()) return
          set({
            authToken: user ? token : '',
            authUser: user,
            authReady: true,
            sessionStatus: user ? 'local' : 'unavailable',
            accountStatus: 'account.cloudLoadFailed',
          })
        } finally {
          if (validationRequest === request) validationRequest = null
        }
      }
      set({ checkingSession: true })
      restoreInFlight = restore().finally(() => {
        if (isCurrent()) {
          restoreInFlight = null
          set({ checkingSession: false })
        }
      })
      return restoreInFlight
    },
    applyAuthenticated: ({ token, user }) => {
      const previousApply = applyingSession
      const version = ++restoreGeneration
      restoreInFlight = null
      validationRequest?.abort()
      set({ checkingSession: false })
      const apply = async () => {
        if (previousApply) await previousApply.catch(() => undefined)
        if (closingSession) await closingSession.catch(() => undefined)
        if (version !== restoreGeneration) return
        await writeCredentials(() => authStorage.setToken(token))
        if (version !== restoreGeneration) return
        set({ authToken: token, authUser: user, authReady: true, sessionStatus: 'verified', accountStatus: 'account.signedIn' })
        rememberVerifiedUser(token, user)
      }
      const operation = apply().finally(() => {
        if (applyingSession === operation) applyingSession = null
      })
      applyingSession = operation
      return operation
    },
    expireSession: async (message = 'account.sessionExpired') => {
      const token = get().authToken
      if (applyingSession) await applyingSession.catch(() => undefined)
      if (token === get().authToken) await closeSession('expired', message, token)
    },
    logout: async () => {
      const { authUser, authToken } = get()
      if (authUser) await saveSessionSnapshot(String(authUser.id))
      if (authToken) {
        try { await apiClient.logout(authToken) } catch (error) {
          // Preserve the current session if the server cannot revoke it yet.
          if (!(error instanceof ApiClientError && error.status === 401)) throw error
        }
      }
      if (get().authToken !== authToken) return
      await closeSession('signedOut', 'account.notLoggedIn', authToken, false, true)
    },
    finishDeletedAccount: async (owner) => {
      if (!closingSession && String(get().authUser?.id) === owner) {
        await closeSession('signedOut', 'account.notLoggedIn', get().authToken, true)
      } else {
        // Deletion revokes the token before its response reaches the client.
        // An earlier 401 may already have closed the session as an ordinary expiry.
        if (closingSession) await closingSession.catch(() => undefined)
        await removeDeletedLearnerData(owner)
      }
    },
  }
})
