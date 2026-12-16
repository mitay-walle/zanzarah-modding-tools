'use strict'
const {merge}=require('./merge.cjs')
const {unpack}=require('./campaign.cjs')
const {compose,sheet}=require('./portraits.cjs')

// A complete campaign already binds numbers in scripts, decks and evolution rows.
// Keep those bindings and resolve every portrait against the final table by UID.
function compileCampaign(root,entries,readBase){
 const table='Data/_fb0x01.fbs'
 const original=unpack(1,readBase(table))
 const sources=entries.filter(e=>e.mod.icons!==undefined)
 const data=entries.map(({mod,...entry})=>{
  const {icons,...rest}=mod
  return {...entry,mod:rest}
 })
 const result=merge(root,data,readBase)
 const rows=unpack(1,result.files[table]||readBase(table))
 if(Object.keys(result.files).some(f=>f.toLowerCase()===sheet.toLowerCase()))
  throw Error('Conflicting whole portrait sheet')
 const {bmp,report}=compose(readBase(sheet),rows,sources,true)
 const owners=new Map()
 for(const item of report){
  if(owners.has(item.uid))result.report.push('portrait '+item.uid+' '+owners.get(item.uid)+' -> '+item.source)
  owners.set(item.uid,item.source)
 }
 result.resources=require('./campaign-resources.cjs').resources(entries)
 for(const c of result.resources.conflicts)result.report.push(c.name+' '+c.from+' -> '+c.to)
 const provided=new Set(report.map(item=>item.uid))
 for(const [uid,row] of Object.entries(rows)){
  if((!Object.hasOwn(original,uid)||original[uid].cardId!==row.cardId)&&!provided.has(uid))
   throw Error('Missing new or moved portrait '+uid)
 }
 result.files[sheet]=bmp
 result.portraits=report.map(item=>({...item,operation:Object.hasOwn(original,item.uid)?'replace':'add'}))
 return result
}
module.exports={compileCampaign}
