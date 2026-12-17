'use strict'
const {planFairies,planNumbers}=require('./fairy-ids.cjs')
const {merge}=require('./merge.cjs')
const {unpack}=require('./campaign.cjs')
const {sheet,compose,build,decode,growText,paintText,readIcon}=require('./portraits.cjs')

// Both inputs must come from the clean baseline.
function compileProfile(root,entries,readBase,previous){
 const table='Data/_fb0x01.fbs'
 const original=readBase(table)
 const base=unpack(1,original)
 let {mods,mapping}=planFairies(base,entries.map(e=>e.mod),previous)
 if(previous?.items)mapping.items=previous.items
 const itemIcons=new Set(mods.flatMap(m=>(m.icons||[]).filter(i=>i.db===4).map(i=>i.uid)))
 const added=mods.flatMap(m=>m.database?.add||[]).filter(x=>x.db===4)
 if(added.some(x=>itemIcons.has(x.uid))){
  const items=unpack(4,readBase('Data/_fb0x04.fbs'))
  const count=decode(readBase('Resources/Bitmaps/ITM000T.BMP')).frames.length
  // Only icon-bearing additions opt into assignment. Other authored numbers stay fixed.
  const selected=mods.map(m=>({...m,database:{add:m.database?.add?.filter(x=>x.db===4&&itemIcons.has(x.uid))||[]}}))
  for(const x of added)if(!itemIcons.has(x.uid)&&Number.isInteger(x.values?.cardId))items[x.uid]=x.values
  const plan=planNumbers(items,selected,previous?.items,4,count)
  mapping.items=plan.mapping
  const numbers=new Map(plan.mapping.records.map(x=>[x.uid,x.number]))
  for(const row of added)if(itemIcons.has(row.uid)){
   const number=numbers.get(row.uid)
   if(number<count)throw Error('Item reservation overlaps base '+row.uid)
   if(row.values.cardId!==undefined&&row.values.cardId!==number*65536)throw Error('Explicit item number conflicts with profile '+row.uid)
   row.values.cardId=number*65536
  }
 }
 const counts=resolveSymbols(mods,readBase,mapping.items)
 const sources=mods.map((mod,i)=>({mod,dir:entries[i].dir}))
 const data=[]
 for(const [i,mod] of mods.entries()){
  const {icons,...rest}=mod
  if(icons!==undefined&&(!Array.isArray(icons)||!icons.length))throw Error('Invalid icons')
  if(!icons||Object.keys(rest).some(k=>!['version','modId','requires','release'].includes(k)))data.push({name:entries[i].name,mod:rest})
  else if(rest.requires||!rest.modId||rest.version!==1)throw Error('Invalid standalone portraits')
 }
 const supplied=new Set(sources.flatMap(e=>(e.mod.icons||[]).filter(icon=>icon.db===1).map(icon=>icon.uid)))
 for(const mod of mods)for(const row of mod.database?.add||[]){
  if(row.db===1&&!supplied.has(row.uid))throw Error('Missing new fairy portrait '+row.uid)
 }
 const {files,report}=data.length?merge(root,data,readBase):{files:{},report:[]}
 const rows=unpack(1,files[table]||original)
 for(const {uid,number} of mapping.records){
  if(rows[uid]&&rows[uid].cardId>>>16!==number)throw Error('Unstable fairy number '+uid)
 }
 if(Object.keys(files).some(f=>f.toLowerCase()===sheet.toLowerCase()))throw Error('Sheet already modified')
 const fairies=sources.map(({mod,dir})=>({dir,mod:{...mod,icons:mod.icons?.filter(icon=>icon.db===1)}}))
 const result=fairies.some(e=>e.mod.icons?.length)?compose(readBase(sheet),rows,fairies,true):{report:[]}
 const owners=new Map()
 for(const item of result.report){
  if(owners.has(item.uid))report.push('portrait '+item.uid+' '+owners.get(item.uid)+' -> '+item.source)
  owners.set(item.uid,item.source)
 }
 if(result.bmp)files[sheet]=result.bmp
 composeInline(sources,files,report,readBase,counts,mapping.items)
 return {files,report,mapping,portraits:result.report}
}
// Symbolic references exist only in authored sources. Numeric game strings stay literal.
function resolveSymbols(mods,readBase,items){
 const slots={INF000:[1],FSP000:[2],CLS000:[4],CLS001:[5,7],LOG000:[6]}
 const symbols=new Map(),counts=new Map()
 for(const mod of mods)for(const icon of mod.icons||[]){
  if(icon.db!==undefined||!icon.uid)continue
  if(!Object.hasOwn(slots,icon.sheet)||!/^[A-F0-9]{8}$/.test(icon.uid)||icon.frame!==undefined)throw Error('Invalid symbol')
  const key=icon.sheet+':'+icon.uid
  if(!symbols.has(key))symbols.set(key,[])
  symbols.get(key).push(icon)
 }
 for(const key of [...symbols.keys()].sort()){
  const icons=symbols.get(key),name=icons[0].sheet
  const number=counts.get(name)??decode(readBase('Resources/Bitmaps/'+name+'T.BMP'),false).frames.length
  counts.set(name,number+1)
  for(const icon of icons)icon.frame=number
 }
 function expand(text){
  if(typeof text!=='string')return text
  return text.replace(/\{icon:(\w+):([A-F0-9]{8}):(\d)\}/g,(_,name,uid,slot)=>{
   if(name==='ITM000'&&slot==='3'){
    const saved=items?.records.find(x=>x.uid===uid)
    if(saved&&mods.some(m=>m.database?.add?.some(x=>x.db===4&&x.uid===uid)))return '{3'+String(saved.number).padStart(2,'0')+'}'
    throw Error('Missing added item '+uid)
   }
   const icon=symbols.get(name+':'+uid)?.[0]
   if(!icon||!slots[name].includes(+slot))throw Error('Missing inline icon or invalid slot '+uid)
   return '{'+slot+String(icon.frame).padStart(2,'0')+'}'
  })
 }
 for(const {database} of mods){
  for(const r of database?.add||[])if(r.db===2&&typeof r.values?.text==='string')r.values.text=expand(r.values.text)
  for(const c of database?.changes||[])if(c.db===2&&c.key==='text')c.value=expand(c.value)
 }
 return counts
}
function composeInline(sources,files,report,readBase,counts,reserved){
 const bases=new Map(),groups=new Map(),table='Data/_fb0x04.fbs'
 let items
 for(const {mod,dir} of sources){
  const seen=new Set()
  for(const icon of mod.icons||[]){
   if(icon.db===1)continue
   let {sheet:name,frame}=icon
   if(icon.db===4){
    items??=unpack(4,files[table]||readBase(table))
    const row=items[icon.uid]
    if(!row||!Number.isInteger(row.cardId)||(row.cardId&0xff00)!==0)throw Error('Unknown item '+icon.uid)
    name='ITM000';frame=row.cardId>>>16
    const saved=reserved?.records.find(x=>x.uid===icon.uid)
    if(saved&&saved.number!==frame)throw Error('Unstable item number '+icon.uid)
   }else if(icon.db!==undefined||!['ITM000','CLS000','CLS001','FSP000','INF000','LOG000'].includes(name)){
    throw Error('Invalid inline sheet')
   }
   if(icon.db===undefined&&!icon.uid){
    if(!bases.has(name))bases.set(name,decode(readBase('Resources/Bitmaps/'+name+'T.BMP'),false).frames.length)
    if(frame>=bases.get(name))throw Error('Use UID for a new frame '+name+'-'+frame)
   }
   const key=name+'-'+frame
   if(!Number.isInteger(frame)||frame<0||frame>65535||seen.has(key))throw Error('Invalid or duplicate frame '+key)
   seen.add(key)
   if(!groups.has(name))groups.set(name,new Map())
   const group=groups.get(name),prior=group.get(frame)
   if(prior)report.push(key+' '+prior.owner+' -> '+mod.modId)
   group.set(frame,{owner:mod.modId,dir,file:icon.file})
  }
 }
 for(const [name,group] of groups){
  const texture='Resources/Bitmaps/'+name+'T.BMP',mask='Resources/Bitmaps/'+name+'M.BMP'
  const icons=new Map()
  for(const [id,{dir,file}] of group)icons.set(id,readIcon(dir,file))
  if(name==='ITM000')files[texture]=build(readBase(texture),icons)
  else{
   const [color,alpha]=growText(readBase(texture),readBase(mask),counts.get(name)||0)
   files[texture]=color
   files[mask]=alpha
   paintText(files[texture],files[mask],icons)
  }
 }
}
module.exports={compileProfile}
