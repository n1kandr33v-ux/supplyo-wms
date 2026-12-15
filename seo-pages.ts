import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {publishTools} from './kiz-pages.js'
const pages = [
  { path: 'wildberries', title: 'Сборка заказов FBS Wildberries',
    description: 'Собирайте поставки Wildberries со сканером, проверяйте КИЗ и автоматически печатайте этикетки в supply WMS.' },
  { path: 'ozon', title: 'Сборка отправлений FBS Ozon',
    description: 'Собирайте отправления Ozon со сканером и печатайте этикетки в supply WMS после подтверждения маркетплейсом.' },
  { path: 'skladskoy-uchet', title: 'Складской учёт и инвентаризация',
    description: 'Ведите фактические остатки и адреса хранения, проводите инвентаризацию по баркодам и выгружайте результаты в Excel.' },
]
const site = 'https://supplyteam.ru/'

export async function writeLandingPages(outDir: string) {
  const index = await readFile(resolve(outDir, 'index.html'), 'utf8')
  const css = index.match(/<link rel="stylesheet"[^>]+>/g)
  if (!css) throw new Error('Missing landing styles')
  const footer = await readFile(resolve('src/footer-content.html'), 'utf8')
  for (const name of ['dubl-kiz.html','fulfillment.html']) {
    const page = await readFile(resolve('public',name), 'utf8')
    await writeFile(resolve(outDir,name), page.replace('<!-- shared styles -->', css.join('\n')).replace('<!-- shared footer -->', footer.replace('{{year}}', String(new Date().getFullYear()))))
  }
  await publishTools(outDir,await readFile(resolve(outDir,'dubl-kiz.html'),'utf8'))
  for (const { path, title, description } of pages) {
    const url = site + path
    const pageTitle = title + ' — supply WMS'
    const html = index
      .replace(/<title>[^<]+<\/title>/, `<title>${pageTitle}</title>`)
      .replace(/(name="description" content=")[^"]+/, `$1${description}`)
      .replace(/(rel="canonical" href=")[^"]+/, `$1${url}`)
      .replace(/(property="og:title" content=")[^"]+/, `$1${pageTitle}`)
      .replace(/(property="og:description" content=")[^"]+/, `$1${description}`)
      .replace(/(property="og:url" content=")[^"]+/, `$1${url}`)
      .replace(/<div id="root">[\s\S]*?\n    <\/div>/, `<div id="root" data-landing-title="${title}" data-landing-description="${description}"><main class="landing dark"><section class="landing-hero"><h1>${title}</h1><p class="landing-lead">${description}</p></section></main></div>`)
    await writeFile(resolve(outDir, path + '.html'), html)
  }
}
