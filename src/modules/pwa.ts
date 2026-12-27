import type { UserModule } from '~/types'

// https://github.com/antfu/vite-plugin-pwa#automatic-reload-when-new-content-available
export const install: UserModule = ({ isClient, router }) => {
  if (!isClient)
    return

  if (import.meta.env.DEV) {
    // Never keep a production service worker or cached assets on the dev server.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations()
        .then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
        .catch(() => {})
    }
    if (typeof caches !== 'undefined') {
      caches.keys()
        .then(keys => Promise.all(keys.map(key => caches.delete(key))))
        .catch(() => {})
    }
    return
  }

  router.isReady()
    .then(async () => {
      const { registerSW } = await import('virtual:pwa-register')
      const hadController = 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller)
      let reloading = false
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController || reloading)
            return
          reloading = true
          window.location.reload()
        })
      }
      let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null
      updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          void updateSW?.(true)
        },
        onRegisteredSW(_swUrl, registration) {
          if (!registration)
            return
          const checkForUpdate = () => {
            if (!navigator.onLine)
              return
            void registration.update().catch(() => {})
          }
          setInterval(checkForUpdate, 60_000)
          document.addEventListener('visibilitychange', () => {
            if (!document.hidden)
              checkForUpdate()
          })
        },
      })
    })
    .catch(() => {})
}
