import * as domain from './domain.js'
import { cooperativeReport } from './settle.js'

export { domain }
export { db, uid, exportCSV, STORAGE_KEY } from './storage.js'
export { projection, lines, settlementSections } from './settle.js'

export async function calculate(activity) {
  let worker
  if (typeof Worker === 'function') {
    try { worker = new Worker(new URL('./worker.js', import.meta.url), {type:'module'}) }
    catch { /* An older system WebView may not support module workers. */ }
  }
  if (!worker) return cooperativeReport(activity)
  let watchdog
  try {
    return await new Promise((resolve, reject) => {
      let handled = false
      function fallback() {
        if (handled) return
        handled = true
        worker.terminate()
        resolve(cooperativeReport(activity))
      }
      worker.onmessage = ({data}) => {
        if (handled) return
        handled = true
        if (data.error) reject(new Error(data.error))
        else resolve(data.result)
      }
      worker.onerror = event => { event.preventDefault(); fallback() }
      worker.onmessageerror = fallback
      watchdog = setTimeout(fallback, 8000)
      try { worker.postMessage(activity) }
      catch { fallback() }
    })
  } finally { clearTimeout(watchdog); worker.terminate() }
}
