'use strict'
// Offline simulation. Never write a game save.
const fs=require('node:fs'),assert=require('node:assert/strict')
const {sources:[a,b],fairy,assign,compile,base}=require('./cards.cjs')
function inventory(buf){
 let i=0
 const word=()=>{const v=buf.readUInt32LE(i);i+=4;return v}
 const str=()=>{const n=word();i+=n;assert(i<=buf.length)}
 i=28;str();str();i+=8;str();i+=8;assert.equal(word(),8);i+=8
 for(let scenes=word();scenes--;){
  str()
  for(let n=word();n--;){
   let size=[1,1,2,1,1,5,2][word()];assert(size);i+=4*size
  }
 }
 const list=[]
 for(let n=word();n--;){
  const at=i,card=word(),index=word(),uid=word().toString(16).padStart(8,'0').toUpperCase()
  i+=5
  const type=(card>>>8)&255
  assert(type<=2)
  if(type===1)i+=8
  if(type===2){list.push({at,index,uid,card});i+=24+12+16+8+20+8;str()}
 }
 assert(i<=buf.length)
 return list
}
function mapSave(bytes,oldRows,newRows){
 const copy=Buffer.from(bytes)
 for(const {at,uid,card} of inventory(bytes)){
  assert.equal(oldRows[uid]?.cardId,card,'stale source mapping')
  if(!newRows[uid])throw Error('missing fairy '+uid)
  copy.writeUInt32LE(newRows[uid].cardId,at)
 }
 return copy
}
module.exports={inventory,mapSave}
if(require.main!==module)return
const both=compile(assign([a,b])),onlyB=compile(assign([b])),reverse=compile(assign([b,a]))
function substitute(bytes,mods){
 const copy=Buffer.from(bytes)
 inventory(bytes).forEach(({at},i)=>{
  if(!mods[i])return
  const uid=fairy(mods[i]).uid
  copy.writeUInt32LE(both[uid].cardId,at)
  copy.writeUInt32LE(parseInt(uid,16),at+8)
 })
 return copy
}
assert(process.argv.length>2,'Pass a disposable DAT path')
for(const file of process.argv.slice(2)){
 const bytes=fs.readFileSync(file)
 const count=inventory(bytes).length
 assert.deepEqual(mapSave(bytes,base,both),bytes)
 if(!count){
  assert.deepEqual(mapSave(bytes,both,onlyB),bytes)
  console.log('PASS empty fairy inventory is unchanged')
  continue
 }
 const saved=substitute(bytes,[b])
 const moved=mapSave(saved,both,onlyB)
 const expected=Buffer.from(saved)
 expected.writeUInt32LE(onlyB[fairy(b).uid].cardId,inventory(saved)[0].at)
 assert.deepEqual(moved,expected)
 assert.notDeepEqual(moved,saved)
 assert.deepEqual(mapSave(moved,onlyB,both),saved)
 const pair=substitute(bytes,[a,b])
 assert.throws(()=>mapSave(pair,both,onlyB),/missing fairy/)
 if(count>1)assert.deepEqual(mapSave(mapSave(pair,both,reverse),reverse,both),pair)
 assert.deepEqual(fs.readFileSync(file),bytes)
 console.log('PASS vanilla, B retained, A missing detected, reversed order, byte-exact round trip')
}
