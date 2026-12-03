// Run against the actual shipped web assets. All test data is created in an isolated browser context.
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require=createRequire(import.meta.url)
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const root=fileURLToPath(new URL('../web/',import.meta.url))
const screenshots=process.argv[2]
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost')
  const name=decodeURIComponent(url.pathname).slice(1)||'index.html'
  const target=path.resolve(root,name)
  if(!target.startsWith(path.resolve(root)+path.sep)){res.writeHead(404);res.end();return}
  try {
    const data=await readFile(target)
    const contentType={'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml'}[path.extname(name)]||'application/octet-stream'
    res.writeHead(200,{'Content-Type':contentType});res.end(data)
  } catch {res.writeHead(404);res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const base='http://127.0.0.1:'+server.address().port
let browser
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.QA_BROWSER||undefined})
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,colorScheme:'light',locale:'zh-CN',permissions:['clipboard-read','clipboard-write']})
  const page=await context.newPage()
  page.setDefaultTimeout(7000)
  const errors=[]
  page.on('pageerror',error=>errors.push(String(error)))
  const btn=name=>page.getByRole('button',{name,exact:true})
  const click=name=>btn(name).click()
  const heading=async text=>page.getByRole('heading',{name:text,exact:true}).first().waitFor()
  async function shot(name){
    if(!screenshots)return
    await mkdir(screenshots,{recursive:true})
    await page.locator('#message:empty').waitFor({state:'attached'})
    await page.evaluate(()=>window.scrollTo(0,0))
    await page.screenshot({path:path.join(screenshots,name+'.png')})
  }
  async function noOverflow(){
    const fits=await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)
    assert.ok(fits,'page width exceeds viewport')
  }
  await page.goto(base);await heading('我的活动')
  await click('＋ 创建活动');await page.getByLabel('活动名称',{exact:true}).fill('南山周末露营');await click('保存')
  await heading('活动成员');await click('批量添加');await page.locator('dialog textarea').fill('小林、阿辰、小夏、晴子、误加的人');await page.locator('dialog').getByRole('button',{name:'添加成员',exact:true}).click()
  await heading('本次成员 · 5')
  const unused=page.locator('.card').filter({has:page.getByRole('heading',{name:'误加的人',exact:true})})
  await unused.getByRole('button',{name:'移出本次活动'}).click();await page.locator('dialog').getByRole('button',{name:'移出本次活动',exact:true}).click()
  const first=page.locator('.card').filter({has:page.getByRole('heading',{name:'小林',exact:true})})
  await first.getByRole('button',{name:'存为常用'}).click()
  await heading('常用成员')
  await click('完成，查看活动');await heading('南山周末露营')
  const makeBill=async(amount,category,payer,note,people,date)=>{
    await click('＋ 记一笔');await page.getByLabel('消费金额（元）',{exact:true}).fill(amount)
    await page.getByLabel('分类',{exact:true}).selectOption({label:category})
    await page.getByLabel('实际付款人',{exact:true}).selectOption({label:payer})
    await page.getByLabel('消费日期',{exact:true}).fill(date)
    if(people)for(const box of await page.getByRole('checkbox').all()){
      const text=await box.locator('..').innerText()
      await box.setChecked(people.includes(text))
    }
    await page.getByLabel('备注（选填）',{exact:true}).fill(note)
    await click('保存账单');await heading('南山周末露营')
  }
  await makeBill('180','娱乐','小夏','营地活动',null,'2026-05-01')
  await makeBill('680','住宿','小林','山间民宿',null,'2026-05-01')
  await makeBill('360','餐饮','阿辰','晚餐与早餐',null,'2026-05-02')
  await makeBill('34','交通','小林','返程车费',['小林','小夏'],'2026-05-02')
  await makeBill('67','购物','小林','营地补给',['小林','晴子'],'2026-05-03')
  await page.getByText('¥1321.00',{exact:true}).waitFor()
  await click('图表');await heading('消费分类占比')
  await noOverflow();await shot('charts')
  await click('AA 结算');await heading('最少转账 · 3 笔')
  await click('重新计算');await heading('最少转账 · 3 笔')
  await shot('settlement')
  await click('复制结算文字')
  const text=await page.evaluate(()=>navigator.clipboard.readText())
  assert.match(text,/1321.00/);assert.match(text,/最少转账.*3 笔/)
  await page.getByLabel('结算范围').selectOption({label:'小林'})
  await click('复制结算文字');assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/小林的结算/)
  await click('预览结算长图');await heading('结算长图')
  assert.match(await page.locator('.share-preview').getAttribute('src'),/^data:image\/png;base64,iVBOR/)
  const savedImage=page.waitForEvent('download');await click('保存图片')
  const image=await savedImage;assert.match(image.suggestedFilename(),/\.png$/)
  await click('返回');await heading('本人相关转账 · '+(text.match(/小林\s*→|→\s*小林/g)||[]).length+' 笔')
  await click('账单');await click('管理活动');await click('结束活动');await page.locator('dialog').getByRole('button',{name:'结束活动',exact:true}).click()
  await click('继续记账');await page.locator('dialog').getByRole('button',{name:'继续记账',exact:true}).click()
  await click('＋ 记一笔');await page.getByLabel('消费金额（元）').fill('100000000.01');await click('保存账单')
  await page.getByRole('button',{name:'编辑 餐饮 ¥100000000.01',exact:true}).click()
  await page.getByLabel('备注（选填）').fill('第一行\n第二行');await click('保存修改')
  await page.getByRole('button',{name:'编辑 餐饮 ¥100000000.01',exact:true}).click()
  assert.equal(await page.getByLabel('备注（选填）').inputValue(),'第一行\n第二行')
  await click('删除这笔账单');await page.locator('dialog').getByRole('button',{name:'删除账单',exact:true}).click()
  await page.getByText('¥1321.00',{exact:true}).waitFor()
  await click('返回');await heading('我的活动')
  await page.reload();await page.getByRole('heading',{name:'南山周末露营'}).waitFor()
  await shot('home')
  await click('设置与备份');await page.getByLabel('外观').selectOption('dark')
  await page.setViewportSize({width:320,height:640});await noOverflow()
  const saved=page.waitForEvent('download');await click('导出全部备份')
  const backup=await saved
  const stream=await backup.createReadStream(), buffers=[]
  for await(const b of stream)buffers.push(b)
  const data=JSON.parse(Buffer.concat(buffers).toString())
  assert.equal(data.activities[0].bills.length,5);assert.deepEqual(data.favorites,['小林'])
  async function importFile(payload){
    const chosen=page.waitForEvent('filechooser');await click('从文件导入')
    await (await chosen).setFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))})
    await heading('确认导入')
  }
  await importFile(data);await page.getByText(/完全相同 1 个/).waitFor();await page.locator('dialog').getByRole('button',{name:'确认导入',exact:true}).click()
  data.activities[0].title='春日露营'
  await importFile(data);await page.getByLabel('如何处理冲突').selectOption('copy');await page.locator('dialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await click('返回');await heading('春日露营（副本）');await noOverflow()
  await page.getByRole('heading',{name:'南山周末露营'}).click();await click('＋ 记一笔');await noOverflow();await shot('bill-dark')
  await page.evaluate(()=>document.documentElement.style.fontSize='150%')
  await noOverflow()
  await click('返回');await click('返回');await heading('我的活动');await noOverflow()
  await click('设置与备份')
  const large=structuredClone(data)
  const group=large.activities[0]
  group.id='long-group';group.title='冬季露营分队'
  group.members=Array.from({length:64},(_,i)=>({id:'guest'+i,name:'露营队员'+String(i+1).padStart(2,'0')+'号',kind:'manual'}))
  group.bills=[{id:'shared-fee',date:'2026-05-01',category:'住宿',cents:124805,payer:'guest0',people:group.members.map(m=>m.id),note:''}]
  await importFile(large);await page.locator('dialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await click('返回');await heading(group.title);await page.getByRole('heading',{name:group.title}).click()
  await click('AA 结算');await heading('最少转账 · 63 笔');await noOverflow()
  await click('预览结算长图');await heading('结算长图');await noOverflow()
  const imageCount=Number((await page.locator('.pager small').textContent()).split('/')[1].trim())
  assert.ok(imageCount>1 && imageCount<30)
  assert.ok(await btn('上一张').isDisabled())
  for(let i=1;i<imageCount;i++)await click('下一张')
  assert.ok(await btn('下一张').isDisabled())
  assert.match(await page.locator('.share-preview').getAttribute('alt'),new RegExp('第 '+imageCount+' 张'))
  await click('返回');await click('账单')
  await click('活动成员 · 64')
  const payer=page.locator('.card').filter({has:page.getByRole('heading',{name:group.members[0].name,exact:true})})
  await payer.getByRole('button',{name:'移出本次活动'}).click()
  assert.equal(await page.locator('dialog').getByRole('button',{name:/移出并重算/}).count(),0)
  await page.locator('dialog').getByRole('button',{name:/付款人.*编辑账单/}).click()
  await heading('编辑账单');await click('返回')
  const shared=page.locator('.card').filter({has:page.getByRole('heading',{name:group.members[1].name,exact:true})})
  await shared.getByRole('button',{name:'移出本次活动'}).click()
  await page.locator('dialog').getByRole('button',{name:'移出并重算 1 笔分摊'}).click()
  await heading('本次成员 · 63');await click('返回')
  // Pause the real worker response, leave the page, and then allow the calculation to finish.
  let release, entered
  const gate=new Promise(r=>{release=r})
  const started=new Promise(r=>{entered=r})
  await page.evaluate(()=>{
    const BrowserWorker=window.Worker
    window.Worker=class extends BrowserWorker {
      constructor(...args){
        super(...args)
        this.addEventListener('message',()=>{window.uiTestWorkerReturned=true},{once:true})
      }
    }
  })
  await page.route('**/core/worker.js',async route=>{entered();await gate;await route.continue()})
  await click('AA 结算')
  await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Worker request was not observed')),7000).unref())])
  await click('返回');await heading('我的活动')
  release();await page.unrouteAll({behavior:'wait'})
  await page.waitForFunction(()=>window.uiTestWorkerReturned===true)
  await heading('我的活动');assert.equal(await page.title(),'我的活动 · 一块分账')
  await context.close()
  const legacy=await browser.newContext()
  const outdated=await legacy.newPage()
  await outdated.addInitScript(()=>{Element.prototype.replaceChildren=undefined})
  await outdated.goto(base);await outdated.getByText(/请更新 Android 系统 WebView/).waitFor()
  await legacy.close()
  assert.deepEqual(errors,[])
  console.log('UI regression passed: five bills, 3 transfers, copy, PNG, backup, conflicts, persistence, 64 members, paginated posters, removal, stale workers, old-WebView notice, 320px / 150% layout.')
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve))}
