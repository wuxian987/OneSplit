import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import * as domain from '../web/core/domain.js'
import {report} from '../web/core/settle.js'

export function evaluate(rows, d = domain, summarize = report) {
  const activity = d.newActivity('case', '示例')
  const ids = [...new Set(rows.flatMap(([,payer,people]) => [payer,...people]))].sort()
  activity.members = ids.map(id => d.member({id,name:id}))
  activity.bills = rows.map(([amount,payer,people], index) => d.bill({
    id:'b'+index, cents:d.cents(amount), payer, people, date:'2026-01-01', category:'其他'
  }, activity.members))
  const r = summarize(activity)
  return {total:r.total, balances:Object.fromEntries(r.rows.map(row=>[row.id,row.net])),
    transfers:r.transfers, optimal:r.optimal}
}

if (process.argv[2] === '--mini') {
  const localRequire = createRequire(import.meta.url)
  const base = resolve(process.argv[3], 'miniprogram', 'lib')
  const d = localRequire(resolve(base, 'domain.js'))
  const s = localRequire(resolve(base, 'settle.js'))
  const cases = JSON.parse(readFileSync(0, 'utf8'))
  process.stdout.write(JSON.stringify(cases.map(rows=>({
    app:evaluate(rows), mini:evaluate(rows,d,s.report)
  }))))
}
