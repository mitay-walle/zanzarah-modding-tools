'use strict'
const {planFairies}=require('./fairy-ids.cjs')
const {merge}=require('./merge.cjs')
const {unpack}=require('./campaign.cjs')
const {sheet,compose}=require('./portraits.cjs')

// Both inputs must come from the clean baseline.
function compileProfile(root,entries,readBase,previous){
 const table='Data/_fb0x01.fbs'
 const original=readBase(table)
 const base=unpack(1,original)
 const {mods,mapping}=planFairies(base,entries.map(e=>e.mod),previous)
 const sources=mods.map((mod,i)=>({mod,dir:entries[i].dir}))
 const data=[]
 for(const [i,mod] of mods.entries()){
  const {icons,...rest}=mod
  if(icons!==undefined&&(!Array.isArray(icons)||!icons.length))throw Error('Invalid icons')
  if(!icons||Object.keys(rest).some(k=>!['version','modId','requires','release'].includes(k)))data.push({name:entries[i].name,mod:rest})
  else if(rest.requires||!rest.modId||rest.version!==1)throw Error('Invalid standalone portraits')
 }
 const supplied=new Set(sources.flatMap(e=>(e.mod.icons||[]).map(icon=>icon.uid)))
 for(const mod of mods)for(const row of mod.database?.add||[]){
  if(row.db===1&&!supplied.has(row.uid))throw Error('Missing new fairy portrait '+row.uid)
 }
 const {files,report}=data.length?merge(root,data,readBase):{files:{},report:[]}
 const rows=unpack(1,files[table]||original)
 for(const {uid,number} of mapping.records){
  if(rows[uid]&&rows[uid].cardId>>>16!==number)throw Error('Unstable fairy number '+uid)
 }
 if(Object.keys(files).some(f=>f.toLowerCase()===sheet.toLowerCase()))throw Error('Sheet already modified')
 const result=compose(readBase(sheet),rows,sources,true)
 const owners=new Map()
 for(const item of result.report){
  if(owners.has(item.uid))report.push('portrait '+item.uid+' '+owners.get(item.uid)+' -> '+item.source)
  owners.set(item.uid,item.source)
 }
 files[sheet]=result.bmp
 return {files,report,mapping,portraits:result.report}
}
module.exports={compileProfile}
