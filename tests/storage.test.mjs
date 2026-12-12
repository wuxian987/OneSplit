import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createDatabase,exportCSV} from '../web/core/storage.js'
import {report,projection,lines} from '../web/core/settle.js'
import * as d from '../web/core/domain.js'

function device(raw='') {
  return {
    raw, writes:0,
    read(){return this.raw},
    write(generation,json) {
      if (this.reject || generation !== (this.raw ? JSON.parse(this.raw).generation : 0)) return false
      this.raw=json; this.writes++; return true
    }
  }
}
function sample() {
  const adapter=device(), db=createDatabase(adapter), first=db.create('聚餐')
  const members=[{id:'a',name:'甲'},{id:'b',name:'乙'},{id:'c',name:'丙'}]
  db.apply(first.id,{type:'addMembers',members},0)
  const bill={id:'fahrt',cents:101,date:'2026-02-28',category:'交通',
    payer:'b',people:['a','c'],note:'出发\r\n回程'}
  const a=db.apply(first.id,{type:'addBill',bill},1)
  return {db,adapter,id:first.id,a,bill}
}
function importText(db,text,choice) { return db.commitImport(db.previewImport(text).token,choice) }

test('活动各自独立，重开保留账单，版本变动拒绝旧提交',()=>{
  const {db,id,adapter}=sample()
  const second=db.create('聚餐')
  const ended=db.apply(id,{type:'end'},2)
  assert.throws(()=>db.apply(id,{type:'editMember',id:'a',name:'新称呼'},ended.revision))
  const resumed=db.apply(id,{type:'reopen'},ended.revision)
  const edited=db.apply(id,{type:'editMember',id:'a',name:'新称呼'},resumed.revision)
  assert.equal(edited.bills[0].people[0],'a')
  assert.deepEqual(report(edited).rows.map(p=>p.owed),[51,0,50])
  assert.throws(()=>db.apply(id,{type:'editMember',id:'a',name:'乙'},edited.revision),/同名/)
  assert.throws(()=>db.delete(id,ended.revision),/修改/)
  assert.deepEqual(createDatabase(adapter).get(id),edited)
  db.delete(id,edited.revision)
  assert.equal(db.list().length,1)
  assert.deepEqual(db.get(second.id),second)
})
test('增删账单和移出误选成员按核对过的版本重分，保护唯一分摊及付款人',()=>{
  const {db,id,bill}=sample()
  assert.throws(()=>db.apply(id,{type:'removeMember',id:'b',recalculate:true},2),/付款人/)
  assert.throws(()=>db.apply(id,{type:'removeMember',id:'a'},2),/核对/)
  const reduced=db.apply(id,{type:'removeMember',id:'a',recalculate:true},2)
  assert.deepEqual(reduced.bills[0].people,['c'])
  assert.throws(()=>db.apply(id,{type:'removeMember',id:'c',recalculate:true},3),/只有/)
  const edited=db.apply(id,{type:'editBill',bill:{...bill,cents:203,people:['c'],note:'修改'}},3)
  assert.equal(report(edited).transfers[0].amount,203)
  const empty=db.apply(id,{type:'deleteBill',id:bill.id},4)
  assert.equal(report(empty).total,0)
  assert.deepEqual(empty.bills,[])
})
test('批量加人全部成功或回滚；外部不能通过返回对象篡改存储',()=>{
  const {db,adapter,id}=sample(), before=adapter.raw
  assert.throws(()=>db.apply(id,{type:'addMembers',members:[{id:'d',name:'丁'},{id:'e',name:'甲'}]},2),/同名/)
  assert.equal(adapter.raw,before)
  db.get(id).bills[0].cents=888
  db.list()[0].members.length=0
  assert.equal(db.get(id).bills[0].cents,101)
  assert.equal(db.get(id).members.length,3)
})
test('活动列表只返回摘要，修改摘要不会影响原成员或账单',()=>{
  const {db,id}=sample()
  const [summary]=db.summaries()
  assert.deepEqual(summary,{id,title:'聚餐',status:'active',memberNames:['甲','乙','丙'],billCount:1,total:101})
  summary.memberNames[0]='临时'
  assert.equal(db.get(id).members[0].name,'甲')
  db.apply(id,{type:'deleteBill',id:'fahrt'},2)
  assert.equal(db.summaries()[0].total,0)
})

test('单活动文件不附带其他活动或常用称呼；小程序备份还原顺序和余分',()=>{
  const {db,id,a}=sample()
  db.favorite('甲',true);db.create('另一个活动')
  const raw=db.exportJSON(id), parsed=JSON.parse(raw)
  assert.equal(parsed.activities.length,1)
  assert.deepEqual(parsed.favorites,[])
  assert.doesNotMatch(raw,/另一个活动/)
  const target=createDatabase(device())
  const wx={...JSON.parse(db.exportJSON()),format:'yikuai-ledger-backup'}
  wx.activities[1].bills[0].people=['c','a']
  wx.activities[1].secret='ignored'
  const p=target.previewImport(JSON.stringify(wx))
  assert.deepEqual([p.add,p.names,p.activities.length],[2,1,2]);assert.deepEqual(target.list(),[])
  assert.deepEqual(target.commitImport(p.token),{added:2,replaced:0,skipped:0,names:1})
  const restored=target.get(id)
  assert.equal(restored.secret,undefined)
  assert.equal(restored.bills[0].note,'出发\n回程')
  assert.deepEqual(report(restored).rows.map(r=>r.owed),[50,0,51])
  assert.equal(report(a).total,report(restored).total)
  assert.equal(target.previewImport(JSON.stringify(wx)).duplicates,2)
})
test('冲突预览失效后重新核对，可逐批跳过、保留副本或明确替换',()=>{
  const {db,id,a}=sample()
  const original=db.exportJSON(id)
  db.apply(id,{type:'rename',title:'本机更新'},a.revision)
  const preview=()=>db.previewImport(original)
  assert.deepEqual(preview().conflicts,[{id,title:'聚餐'}])
  const stale=preview()
  db.favorite('甲',true)
  assert.throws(()=>db.commitImport(stale.token,'replace'),/重新预览/)
  assert.equal(db.commitImport(preview().token,'skip').skipped,1)
  assert.equal(db.get(id).title,'本机更新')
  assert.equal(db.commitImport(preview().token,'copy').added,1)
  assert.equal(db.commitImport(preview().token,'copy').skipped,1)
  assert.equal(db.list().length,2)
  const current=db.get(id), p=preview()
  assert.equal(db.commitImport(p.token,'replace').replaced,1)
  assert.throws(()=>db.commitImport(p.token,'replace'),/重新预览/)
  assert.equal(db.get(id).title,'聚餐')
  assert.ok(db.get(id).revision>current.revision)
})
test('备份格式、内容、版本和重复编号验证，已有活动完整保留',()=>{
  const {db,adapter,id}=sample(), before=adapter.raw
  const good=JSON.parse(db.exportJSON(id))
  const badBill=structuredClone(good)
  badBill.activities[0].bills[0].people=['missing']
  for(const invalid of ['{','{}',JSON.stringify({...good,version:13}),
    JSON.stringify({...good,activities:good.activities.concat(good.activities)}),JSON.stringify(badBill)]) {
    assert.throws(()=>db.previewImport(invalid))
    assert.equal(adapter.raw,before)
  }
})
test('Windows bills.json 转换，可重复导入识别；CSV 保留换行和引号并保护公式',()=>{
  const rows=readFileSync(new URL('./fixtures/anonymous-example.json',import.meta.url),'utf8')
  const db=createDatabase(device())
  assert.equal(importText(db,rows).added,1)
  assert.equal(db.previewImport(rows).duplicates,1)
  const a=db.list()[0]
  assert.deepEqual([report(a).total,report(a).transfers.length],[132100,3])
  const copy=structuredClone(a)
  copy.bills[0].note='=SUM(1,2)\n"备注"'
  const csv=exportCSV(copy)
  assert.equal(csv[0],'\uFEFF')
  assert.ok(csv.includes('"\'=SUM(1,2)\n""备注"""'))
  assert.ok(csv.includes('"180.00"'))
})
test('存储故障或并发写入保留已确认的数据；清除缓存后可重试',()=>{
  const {db,adapter,id}=sample()
  const other=createDatabase(adapter)
  const original=other.get(id)
  db.apply(id,{type:'rename',title:'更新'},original.revision)
  const saved=adapter.raw
  assert.throws(()=>other.apply(id,{type:'rename',title:'旧'},original.revision),/保存失败/)
  assert.equal(other.get(id).title,'更新')
  adapter.reject=true
  assert.throws(()=>other.favorite('称呼',true),/保存失败/)
  assert.equal(adapter.raw,saved)
  adapter.reject=false
  other.favorite('称呼',true)
  assert.deepEqual(createDatabase(adapter).favorites(),['称呼'])
})
test('旧数据库升级保留全部账单；未知或损坏格式拒绝覆盖',()=>{
  const {a}=sample()
  const old=device(JSON.stringify({version:1,generation:5,activities:[a]}))
  const db=createDatabase(old)
  assert.deepEqual(db.favorites(),[])
  db.favorite('甲',true)
  assert.equal(JSON.parse(old.raw).generation,6);assert.equal(JSON.parse(old.raw).version,2)
  assert.deepEqual(createDatabase(old).get(a.id),a)
  for(const val of ['{','null',JSON.stringify({version:3,generation:8}),JSON.stringify({version:2,generation:8,favorites:[],activities:[{}]})]) {
    const adapter=device(val)
    assert.throws(()=>createDatabase(adapter).create('测试'))
    assert.equal(adapter.writes,0)
    assert.equal(adapter.raw,val)
  }
})
test('上亿元录入及分享文本到分；个人分享仅显示本人的往来',()=>{
  const {db,id,bill}=sample()
  const a=db.apply(id,{type:'editBill',bill:{...bill,cents:d.cents('100000000.01'),people:['a','b','c']}},2)
  const r=report(a)
  assert.deepEqual(r.rows.map(p=>p.owed),[3333333334,3333333334,3333333333])
  for (const op of ['1.001','100000000000.00','.00']) assert.throws(()=>d.cents(op))
  const p=projection(a,r,'a')
  assert.deepEqual(p.rows.map(x=>x.name),['甲'])
  assert.equal(p.transfers.length,1)
  assert.ok(lines(p).join('\n').includes('100000000.01'))
})

test('桌面文件调整账单顺序或金额保留活动身份，先呈现冲突供核对',()=>{
  const src=JSON.parse(readFileSync(new URL('./fixtures/anonymous-example.json',import.meta.url),'utf8'))
  const db=createDatabase(device())
  const first=JSON.stringify(src)
  importText(db,first)
  const reordered=JSON.stringify([...src].reverse())
  const p=db.previewImport(reordered)
  assert.equal(p.add,0)
  assert.equal(p.conflicts[0].id,db.list()[0].id)
  assert.equal(db.commitImport(p.token,'skip').skipped,1)
  const edited=structuredClone(src);edited[0].amount=181
  const changed=db.previewImport(JSON.stringify(edited))
  assert.equal(changed.conflicts.length,1)
  assert.equal(db.commitImport(changed.token,'replace').replaced,1)
  assert.equal(report(db.list()[0]).total,132200)
})
test('已编辑第一份冲突副本，再次导入只创建一份新的副本',()=>{
  const {db,id,a}=sample(), raw=db.exportJSON(id)
  db.apply(id,{type:'rename',title:'本机改名'},a.revision)
  importText(db,raw,'copy')
  const copy=db.list().find(v=>v.id!==id)
  db.apply(copy.id,{type:'rename',title:'我的修改'},copy.revision)
  assert.equal(importText(db,raw,'copy').added,1)
  assert.equal(importText(db,raw,'copy').skipped,1)
  assert.equal(db.list().length,3)
})
test('外部实例在预览后删除活动，纯重复导入也必须重新核对',()=>{
  const {db,id,a,adapter}=sample(), raw=db.exportJSON(id), other=createDatabase(adapter)
  const p=db.previewImport(raw)
  assert.equal(p.duplicates,1)
  other.delete(id,a.revision)
  assert.throws(()=>db.commitImport(p.token),/重新预览/)
  assert.equal(importText(db,raw).added,1)
})
test('恢复 16 人各自的历史余分顺序，修订另一个字段后逐人净额完全一致',()=>{
  const a=d.newActivity('sixteen','成员顺序')
  a.members=Array.from({length:16},(_,i)=>({id:'p'+i,name:'成员'+i,kind:'manual'}))
  a.bills=Array.from({length:16},(_,i)=>{
    const people=a.members.map((_,j)=>a.members[(i+j)%16].id)
    return {id:'m'+i,cents:17+i,category:'其他',payer:'p0',people,date:'2026-05-01',note:''}
  })
  const db=createDatabase(device())
  importText(db,JSON.stringify({format:'yikuai-ledger-backup',version:1,activities:[a],favorites:[]}))
  const before=db.get(a.id), original=report(a)
  assert.deepEqual(before.bills.map(b=>b.people),a.bills.map(b=>b.people))
  assert.deepEqual(report(before),original)
  const bill={...before.bills[5],note:'修订',people:before.members.map(m=>m.id)}
  const after=db.apply(a.id,{type:'editBill',bill},0)
  assert.deepEqual(report(after).rows,original.rows)
  assert.deepEqual(after.bills[5].people,before.bills[5].people)
})

function fullActivity(id='a') {
  const incoming=d.newActivity(id,'X')
  incoming.members=Array.from({length:29},(_,i)=>d.member({id:'m'+String(i).padStart(32,'0'),name:'name'+i}))
  const people=incoming.members.map(m=>m.id)
  incoming.bills=Array.from({length:400},(_,i)=>({
    id:'b'+i,cents:1,category:'C',payer:people[0],people,date:'2026-12-01',note:''
  }))
  let remaining=480000-Buffer.byteLength(JSON.stringify(incoming))
  for(const bill of incoming.bills) {
    bill.note='x'.repeat(Math.min(160,remaining))
    remaining-=bill.note.length
  }
  assert.equal(Buffer.byteLength(JSON.stringify(incoming)),480000)
  return incoming
}

test('达到容量上限的历史活动仍可继续记账，重启后可以删减内容',()=>{
  const a={...fullActivity(),status:'ended',revision:9}
  a.bills.at(-1).note+='x'
  assert.equal(Buffer.byteLength(JSON.stringify(a)),480000)
  const adapter=device(JSON.stringify({version:2,generation:1,activities:[a],favorites:[]}))
  const reopened=createDatabase(adapter).apply(a.id,{type:'reopen'},9)
  assert.equal(reopened.status,'active')
  const db=createDatabase(adapter)
  assert.deepEqual(db.get(a.id),reopened)
  const smaller=db.apply(a.id,{type:'deleteBill',id:'b0'},10)
  assert.equal(smaller.bills.length,399)
})

test('切回前台时原生版本未变化不重读账本，变化或查询异常时刷新',()=>{
  const {adapter,db,id}=sample()
  let reads=0
  adapter.read=function(){ reads++; return this.raw }
  adapter.generation=()=>JSON.parse(adapter.raw).generation
  assert.equal(db.refreshIfChanged(),false)
  assert.equal(db.get(id).title,'聚餐')
  assert.equal(reads,0)
  createDatabase(adapter).apply(id,{type:'rename',title:'旅行'},2)
  assert.equal(db.refreshIfChanged(),true)
  assert.equal(db.get(id).title,'旅行')
  assert.equal(reads,2)
  adapter.generation=()=>-1
  assert.equal(db.refreshIfChanged(),true)
  assert.equal(db.get(id).title,'旅行')
  assert.equal(reads,3)
})

test('冲突副本和替换版本增长后超出活动上限，拒绝整批写入并保留可重开的账本',()=>{
  const adapter=device(), db=createDatabase(adapter)
  const original=d.newActivity('a','原活动')
  original.revision=9
  const backup=a=>JSON.stringify({format:'onesplit-backup',version:1,activities:[a],favorites:[]})
  importText(db,backup(original))
  const incoming=fullActivity()
  const raw=adapter.raw
  for(const choice of ['copy','replace']) {
    const preview=db.previewImport(backup(incoming))
    assert.equal(preview.conflicts.length,1)
    assert.throws(()=>db.commitImport(preview.token,choice),/存储上限/)
    assert.equal(adapter.raw,raw)
    assert.deepEqual(createDatabase(adapter).list(),[original])
  }
})

test('旧版导入只增大元数据时可重开、再次备份和恢复，删减后可继续编辑',()=>{
  const full=fullActivity()
  const activities=[
    d.newActivity('other','另一个活动'),
    {...full,id:'copy_1234567_7654321_1',title:'X（副本）'},
    {...full,revision:10},
    {...fullActivity('desktop1'),id:'desktop_1234567_7654321'}
  ]
  const adapter=device(JSON.stringify({version:2,generation:4,activities,favorites:[]}))
  const db=createDatabase(adapter)
  const exported=db.exportJSON()
  assert.equal(adapter.writes,0)
  const target=device(), restored=createDatabase(target)
  assert.equal(importText(restored,exported).added,4)
  assert.deepEqual(createDatabase(target).list(),activities)
  for(const a of activities.slice(1)) {
    assert.throws(()=>restored.apply(a.id,{type:'rename',title:'更长的名称'},a.revision),/存储上限/)
    const smaller=restored.apply(a.id,{type:'deleteBill',id:'b0'},a.revision)
    assert.equal(smaller.bills.length,399)
    restored.apply(a.id,{type:'rename',title:'继续记账'},smaller.revision)
  }
  assert.equal(createDatabase(target).get('a').title,'继续记账')

  const invalid=JSON.parse(exported)
  invalid.activities[1].bills.at(-1).note='y'.repeat(65)
  assert.throws(()=>restored.previewImport(JSON.stringify(invalid)),/存储上限/)
})

test('达到版本号上限的冲突账本仍能导入为可编辑的独立副本',()=>{
  const {db,id}=sample()
  const incoming=JSON.parse(db.exportJSON(id))
  incoming.activities[0].revision=1e9
  incoming.activities[0].title='外部更新'
  const raw=JSON.stringify(incoming)
  assert.throws(()=>importText(db,raw,'replace'),/请导入为副本/)
  assert.equal(importText(db,raw,'copy').added,1)
  const copy=db.list().find(a=>a.id!==id)
  assert.equal(db.apply(copy.id,{type:'rename',title:'副本改名'},copy.revision).title,'副本改名')
})

test('导入预览分别列出常用成员中可新增和因容量跳过的人数，排除重复称呼',()=>{
  const db=createDatabase(device())
  const names=Array.from({length:127},(_,i)=>'昵称'+i)
  const backup=favorites=>JSON.stringify({format:'onesplit-backup',version:1,activities:[],favorites})
  importText(db,backup(names))
  const p=db.previewImport(backup([names[0],'甲','乙','乙','丙']))
  assert.equal(p.names,1)
  assert.equal(p.omittedNames,2)
  db.commitImport(p.token)
  assert.deepEqual(db.favorites(),[...names,'甲'])
})
