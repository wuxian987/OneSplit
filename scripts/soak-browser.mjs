// Five-minute repeatable durability run in a fresh desktop Chromium profile.
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {resolve,sep,extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const require=createRequire(import.meta.url)
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core')
const duration=Number(process.argv[2]||300)
assert.ok(Number.isInteger(duration)&&duration>0)
const root=fileURLToPath(new URL('../web',import.meta.url))
const mime={'.html':'text/html','.js':'application/javascript','.png':'image/png','.css':'text/css'}
const server=createServer(async (req,res)=>{
  try {
    const pathname=new URL(req.url,'http://localhost').pathname
    const target=resolve(root,pathname==='/'?'index.html':pathname.slice(1))
    if(!target.startsWith(root+sep))throw Error('Outside application assets')
    const data=await readFile(target)
    res.setHeader('Content-Type',mime[extname(target)]||'application/octet-stream')
    res.end(data)
  }catch{res.writeHead(404);res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.QA_BROWSER||undefined})
  const context=await browser.newContext({colorScheme:'dark',viewport:{width:360,height:740}})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('http://127.0.0.1:'+server.address().port)
  await page.evaluate(async()=>{
    const {db}=await import('./core/index.js')
    const activities=Array.from({length:6},(_,n)=>{
      const members=Array.from({length:16},(_,i)=>({id:'p'+i,name:'成员'+i,kind:'manual'}))
      const people=members.map(m=>m.id)
      const bills=Array.from({length:240},(_,i)=>({id:'b'+i,cents:10000000001+n+i,
        payer:people[i%16],people:people.filter((_,j)=>(i+j)%5!==0).reverse(),
        date:'2026-05-01',category:'其他',note:'仅用于稳定性验证'}))
      return {id:'test'+n,title:'测试活动'+n,revision:0,status:'active',members,bills}
    })
    const json=JSON.stringify({format:'onesplit-backup',version:1,activities,favorites:[]})
    if(db.commitImport(db.previewImport(json).token).added!==6)throw Error('Synthetic seed failed')
  })
  const started=Date.now()
  let iteration=0,reloads=0,writes=0
  const digest=async()=>page.evaluate(async()=>{
    const {db}=await import('./core/index.js')
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(db.exportJSON()))
    return Array.from(new Uint8Array(hash)).join(',')
  })
  do{
    writes+=await page.evaluate(async index=>{
      const {db,calculate}=await import('./core/index.js')
      const id='test'+(index%6)
      let a=db.get(id), count=0
      const mutate=op=>{a=db.apply(id,op,a.revision);count++}
      const old=a.bills[(index*17)%240]
      mutate({type:'editBill',bill:{...old,cents:old.cents+101,category:index%2?'餐饮':'其他'}})
      if(index%11===0){mutate({type:'end'});mutate({type:'reopen'})}
      const result=await calculate(a)
      const balances=new Map(a.members.map(m=>[m.id,0n]))
      let total=0n
      for(const b of a.bills){
        const amount=BigInt(b.cents), size=BigInt(b.people.length)
        total+=amount
        balances.set(b.payer,balances.get(b.payer)+amount)
        b.people.forEach((id,i)=>balances.set(id,balances.get(id)-amount/size-(BigInt(i)<amount%size?1n:0n)))
      }
      if(total!==BigInt(result.total)||!result.optimal||result.personCount!==16||result.count!==240)throw Error('Ledger summary mismatch')
      for(const {id,net} of result.rows)if(BigInt(net)!==balances.get(id))throw Error('Per-member mismatch')
      for(const t of result.transfers){
        const amount=BigInt(t.amount)
        balances.set(t.from,balances.get(t.from)+amount)
        balances.set(t.to,balances.get(t.to)-amount)
      }
      if([...balances.values()].some(x=>x!==0n))throw Error('Residual debt')
      return count
    },iteration)
    iteration++
    if(iteration%15===0){
      const before=await digest()
      await page.reload()
      assert.equal(await digest(),before,'Persisted ledger changed over reload')
      reloads++
    }
    await new Promise(resolve=>setTimeout(resolve,350))
  }while(Date.now()-started<duration*1000)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({browser:browser.version(),seconds:(Date.now()-started)/1000,
    activities:6,bills:1440,membersPerActivity:16,iterations:iteration,persistedMutations:writes,
    coldPageLoads:reloads,independentBalanceChecks:iteration*16,pageErrors:errors.length}))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
