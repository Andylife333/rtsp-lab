import type { Plugin } from 'vite'
import path from 'node:path'
import process from 'node:process'
import VueI18n from '@intlify/unplugin-vue-i18n/vite'
import Shiki from '@shikijs/markdown-exit'
import { unheadVueComposablesImports } from '@unhead/vue'
import Vue from '@vitejs/plugin-vue'
import LinkAttributes from 'markdown-it-link-attributes'
import Unocss from 'unocss/vite'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import Markdown from 'unplugin-vue-markdown/vite'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import VueDevTools from 'vite-plugin-vue-devtools'
import Layouts from 'vite-plugin-vue-layouts'
import generateSitemap from 'vite-ssg-sitemap'
import VueMacros from 'vue-macros/vite'
import { VueRouterAutoImports } from 'vue-router/unplugin'
import VueRouter from 'vue-router/vite'
import { relayMiddleware, stopAllStreams } from './server/relay.mjs'
import 'vitest/config'

interface RelayServer {
  middlewares: { use: (fn: typeof relayMiddleware) => void }
  httpServer: { once: (event: string, cb: () => void) => void } | null
}

function attachRelay(server: RelayServer) {
  server.middlewares.use(relayMiddleware)
  server.httpServer?.once('close', () => {
    stopAllStreams().catch(() => {})
  })
}

// RTSP → HLS relay: /api/* and /hls/* work in both dev and preview
function Relay(): Plugin {
  return {
    name: 'rtsp-relay',
    configureServer(server) {
      attachRelay(server)
    },
    configurePreviewServer(server) {
      attachRelay(server)
    },
  }
}

const DEV_SW_CLEANUP = `
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      if (self.caches) {
        const keys = await caches.keys()
        await Promise.all(keys.map(key => caches.delete(key)))
      }
    } catch {}
    try { await self.registration.unregister() } catch {}
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of clients) {
      try { client.navigate(client.url) } catch {}
    }
  })())
})
`

// Dev server must never keep a production service worker / stale caches on localhost.
function DevServiceWorkerCleanup(): Plugin {
  return {
    name: 'rtsp-dev-service-worker-cleanup',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0]
        if (pathname === '/sw.js' || pathname === '/dev-sw.js' || pathname === '/registerSW.js' || pathname === '/service-worker.js') {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.setHeader('Service-Worker-Allowed', '/')
          res.end(DEV_SW_CLEANUP)
          return
        }
        if (pathname === '/' || pathname.endsWith('.html'))
          res.setHeader('Cache-Control', 'no-store')
        next()
      })
    },
  }
}

export default defineConfig(({ command, mode }) => {
  // Load .env / .env.development / .env.production (all variables, not only VITE_*)
  const env = loadEnv(mode, process.cwd(), '')
  const usePolling = process.env.VITE_WATCH_POLLING === '1' || env.VITE_WATCH_POLLING === '1'

  return {
    server: {
      // Dev server port comes from DEV_PORT in .env.development (fallback 3333)
      port: Number(env.DEV_PORT) || 3333,
      // Docker Desktop WSL bind mounts do not always deliver inotify events; polling keeps HMR reliable
      ...(usePolling ? { watch: { usePolling: true, interval: 300 } } : {}),
    },

    resolve: {
      alias: {
        '~/': `${path.resolve(import.meta.dirname, 'src')}/`,
      },
    },

    plugins: [
      ...(command === 'serve' ? [DevServiceWorkerCleanup()] : []),
      Relay(),

      // https://github.com/vuejs/router
      VueRouter({
        extensions: ['.vue', '.md'],
        dts: 'src/route-map.d.ts',
      }),

      VueMacros({
        plugins: {
          vue: Vue({
            include: [/\.vue$/, /\.md$/],
          }),
        },
      }),

      // https://github.com/JohnCampionJr/vite-plugin-vue-layouts
      Layouts(),

      // https://github.com/antfu/unplugin-auto-import
      AutoImport({
        include: [/\.[jt]sx?$/, /\.vue$/, /\.vue\?vue/, /\.md$/],
        imports: [
          'vue',
          'vue-i18n',
          '@vueuse/core',
          unheadVueComposablesImports,
          VueRouterAutoImports,
          {
            // add any other imports you were relying on
            'vue-router/auto': ['useLink'],
          },
        ],
        dts: 'src/auto-imports.d.ts',
        dirs: [
          'src/composables',
          'src/stores',
        ],
        vueTemplate: true,
      }),

      // https://github.com/antfu/unplugin-vue-components
      Components({
        // allow auto load markdown components under `./src/components/`
        extensions: ['vue', 'md'],
        // allow auto import and register components used in markdown
        include: [/\.vue$/, /\.vue\?vue/, /\.md$/],
        dts: 'src/components.d.ts',
      }),

      // https://github.com/antfu/unocss
      // see uno.config.ts for config
      Unocss(),

      // https://github.com/unplugin/unplugin-vue-markdown
      // Don't need this? Try vitesse-lite: https://github.com/antfu/vitesse-lite
      Markdown({
        wrapperClasses: 'prose prose-sm m-auto text-left',
        headEnabled: true,
        markdownSetup(md) {
          // markdown-exit supports markdown-it plugins at runtime.
          md.use(LinkAttributes as unknown as Parameters<typeof md.use>[0], {
            matcher: (link: string) => /^https?:\/\//.test(link),
            attrs: {
              target: '_blank',
              rel: 'noopener',
            },
          })
          md.use(Shiki({
            defaultColor: false,
            themes: {
              light: 'vitesse-light',
              dark: 'vitesse-dark',
            },
          }))
        },
      }),

      // https://github.com/antfu/vite-plugin-pwa
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'safari-pinned-tab.svg'],
        manifest: {
          name: 'rtsp-lab',
          short_name: 'rtsp-lab',
          theme_color: '#ffffff',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
      }),

      // https://github.com/intlify/bundle-tools/tree/main/packages/unplugin-vue-i18n
      VueI18n({
        runtimeOnly: true,
        compositionOnly: true,
        fullInstall: true,
        include: [path.resolve(import.meta.dirname, 'locales/**')],
      }),

      // https://github.com/webfansplz/vite-plugin-vue-devtools
      VueDevTools(),
    ],

    // https://github.com/vitest-dev/vitest
    test: {
      include: ['test/**/*.test.ts'],
      environment: 'jsdom',
    },

    // https://github.com/antfu/vite-ssg
    ssgOptions: {
      script: 'async',
      formatting: 'minify',
      beastiesOptions: {
        reduceInlineStyles: false,
      },
      onFinished() {
        generateSitemap()
      },
    },

    ssr: {
      // TODO: workaround until they support native ESM
      noExternal: ['workbox-window', /vue-i18n/],
    },
  }
})
