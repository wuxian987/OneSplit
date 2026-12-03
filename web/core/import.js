import * as d from './domain.js'
function convert(text,title,uid) {
  d.check(typeof text==='string' && text.length<=700000,'文件内容过大')
  let rows
  try {rows=JSON.parse(text.replace(/^\uFEFF/,''))} catch(_){throw new Error('请输入完整的 UTF-8 bills.json 数组')}
  d.check(Array.isArray(rows) && rows.length<=d.MAX_BILLS,'账单列表格式或笔数不符')
  const a=d.newActivity(uid(),title), people=new Map(), seen=new Set()
  function find(name) {
    name=d.label(name,24,'成员称呼')
    if(!people.has(name)) {const m=d.member({id:uid(),name}); d.appendMember(a,m); people.set(name,m.id)}
    return people.get(name)
  }
  for(const [i,r] of rows.entries()) {
    try {
      d.check(r && Array.isArray(r.participants),'缺少参与人')
      const payer=find(r.payer), selected=Array.from(new Set(r.participants.map(find)))
      const key=r.bill_id===undefined?uid():d.id(r.bill_id)
      d.check(!seen.has(key),'账单编号重复'); seen.add(key)
      const category=d.label(r.category,24,'分类')
      const canonical=d.CATEGORIES.find(c=>category===c || category.endsWith(' '+c)) || category
      a.bills.push(d.bill({id:key,cents:d.cents(r.amount),category:canonical,payer,people:selected,date:r.date,note:r.note},a.members))
    } catch(err) {throw new Error('第 '+(i+1)+' 笔：'+err.message)}
  }
  return d.fit(a)
}
export {convert}
