import type { AuthUser } from '@duolinting/domain'
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { authStorage } from '@/services/authStorage'
import { runtimeConfig } from '@/lib/runtimeConfig'

const MAX_LOCAL_AGE_MS = 7 * 24 * 60 * 60 * 1000

// A local record identifies progress belonging to the last verified learner.
// Bind it to both the credential and the API origin, without duplicating the token.
const fingerprint = (token: string) =>
  digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([runtimeConfig.apiBaseUrl, token]))

export async function readVerifiedUser(token: string): Promise<AuthUser | null> {
  const raw = await authStorage.getVerifiedSession()
  if (!raw) return null
  const record = JSON.parse(raw) as { fingerprint?: unknown; verifiedAt?: unknown; user?: Partial<AuthUser> } | null
  const user = record?.user
  if (!user || typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0 ||
      typeof user.displayName !== 'string' || (user.email !== null && typeof user.email !== 'string') ||
      typeof record?.verifiedAt !== 'number') return null

  // verifiedAt is the Unix timestamp in milliseconds of the last successful online check.
  const age = Date.now() - record.verifiedAt
  if (age < 0 || age > MAX_LOCAL_AGE_MS || record.fingerprint !== await fingerprint(token)) return null
  return { id: user.id, displayName: user.displayName, email: user.email }
}

export async function saveVerifiedUser(token: string, user: AuthUser): Promise<void> {
  const record = { fingerprint: await fingerprint(token), verifiedAt: Date.now(), user }
  await authStorage.setVerifiedSession(JSON.stringify(record))
}

export const clearVerifiedUser = () => authStorage.clearVerifiedSession()
