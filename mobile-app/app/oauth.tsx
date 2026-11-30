import { useEffect } from 'react'
import { useRouter } from 'expo-router'
import { useAuthStore } from '@/stores/authStore'

export default function OAuthReturnFallback() {
  const router = useRouter()
  const authReady = useAuthStore((state) => state.authReady)
  const signedIn = useAuthStore((state) => Boolean(state.authUser))

  useEffect(() => {
    if (!authReady) return
    // The browser auth flow owns the one-use ticket and its verifier. If the OS
    // opens this route, resume the existing login flow without replacing its state.
    if (signedIn) router.replace('/(tabs)')
    else router.dismissTo('/auth/login')
  }, [authReady, router, signedIn])

  return null
}
