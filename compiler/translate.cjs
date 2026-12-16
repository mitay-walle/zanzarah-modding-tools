'use strict'
const {patch}=require('./tables.cjs')
const native=require('./native.js')(require('./commands.json'),require('./language.js'))
const menu=require('./translation-keys.json')
function resolveTexts(texts,catalog){
 const result={}
 for(const [key,value] of Object.entries(texts)){
  if(key==='_fb0x02'||key==='_fb0x06'){
   if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid table '+key)
   for(const [uid,text] of Object.entries(value))add(key,uid,text)
  }else{
   const entry=Object.hasOwn(catalog,key)?catalog[key]:Object.hasOwn(menu,key)?menu[key]:null
   if(!entry)throw Error('Unknown translation key '+key)
   add(entry.table,entry.uid,value)
  }
 }
 function add(table,uid,text){
  if(!['_fb0x02','_fb0x06'].includes(table)||!/^([A-F0-9]{8})$/.test(uid))throw Error('Invalid translation target')
  const rows=result[table]??={}
  if(Object.hasOwn(rows,uid))throw Error('Duplicate translation target '+uid)
  rows[uid]=text
 }
 return result
}
// Apply a sparse language catalog to already merged tables. Preserve other columns.
function translate(bytes,packs,lang){
 if(!['en','ru','uk'].includes(lang))throw Error('Unknown language')
 const edits=new Map(),report=[],missing=[],known=new Map()
 for(const {modId,texts,catalog={}} of packs){
  for(const [table,strings] of Object.entries(resolveTexts(texts,catalog))){
   const db=Number(table.slice(-1))
   if(!known.has(db))known.set(db,new Set(native.rows(bytes[db]).map(r=>r.uid)))
   for(const [uid,value] of Object.entries(strings)){
    if(!/^[A-F0-9]{8}$/.test(uid)||typeof value!=='string')throw Error('Invalid translation '+uid)
    const key=db+'-'+uid
    if(!known.get(db).has(uid)){missing.push({modId,db,uid});continue}
    const prior=edits.get(key)
    if(prior&&prior.value!==value)report.push({db,uid,from:prior.modId,to:modId})
    edits.set(key,{modId,db,uid,key:'text',value})
   }
  }
 }
 const encoded=patch(bytes,[...edits.values()],lang==='uk'?'ru':lang)
 return {files:Object.fromEntries(Object.entries(encoded).map(([k,v])=>[k,Buffer.from(v,'base64')])),report,missing}
}
module.exports={translate}
