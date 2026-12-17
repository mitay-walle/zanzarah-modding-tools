'use strict'

// Pure planning step. Callers persist the returned reservations with the profile.
// A disabled record keeps its number until all saves referencing it are retired.
function planFairies(base,mods,previous){
 return planNumbers(base,mods,previous,1,0)
}
function planNumbers(base,mods,previous={version:1,records:[]},db,start) {
 const kind=db===4?'item':'fairy'
 if(previous.version!==1||!Array.isArray(previous.records))throw Error('Unknown '+kind+' mapping')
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
   if(row.db!==db)continue
   const uid=row.uid
   if(!valid(uid)||vanilla.has(uid)||pending.has(uid))throw Error('Invalid or duplicate '+kind+' '+uid)
   if(owners.has(uid)&&owners.get(uid).modId!==modId)throw Error(kind+' owner changed '+uid)
   pending.set(uid,{row,modId})
  }
 }
 let next=start
 for(const uid of [...pending.keys()].sort()){
  const {row,modId}=pending.get(uid)
  if(!owners.has(uid)){
   while(used.has(next))next++
   reserve({modId,uid,number:next})
  }
  row.values.cardId=owners.get(uid).number*65536+(db===1?512:0)
 }
 return {mods:result,mapping:{version:1,records:[...owners.values()].sort((a,b)=>a.number-b.number)}}
}
module.exports={planFairies,planNumbers}
