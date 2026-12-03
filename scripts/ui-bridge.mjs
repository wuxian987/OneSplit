// Exercise browser-side Android bridge callbacks without sending data to other apps.
import assert from 'node:assert/strict'
import {chromium,serveApp} from './ui-harness.mjs'

const {base,close}=await serveApp()
let browser
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.QA_BROWSER||undefined})
  const page=await browser.newPage({viewport:{width:360,height:760},locale:'zh-CN'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  await page.addInitScript(()=>{
    window.calls={pick:0,save:[],share:[],text:[]}
    window.OneSplitNative={
      pickBackup(){window.calls.pick++;return true},
      saveFile(name,mime,b64){window.calls.save.push({name,mime,length:b64.length});return true},
      shareFile(name,mime,b64){window.calls.share.push({name,mime,length:b64.length});return true},
      shareText(text){window.calls.text.push(text);return true},
      copyText(){return true}
    }
    window.posterLines=[]
    const original=CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){
      window.posterLines.push({text,x,y,w:this.measureText(text).width,canvasW:this.canvas.width,canvasH:this.canvas.height})
      return original.call(this,text,x,y,...rest)
    }
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const tap=name=>button(name).click()
  const header=name=>page.getByRole('heading',{name,exact:true}).waitFor()
  const signal=(type,detail)=>page.evaluate(([t,d])=>window.dispatchEvent(new CustomEvent(t,{detail:d,cancelable:true})),[type,detail])
  const idle=name=>page.waitForFunction(s=>[...document.querySelectorAll('button')].some(b=>b.textContent===s&&!b.hasAttribute('aria-busy')),name)
  const c=fn=>page.evaluate(fn)
  await page.goto(base);await header('我的活动')
  assert.equal(await signal('onesplit-back'),true)
  await tap('设置与备份');await tap('从文件导入');await tap('从文件导入')
  assert.equal(await c(()=>window.calls.pick),1)
  await signal('onesplit-import-cancel');await idle('从文件导入')
  assert.equal(await page.locator('dialog[open]').count(),0)
  await tap('从文件导入')
  assert.equal(await signal('onesplit-back'),false);await header('我的活动')
  await signal('onesplit-import','invalid, late data');assert.equal(await page.locator('dialog[open]').count(),0)
  await tap('设置与备份');await tap('导出全部备份');await tap('导出全部备份')
  await page.waitForFunction(()=>window.calls.save.length===1)
  await signal('onesplit-file',{ok:false,cancelled:true});await idle('导出全部备份')
  await tap('导出全部备份');await page.waitForFunction(()=>window.calls.save.length===2)
  await signal('onesplit-file',{ok:false,message:'测试存储不足'})
  await page.getByText('测试存储不足',{exact:true}).waitFor();await idle('导出全部备份')
  await tap('导出全部备份');await page.waitForFunction(()=>window.calls.save.length===3)
  await signal('onesplit-file',{ok:true});await idle('导出全部备份')
  const people=Array.from({length:64},(_,i)=>({id:'p'+i,name:'队员'+String(i+1).padStart(2,'0'),kind:'manual'}))
  const a={id:'poster-example',title:'团队长图校核',status:'active',revision:0,members:people,
    bills:[{id:'one',date:'2026-05-01',cents:6400,payer:people[0].id,people:people.map(p=>p.id),category:'餐饮',note:''}]}
  const payload=JSON.stringify({format:'yikuai-ledger-backup',version:1,activities:[a],favorites:[]})
  await tap('从文件导入');await signal('onesplit-import',payload);await header('确认导入')
  assert.equal(await signal('onesplit-back'),false)
  assert.equal(await page.locator('dialog[open]').count(),0)
  await tap('从文件导入');await signal('onesplit-import',payload);await header('确认导入')
  await page.locator('dialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await tap('分享活动文件')
  await page.waitForFunction(()=>window.calls.share.some(r=>r.mime==='application/json'&&r.length>100))
  await tap('返回');await page.getByRole('heading',{name:a.title}).click()
  await tap('AA 结算');await header('最少转账 · 63 笔')
  await tap('分享文字');assert.match(await c(()=>window.calls.text[0]),/最少转账.*63 笔/)
  await tap('预览结算长图');await header('结算长图')
  const drawn=await c(()=>window.posterLines)
  assert.ok(drawn.every(r=>r.x>=0&&r.y>=0&&r.x+r.w<=r.canvasW&&r.y<r.canvasH))
  const all=drawn.map(r=>r.text)
  assert.ok(all.includes('一块分账')&&all.includes(a.title)&&all.includes('活动总消费　¥64.00')&&all.includes('64 人参与  ·  1 笔账单'))
  assert.ok(all.includes('最少转账 · 63 笔')&&all.includes('全体方案已达到最少转账次数。'))
  for(const [i,m] of people.entries()){
    const net=m.name+'　'+(i?'应付 ¥1.00':'应收 ¥63.00'), index=all.indexOf(net)
    assert.ok(index>=0,net)
    assert.equal(all[index+1],i?'垫付 ¥0.00　应摊 ¥1.00':'垫付 ¥64.00　应摊 ¥1.00')
    if(i)assert.ok(all.includes(m.name+' → '+people[0].name+'　¥1.00'))
  }
  const pages=Number((await page.locator('.pager small').textContent()).split('/')[1])
  assert.ok(pages>=3)
  await tap('分享图片')
  await page.waitForFunction(()=>window.calls.share.some(r=>r.mime==='image/png'&&r.length>3000))
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({bridge:'simulated Android callback events on desktop Edge',pickerCancelRetry:true,saveCancelErrorRetry:true,duplicateRequestsSuppressed:true,staleImportIgnored:true,posterPages:pages,memberRowsVerified:64,transferRowsVerified:63,canvasTextWithinBitmap:true}))
}finally{await browser?.close();await close()}
