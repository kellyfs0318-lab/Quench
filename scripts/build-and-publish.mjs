import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const templatePath = path.join(projectRoot, 'index.template.html')
const indexPath = path.join(projectRoot, 'index.html')
const distPath = path.join(projectRoot, 'dist')
const assetsPath = path.join(projectRoot, 'assets')

await cp(templatePath, indexPath)
execFileSync(process.execPath, [path.join(projectRoot, 'node_modules/vite/bin/vite.js'), 'build'], {
  cwd: projectRoot,
  stdio: 'inherit',
})

const builtIndex = await readFile(path.join(distPath, 'index.html'), 'utf8')
const assetNames = await readdir(path.join(distPath, 'assets'))
await rm(assetsPath, { recursive: true, force: true })
await mkdir(assetsPath, { recursive: true })
for (const name of assetNames) {
  await cp(path.join(distPath, 'assets', name), path.join(assetsPath, name))
}
await writeFile(indexPath, builtIndex)
for (const name of ['service-worker.js', 'manifest.webmanifest', 'quench-icon.svg', 'quench-icon-192.png', 'quench-icon-512.png']) {
  await cp(path.join(distPath, name), path.join(projectRoot, name))
}

const copiedAssets = await readdir(assetsPath)
console.log(`Published ${copiedAssets.length} generated assets into the GitHub Pages root.`)
console.log('index.template.html remains the editable Vite HTML source.')
