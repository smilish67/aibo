import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { ROOM_TEXT_LIMIT } from '../../shared/workroom'

// Only this fixed reader runs in the worker. Document bytes are structured-cloned data.
const READER = String.raw`
const { workerData, parentPort } = require('node:worker_threads')
async function extract() {
  const { getDocument } = await import(workerData.entry)
  const loading = getDocument({
    data: new Uint8Array(workerData.bytes),
    isEvalSupported: false, enableXfa: false, disableFontFace: true,
    useWorkerFetch: false, useSystemFonts: false, verbosity: 0, useWasm:false,
    standardFontDataUrl:workerData.fonts, cMapUrl:workerData.cmaps,cMapPacked:true,
    maxImageSize:8_000_000,canvasMaxAreaInBytes:8_000_000,
    disableAutoFetch: true, disableStream: true, disableRange: true
  })
  try {
    const pdf = await loading.promise
    if (pdf.numPages > 40) return { error: 'pages' }
    if (workerData.page!==undefined) {
      if (workerData.page>pdf.numPages) return {error:'range'}
      const page=await pdf.getPage(workerData.page)
      const unit=page.getViewport({scale:1})
      if(![unit.width,unit.height].every(n=>Number.isFinite(n)&&n>=1&&n<=50_000))return {error:'range'}
      const scale=Math.min(2,1440/Math.max(unit.width,unit.height))
      const viewport=page.getViewport({scale})
      const canvas=pdf.canvasFactory.create(Math.ceil(viewport.width),Math.ceil(viewport.height))
      try {
        await page.render({viewport,canvas:canvas.canvas,canvasContext:canvas.context,annotationMode:0}).promise
        const encoded=canvas.canvas.toBuffer('image/png')
        if(encoded.length>8_000_000)return {error:'range'}
        return {text:'',missing:0,pages:pdf.numPages,pageImage:'data:image/png;base64,'+encoded.toString('base64')}
      } finally {
        pdf.canvasFactory.destroy(canvas)
        page.cleanup()
      }
    }
    let text = '', missing = 0
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index)
      const content = await page.getTextContent()
      let body = ''
      for (const item of content.items) {
        if (typeof item.str === 'string') body += item.str + (item.hasEOL ? '\n' : '')
        if (body.length + text.length > workerData.limit) return {
          text:(text+(text?'\n\n':'')+'['+index+'쪽]\n'+body).slice(0,workerData.limit+2),
          missing,pages:pdf.numPages,partial:true
        }
      }
      page.cleanup()
      if (!body.trim()) missing++
      else text += (text ? '\n\n' : '') + '[' + index + '쪽]\n' + body.trim()
    }
    return { text, missing, pages: pdf.numPages,partial:text.length>workerData.limit }
  } finally {
    await loading.destroy()
  }
}
extract().then(answer=>parentPort.postMessage(answer),()=>parentPort.postMessage({error:'document'}))
`

export type PdfResult = {
  text: string
  missing: number
  pages: number
  pageImage?: string
  partial?: boolean
}
let active = 0

export async function pdfText(bytes: Buffer, page?: number): Promise<PdfResult> {
  if (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || page > 40))
    throw Error('PDF 쪽 번호를 확인해 주세요.')
  if (active >= 2) throw Error('다른 PDF를 열고 있어요. 잠시 뒤 다시 시도해 주세요.')
  const load = createRequire(
    typeof __filename === 'string' ? __filename : join(process.cwd(), 'package.json')
  )
  const modulePath = load.resolve('pdfjs-dist/legacy/build/pdf.mjs')
  const entry = pathToFileURL(modulePath).href
  const folder = dirname(dirname(dirname(modulePath)))
  const fonts = join(folder, 'standard_fonts') + sep,
    cmaps = join(folder, 'cmaps') + sep
  const worker = new Worker(READER, {
    eval: true,
    workerData: { bytes, entry, limit: ROOM_TEXT_LIMIT, page, fonts, cmaps },
    execArgv: [],
    stdout: true,
    stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 192, stackSizeMb: 4 }
  })
  active++
  worker.stdout.resume()
  worker.stderr.resume()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<PdfResult>((resolve, reject) => {
      const failed = () =>
        reject(Error('PDF를 읽지 못했어요. 암호와 문서 손상 여부를 확인해 주세요.'))
      timer = setTimeout(
        () =>
          reject(Error('PDF 읽기 시간을 초과했어요. 필요한 페이지만 담은 사본을 선택해 주세요.')),
        12_000
      )
      worker.once('error', failed)
      worker.once('exit', failed)
      worker.once('message', (result: PdfResult & { error?: string }) => {
        if (result.error === 'pages') reject(Error('40쪽 이내 PDF만 미리 볼 수 있어요.'))
        else if (result.error === 'range') reject(Error('PDF에서 표시할 수 없는 쪽이에요.'))
        else if (typeof result.text !== 'string') failed()
        else resolve(result)
      })
    })
  } finally {
    clearTimeout(timer)
    active--
    await worker.terminate()
  }
}
