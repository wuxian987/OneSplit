// Run only against the designated debug emulator and the installed, packaged App assets.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {debugEmulator} from './android-test-target.mjs'

const {pkg,run,connect,disconnect,evaluate}=debugEmulator(process.argv[2])
const stress=process.argv[3]==='--stress-empty'
if(process.argv[3] && !stress) throw Error('The optional argument is --stress-empty')
const vectors=JSON.parse(await readFile(new URL('../tests/fixtures/legacy-oracle.json',import.meta.url),'utf8'))
try{
  await connect()
  const result=await evaluate(async cases=>{
    const {domain:d,calculate}=await import(new URL('./core/index.js', location.href))
    const {plan}=await import(new URL('./core/settle.js', location.href))
    for(const [i,{input,expected}] of cases.entries()){
      const a=d.newActivity('case','示例')
      const people=[...new Set(input.flatMap(([,payer,ids])=>[payer,...ids]))].sort()
      a.members=people.map(id=>d.member({id,name:id}))
      a.bills=input.map(([amount,payer,ids],j)=>d.bill({id:'b'+j,cents:d.cents(amount),payer,people:ids,
        date:'2026-01-01',category:'其他'},a.members))
      const r=await calculate(a)
      const actual={total:r.total,balances:Object.fromEntries(r.rows.map(v=>[v.id,v.net])),
        transfers:r.transfers,optimal:r.optimal}
      if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('Mismatch at vector '+i)
    }
    const rows=[8,7,5,-10,-8,-2,100,-100,200,-200,300,-300,400,-400,500,-500].map((net,i)=>({id:'p'+i,net}))
    const durations=[]
    for(let i=0;i<25;i++){
      const start=performance.now(), r=plan(rows)
      if(r.transfers.length!==9||!r.optimal)throw Error('Exact bound regression')
      if(i>=5)durations.push(performance.now()-start)
    }
    durations.sort((a,b)=>a-b)
    const large=plan([8,7,5,-10,-8,-2,100,-100,200,-200,300,-300,400,-400,450,50,-500]
      .map((net,i)=>({id:'p'+i,net})))
    if(!large.optimal || large.transfers.length!==10)throw Error('17-member reduction regression')
    return {matchedCases:cases.length,exact16MedianMs:durations[10],exact16P95Ms:durations[18],
      exact17Transfers:large.transfers.length,
      webview:navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0]}
  },vectors)
  assert.equal(result.matchedCases,66)
  console.log(JSON.stringify(result))
  if(stress){
    const mark='qa_'+Date.now()+'_'
    const footprint=await evaluate(async prefix=>{
      const {db}=await import(new URL('./core/index.js', location.href))
      const raw=OneSplitStorage.read()
      if(raw!==''){
        const state=JSON.parse(raw)
        if(!Array.isArray(state.activities)||state.activities.length||!Array.isArray(state.favorites)||state.favorites.length)
          throw Error('SQLite stress requires an empty disposable emulator ledger')
      }
      const activities=Array.from({length:12},(_,n)=>({
        id:prefix+n,title:'模拟器容量回归 '+n,status:'active',revision:0,
        members:[{id:'a',name:'甲',kind:'manual'},{id:'b',name:'乙',kind:'manual'}],
        bills:Array.from({length:400},(_,i)=>({id:'b'+i,payer:'a',people:['b','a'],
          date:'2026-01-01',cents:10000000001,note:'账'.repeat(160),category:'其他'}))
      }))
      const json=JSON.stringify({format:'onesplit-backup',version:1,activities,favorites:[]})
      const token=db.previewImport(json).token
      if(db.commitImport(token).added!==12)throw Error('Incomplete restore')
      const stored=OneSplitStorage.read(), generation=JSON.parse(stored).generation
      if(OneSplitStorage.generation()!==generation || db.refreshIfChanged())throw Error('Unchanged ledger cache discarded')
      if(OneSplitStorage.write(generation-1,stored))throw Error('Stale generation overwrote the ledger')
      const bytes=new TextEncoder().encode(stored)
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
      return {bytes:bytes.length,digest,generation}
    },mark)
    assert.ok(footprint.bytes>2*1024*1024)
    disconnect()
    run('shell','am','force-stop',pkg)
    await connect()
    const verified=await evaluate(async(prefix,prior)=>{
      const raw=OneSplitStorage.read(), state=JSON.parse(raw)
      const data=new TextEncoder().encode(raw)
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)))
      if(JSON.stringify(digest)!==JSON.stringify(prior.digest)||data.length!==prior.bytes ||
        state.generation!==prior.generation || state.favorites.length!==0 || state.activities.length!==12 ||
        state.activities.some(a=>!a.id.startsWith(prefix)||a.bills.length!==400))throw Error('Restarted data differs from the controlled fixture')
      const {db,calculate}=await import(new URL('./core/index.js', location.href))
      const r=await calculate(db.get(prefix+'0'))
      if(r.total!==4000000000400 || r.count!==400 || r.transfers.length!==1)throw Error('Wrong restored settlement')
      if(!OneSplitStorage.write(state.generation,JSON.stringify({...state,generation:state.generation+1,activities:[]})))throw Error('Fixture cleanup failed')
      if(!db.refreshIfChanged() || db.summaries().length)throw Error('Stale ledger cache after native update')
      if(JSON.parse(OneSplitStorage.read()).activities.length)throw Error('Emulator still contains test activities')
      return {recoveredBills:4800,bytes:data.length,staleWriteRejected:true,controlledFixtureRemoved:true}
    },mark,footprint)
    console.log(JSON.stringify(verified))
    // The fixture was removed through the native test bridge. Discard the
    // WebView's in-memory copy before a subsequent UI run opens this app.
    disconnect()
    run('shell','am','force-stop',pkg)
  }
}finally{ disconnect() }
