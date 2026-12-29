import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, type Plugin, type ResolvedConfig } from 'vite'

type ServerEntry = typeof import('./src/entry-server')

// После обычной сборки сохраняет каждую страницу готовым HTML с текстом и метатегами,
// чтобы поисковикам не нужно было запускать скрипты. Страницы перечислены в src/app/seo.ts.
export function prerender(): Plugin {
  let config: ResolvedConfig
  let failed = false

  return {
    name: 'dopafit-prerender',
    apply: (_, env) => !env.isSsrBuild,
    configResolved(resolved) {
      config = resolved
    },
    buildEnd(error) {
      failed = Boolean(error)
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        if (failed || config.command !== 'build' || config.build.ssr) return

        const outDir = path.resolve(config.root, config.build.outDir)
        const serverDir = path.join(config.root, 'node_modules/.dopafit-prerender')
        try {
          await build({
            root: config.root,
            configFile: config.configFile,
            mode: config.mode,
            logLevel: 'warn',
            build: { ssr: 'src/entry-server.tsx', outDir: serverDir, emptyOutDir: true, copyPublicDir: false, sourcemap: false },
          })
          const entry = pathToFileURL(path.join(serverDir, 'entry-server.js')).href
          const { headFor, pages, render, robots, sitemap }: ServerEntry = await import(`${entry}?t=${Date.now()}`)

          const template = await readFile(path.join(outDir, 'index.html'), 'utf8')
          const root = '<div id="root"></div>'
          if (!template.includes(root)) throw new Error('В index.html не найден пустой <div id="root">')
          const shell = template
            .replace(/<title>[\s\S]*?<\/title>\s*/, '')
            .replace(/<meta (?:name="description"|property="og:(?:title|description)")[^>]*>\s*/g, '')

          const save = async (file: string, pathname: string) => {
            const target = path.join(outDir, file)
            await mkdir(path.dirname(target), { recursive: true })
            await writeFile(target, shell
              .replace('</head>', () => `${headFor(pathname)}\n</head>`)
              .replace(root, () => `<div id="root">${render(pathname)}</div>`))
          }
          for (const page of pages) await save(path.join(page.path, 'index.html'), page.path)
          await save('404.html', '/404')

          // Если показ в поиске закрыт в .figma/make/site.json, robots.txt с запретом уже создан.
          const robotsFile = path.join(outDir, 'robots.txt')
          if (!existsSync(robotsFile)) await writeFile(robotsFile, robots)
          if (sitemap) await writeFile(path.join(outDir, 'sitemap.xml'), sitemap)
          config.logger.info(`Готовых страниц: ${pages.length}, и страница 404`)
        } finally {
          await rm(serverDir, { recursive: true, force: true })
        }
      },
    },
    // Просмотр сборки ведёт себя как обычный хостинг: отдаёт готовую страницу или 404
    configurePreviewServer(server) {
      const outDir = path.resolve(server.config.root, server.config.build.outDir)
      return () => {
        server.middlewares.use(async (req, res, next) => {
          const pathname = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/index\.html$/, '')
          const page = path.join(outDir, pathname, 'index.html')
          const found = existsSync(page)
          const file = found ? page : path.join(outDir, '404.html')
          if (!existsSync(file)) return next()
          res.statusCode = found ? 200 : 404
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(await readFile(file))
        })
      }
    },
  }
}
