import * as d from './domain.js'
import { convert } from './import.js'

const VERSION = 2
const STORAGE_MIB = 16
const BACKUP_MIB = 32
const FORMAT = 'onesplit-backup'
export const STORAGE_KEY = 'onesplit.offline'

export function uid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return 'a' + Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
}

function clone(value) { return JSON.parse(JSON.stringify(value)) }
function checkSize(text, mib) {
  const limit = mib * 1024 * 1024
  d.check(typeof text === 'string' && text.length <= limit &&
    new TextEncoder().encode(text).length <= limit, '数据超过 ' + mib + ' MiB 上限')
}
function normalize(data, metadataAllowance = 0) {
  d.check(data && Array.isArray(data.activities) && Array.isArray(data.favorites) &&
    data.favorites.length <= 128, '活动或常用成员数据格式有误')
  const seen = new Set()
  const activities = data.activities.map((item, n) => {
    try {
      const activity = d.validateSnapshot(item, item.id, metadataAllowance)
      d.check(!seen.has(activity.id), '活动编号重复')
      seen.add(activity.id)
      return activity
    } catch (error) { throw new Error('第 ' + (n + 1) + ' 个活动有误：' + error.message) }
  })
  const favorites = [...new Set(data.favorites.map(name => d.label(name, 24, '常用称呼')))]
  return {activities, favorites}
}
function decode(raw) {
  if (raw === '') return {version:VERSION, generation:0, activities:[], favorites:[]}
  checkSize(raw, STORAGE_MIB)
  let data
  try { data = JSON.parse(raw) } catch { throw new Error('本机账本读取失败，请检查存储并保留已有备份') }
  d.check(data && [1, VERSION].includes(data.version), '本机数据版本不受支持')
  d.check(Number.isSafeInteger(data.generation) && data.generation >= 0, '本机数据版本号损坏')
  if (data.version === 1 && data.favorites === undefined) data.favorites = []
  return {version:VERSION, generation:data.generation, ...normalize(data, d.RECOVERY_BYTES)}
}

// This stable, non-security identifier is always followed by a full content comparison.
function contentId(text) {
  let a = 2166136261, b = 5381
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619)
    b = Math.imul(b, 33) ^ text.charCodeAt(i)
  }
  return (a >>> 0).toString(36) + '_' + (b >>> 0).toString(36)
}
function body(activity) { return JSON.stringify({...activity, id:'', revision:0}) }
function parseImport(text, title) {
  checkSize(text, BACKUP_MIB)
  let data
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')) }
  catch { throw new Error('请打开完整的 UTF-8 JSON 备份文件') }
  if (Array.isArray(data)) {
    // Stable IDs make repeated imports of the same Windows file recognizable.
    let counter = 0
    const a = convert(JSON.stringify(data), title || '桌面账本', () => 'desktop' + (++counter))
    const fixedIds = data.length > 0 && data.every(row => typeof row.bill_id === 'string')
    const identity = fixedIds ? a.bills.map(b => b.id).sort() : [a.bills,a.members]
    a.id = 'desktop_' + contentId(JSON.stringify(identity))
    return {activities:[d.fit(a)], favorites:[]}
  }
  d.check(data && [FORMAT, 'yikuai-ledger-backup'].includes(data.format), '请选择一块分账或桌面版的备份文件')
  d.check(data.version === 1, '暂不支持此备份版本')
  return normalize(data, data.format === FORMAT ? d.RECOVERY_BYTES : 0)
}
function browserStorage() {
  return {
    read: () => localStorage.getItem(STORAGE_KEY) ?? '',
    write(expected, json) {
      const raw = localStorage.getItem(STORAGE_KEY)
      if ((raw === null ? 0 : JSON.parse(raw).generation) !== expected) return false
      localStorage.setItem(STORAGE_KEY, json)
      return true
    }
  }
}

export function createDatabase(adapter) {
  let cached
  const tickets = new WeakMap()
  function storage() { return adapter || globalThis.OneSplitStorage || browserStorage() }
  function state() {
    if (!cached) cached = decode(storage().read())
    return cached
  }
  function persist(previous, changes) {
    d.check(Number.isSafeInteger(previous.generation + 1), '数据库版本号已达上限')
    const next = {...previous, ...changes, version:VERSION, generation:previous.generation + 1}
    const json = JSON.stringify(next)
    checkSize(json, STORAGE_MIB)
    try {
      d.check(storage().write(previous.generation, json) === true, '保存失败，请重新打开页面核对数据或检查剩余空间')
    } catch (e) { cached = undefined; throw e }
    cached = next
  }
  function locate(s, id) {
    const index = s.activities.findIndex(a => a.id === id)
    d.check(index !== -1, '活动不存在或已移除')
    return index
  }
  function compare(s, data) {
    const existing = new Map(s.activities.map(a => [a.id, a]))
    const add = [], duplicates = [], conflicts = []
    for (const activity of data.activities) {
      const local = existing.get(activity.id)
      if (!local) add.push(activity)
      else if (body(local) === body(activity)) duplicates.push(activity)
      else conflicts.push(activity)
    }
    const missing = data.favorites.filter(name => !s.favorites.includes(name))
    const names = missing.slice(0, 128 - s.favorites.length)
    return {add, duplicates, conflicts, names, omittedNames:missing.length - names.length}
  }
  return {
    refresh() { cached = undefined },
    refreshIfChanged() {
      const source = storage()
      if (cached && source.generation?.() === cached.generation) return false
      cached = undefined
      return true
    },
    list: () => clone(state().activities),
    summaries() {
      return state().activities.map(a => ({
        id: a.id, title: a.title, status: a.status,
        memberNames: a.members.map(m => m.name),
        billCount: a.bills.length,
        total: a.bills.reduce((sum, bill) => sum + bill.cents, 0)
      }))
    },
    get(id) { const s = state(); return clone(s.activities[locate(s, id)]) },
    create(title) {
      const s = state(), a = d.newActivity(uid(), title)
      persist(s, {activities:[a, ...s.activities]})
      return clone(a)
    },
    apply(id, op, expected) {
      const s = state(), index = locate(s, id)
      const a = d.apply(s.activities[index], op, expected)
      const activities = s.activities.slice()
      activities[index] = a
      persist(s, {activities})
      return clone(a)
    },
    delete(id, expected) {
      const s = state(), index = locate(s, id)
      d.check(s.activities[index].revision === expected, '活动已有修改，请重新确认')
      persist(s, {activities:s.activities.filter(a => a.id !== id)})
    },
    favorites: () => state().favorites.slice(),
    favorite(value, enabled) {
      const s = state(), name = d.label(value, 24, '常用称呼')
      if (enabled === s.favorites.includes(name)) return
      if (enabled) d.check(s.favorites.length < 128, '最多保存 128 个常用称呼')
      persist(s, {favorites:enabled ? [...s.favorites, name] : s.favorites.filter(x => x !== name)})
    },
    exportJSON(id) {
      const s = state()
      const activities = id ? [s.activities[locate(s, id)]] : s.activities
      return JSON.stringify({format:FORMAT, version:1, activities, favorites:id ? [] : s.favorites})
    },
    previewImport(text, title) {
      cached = undefined
      const s = state(), data = parseImport(text, title)
      const batch = compare(s, data), token = {}
      tickets.set(token, {generation:s.generation, batch})
      return {add:batch.add.length, duplicates:batch.duplicates.length, omittedNames:batch.omittedNames,
        conflicts:batch.conflicts.map(({id, title}) => ({id, title})), names:batch.names.length,
        activities:data.activities.map(({id,title,members,bills}) => ({id,title,people:members.length,bills:bills.length})), token}
    },
    commitImport(token, choice = 'skip') {
      d.check(['skip', 'replace', 'copy'].includes(choice), '请选择冲突处理方式')
      cached = undefined
      const saved = tickets.get(token), s = state()
      d.check(saved && saved.generation === s.generation, '活动已变化，请重新预览导入')
      const {add, duplicates, conflicts, names} = saved.batch
      const byId = new Map(s.activities.map(a => [a.id, a]))
      for (const a of add) byId.set(a.id, a)
      let added = add.length, replaced = 0, skipped = duplicates.length
      for (const a of conflicts) {
        if (choice === 'skip') { skipped++; continue }
        if (choice === 'replace') {
          const revision = Math.max(a.revision, byId.get(a.id).revision) + 1
          d.check(revision <= 1e9, '活动版本号已达上限，请导入为副本')
          byId.set(a.id, d.fit({...a, revision}))
          replaced++
          continue
        }
        const baseId = 'copy_' + contentId(a.id + body(a))
        const title = a.title.slice(0,36).replace(/[\uD800-\uDBFF]$/, '') + '（副本）'
        const proposed = {...a, id:baseId, title, revision:0}
        const proposedBody = body(proposed)
        let suffix = 0
        while (byId.has(proposed.id) && body(byId.get(proposed.id)) !== proposedBody) {
          proposed.id = baseId + '_' + (++suffix)
        }
        if (byId.has(proposed.id)) { skipped++; continue }
        byId.set(proposed.id, d.fit(proposed))
        added++
      }
      if (added || replaced || names.length) persist(s, {activities:[...byId.values()], favorites:[...s.favorites, ...names]})
      tickets.delete(token)
      return {added, replaced, skipped, names:names.length}
    }
  }
}

export const db = createDatabase()

export function exportCSV(a) {
  const names = new Map(a.members.map(m => [m.id, m.name]))
  function cell(value) {
    let text = String(value)
    if (/^\s*[=+@-]/.test(text)) text = "'" + text
    return '"' + text.replace(/"/g, '""') + '"'
  }
  const rows = [['日期','分类','金额（元）','付款人','分摊成员','备注'],
    ...a.bills.map(b => [b.date, b.category, d.money(b.cents), names.get(b.payer),
      b.people.map(id => names.get(id)).join('、'), b.note])]
  return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n')
}
