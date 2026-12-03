import assert from 'node:assert/strict'
import {chromium,serveApp} from './ui-harness.mjs'

const {base,close}=await serveApp()
const started=performance.now()
let browser
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.QA_BROWSER||undefined})
  const page=await browser.newPage({viewport:{width:360,height:760},locale:'zh-CN'})
  const errors=[]
  page.on('pageerror',error=>errors.push(String(error)))
  page.setDefaultTimeout(6000)
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const heading=name=>page.getByRole('heading',{name,exact:true}).first()
  const label=name=>page.getByLabel(name,{exact:true})
  const titles=['测试午餐','测试露营']
  await page.goto(base)
  for(const name of titles){
    await click('＋ 创建活动');await label('活动名称').fill(name);await click('保存')
    await click('批量添加');await page.locator('dialog textarea').fill('甲、乙、丙')
    await page.locator('dialog').getByRole('button',{name:'添加成员',exact:true}).click()
    await click('完成，查看活动');await click('返回')
  }
  for(let round=1;round<=100;round++){
    const name=titles[round%2], dollars=String(round)+'.01', edited=String(round)+'.02'
    await heading(name).click();await click('＋ 记一笔')
    await label('消费金额（元）').fill(dollars);await label('备注（选填）').fill('压力回归 '+round)
    await click('保存账单');await click('编辑 餐饮 ¥'+dollars)
    await label('消费金额（元）').fill(edited);await label('实际付款人').selectOption({label:'乙'})
    await click('保存修改');await click('编辑 餐饮 ¥'+edited)
    assert.equal(await label('备注（选填）').inputValue(),'压力回归 '+round)
    await click('删除这笔账单');await page.locator('dialog').getByRole('button',{name:'删除账单',exact:true}).click()
    await heading('还没有账单').waitFor()
    if(round%10===0){
      await click('管理活动');await click('结束活动');await page.locator('dialog').getByRole('button',{name:'结束活动',exact:true}).click()
      await click('继续记账');await page.locator('dialog').getByRole('button',{name:'继续记账',exact:true}).click()
    }
    await click('返回');await heading('我的活动').waitFor()
    if(round%10===0){
      await page.reload();await heading('我的活动').waitFor()
      const state=await page.evaluate(async()=>{const {db}=await import('./core/index.js');return db.list().map(a=>[a.title,a.members.length,a.bills.length,a.status])})
      assert.deepEqual(state.sort(),titles.map(t=>[t,3,0,'active']).sort())
    }
    if(round%25===0)console.log('Completed UI cycles:',round)
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({cycles:100,billAdds:100,billEdits:100,billDeletes:100,endAndReopens:10,pageReloads:10,pageErrors:errors.length,seconds:+((performance.now()-started)/1000).toFixed(1)}))
}finally{await browser?.close();await close()}
