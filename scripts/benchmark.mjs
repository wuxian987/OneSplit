import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'
import {plan} from '../web/core/settle.js'
import {createDatabase} from '../web/core/storage.js'

const case16 = [8,7,5,-10,-8,-2,100,-100,200,-200,300,-300,400,-400,500,-500]
const case17 = [...case16.slice(0,-2),450,50,-500]
for (const balances of [case16,case17]) {
  const rows = balances.map((net,i)=>({id:'p'+i,net}))
  for (let i=0;i<5;i++) plan(rows)
  const durations=[]
  let memory=0
  for (let i=0;i<30;i++){
    if(global.gc) global.gc()
    const before=process.memoryUsage().arrayBuffers, start=performance.now()
    plan(rows)
    durations.push(performance.now()-start)
    memory=Math.max(memory,process.memoryUsage().arrayBuffers-before)
  }
  durations.sort((a,b)=>a-b)
  const outcome=plan(rows)
  console.log(JSON.stringify({runtime:process.version,members:rows.length,
    transfers:outcome.transfers.length,optimal:outcome.optimal,samples:durations.length,
    medianMs:Number(durations[15].toFixed(3)),p95Ms:Number(durations[28].toFixed(3)),
    allocatedArrayBufferBytes:memory}))
}

// Compare the two ways of preparing the same list after initial storage decode.
const members=Array.from({length:16},(_,i)=>({id:'m'+i,name:'成员'+i,kind:'manual'}))
const people=members.map(m=>m.id)
const activities=Array.from({length:12},(_,i)=>({
  id:'a'+i,title:'测试活动'+i,status:'active',revision:1,members,
  bills:Array.from({length:400},(_,j)=>({id:'b'+j,cents:j+1,category:'餐饮',
    payer:people[j%16],people,date:'2026-01-01',note:'测试账单'}))
}))
const raw=JSON.stringify({version:2,generation:1,activities,favorites:[]})
const db=createDatabase({read:()=>raw})
const fullList=()=>db.list().map(a=>({
  id:a.id,title:a.title,status:a.status,memberNames:a.members.map(m=>m.name),
  billCount:a.bills.length,total:a.bills.reduce((sum,b)=>sum+b.cents,0)
}))
assert.deepEqual(fullList(),db.summaries())
for(const read of [fullList,db.summaries]){
  const times=[]
  for(let i=0;i<35;i++){
    const start=performance.now()
    read()
    if(i>=5)times.push(performance.now()-start)
  }
  times.sort((a,b)=>a-b)
  console.log(JSON.stringify({read:read.name,activities:12,bills:4800,samples:times.length,
    medianMs:+times[15].toFixed(3),p95Ms:+times[28].toFixed(3)}))
}
