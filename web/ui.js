import { db, domain, calculate, projection, lines, uid, exportCSV, STORAGE_KEY } from './core/index.js'
import { makePosters, copyText, shareText, saveFile, shareFile, chooseBackup } from './share.js'

const mount = document.querySelector('#app')
const sheet = document.querySelector('#sheet')
const notice = document.querySelector('#message')
const colors = ['#438567', '#e8a456', '#638faa', '#bc788b', '#9e9951', '#8b7cba', '#529b98', '#ad7554']
let messageTimer
let epoch = 0
let route = {page:'home', depth:0}
let settled = null
let returnFilter
const reportPages = new Set(['charts','settlement','preview'])

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children.flat(Infinity)) {
    if (child !== false && child !== undefined && child !== null) node.append(child)
  }
  return node
}
const div = (cls, ...content) => el('div', {class:cls}, ...content)
const hint = text => el('p', {class:'sub'}, text)
const card = (...content) => el('section', {class:'card'}, ...content)
const group = (...content) => div('actions', ...content)
const title = text => el('h1', {class:'title', tabindex:'-1'}, text)
const section = text => el('h2', {class:'section-title'}, text)
const empty = (name, text) => div('empty', el('h3', {}, name), hint(text))
const currency = cents => '¥' + domain.money(cents)
const total = activity => activity.bills.reduce((sum, bill) => sum + bill.cents, 0)
function field(name, input) {
  input.setAttribute('aria-label',name)
  return el('label', {class:'field'}, el('span', {}, name), input)
}
const opt = (value, label, selected=false) => el('option', {value, selected}, label)
const netText = net => net === 0 ? '已平账' : (net > 0 ? '应收 ' : '应付 ') + currency(Math.abs(net))
const safeName = name => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || '活动'
function say(message) {
  clearTimeout(messageTimer)
  notice.textContent = message
  messageTimer = setTimeout(() => { notice.textContent = '' }, 4200)
}
function errorMessage(err) { return err?.message || '操作没有完成，请重试。' }
function showError(err) {
  if (sheet.open) {
    const box = sheet.querySelector('.error-text')
    if (box) { box.textContent = errorMessage(err); return }
  }
  say(errorMessage(err))
}
function button(text, action, cls='button', attrs={}) {
  const node = el('button', {type:'button', class:cls, ...attrs}, text)
  node.addEventListener('click', async () => {
    if (node.disabled || node.hasAttribute('aria-busy')) return
    node.setAttribute('aria-busy','true')
    try { await action() } catch (error) { showError(error) }
    finally { node.removeAttribute('aria-busy') }
  })
  return node
}
function closeSheet() {
  if (!sheet.open) return
  if (sheet.close) sheet.close()
  else sheet.removeAttribute('open')
  // A closed import dialog must not retain its backup through click handlers.
  sheet.replaceChildren()
}
function dialog(name, body, actions=[], focus=null) {
  closeSheet()
  const cancel = button('取消', closeSheet)
  sheet.replaceChildren(el('h2', {id:'sheet-title'}, name), body, div('error-text'),
    group(cancel, ...actions))
  if (sheet.showModal) sheet.showModal()
  else sheet.setAttribute('open', '')
  if (focus) focus.focus()
  else cancel.focus()
}
sheet.addEventListener('cancel', e => { e.preventDefault(); closeSheet() })
function editText(name, label, value, max, save) {
  const input = el('input', {value, maxlength:max, required:true, autocomplete:'off'})
  const form = el('form', {}, field(label, input))
  const commit = () => {
    if (!input.reportValidity()) return
    save(input.value)
    closeSheet()
  }
  form.addEventListener('submit', e => { e.preventDefault(); try { commit() } catch(err) { showError(err) } })
  dialog(name, form, [button('保存', commit, 'button primary')], input)
}
function confirmAction(name, info, label, action, danger=false) {
  dialog(name, typeof info === 'string' ? el('p', {}, info) : info,
    [button(label, () => { action(); closeSheet() }, danger?'button danger':'button primary')])
}
function selected(chipbox) {
  return Array.from(chipbox.querySelectorAll('input:checked'), input => input.value)
}
function checkChoice(value, text, checked=false) {
  return el('label', {class:'choice'}, el('input', {type:'checkbox', value, checked}), text)
}
function today() {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
}
function next(page, extra={}) {
  closeSheet()
  const state = {page, depth:route.depth+1, ...extra}
  history.pushState({oneSplit:state}, '')
  route = state
  redraw(true)
}
function back() {
  if (sheet.open) { closeSheet(); return true }
  if (route.depth > 0) { history.back(); return true }
  return false
}
function replace(page, extra={}) {
  closeSheet()
  route = {page, depth:route.depth, ...extra}
  history.replaceState({oneSplit:route}, '')
  redraw(true)
}
window.addEventListener('popstate', e => {
  closeSheet()
  route = e.state?.oneSplit || {page:'home',depth:0}
  if (route.page === 'home' && returnFilter) {
    route.filter = returnFilter
    history.replaceState({oneSplit:route}, '')
    returnFilter = undefined
  }
  redraw(true)
})
window.addEventListener('onesplit-back', e => { if (back()) e.preventDefault() })
function tab(label, page, current) {
  return button(label, () => replace(page,{id:route.id}), '', {'aria-current':page===current?'page':null})
}
function tabs(current) {
  return el('nav', {class:'switcher', 'aria-label':'活动视图'}, tab('账单','activity',current), tab('图表','charts',current), tab('AA 结算','settlement',current))
}
function nav() {
  const brand = div('brand', el('span',{class:'mark','aria-hidden':true}), '一块分账')
  const left = route.page==='home' ? brand : button(div('brand', el('span',{class:'chev','aria-hidden':true}), '返回'),back,'nav-btn')
  const right = route.page==='home' ? button('设置与备份',()=>next('settings'),'link') : brand
  return el('header',{class:'top'},left,right)
}
function createActivity() {
  editText('创建活动','活动名称','',40, value => {
    const a = db.create(value)
    returnFilter = 'active'
    next('members',{id:a.id, created:true})
  })
}
function home() {
  const all = db.summaries()
  const active = all.filter(a=>a.status==='active')
  const ended = all.filter(a=>a.status==='ended')
  const historyOnly = route.filter==='ended'
  const rows = historyOnly ? ended : active
  const hero = el('section',{class:'hero home'},el('h1',{tabindex:'-1'},'我的活动'),hint('多人垫付，智能分账，一键结算。'),button('＋ 创建活动',createActivity,'button'))
  const view = (id,label) => button(label,()=>{route.filter=id;history.replaceState({oneSplit:route},'');redraw()},'',{'aria-pressed':String((id==='ended')===historyOnly)})
  const switcher = div('switcher',view('active','进行中 · '+active.length),view('ended','历史活动 · '+ended.length))
  const entries = rows.map(a=>button([
    div('row',el('h2',{},a.title),el('span',{class:'status'},a.status==='ended'?'已结束':'进行中')),
    div('row',hint(a.memberNames.length+' 位成员 · '+a.billCount+' 笔账单'),el('strong',{class:'num'},currency(a.total)))
  ],()=>next('activity',{id:a.id}),'entry card'))
  return [hero,switcher,entries.length ? div('list home-list',entries) :
    empty(historyOnly?'还没有历史活动':'还没有进行中的活动',historyOnly?'结束的活动会保存在这里，也可继续记账。':'创建一个活动，就能添加成员和记录第一笔消费。')]
}
function modify(a, op) {
  const result=db.apply(a.id, op, a.revision)
  if (a.status !== result.status) returnFilter = result.status
  settled=null
  return result
}
function activityTools(a) {
  const active=a.status==='active'
  const edit=()=>editText('修改活动名称','活动名称',a.title,40,value=>{modify(a,{type:'rename',title:value});redraw()})
  const status=()=>confirmAction(active?'结束活动？':'继续记账？',active?'活动将移入历史活动。之后可以重新开启并继续添加账单。':'将活动移回进行中，恢复成员和账单编辑。',active?'结束活动':'继续记账',()=>{modify(a,{type:active?'end':'reopen'});redraw()})
  const remove=()=>confirmAction('删除活动？','将从本机删除「'+a.title+'」及其 '+a.bills.length+' 笔账单。','删除此活动',()=>{
    db.delete(a.id,a.revision);settled=null
    if(route.depth)history.go(-route.depth)
    else replace('home')
  },true)
  dialog('活动管理',div('stack',button('修改活动名称',edit),button(active?'结束活动':'继续记账',status),button('导出或分享活动',()=>next('settings',{id:a.id})),button('删除活动',remove,'button danger')))
}
function overview(a, participating) {
  return el('section',{class:'hero'},div('hero-summary',el('h1',{tabindex:'-1'},a.title),el('span',{class:'status'},a.status==='active'?'进行中':'已结束')),hint('总消费'),div('amount',currency(total(a))),hint(a.bills.length+' 笔账单 · '+participating+' 人参与消费'))
}
function activity(a) {
  const names=new Map(a.members.map(m=>[m.id,m.name]))
  const seen=new Set()
  a.bills.forEach(b=>{seen.add(b.payer);b.people.forEach(id=>seen.add(id))})
  const bills=a.bills.slice().reverse()
  const active=a.status==='active'
  const pageSize=20
  const last=Math.max(0,Math.ceil(bills.length/pageSize)-1)
  const page=Math.min(route.listPage||0,last)
  const turn=n=>{route.listPage=n;history.replaceState({oneSplit:route},'');redraw();document.querySelector('#bills')?.scrollIntoView()}
  const pageBar=()=>div('pager',button('上一页',()=>turn(page-1),'button',{disabled:page===0}),el('small',{},(page+1)+' / '+(last+1)),button('下一页',()=>turn(page+1),'button',{disabled:page===last}))
  return [overview(a,seen.size), group(button('活动成员 · '+a.members.length,()=>next('members',{id:a.id})),button('管理活动',()=>activityTools(a))),tabs('activity'),
    active ? button('＋ 记一笔',()=>next(a.members.length?'bill':'members',{id:a.id}),'button primary wide') : button('继续记账',()=>confirmAction('继续记账？','可继续添加成员和消费账单。','继续记账',()=>{modify(a,{type:'reopen'});redraw()}),'button primary wide'),
    el('h2',{id:'bills',class:'section-title'},'消费明细'),last>0&&pageBar(),
    bills.length?div('list',bills.slice(page*pageSize,(page+1)*pageSize).map(b=>{
      const content=[div('row',el('h3',{},b.category),el('strong',{class:'num'},currency(b.cents))),div('meta',b.date+' · '+names.get(b.payer)+' 垫付'),div('sub','分摊 · '+b.people.map(id=>names.get(id)).join('、')),b.note&&div('note',b.note)]
      return active?button(content,()=>next('bill',{id:a.id,bill:b.id}),'card receipt entry',{'aria-label':'编辑 '+b.category+' '+currency(b.cents)}):div('card receipt',content)
    })):empty('还没有账单',a.members.length?'点「记一笔」记录消费。':'先添加成员，再记录大家的消费。'), last>0&&pageBar()]
}

function addPeople(a, names) {
  modify(a,{type:'addMembers',members:names.map(name=>({id:uid(),name}))})
  redraw()
}
function batchSheet(a) {
  const text=el('textarea',{rows:4, maxlength:1700, placeholder:'小陈、小林、小周'})
  dialog('批量添加成员',field('用顿号、逗号或换行分隔称呼',text),[button('添加成员',()=>{
    const names=text.value.split(/[、，,\r\n]+/).map(n=>n.trim()).filter(Boolean)
    addPeople(a,names);closeSheet()
  },'button primary')],text)
}
function historySheet(a) {
  const sources=db.summaries().filter(v=>v.id!==a.id && v.memberNames.length)
  if(!sources.length){dialog('从其他活动选人',hint('其他活动有成员后，可以在这里选择。'));return}
  const source=el('select',{},sources.map(v=>opt(v.id,v.title)))
  const picks=div('choices')
  function update(){
    const existing=new Set(a.members.map(m=>m.name))
    const available=sources.find(v=>v.id===source.value).memberNames.filter(name=>!existing.has(name))
    picks.replaceChildren(...(available.length?available.map(name=>checkChoice(name,name)): [hint('该活动的成员都已加入。')]))
  }
  source.addEventListener('change',update);update()
  dialog('从其他活动选人',div('form-grid',field('选择活动',source),picks),[button('加入所选成员',()=>{
    addPeople(a,selected(picks));closeSheet()
  },'button primary')])
}
function removeSheet(a,m) {
  const bills=a.bills.filter(b=>b.payer===m.id||b.people.includes(m.id))
  const needsEdit=bills.some(b=>b.payer===m.id||b.people.length===1)
  const body=div('stack',el('p',{},bills.length ?
    (needsEdit?'请先更换关联账单的付款人，或为只有该成员分摊的账单选择其他人。':'移出后，下列 '+bills.length+' 笔消费将由各自剩余的分摊人均摊。') :
    '「'+m.name+'」尚未参与本次活动的账单。'),
    bills.map(b=>button([el('strong',{},b.category+' · '+currency(b.cents)),hint(b.date+' · '+(b.payer===m.id?'付款人':(b.people.length===1?'唯一分摊人':'共同分摊人'))+' · 编辑账单')],()=>next('bill',{id:a.id,bill:b.id}),'entry card')))
  const actions=needsEdit?[]:[button(bills.length?'移出并重算 '+bills.length+' 笔分摊':'移出本次活动',()=>{
    modify(a,{type:'removeMember',id:m.id,recalculate:bills.length>0});closeSheet();redraw()
  },'button danger')]
  dialog('移出「'+m.name+'」？',body,actions)
}
function members(a) {
  const active=a.status==='active'
  const favs=db.favorites()
  const favorite=(name,on)=>{db.favorite(name,on);redraw()}
  const input=el('input',{maxlength:24,required:true,placeholder:'输入姓名或昵称',autocomplete:'off'})
  const form=el('form',{class:'stack'},field('手动添加',input),el('button',{type:'submit',class:'button primary'},'添加成员'))
  form.addEventListener('submit',event=>{
    event.preventDefault()
    try {addPeople(a,[input.value]);say('已添加成员')} catch(err) {showError(err)}
  })
  const joined=new Set(a.members.map(m=>m.name))
  return [title('活动成员'),active&&card(form,group(button('批量添加',()=>batchSheet(a)),button('从其他活动选人',()=>historySheet(a)))),
    route.created && a.members.length>0 && group(button('完成，查看活动',()=>replace('activity',{id:a.id}),'button primary')),
    favs.length>0&&[section('常用成员'),div('list',favs.map(name=>card(el('h3',{},name),group(
      active&&button(joined.has(name)?'已加入':'加入本次',()=>addPeople(a,[name]),'button',{disabled:joined.has(name)}),
      button('移出常用',()=>favorite(name,false))))))],
    section('本次成员 · '+a.members.length),div('list',a.members.length?a.members.map(m=>card(el('h3',{},m.name),group(
      button(favs.includes(m.name)?'移出常用':'存为常用',()=>favorite(m.name,!favs.includes(m.name))),
      active&&button('改名',()=>editText('修改成员称呼','姓名或昵称',m.name,24,name=>{modify(a,{type:'editMember',id:m.id,name});redraw()})),
      active&&button('移出本次活动',()=>removeSheet(a,m),'button danger')))):empty('还没有成员','添加参与本次活动的成员后即可记账。'))]
}
function billForm(a) {
  if(a.status!=='active') return [title('消费账单'),hint('活动已结束，可在活动页点「继续记账」。')]
  if(!a.members.length)return [title('记一笔'),empty('先添加成员','至少需要一名付款人和分摊人。'),group(button('添加成员',()=>replace('members',{id:a.id}),'button primary'))]
  const editing=Boolean(route.bill)
  const bill=editing?a.bills.find(b=>b.id===route.bill):null
  if(editing&&!bill) return [title('账单已移除'),button('回到活动',()=>replace('activity',{id:a.id}))]
  const id=bill?.id||uid()
  const moneyInput=el('input',{inputmode:'decimal',required:true,placeholder:'0.00',value:bill?domain.money(bill.cents):'',autocomplete:'off'})
  const categories=Array.from(new Set([...domain.CATEGORIES,...(bill?[bill.category]:[])]))
  const category=el('select',{},categories.map(n=>opt(n,n,n===bill?.category)))
  const payer=el('select',{},a.members.map(m=>opt(m.id,m.name,m.id===bill?.payer)))
  const date=el('input',{type:'date',required:true,value:bill?.date||today()})
  const note=el('textarea',{rows:3,maxlength:160,placeholder:'例如：返程打车'},bill?.note||'')
  const initialPeople=new Set(bill?bill.people:a.members.map(m=>m.id))
  const choices=div('choices',a.members.map(m=>checkChoice(m.id,m.name,initialPeople.has(m.id))))
  const count=hint('')
  const updateCount=()=>{count.textContent='已选 '+selected(choices).length+' / '+a.members.length+' 人'}
  choices.addEventListener('change',updateCount);updateCount()
  const filter=el('input',{type:'search',placeholder:'搜索分摊成员','aria-label':'搜索分摊成员'})
  filter.addEventListener('input',()=>{
    const query=filter.value.trim().toLowerCase()
    for(const label of choices.children)label.hidden=!label.textContent.toLowerCase().includes(query)
  })
  function selectVisible(on){
    for(const label of choices.children)if(!label.hidden)label.querySelector('input').checked=on
    updateCount()
  }
  const split=el('fieldset',{},el('legend',{},'参与分摊'),filter,group(button('全选当前名单',()=>selectVisible(true)),button('取消当前选择',()=>selectVisible(false))),div('fine',count),choices)
  const submit=el('button',{type:'submit',class:'button primary wide'},editing?'保存修改':'保存账单')
  const error=div('error-text')
  error.setAttribute('role','alert')
  const form=el('form',{class:'card form-grid'},field('消费金额（元）',moneyInput),div('split-grid',field('分类',category),field('消费日期',date)),field('实际付款人',payer),split,field('备注（选填）',note),error,submit)
  form.addEventListener('submit',event=>{
    event.preventDefault()
    if(submit.disabled)return
    submit.disabled=true
    try {
      const data={id,cents:domain.cents(moneyInput.value),date:date.value,category:category.value,payer:payer.value,people:selected(choices),note:note.value}
      modify(a,{type:editing?'editBill':'addBill',bill:data})
      say('账单已保存');if(route.depth)history.back();else replace('activity',{id:a.id})
    }catch(err){error.textContent=errorMessage(err);submit.disabled=false}
  })
  return [title(editing?'编辑账单':'记一笔'),form,editing&&group(button('删除这笔账单',()=>confirmAction('删除这笔账单？',bill.date+' · '+bill.category+' · '+currency(bill.cents),'删除账单',()=>{
    modify(a,{type:'deleteBill',id});say('账单已删除');if(route.depth)history.back();else replace('activity',{id:a.id})
  },true),'button danger'))]
}

function trend(dates) {
  const canvas=el('canvas',{class:'trend','aria-label':'每日支出趋势，详细数值见下方日期列表',role:'img'})
  canvas.paint=()=>{
    if(!canvas.isConnected)return
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w || !h)return
    const ratio=Math.min(window.devicePixelRatio||1,3)
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio)
    const ctx=canvas.getContext('2d')
    if(!ctx)return
    ctx.scale(ratio,ratio)
    const base=h-9, top=10, inset=10, span=w-2*inset
    const days=dates.map(v=>Date.parse(v.date+'T00:00:00Z')/86400000)
    const last=days[days.length-1], first=days[0]
    const max=Math.max(1,...dates.map(v=>v.amount))
    const x=day=>last===first?w/2:inset+span*(day-first)/(last-first)
    const y=v=>base-(base-top)*v/max
    const styles=getComputedStyle(canvas)
    ctx.strokeStyle=styles.getPropertyValue('--line').trim();ctx.lineWidth=1
    ctx.beginPath();ctx.moveTo(inset,top);ctx.lineTo(inset,base);ctx.lineTo(w-inset,base);ctx.stroke()
    ctx.strokeStyle=ctx.fillStyle=styles.getPropertyValue('--green').trim();ctx.lineWidth=2
    ctx.beginPath()
    dates.forEach((v,i)=>{
      if(!i){ctx.moveTo(x(days[i]),y(v.amount));return}
      if(days[i]-days[i-1]>1)ctx.lineTo(x(days[i-1]+1),base)
      if(days[i]-days[i-1]>2)ctx.lineTo(x(days[i]-1),base)
      ctx.lineTo(x(days[i]),y(v.amount))
    })
    ctx.stroke()
    dates.forEach((v,i)=>{ctx.beginPath();ctx.arc(x(days[i]),y(v.amount),2.6,0,Math.PI*2);ctx.fill()})
  }
  requestAnimationFrame(canvas.paint)
  return canvas
}
window.addEventListener('resize',()=>document.querySelector('.trend')?.paint?.())
function charts(a,r) {
  const head=[overview(a,r.personCount),tabs('charts')]
  if(!r.count)return [...head,empty('暂无统计图','记录第一笔消费后即可查看分类和垫付统计。')]
  let start=0
  const stops=r.categories.map((c,i)=>{
    const end=start+c.amount*100/r.total
    const stop=colors[i%colors.length]+' '+start+'% '+end+'%'
    start=end;return stop
  })
  const ring=div('donut')
  ring.setAttribute('aria-hidden','true');ring.style.background='conic-gradient('+stops.join(',')+')'
  const maxPaid=Math.max(1,...r.rows.map(p=>p.paid))
  const categoryRows=r.categories.map((v,i)=>{
    const dot=el('i',{class:'dot','aria-hidden':true});dot.style.background=colors[i%colors.length]
    return div('listline',el('span',{},dot,v.name),el('span',{class:'num'},currency(v.amount)+' · '+(v.amount*100/r.total).toFixed(1)+'%'))
  })
  return [...head,div('stack',
    card(el('h2',{},'消费分类占比'),ring,categoryRows),
    card(el('h2',{},'个人垫付'),r.rows.map(v=>{
      const bar=el('i');bar.style.width=(100*v.paid/maxPaid)+'%'
      return [div('listline',v.name,el('span',{class:'num'},currency(v.paid))),div('track',bar)]
    })),
    card(el('h2',{},'每日支出'),trend(r.dates),el('details',{},el('summary',{class:'link'},'查看每日明细 · '+r.dates.length+' 天'),r.dates.map(v=>div('listline',v.date,el('span',{class:'num'},currency(v.amount)))))))]
}
function method(r) {
  if(!r.optimal)return '非零净余额成员超过 16 人，本方案按收付金额匹配，可能存在转账次数更少的方案。'
  if(!r.transfers.length)return '所有成员均已平账，无需转账。'
  return '按整数分核算，已确认全局最少转账次数。'
}
function settlement(a,r) {
  const head=[overview(a,r.personCount),tabs('settlement')]
  if(!r.count)return [...head,empty('暂无结算结果','记录消费并选好分摊成员后，即可生成结算。')]
  const person=route.person||''
  const s=projection(a,r,person)
  const scope=el('select',{},opt('','全体成员'),a.members.map(m=>opt(m.id,m.name,m.id===person)))
  scope.addEventListener('change',()=>{route.person=scope.value;history.replaceState({oneSplit:route},'');redraw()})
  const sharedText=()=>lines(s).join('\n')
  function shareActivity() {
    const send = () => shareFile(safeName(a.title)+'.json','application/json',db.exportJSON(a.id))
    if (!person) return send()
    dialog('分享完整活动？', el('p', {}, '当前查看的是「'+s.person+'」的个人结算。活动文件包含所有成员、账单和备注。只发个人结算可选择「分享文字」或「预览结算长图」。'), [
      button('分享完整活动', () => { closeSheet(); return send() }, 'button primary')
    ])
  }
  const participants=s.rows.map(p=>div('listline flex-start',div('push',el('h3',{},p.name),hint('垫付 '+currency(p.paid)+' · 应摊 '+currency(p.owed))),el('strong',{class:p.net>0?'positive':(p.net<0?'negative':'muted')},netText(p.net))))
  return [...head,card(field('结算范围',scope)),section('成员收支'),card(participants),
    section((person?'本人相关转账':(s.optimal?'最少转账':'优化转账方案'))+' · '+s.transfers.length+' 笔'),
    card(s.transfers.length?s.transfers.map(t=>div('listline',el('span',{},t.from+' → '+t.to),el('strong',{class:'num'},currency(t.amount)))):hint('无需转账。'),
      el('p',{class:'fine'},method(r))),
    group(button('预览结算长图',()=>next('preview',{id:a.id,person}),'button primary'),
      button('复制结算文字',async()=>{if(await copyText(sharedText()))say('结算文字已复制')}),
      button('分享文字',()=>shareText(sharedText()))),
    group(button('重新计算',()=>{settled=null;return redraw()}),
      button('分享活动文件',shareActivity))]
}
function preview(a,r,images) {
  const pages=images.length
  let index=0
  const img=el('img',{class:'share-preview',alt:'结算长图',src:images[index]})
  const pageNumber=el('small')
  const previous=button('上一张',()=>{index--;display()})
  const forward=button('下一张',()=>{index++;display()})
  function display(){
    img.src=images[index];img.alt='结算长图，第 '+(index+1)+' 张，共 '+pages+' 张'
    pageNumber.textContent=(index+1)+' / '+pages
    previous.disabled=index===0;forward.disabled=index===pages-1
  }
  display()
  const snapshot=projection(a,r,route.person||'')
  const filename=()=>safeName(a.title+'-'+(snapshot.person||'全体')+'结算-'+(index+1))+'.png'
  return [title('结算长图'),hint(snapshot.person?snapshot.person+'的个人结算':a.title+' · 全体结算'),
    group(button('保存图片',async()=>{if(await saveFile(filename(),'image/png',images[index]))say('图片已保存')},'button primary'),
      button('分享图片',()=>shareFile(filename(),'image/png',images[index]))),
    pages>1&&div('pager',previous,pageNumber,forward),img]
}
function setTheme(value,persist=true) {
  if(!['light','dark','system'].includes(value))value='system'
  document.documentElement.dataset.theme=value
  const dark=value==='dark'||(value==='system'&&matchMedia('(prefers-color-scheme:dark)').matches)
  document.querySelector('meta[name=theme-color]').content=dark?'#101c18':'#f5f5ec'
  if(persist) {
    try { localStorage.setItem('onesplit.theme',value) }
    catch { /* The theme still applies in the current window. */ }
  }
}
function confirmImport(text) {
  const p=db.previewImport(text)
  const conflicts=p.conflicts.length
  const choices=el('select',{},opt('skip','保留本机活动'),opt('copy','将文件中的活动另存副本'),opt('replace','用文件中的活动替换本机版本'))
  const list=p.activities.map(a=>div('listline',el('strong',{},a.title),el('small',{},a.people+' 人 · '+a.bills+' 笔')))
  function commit() {
    const result=db.commitImport(p.token,conflicts?choices.value:'skip')
    settled=null;closeSheet();redraw()
    say('已导入 '+result.added+' 个活动，替换 '+result.replaced+' 个，跳过 '+result.skipped+' 个，新增常用成员 '+result.names+' 人')
  }
  const details=div('stack',el('p',{},'新增 '+p.add+' 个活动 · 完全相同 '+p.duplicates+' 个 · 冲突 '+conflicts+' 个 · 新增常用成员 '+p.names+' 人'),
    p.omittedNames>0 && hint('常用成员最多保存 128 人，本次将跳过 '+p.omittedNames+' 个常用称呼。活动中的成员仍会保留。'),
    el('details', {open:p.activities.length<=4},el('summary',{class:'link'},'文件内活动 · '+p.activities.length),list),
    conflicts>0&&hint('存在同一活动的不同版本：'+p.conflicts.map(c=>c.title).join('、')),
    conflicts>0&&field('如何处理冲突',choices))
  dialog('确认导入',details,[button('确认导入',()=>{
    if(conflicts&&choices.value==='replace')confirmAction('替换本机活动？','将用文件中的版本替换 '+conflicts+' 个本机活动，包括其中的成员和账单。','确认替换',commit,true)
    else commit()
  },'button primary')])
}
function settings() {
  const all=db.summaries()
  const source=el('select',{},all.map(a=>opt(a.id,a.title,a.id===route.id)))
  const a=()=>db.get(source.value)
  const theme=el('select',{},['system','light','dark'].map((value,i)=>opt(value,['跟随系统','浅色','深色'][i],document.documentElement.dataset.theme===value)))
  theme.addEventListener('change',()=>{try{setTheme(theme.value)}catch(err){showError(err)}})
  const save=async(name,mime,data)=>{if(await saveFile(name,mime,data))say('文件已导出')}
  const importFile=async()=>{const token=epoch;const text=await chooseBackup();if(text!==null&&epoch===token)confirmImport(text)}
  return [title('设置与备份'),div('stack',
    card(field('外观',theme)),
    card(el('h2',{},'全部数据'),hint('备份包含全部活动、账单和常用成员。卸载应用或清除应用数据可能导致本机账单丢失。'),
      group(button('导出全部备份',()=>save('一块分账-全部备份-'+today()+'.json','application/json',db.exportJSON()),'button primary'),button('从文件导入',importFile))),
    card(el('h2',{},'活动文件'),hint('收件人可在自己的设备导入并继续记账。文件只包含导出时的数据。'),
      all.length?[field('选择活动',source),group(
        button('导出活动 JSON',()=>save(safeName(a().title)+'.json','application/json',db.exportJSON(source.value))),
        button('分享活动文件',()=>shareFile(safeName(a().title)+'.json','application/json',db.exportJSON(source.value))),
        button('导出账单 CSV',()=>save(safeName(a().title)+'-账单.csv','text/csv',exportCSV(a()))))]:hint('创建活动后可导出单个活动。')),
    card(el('h2',{},'本地数据与隐私'),hint('活动保存在本机，无需账号。只有主动导出或分享时，选中的数据才会交给文件或分享应用。转账方案供成员自行核对和支付。')))]
}
async function drawReport(a,phase) {
  const key=JSON.stringify(a)
  if(settled?.key!==key)settled={key,task:calculate(a)}
  let result
  try { result=await settled.task }
  catch(err){if(settled?.key===key)settled=null;throw err}
  if(phase!==epoch)return
  if(route.page==='preview'){
    const images=await makePosters(projection(a,result,route.person||''))
    if(phase!==epoch)return
    return preview(a,result,images)
  }
  return route.page==='charts'?charts(a,result):settlement(a,result)
}
async function redraw(scroll=false) {
  const phase=++epoch
  const main=el('main')
  function paint(parts){
    if(phase!==epoch)return
    main.replaceChildren(...[parts].flat(Infinity).filter(p=>p!==false&&p!==null&&p!==undefined&&p!==''))
  }
  mount.replaceChildren(div('shell',nav(),main))
  if(scroll)window.scrollTo(0,0)
  try {
    if(route.page==='home')paint(home())
    else if(route.page==='settings')paint(settings())
    else {
      const a=db.get(route.id)
      if(route.page==='members')paint(members(a))
      else if(route.page==='bill')paint(billForm(a))
      else if(route.page==='activity')paint(activity(a))
      else if(reportPages.has(route.page)){
        paint(hint(route.page==='preview'?'正在生成结算长图…':'正在核算账单…'))
        const parts=await drawReport(a,phase)
        if(parts)paint(parts)
      } else throw new Error('页面不存在')
    }
  } catch(err){
    paint([title('暂时无法打开'),hint(errorMessage(err)),group(button('重试',()=>redraw()),button('回到活动首页',()=>replace('home')))])
  }
  if(phase!==epoch)return
  if(scroll)main.querySelector('h1')?.focus({preventScroll:true})
  const currentTitle=main.querySelector('h1')?.textContent
  document.title=currentTitle?currentTitle+' · 一块分账':'一块分账'
}
function refreshLedger() {
  if (!db.refreshIfChanged()) return
  if (route.page === 'home' && !sheet.open) return redraw()
  // Preserve unfinished forms and the current poster page on an unchanged ledger.
  if (!reportPages.has(route.page)) return
  try {
    const current = db.get(route.id)
    if (settled?.key === JSON.stringify(current)) return
    if (route.person && !current.members.some(m => m.id === route.person)) {
      say('该成员已移出活动，请重新选择结算范围。')
      replace('activity',{id:route.id})
      return
    }
    say('账单已更新，请核对最新结算。')
  } catch {
    // Let the normal page error state replace all stale share controls.
    settled = null
  }
  closeSheet()
  redraw()
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshLedger()
})
window.addEventListener('storage', event => {
  if (event.key === STORAGE_KEY || event.key === null) refreshLedger()
})
try { setTheme(localStorage.getItem('onesplit.theme')||'system',false) } catch { setTheme('system',false) }
const appearance=matchMedia('(prefers-color-scheme:dark)')
appearance.addEventListener?.('change',()=>{
  if(document.documentElement.dataset.theme==='system')setTheme('system',false)
  document.querySelector('.trend')?.paint?.()
})
route=history.state?.oneSplit||route
history.replaceState({oneSplit:route},'')
redraw()
