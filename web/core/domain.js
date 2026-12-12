'use strict'

const CATEGORIES = ['餐饮', '交通', '购物', '住宿', '娱乐', '学习', '医疗', '其他']
const MAX_MEMBERS = 64
const MAX_BILLS = 400
// Older imports could expand an ID, title or revision after the size check.
// Allow reading those activities and reopening them to remove content.
const RECOVERY_BYTES = 64
// 400 bills at this limit still add up to an exact integer number of cents.
const MAX_CENTS = 10 ** 13 - 1

function check(value, message) {
  if (!value) throw new Error(message)
}
function label(value, max, what, optional = false) {
  check(typeof value === 'string', '请填写' + what)
  const text = value.trim()
  check((optional || text.length) && text.length <= max && !/[\x00-\x1f\x7f]/.test(text), what + '格式或长度有误')
  return text
}
function billNote(value = '') {
  check(typeof value === 'string', '请填写有效的备注')
  const normalized = value.replace(/\r\n?/g, '\n')
  check(!/[\x00-\x09\x0b-\x1f\x7f]/.test(normalized), '备注含有不支持的控制字符')
  const text = normalized.trim()
  check(text.length <= 160, '备注最多 160 个字')
  return text
}
function id(value) {
  check(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value) &&
    value !== 'prototype' && !Object.prototype.hasOwnProperty.call(Object.prototype,value), '标识无效')
  return value
}
function cents(input) {
  check(typeof input === 'string' || typeof input === 'number', '金额须为数字或十进制文本')
  const text = String(input).trim()
  check(/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text), '金额须为正数，最多两位小数')
  const [yuan, fraction = ''] = text.split('.')
  const value = Number(yuan) * 100 + Number((fraction + '00').slice(0, 2))
  check(value > 0 && value <= MAX_CENTS, '单笔金额范围为 0.01 至 ' + money(MAX_CENTS) + ' 元')
  return value
}
function money(n) {
  check(Number.isSafeInteger(n), '金额须为整数分')
  const v = Math.abs(n)
  return (n < 0 ? '-' : '') + Math.floor(v / 100) + '.' + ('0' + (v % 100)).slice(-2)
}
function validDate(s) {
  check(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s), '日期格式错误')
  const d = new Date(s + 'T00:00:00Z')
  check(Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s, '日期不存在')
  return s
}
function newActivity(key, title) {
  return { id: id(key), title: label(title, 40, '活动名称'), status: 'active', revision: 0, members: [], bills: [] }
}
function member(input, kind = 'manual') {
  return { id: id(input.id), name: label(input.name, 24, '成员称呼'), kind }
}
function bill(input, members, previousOrder) {
  const known = new Set(members.map(m => m.id))
  const payer = id(input.payer)
  check(known.has(payer), '请选择本活动付款人')
  check(Array.isArray(input.people) && input.people.length > 0 && input.people.length <= known.size, '至少选择一位分摊成员')
  const selected = new Set(input.people)
  check(selected.size === input.people.length && input.people.every(k => known.has(k)), '分摊成员重复或不在本活动')
  check(Number.isSafeInteger(input.cents) && input.cents > 0 && input.cents <= MAX_CENTS, '账单金额无效')
  return {
    id: id(input.id), cents: input.cents, category: label(input.category, 24, '分类'), payer,
    people: previousOrder && previousOrder.length===selected.size && previousOrder.every(k=>selected.has(k))
      ? previousOrder.slice() : members.filter(m => selected.has(m.id)).map(m => m.id),
    date: validDate(input.date), note: billNote(input.note)
  }
}
function appendMember(a, m) {
  check(a.members.length < MAX_MEMBERS, '单次活动最多 64 人')
  check(!a.members.some(existing => existing.id === m.id), '成员标识重复')
  check(!a.members.some(existing => existing.name === m.name), '已有同名称呼，请增加区分文字')
  a.members.push(m)
}
function billsForMember(activity, memberId) {
  return activity.bills.filter(b => b.payer === memberId || b.people.includes(memberId))
}
function fit(a, metadataAllowance = 0) {
  const json=JSON.stringify(a)
  let bytes=0
  for(let i=0;i<json.length;i++){
    const code=json.charCodeAt(i)
    if(code<128) bytes++
    else if(code<2048) bytes+=2
    else if(code>=0xd800 && code<=0xdbff) {bytes+=4; i++}
    else bytes+=3
  }
  check(bytes<=480000+metadataAllowance,'活动记录已达存储上限，请减少账单内容或另建活动')
  return a
}
function apply(activity, op, expected) {
  check(activity.revision === expected, '数据已更新，请刷新后再操作')
  check(expected < 1e9, '活动版本号已达上限，请另建活动')
  if (op.type === 'reopen') check(activity.status === 'ended', '只有已结束的活动可以重新开启')
  else check(activity.status === 'active' || (activity.status === 'ended' && op.type === 'rename'), '活动已结束')
  const a = { ...activity, members: activity.members.slice(), bills: activity.bills.slice() }
  switch (op.type) {
    case 'addMember': appendMember(a, member(op.member)); break
    case 'addMembers':
      check(Array.isArray(op.members) && op.members.length > 0 && op.members.length <= MAX_MEMBERS, '请选择 1 至 64 名成员')
      for (const person of op.members) appendMember(a, member(person))
      break
    case 'removeMember': {
      const memberId = id(op.id)
      const index = a.members.findIndex(m => m.id === memberId)
      check(index >= 0, '该成员已移出活动')

      const related = billsForMember(a, memberId)
      check(!related.some(b => b.payer === memberId), '请先在关联账单中更换付款人')
      check(!related.some(b => b.people.length === 1), '请先为只有该成员分摊的账单选择其他分摊人')
      if (related.length) {
        check(op.recalculate === true, '请先核对关联账单，并确认重新分摊')
        a.bills = a.bills.map(b => b.people.includes(memberId)
          ? {...b, people:b.people.filter(person => person !== memberId)} : b)
      }
      a.members.splice(index, 1)
      break
    }
    case 'editMember': {
      const index = a.members.findIndex(m => m.id === id(op.id))
      check(index >= 0, '成员不存在')
      const updated = member({id:op.id, name:op.name})
      check(!a.members.some((m, i) => i !== index && m.name === updated.name), '已有同名称呼，请增加区分文字')
      a.members[index] = updated
      break
    }
    case 'rename': a.title = label(op.title, 40, '活动名称'); break
    case 'addBill':
      check(a.bills.length < MAX_BILLS, '单次活动最多 400 笔')
      check(!a.bills.some(b => b.id === op.bill.id), '该账单已存在')
      a.bills.push(bill(op.bill, a.members))
      break
    case 'editBill':
    case 'deleteBill': {
      const key = id(op.type === 'editBill' ? op.bill.id : op.id)
      const i = a.bills.findIndex(b => b.id === key)
      check(i >= 0, '账单已删除')
      if (op.type === 'editBill') a.bills[i] = bill(op.bill, a.members, a.bills[i].people)
      else a.bills.splice(i, 1)
      break
    }
    case 'end': a.status = 'ended'; break
    case 'reopen': a.status = 'active'; break
    default: throw new Error('未知操作')
  }
  a.revision++
  return fit(a, op.type === 'reopen' ? RECOVERY_BYTES : 0)
}
// Construct a detached, validated activity strictly from portable ledger fields.
function validateSnapshot(input, key = input.id, metadataAllowance = 0) {
  const a = newActivity(key, input.title)
  check(Array.isArray(input.members) && input.members.length <= MAX_MEMBERS &&
    Array.isArray(input.bills) && input.bills.length <= MAX_BILLS, '活动数据规模无效')
  for (const m of input.members) appendMember(a, member(m))
  const ids = new Set()
  a.bills = input.bills.map(raw => {
    const b = bill(raw, a.members, raw.people)
    check(!ids.has(b.id), '账单标识重复')
    ids.add(b.id)
    return b
  })
  check(['active','ended'].includes(input.status), '活动状态无效')
  a.status = input.status
  check(Number.isSafeInteger(input.revision) && input.revision>=0 && input.revision<=1e9,'账本版本无效')
  a.revision=input.revision
  return fit(a, metadataAllowance)
}
export { CATEGORIES, MAX_MEMBERS, MAX_BILLS, MAX_CENTS, RECOVERY_BYTES, check, label, id, cents, money, newActivity, member, bill, appendMember, billsForMember, apply, validateSnapshot, fit }
