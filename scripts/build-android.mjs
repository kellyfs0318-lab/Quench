import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const indexPath = path.join(projectRoot, 'index.html')
const templatePath = path.join(projectRoot, 'index.template.html')
const originalIndex = await readFile(indexPath, 'utf8')

try {
  await writeFile(indexPath, await readFile(templatePath, 'utf8'))
  execFileSync(process.execPath, [path.join(projectRoot, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'android'], {
    cwd: projectRoot,
    stdio: 'inherit',
  })
} finally {
  await writeFile(indexPath, originalIndex)
}
