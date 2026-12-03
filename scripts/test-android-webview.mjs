// Run only against the designated debug emulator and the installed, packaged App assets.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import path from 'node:path'

const serial=process.argv[2]
if (!/^emulator-\d+$/.test(serial||'')) throw Error('Pass the dedicated Android emulator serial, e.g. emulator-5554')
const stress=process.argv[3]==='--stress-empty'
if(process.argv[3] && !stress) throw Error('The optional argument is --stress-empty')
const pkg='app.onesplit.offline'
const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT
const adb=process.env.ADB || (sdk ? path.join(sdk,'platform-tools',process.platform==='win32'?'adb.exe':'adb') : 'adb')
const run=(...args)=>execFileSync(adb,['-s',serial,...args],{encoding:'utf8',timeout:20000}).trim()
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const vectors=JSON.parse(await readFile(new URL('../tests/fixtures/legacy-oracle.json',import.meta.url),'utf8'))
const flags=run('shell','dumpsys','package',pkg)
assert.match(flags,/flags=\[[^\]]*DEBUGGABLE/i,'Install the OneSplit debug APK on a dedicated test emulator first.')
let socket,forward

function disconnect() {
  socket?.close(); socket=undefined
  if(forward) { run('forward','--remove','tcp:'+forward);forward=undefined }
}
async function connect() {
  run('shell','am','start','-W','-n',pkg+'/.MainActivity')
  const pid=run('shell','pidof',pkg).split(/\s+/)[0]
  assert.match(pid,/^\d+$/)
  forward=run('forward','tcp:0','localabstract:webview_devtools_remote_'+pid)
  assert.match(forward,/^\d+$/)
  let target
  for(let i=0;i<50&&!target;i++){
    try{
      const url='http://127.0.0.1:'+forward+'/json/list'
      const targets=await (await fetch(url,{signal:AbortSignal.timeout(2000)})).json()
      target=targets.find(t=>t.url==='https://appassets.androidplatform.net/app/index.html')
    }catch{ /* WebView publishes its debug socket after the activity starts. */ }
    if(!target) await delay(350)
  }
  assert.ok(target,'The packaged OneSplit page did not open in the emulator.')
  const wsTarget=new URL(target.webSocketDebuggerUrl)
  assert.ok(/^\/devtools\/page\/[\w-]+$/.test(wsTarget.pathname))
  socket=new WebSocket('ws://127.0.0.1:'+forward+wsTarget.pathname)
  await new Promise((resolve,reject)=>{
    socket.addEventListener('open',resolve,{once:true})
    socket.addEventListener('error',()=>reject(Error('Emulator debug connection failed')),{once:true})
  })
}
let sequence=0
async function evaluate(fn,...params){
  const id=++sequence
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{socket.removeEventListener('message',receive);reject(Error('Android check timed out'))},120000)
    function receive(event){
      const reply=JSON.parse(event.data)
      if(reply.id!==id)return
      clearTimeout(timer)
      socket.removeEventListener('message',receive)
      if(reply.error||reply.result?.exceptionDetails)reject(Error(reply.error?.message||reply.result.exceptionDetails.exception?.description||'WebView check failed'))
      else resolve(reply.result.result.value)
    }
    socket.addEventListener('message',receive)
    const expression='('+fn.toString()+')(...'+JSON.stringify(params)+')'
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))
  })
}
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
    return {matchedCases:cases.length,exact16MedianMs:durations[10],exact16P95Ms:durations[18],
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
      if(JSON.parse(OneSplitStorage.read()).activities.length)throw Error('Emulator still contains test activities')
      return {recoveredBills:4800,bytes:data.length,staleWriteRejected:true,controlledFixtureRemoved:true}
    },mark,footprint)
    console.log(JSON.stringify(verified))
  }
}finally{ disconnect() }
