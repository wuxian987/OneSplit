import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as d from '../web/core/domain.js'
import {report, projection, greedy, plan, cooperativeReport} from '../web/core/settle.js'
import {evaluate} from './cross-engine.mjs'
import {calculate} from '../web/core/index.js'
const read = name => JSON.parse(readFileSync(new URL('./fixtures/'+name, import.meta.url)))
const sample = read('anonymous-example.json')

function activity() {
  const a = d.newActivity('trip', '聚餐')
  a.members = 'ABCD'.split('').map(id => d.member({id,name:id}))
  a.bills = sample.map(row=>d.bill({
    id:row.bill_id,cents:d.cents(row.amount),category:row.category,payer:row.payer,
    people:row.participants,date:row.date,note:row.note
  },a.members))
  return a
}
function clears(rows, transfers) {
  const b = new Map(rows.map(r => [r.id, r.net]))
  for (const t of transfers) {
    assert.ok(Number.isSafeInteger(t.amount) && t.amount > 0 && t.from !== t.to)
    b.set(t.from,b.get(t.from)+t.amount)
    b.set(t.to,b.get(t.to)-t.amount)
  }
  assert.ok([...b.values()].every(n => n===0))
}
test('桌面五笔账单，逐人明细、三笔转账和三张图', () => {
  const a=activity(),r=report(a)
  assert.deepEqual([r.total,r.count,r.personCount],[132100,5,4])
  assert.deepEqual(r.rows.map(x=>[x.paid,x.owed,x.net]),[[78100,35550,42550],[36000,30500,5500],[18000,32200,-14200],[0,33850,-33850]])
  assert.deepEqual(r.transfers,[{from:'D',to:'A',amount:33850},{from:'C',to:'A',amount:8700},{from:'C',to:'B',amount:5500}])
  assert.deepEqual(r.categories.map(x=>x.amount),[104000,18000,6700,3400])
  assert.deepEqual(r.dates.map(x=>x.amount),[18000,68000,36000,3400,6700])
  const sameDay={...a,bills:a.bills.map(b=>({...b,date:'2026-07-15'}))}
  assert.deepEqual(report(sameDay).dates,[{date:'2026-07-15',amount:132100}])
  clears(r.rows,r.transfers)
})
test('余分、纯代垫、一分钱和输入校验', () => {
  const a=activity()
  a.bills=[d.bill({...a.bills[0],cents:100,payer:'D',people:['C','A','B']},a.members)]
  let r=report(a)
  assert.deepEqual(r.rows.map(x=>x.owed),[34,33,33,0]); clears(r.rows,r.transfers)
  a.bills[0].cents=1; r=report(a); assert.equal(r.transfers[0].amount,1); clears(r.rows,r.transfers)
  for(const v of ['1.001','-3','0','1e2','Infinity']) assert.throws(()=>d.cents(v))
  for (const v of [[12], [['2.33']], {amount: 8}]) assert.throws(() => d.cents(v), /金额/)
  assert.equal(d.cents(12.30), 1230)
  assert.equal(d.cents('0.29'),29)
  assert.throws(()=>d.bill({...a.bills[0],date:'2025-02-29'},a.members))
})
// Independent oracle: settle the first balance against each possible opposite balance in turn.
function oracle(values) {
  const v=values.filter(Boolean)
  if (!v.length) return 0
  let best=Infinity
  for(let i=1;i<v.length;i++) if(v[0]*v[i]<0) {
    const tail=v.slice(1); tail[i-1]+=v[0]
    best=Math.min(best,1+oracle(tail))
  }
  return best
}
test('贪心反例与独立穷举最优性',()=>{
  const example=[8,7,5,-10,-8,-2].map((net,i)=>({id:'p'+i,net}))
  assert.equal(greedy(example).length,5);assert.equal(plan(example).transfers.length,4)
  let seed=71, counter=0
  const rand=()=> (seed=(seed*48271)%2147483647)
  for(let t=0;t<440;t++){
    const vals=Array.from({length:3+(t%5)},()=>rand()%15-7)
    vals.push(-vals.reduce((a,b)=>a+b,0))
    const rows=vals.map((net,i)=>({id:'p'+i,net}))
    const r=plan(rows); clears(rows,r.transfers)
    assert.equal(r.transfers.length,oracle(vals)); assert.ok(r.optimal)
    if(greedy(rows).length>r.transfers.length) counter++
  }
  assert.ok(counter>0)
})
test('16 人精确求最少，17 人消去等额收付后仍可精确求解，达到下界时直接返回',()=>{
  const base=[8,7,5,-10,-8,-2,100,-100,200,-200,300,-300,400,-400,500,-500]
  const makeRows=values=>values.map((net,i)=>({id:'p'+i,net}))
  const exact=makeRows([...base,0,0])
  const best=plan(exact)
  assert.equal(greedy(exact).length,10)
  // Eight transfers would pair each debtor with an equal creditor, but 10 has no matching credit.
  assert.equal(best.optimal,true);assert.equal(best.transfers.length,9);clears(exact,best.transfers)
  const over=makeRows([...base.slice(0,-2),450,50,-500])
  const reduced=plan(over)
  assert.equal(greedy(over).length, 15)
  assert.equal(reduced.optimal, true)
  assert.equal(reduced.transfers.length, 10)
  clears(over, reduced.transfers)
  const pairs=makeRows(Array(9).fill(10).concat(Array(9).fill(-10)))
  const proved=plan(pairs)
  assert.equal(proved.optimal,true);assert.equal(proved.transfers.length,9);clears(pairs,proved.transfers)
})
test('大活动先匹配等额收付可达下界，若反而增加笔数则保留原方案', () => {
  const rows = amounts => amounts.map((net, i) => ({id: 'p' + i, net}))
  const repeated = rows([9, 8, 1, -10, -8, ...Array(6).fill([12, -12]).flat()])
  assert.equal(greedy(repeated).length, 10)
  const best = plan(repeated)
  assert.equal(best.transfers.length, 9)
  assert.equal(best.optimal, true)
  clears(repeated, best.transfers)
  assert.deepEqual(plan([...repeated].reverse()), best)

  const counterexample = rows([6,14,10,3,12,18,6,-9,3,18,-11,1,17,-21,18,2,-13,5,-11,22,9,-99])
  assert.equal(1+greedy(counterexample.filter(r=>Math.abs(r.net)!==9)).length,20)
  const retained = plan(counterexample)
  assert.equal(retained.transfers.length, 19)
  assert.equal(retained.optimal,false)
  assert.deepEqual(retained.transfers, greedy(counterexample))
  clears(counterexample, retained.transfers)
})
test('17 至 64 人的千组收支可全部结清，转账笔数不增加，输入不被修改',()=>{
  let seed=123
  const rand=()=>seed=seed*48271%2147483647
  let shorter=0
  for(let t=0;t<1000;t++){
    const amounts=Array.from({length:16+t%48},()=>((rand()%2)?1:-1)*(1+rand()%25))
    amounts.push(-amounts.reduce((a,b)=>a+b,0))
    const rows=amounts.map((net,i)=>Object.freeze({id:'p'+i,net}))
    const old=greedy(rows).length
    const result=plan(Object.freeze(rows))
    clears(rows,result.transfers)
    assert.ok(result.transfers.length<=old)
    if(result.transfers.length<old)shorter++
  }
  assert.ok(shorter>0)
})
test('大活动回退、隔离、修改删除与个人分享范围',()=>{
  const rows=Array.from({length:18},(_,i)=>({id:'p'+i,net:i<8?10:i<17?-7:-17}))
  const p=plan(rows); clears(rows,p.transfers); assert.equal(p.optimal,false)
  const a=activity(), changed=d.apply(a,{type:'editBill',bill:{...a.bills[0],cents:2}},0)
  assert.equal(report(changed).total,114102)
  assert.equal(report(d.apply(changed,{type:'deleteBill',id:a.bills[0].id},1)).total,114100)
  assert.equal(report(a).total,132100); assert.equal(report(d.newActivity('more','旅行')).total,0)
  const s=projection(a,report(a),'B'); assert.equal(s.rows.length,1); assert.equal(s.transfers.length,1)
})
test('容量上限、旧版单笔金额边界与没有涉账的成员',()=>{
  const a=activity(),first=a.bills[0]
  a.members.push(d.member({id:'idle',name:'新增未消费'}))
  a.bills=[d.bill({...first,cents:d.cents('99999999.99')},a.members)]
  assert.equal(report(a).total,9999999999);assert.equal(report(a).personCount,4)
  assert.deepEqual(projection(a,report(a),'idle').rows.map(r=>r.net),[0])
  assert.throws(()=>d.fit({...a,bytes:'汉'.repeat(160001)}),/存储上限/)
  assert.throws(()=>d.bill({...first,people:['A','A']},a.members),/重复/)
  assert.throws(()=>d.bill({...first,people:['outside']},a.members),/本活动/)
})

test('400 笔最高额在逐人分摊、转账和结算分享中保持整数分',async()=>{

  const a=d.newActivity('large','大额样例')
  const ids=Array.from('ABCDEFG')
  a.members=ids.map(id=>d.member({id,name:id}))
  const perBill=9999999999999n
  a.bills=Array.from({length:400},(_,i)=>d.bill({
    id:'b'+i,cents:Number(perBill),category:'其他',payer:'A',people:ids,date:'2026-12-02',note:''
  },a.members))
  const r=report(a)
  assert.equal(BigInt(r.total),perBill*400n)
  assert.equal(d.money(r.total),'39999999999996.00')
  for(const [index,row] of r.rows.entries()){
    const share=perBill/7n+(BigInt(index)<perBill%7n?1n:0n)
    assert.equal(BigInt(row.owed),share*400n)
  }
  assert.equal(r.rows.reduce((sum,row)=>sum+row.net,0),0)
  assert.equal(r.optimal,true)
  clears(r.rows,r.transfers)
  assert.equal(projection(a,r).total,r.total)
})

for (const [i, vector] of read('legacy-oracle.json').entries()) {
  test('历史桌面与小程序对照用例 '+(i+1), () => {
    assert.deepEqual(evaluate(vector.input), vector.expected)
  })
}

test('协作式回退分批让出主线程，结果与完整 DP 一致', async () => {
  const a=d.newActivity('case16','边界')
  const balances=[8,7,5,-10,-8,-2,100,-100,200,-200,300,-300,400,-400,500,-500]
  a.members=balances.map((_,i)=>({id:'p'+i,name:'P'+i,kind:'manual'}))
  const debts=greedy(a.members.map((m,i)=>({id:m.id,net:balances[i]})))
  a.bills=debts.map((t,i)=>d.bill({id:'b'+i,date:'2026-01-01',cents:t.amount,
    category:'其他',payer:t.to,people:[t.from]},a.members))
  let ticks=0
  const pulse=setInterval(()=>ticks++,0)
  try {
    const r=await cooperativeReport(a)
    assert.ok(ticks>=1,'page received time to render during fallback')
    assert.deepEqual(r,report(a))
    assert.deepEqual(await calculate(a),r)
  } finally { clearInterval(pulse) }
})

test('后台线程遇到加载错误、消息异常或构造失败时仍能得到一致的精确方案', async t => {
  const original=Object.getOwnPropertyDescriptor(globalThis,'Worker')
  t.after(()=>{if(original)Object.defineProperty(globalThis,'Worker',original);else delete globalThis.Worker})
  const a=activity(), expected=report(a)
  for(const mode of ['constructor','load','decode','send','success','never']){
    let terminated=0
    globalThis.Worker=class{
      constructor(){if(mode==='constructor')throw new Error('module worker unavailable')}
      postMessage(){
        if(mode==='send')throw new Error('failed to send')
        if(mode==='load')queueMicrotask(()=>this.onerror({preventDefault(){}}))
        if(mode==='decode')queueMicrotask(()=>this.onmessageerror())
        if(mode==='success')queueMicrotask(()=>this.onmessage({data:{result:expected}}))
      }
      terminate(){terminated++}
    }
    if(mode==='never')t.mock.timers.enable({apis:['setTimeout']})
    const pending=calculate(a)
    if(mode==='never')t.mock.timers.tick(8100)
    assert.deepEqual(await pending,expected)
    if(mode!=='constructor')assert.ok(terminated>0)
  }
})

test('16 到 18 个非零余额时与独立零和子集精确覆盖逐例对照',()=>{
  // Enumerate zero-sum groups themselves, then cover everyone with disjoint
  // groups. This oracle does not use the production ordering/prefix recurrence.
  function exactCover(values){
    const n=values.length
    const candidates=Array.from({length:n},()=>[])
    for(let mask=1;mask<(1<<n);mask++){
      let sum=0
      values.forEach((value,i)=>{if(mask & (1<<i))sum+=value})
      if(sum===0)candidates[31-Math.clz32(mask & -mask)].push(mask)
    }
    const memo=new Map([[0,0]])
    function groups(mask){
      if(memo.has(mask))return memo.get(mask)
      const pivot=31-Math.clz32(mask & -mask)
      let best=-Infinity
      for(const group of candidates[pivot]){
        if((mask & group)===group)best=Math.max(best,1+groups(mask^group))
      }
      memo.set(mask,best)
      return best
    }
    return n-groups((1<<n)-1)
  }
  let seed=913
  function random(){seed=(seed*48271)%2147483647;return seed}
  for(let i=0;i<8;i++){
    const v=Array.from({length:15},()=>1+(random()%27))
    for(let j=0;j<8;j++)v[j]=-v[j]
    if(v.reduce((a,b)=>a+b,0)===0)v[0]--
    v.push(-v.reduce((a,b)=>a+b,0))
    const rows=v.map((net,k)=>({id:'p'+k,net})), result=plan(rows)
    clears(rows,result.transfers)
    assert.ok(result.optimal)
    assert.equal(result.transfers.length,exactCover(v))
  }
  for(const values of [
    [8,7,5,-10,-8,-2,100,-100,200,-200,300,-300,400,-400,450,50,-500],
    [-5,-2,-2,-8,5,-8,4,4,-1,1,2,2,3,6,4,-2,6,-9],
    [21,22,23,24,25,26,27,28,-13,-14,-15,-16,-17,-18,-19,-84,11,-11]
  ]){
    const rows=values.map((net,i)=>({id:'p'+i,net}))
    const result=plan(rows)
    clears(rows,result.transfers)
    assert.ok(result.optimal)
    assert.equal(result.transfers.length,exactCover(values))
  }
})
