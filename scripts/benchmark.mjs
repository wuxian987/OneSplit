import {performance} from 'node:perf_hooks'
import {plan} from '../web/core/settle.js'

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
