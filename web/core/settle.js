'use strict'

import { check, money } from './domain.js'
const EXACT_LIMIT = 16

function greedy(rows) {
  const byAmount = (a, b) => b.amount - a.amount || (a.id < b.id ? -1 : 1)
  const queue = sign => rows.filter(r => sign * r.net > 0).map(r => ({ id: r.id, amount: sign * r.net })).sort(byAmount)
  const plus = queue(1), minus = queue(-1), transfers = []
  let i = 0, j = 0
  while (i < plus.length && j < minus.length) {
    const amount = Math.min(plus[i].amount, minus[j].amount)
    transfers.push({ from: minus[j].id, to: plus[i].id, amount })
    plus[i].amount -= amount
    minus[j].amount -= amount
    if (!plus[i].amount) i++
    if (!minus[j].amount) j++
  }
  check(i === plus.length && j === minus.length, '余额不守恒')
  return transfers
}

// In a maximum zero-sum partition, two opposite balances can form a pair:
// merge the remainders of their original groups without losing a group.
function pairOpposites(rows) {
  const pairs = [], rest = []
  for (const row of rows.slice().sort((a,b) => a.id < b.id ? -1 : 1)) {
    const index = rest.findIndex(other => other.net === -row.net)
    if (index === -1) { rest.push(row); continue }
    const [other] = rest.splice(index, 1)
    const [payer, receiver] = row.net < 0 ? [row, other] : [other, row]
    pairs.push({from:payer.id, to:receiver.id, amount:receiver.net})
  }
  return {pairs, rest}
}

// Maximize the number of zero-sum prefixes across every ordering of the subset.
function* optimalGroups(rows) {
  const size = 1 << rows.length
  const sum = new Float64Array(size), groups = new Uint8Array(size), last = new Uint8Array(size)
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask
    sum[mask] = sum[mask ^ bit] + rows[31 - Math.clz32(bit)].net
    let best = -1
    for (let bits = mask; bits; bits &= bits - 1) {
      const choice = bits & -bits, previous = groups[mask ^ choice]
      if (previous > best) {
        best = previous
        last[mask] = 31 - Math.clz32(choice)
      }
    }
    groups[mask] = best + (sum[mask] === 0 ? 1 : 0)
    if ((mask & 1023) === 0) yield
  }
  const result = []
  let group = [], balance = 0
  for (let mask = size - 1; mask;) {
    const i = last[mask]
    group.push(rows[i])
    balance += rows[i].net
    mask ^= 1 << i
    if (!balance) { result.push(group); group = [] }
  }
  return result
}
function* planSteps(rows) {
  const nonzero = rows.filter(r => r.net !== 0)
  const first = greedy(nonzero)
  const credit = nonzero.filter(r => r.net > 0).length
  const lower = Math.max(credit, nonzero.length - credit)
  if (first.length === lower) return { optimal: true, transfers: first }
  const large = nonzero.length > EXACT_LIMIT
  const {pairs, rest} = large ? pairOpposites(nonzero) : {pairs:[], rest:nonzero}
  if (rest.length > EXACT_LIMIT) {
    const paired = pairs.length ? pairs.concat(greedy(rest)) : first
    const transfers = paired.length < first.length ? paired : first
    return { optimal: transfers.length === lower, transfers }
  }
  const transfers = pairs
  const groups = yield* optimalGroups(rest)
  for (const group of groups) transfers.push(...greedy(group))
  // Keep the established ordering for small activities and ties on large ones.
  return { optimal: true, transfers: large && transfers.length === first.length ? first : transfers }
}
function plan(rows) {
  const steps = planSteps(rows)
  let result = steps.next()
  while (!result.done) result = steps.next()
  return result.value
}
function summarize(a) {
  const people = new Map(a.members.map(m => [m.id, { id: m.id, name: m.name, paid: 0, owed: 0, net: 0 }]))
  const involved = new Set(), categories = new Map(), dates = new Map()
  let total = 0
  for (const b of a.bills) {
    involved.add(b.payer)
    people.get(b.payer).paid += b.cents
    const share = Math.floor(b.cents / b.people.length), remainder = b.cents % b.people.length
    b.people.forEach((person, i) => {
      involved.add(person)
      people.get(person).owed += share + (i < remainder ? 1 : 0)
    })
    total += b.cents
    categories.set(b.category, (categories.get(b.category) || 0) + b.cents)
    dates.set(b.date, (dates.get(b.date) || 0) + b.cents)
  }
  const rows = Array.from(people.values()).filter(r => involved.has(r.id))
  for (const r of rows) r.net = r.paid - r.owed
  return { total, count: a.bills.length, personCount: rows.length, rows,
    categories: Array.from(categories, ([name, amount]) => ({name, amount})).sort((x,y) => y.amount - x.amount),
    dates: Array.from(dates, ([date, amount]) => ({date, amount})).sort((x,y) => x.date < y.date ? -1 : 1) }
}
function report(a) {
  const summary = summarize(a)
  return {...summary, ...plan(summary.rows)}
}
async function cooperativeReport(a) {
  const summary = summarize(a), steps = planSteps(summary.rows)
  let result = steps.next()
  let deadline = 0
  while (!result.done) {
    // Give the page an immediate paint opportunity, then yield only after a
    // short CPU slice. Yielding after every subset block adds timer-clamp
    // latency even on a device that finishes the entire plan within one frame.
    if (performance.now() >= deadline) {
      await new Promise(resolve => setTimeout(resolve, 0))
      deadline = performance.now() + 4
    }
    result = steps.next()
  }
  return {...summary, ...result.value}
}
function projection(a, r, person = '') {
  const names = new Map(a.members.map(m => [m.id, m.name]))
  check(!person || names.has(person), '成员不存在')
  const rows = person ? r.rows.filter(row => row.id === person) : r.rows
  if (person && !rows.length) rows.push({id: person, name: names.get(person), paid: 0, owed: 0, net: 0})
  return {
    title: a.title, revision: a.revision, person: person ? names.get(person) : '',
    total: r.total, count: r.count, personCount: r.personCount, optimal: r.optimal,
    rows: rows.map(({name, paid, owed, net}) => ({name, paid, owed, net})),
    transfers: r.transfers.filter(t => !person || t.from === person || t.to === person)
      .map(t => ({from: names.get(t.from), to: names.get(t.to), amount: t.amount}))
  }
}
function settlementSections(s) {
  return {
    overview:'活动总消费 ¥' + money(s.total) + ' · ' + s.personCount + ' 人参与 · ' + s.count + ' 笔账单',
    members:s.rows.map(r => r.name + '　垫付 ¥' + money(r.paid) + '，应摊 ¥' + money(r.owed) +
      (r.net === 0 ? '，已平' : (r.net > 0 ? '，净应收 ¥' : '，净应付 ¥') + money(Math.abs(r.net)))),
    heading:(s.person ? '本人相关转账' : (s.optimal ? '最少转账' : '优化转账方案')) + ' · ' + s.transfers.length + ' 笔',
    transfers:s.transfers.map(t => t.from + ' → ' + t.to + '　¥' + money(t.amount)),
    note:s.optimal ? (s.person ? '本人的收付款来自全体成员的最少转账方案。' : '') :
      '需收付的成员超过 ' + EXACT_LIMIT + ' 人，已按金额匹配，可能还有笔数更少的方案。'
  }
}
function lines(s) {
  const parts = settlementSections(s)
  return ['【一块分账｜' + s.title + '】', s.person ? s.person + '的结算' : '全体结算',
    parts.overview, '', ...parts.members, '', parts.heading, ...parts.transfers,
    ...(parts.note ? [parts.note] : [])]
}
export { EXACT_LIMIT, plan, greedy, report, cooperativeReport, projection, settlementSections, lines }
