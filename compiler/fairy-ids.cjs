'use strict'

// Pure planning step. Callers persist the returned reservations with the profile.
// A disabled record keeps its number until all saves referencing it are retired.
function planFairies(base,mods,previous={version:1,records:[]}) {
 if(previous.version!==1||!Array.isArray(previous.records))throw Error('Unknown fairy mapping')
 const used=new Set(),owners=new Map(),vanilla=new Set()
 const valid=uid=>typeof uid==='string'&&/^[0-9A-F]{8}$/.test(uid)
 for(const [uid,row] of Object.entries(base)){
  vanilla.add(uid.toUpperCase())
  used.add(row.cardId>>>16)
 }
 function reserve({modId,uid,number}){
  if(typeof modId!=='string'||!modId.trim()||!valid(uid)||!Number.isInteger(number)||number<0||number>=65536)
   throw Error('Invalid reservation')
  if(vanilla.has(uid)||owners.has(uid)||used.has(number))throw Error('Conflicting reservation '+uid)
  owners.set(uid,{modId,uid,number})
  used.add(number)
 }
 previous.records.forEach(reserve)
 const result=structuredClone(mods),pending=new Map()
 for(const {modId,database} of result){
  for(const row of database?.add??[]){
   if(row.db!==1)continue
   const uid=row.uid
   if(!valid(uid)||vanilla.has(uid)||pending.has(uid))throw Error('Invalid or duplicate fairy '+uid)
   if(owners.has(uid)&&owners.get(uid).modId!==modId)throw Error('Fairy owner changed '+uid)
   pending.set(uid,{row,modId})
  }
 }
 let next=0
 for(const uid of [...pending.keys()].sort()){
  const {row,modId}=pending.get(uid)
  if(!owners.has(uid)){
   while(used.has(next))next++
   reserve({modId,uid,number:next})
  }
  row.values.cardId=owners.get(uid).number*65536+512
 }
 return {mods:result,mapping:{version:1,records:[...owners.values()].sort((a,b)=>a.number-b.number)}}
}
module.exports={planFairies}
