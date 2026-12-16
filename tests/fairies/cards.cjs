'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {merge}=require('../../compiler/merge.cjs')
const {unpack}=require('../../compiler/campaign.cjs')
const game=process.env.ZAN_GAME||process.cwd()
const read=file=>fs.readFileSync(path.join(game,file))
const original=read('Data/_fb0x01.fbs')
const base=unpack(1,original)
const sources=['a','b'].map(id=>require('./fairy-test-'+id+'.zan.json'))
const fairy=m=>m.database.add.find(r=>r.db===1)
function assign(inputs){
 const mods=structuredClone(inputs)
 const used=new Set(Object.values(base).map(row=>row.cardId>>>16))
 for(const m of mods){
  let n=0
  while(used.has(n))n++
  assert(n<65536)
  used.add(n)
  fairy(m).values.cardId=n*65536+512
 }
 return mods
}
function compile(mods){
 if(!mods.length)return base
 const {files}=merge(game,mods.map(mod=>({mod})),read)
 const rows=unpack(1,files['Data/_fb0x01.fbs'])
 const names=require('../../compiler/tables.cjs').snapshot(Object.fromEntries([1,2,3,4,5,6].map(i=>{const f='Data/_fb0x0'+i+'.fbs';return [i,files[f]||read(f)]})),'en').tables[2].rows
 assert.equal(Object.keys(rows).length,Object.keys(base).length+mods.length)
 for(const m of mods){
  const row=rows[fairy(m).uid]
  assert.equal(names.find(r=>r.uid===row.name.uid).row.text,m.database.add[0].values.text)
  assert.equal(row.cardId,fairy(m).values.cardId)
 }
 return rows
}
if(require.main===module){
 const [a,b]=sources
 for(const inputs of [[],[a],[a,b],[b],[b,a]]){
  const rows=compile(assign(inputs))
  console.log(inputs.map(m=>m.modId),Object.keys(rows).length,sources.map(m=>rows[fairy(m).uid]?.cardId>>>16||'-'))
 }
 const dup=structuredClone(b)
 fairy(dup).values.cardId=fairy(a).values.cardId
 assert.throws(()=>compile([a,dup]),/Duplicate card ID/)
 compile(assign([a,dup]))
 console.log('Duplicate rejected by Tools, resolved by simulation')
}
module.exports={sources,fairy,assign,compile,base}
