// Models a single tester's local activity. Only accepts an installed debug APK on a dedicated emulator.
import assert from 'node:assert/strict'
import {debugEmulator} from './android-test-target.mjs'

const {pkg,run,connect,disconnect,evaluate}=debugEmulator(process.argv[2])
const title='.UI-'+Date.now()
const exportedName='_'+title.slice(1)+'.json'
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(read,description,timeout=16000){
  const start=Date.now()
  while(Date.now()-start<timeout){if(await read())return;await sleep(150)}
  throw Error('Timed out: '+description)
}
async function button(text,scope='body'){
  await until(()=>evaluate((s,value)=>{
    const node=[...(document.querySelector(s)?.querySelectorAll('button')||[])].find(n=>n.textContent===value&&n.getClientRects().length)
    if(!node||node.disabled||node.hasAttribute('aria-busy'))return false
    node.scrollIntoView({block:'nearest'});node.click();return true
  },scope,text),'button '+text)
}
async function heading(text){
  await until(()=>evaluate(v=>[...document.querySelectorAll('h1,h2,h3')].some(h=>h.textContent===v&&h.getClientRects().length),text),'heading '+text)
}
async function fill(label,value){
  assert.ok(await evaluate((label,v)=>{
    const field=[...document.querySelectorAll('input[aria-label],select[aria-label],textarea[aria-label]')].find(n=>n.getAttribute('aria-label')===label&&n.getClientRects().length)
    if(!field)return false
    if(field.tagName==='SELECT'){
      const option=[...field.options].find(o=>o.textContent===v)
      if(!option)return false
      field.value=option.value
    }else field.value=v
    field.dispatchEvent(new Event('input',{bubbles:true}))
    field.dispatchEvent(new Event('change',{bubbles:true}))
    return true
  },label,value),label)
}
const focused=()=>run('shell','dumpsys','activity','activities').split('\n').filter(l=>/mResumedActivity|topResumedActivity|ResumedActivity:/.test(l)).join(' ')
const documents=/documentsui/i
const chooser=/intentresolver|chooseractivity|resolveractivity/i
const app=new RegExp(pkg.replaceAll('.','\\.'))
async function systemBack(from){
  await until(()=>from.test(focused()),String(from))
  // ActivityManager can report a chooser before its opening animation accepts input.
  // Also handle the keyboard inside DocumentsUI without backing past the caller.
  for(let attempt=0;attempt<4 && from.test(focused());attempt++){
    await sleep(550)
    if(from.test(focused()))run('shell','input','keyevent','4')
    await sleep(400)
  }
  await until(()=>app.test(focused()),'return to app')
}
async function nativeTap(accept,label){
  await until(()=>{
    const xml=run('exec-out','uiautomator','dump','/dev/tty')
    for(const tag of xml.match(/<node\s[^>]+>/g)||[]){
      const attr=k=>new RegExp(k+'="([^"]*)"').exec(tag)?.[1]||''
      if(!accept(attr('text'),attr('content-desc'),attr('resource-id')))continue
      const coords=attr('bounds').match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/)
      if(!coords)continue
      run('shell','input','tap',String((Number(coords[1])+Number(coords[3]))>>1),String((Number(coords[2])+Number(coords[4]))>>1));return true
    }
    return false
  },label,26000)
}
const priorAir=run('shell','settings','get','global','airplane_mode_on')
const priorFont=run('shell','settings','get','system','font_scale')
const checks=[]
try{
  run('shell','cmd','connectivity','airplane-mode','enable')
  await until(()=>run('shell','settings','get','global','airplane_mode_on')==='1','flight mode')
  await connect();await heading('我的活动')
  await button('＋ 创建活动');await fill('活动名称',title);await button('保存','dialog')
  await button('批量添加');await fill('用顿号、逗号或换行分隔称呼','A、B、C、D');await button('添加成员','dialog')
  await button('完成，查看活动');await heading(title)
  const bills=[['180','C','娱乐','ABCD'],['680','A','餐饮','ABCD'],['360','B','餐饮','ABCD'],['34','A','交通','AC'],['67','A','学习','AD']]
  for(const [amount,payer,category,ids] of bills){
    await button('＋ 记一笔');await fill('消费金额（元）',amount);await fill('分类',category);await fill('实际付款人',payer)
    await evaluate(names=>{
      for(const input of document.querySelectorAll('input[type=checkbox]'))if(input.checked!==names.includes(input.parentElement.textContent.trim()))input.click()
    },ids)
    await button('保存账单');await heading(title)
  }
  await button('图表');await heading('消费分类占比');await heading('个人垫付');await heading('每日支出')
  assert.ok(await evaluate(()=>document.querySelector('.amount').textContent==='¥1321.00'&&document.querySelector('canvas.trend').width>0))
  await button('AA 结算');await heading('最少转账 · 3 笔')
  const rows=await evaluate(()=>[...document.querySelectorAll('.listline')].map(n=>n.textContent))
  for(const line of ['D → A¥338.50','C → A¥87.00','C → B¥55.00'])assert.ok(rows.includes(line))
  await button('复制结算文字');await until(()=>evaluate(()=>document.querySelector('#message').textContent==='结算文字已复制'),'copy text callback')
  await button('分享文字');await systemBack(chooser)
  await button('预览结算长图');await heading('结算长图')
  assert.ok(await evaluate(()=>document.querySelector('img.share-preview').src.startsWith('data:image/png;base64,iVBOR')))
  await button('分享图片');await systemBack(chooser)
  await button('保存图片');await systemBack(documents)
  await button('保存图片');await until(()=>documents.test(focused()),'PNG document save')
  await nativeTap((text,desc,id)=>/^(save|保存)$/i.test(text)||id.endsWith(':id/button_save'),'save PNG')
  await until(()=>app.test(focused()),'saved PNG');await until(()=>evaluate(()=>document.querySelector('#message').textContent==='图片已保存'),'saved PNG confirmation')
  checks.push('offline creation, five edited-input bills, charts, exact transfers, text copy, native text and PNG chooser, PNG cancellation and save')
  await button('返回');await heading('最少转账 · 3 笔');await button('分享活动文件');await systemBack(chooser)
  await button('账单');await button('管理活动');await button('导出或分享活动','dialog')
  await button('导出活动 JSON');await until(()=>documents.test(focused()),'JSON document save')
  await nativeTap((text,desc,id)=>/^(save|保存)$/i.test(text)||id.endsWith(':id/button_save'),'save JSON')
  await until(()=>app.test(focused()),'saved JSON')
  await button('从文件导入');await systemBack(documents)
  await button('从文件导入');await until(()=>documents.test(focused()),'JSON document open')
  await nativeTap((text,desc)=>text===exportedName||desc===exportedName,'exported JSON in DocumentsUI')
  await heading('确认导入');assert.ok(await evaluate(()=>document.querySelector('dialog').textContent.includes('完全相同 1 个')))
  await button('确认导入','dialog')
  await fill('外观','深色')
  assert.equal(await evaluate(()=>document.documentElement.dataset.theme),'dark')
  run('shell','settings','put','system','font_scale','1.5')
  await until(()=>run('shell','settings','get','system','font_scale')==='1.5','system font scaling')
  assert.ok(await evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1))
  checks.push('native JSON share, save and import, cancel/retry, duplicate preview, dark theme, system font 150%')
  disconnect();run('shell','am','force-stop',pkg)
  await connect();await heading('我的活动');await heading(title)
  assert.ok(await evaluate(()=>document.documentElement.dataset.theme==='dark'))
  checks.push('process cold start recovers activity and theme')
  console.log(JSON.stringify({platform:'Android emulator debug APK',serial:process.argv[2],checks}))
}finally{
  disconnect()
  if(priorFont==='null')run('shell','settings','delete','system','font_scale')
  else run('shell','settings','put','system','font_scale',priorFont)
  if(priorAir!=='1')run('shell','cmd','connectivity','airplane-mode','disable')
}
