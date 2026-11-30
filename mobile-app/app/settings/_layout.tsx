import { Stack } from 'expo-router'
import { useAuthStore } from '@/stores/authStore'

export default function SettingsLayout() {
  const verified = useAuthStore((state) => state.sessionStatus === 'verified')
  return <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
    <Stack.Screen name="index" />
    <Stack.Screen name="learning" />
    <Stack.Screen name="language" />
    <Stack.Screen name="privacy" />
    <Stack.Screen name="about" />
    <Stack.Screen name="sponsors" />
    <Stack.Protected guard={verified}>
      <Stack.Screen name="account/index" />
      <Stack.Screen name="account/change-password" />
      <Stack.Screen name="account/delete" />
      <Stack.Screen name="account/link-email" />
      <Stack.Screen name="account/unlink" />
      <Stack.Screen name="change-password" />
    </Stack.Protected>
  </Stack>
}
