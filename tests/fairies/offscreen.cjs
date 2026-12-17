'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const {sources,fairy,base}=require('./cards.cjs')
// ZAN_GAME must point to a deployed Global Mod Compatible with UX and ReShade.
// node tests/fairies/offscreen.cjs <backup.dat> ../zanzarah-tools/dev/player.ts
// Only the disposable copy gets the fixture records. Carry each autosave forward.
const {inventory,mapSave}=require('./inventory.cjs')
const {compileProfile}=require('../../compiler/portrait-profile.cjs')
const {decode,extract,sheet}=require('../../compiler/portraits.cjs')
const game=process.env.ZAN_GAME
const read=f=>fs.readFileSync(path.join(game,f))
const original=fs.readFileSync(process.argv[2])
const worker=path.resolve(process.argv[3])
const out=fs.mkdtempSync(path.join(os.tmpdir(),'zan-fairy-check-'))
console.log(out)
function stats(dat,uid){
 const rec=inventory(dat).find(r=>r.uid===uid)
 assert.ok(rec,'Missing '+uid)
 const pos=rec.at+17
 return {uid,id:rec.card>>>16,index:rec.index,level:dat.readUInt32LE(pos+4),xp:dat.readUInt32LE(pos+20),spells:dat.subarray(pos+36,pos+52).toString('hex')}
}
async function run(){
 const {prepare,registerPlayer}=await import(require('node:url').pathToFileURL(worker))
 const atlas=decode(read(sheet))
 fs.mkdirSync(path.join(out,'icons'))
 const entries=structuredClone(sources).map((mod,i)=>{
  const {uid,values}=fairy(mod),file='icons/'+uid+'.png'
  delete values.cardId
  mod.database.lang='ru'
  fs.writeFileSync(path.join(out,file),extract(atlas,atlas.frames.length-2+i))
  mod.icons=[{db:1,uid,file}]
  return {mod,dir:out}
 })
 const uid=fairy(sources[1]).uid
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'zan-profile-test-'))
 try{
 let save=Buffer.from(original),expected,previousRows,firstPortrait
 const map=path.join(out,'mapping.json')
 await prepare(game,scratch)
 process.env.ZAN_GAME=scratch
 let play
 registerPlayer({registerTool(name,options,fn){if(name==='zan_player')play=fn}})
 for(const [label,mods] of [['both',entries],['only-b',entries.slice(1)],['back',entries.slice().reverse()]]){
  const built=compileProfile(game,mods,read,fs.existsSync(map)?JSON.parse(fs.readFileSync(map)):undefined)
  fs.writeFileSync(map,JSON.stringify(built.mapping))
  const rows=require('../../compiler/campaign.cjs').unpack(1,built.files['Data/_fb0x01.fbs'])
  assert.equal(Object.keys(rows).length,Object.keys(base).length+mods.length)
  const a=fairy(sources[0]).uid
  assert.equal(!!rows[a],label!=='only-b')
  if(previousRows){
   assert.deepEqual(mapSave(save,previousRows,rows),save)
   if(label==='only-b'){
    const missing=Buffer.from(save),at=inventory(save).find(r=>r.uid===uid).at
    missing.writeUInt32LE(previousRows[a].cardId,at)
    missing.writeUInt32LE(parseInt(a,16),at+8)
    assert.throws(()=>mapSave(missing,previousRows,rows),/missing fairy FEA000A0/)
   }
  }
  previousRows=rows
  const id=built.mapping.records.find(r=>r.uid===uid).number
  assert.ok(extract(decode(built.files[sheet]),id).equals(fs.readFileSync(path.join(out,'icons',uid+'.png'))))
  for(const [file,bytes] of Object.entries(built.files))fs.writeFileSync(path.join(scratch,file),bytes)
  if(!expected){
   const records=inventory(save)
   assert.ok(records.length)
   for(const r of records)save.writeUInt32LE(base[r.uid].cardId,r.at)
   const {at}=records[0]
   save.writeUInt32LE(id*65536+512,at)
   save.writeUInt32LE(parseInt(uid,16),at+8)
   expected=stats(save,uid)
  }
  console.log(label,expected)
  fs.writeFileSync(path.join(scratch,'Save/_0000.dat'),save)
  async function call(args){
   const result=await play({steps:[],screenshot:true,...args})
   if(result.isError)throw Error(result.content[0].text)
   return JSON.parse(result.content[0].text)
  }
  try{
   const first=await call({mode:'teleport',scene:'sc_2411',slot:0})
   fs.copyFileSync(first.path,path.join(out,label+'-world.png'))
   const frame=await call({mode:'play',steps:[{action:'key',key:'Tab',ms:130},{action:'wait',ms:800}]})
   fs.copyFileSync(frame.path,path.join(out,label+'.png'))
   const img=require('pngjs').PNG.sync.read(fs.readFileSync(frame.path))
   // Inner area of the first party portrait at the test desktop resolution.
   assert.equal(img.width,2560)
   assert.equal(img.height,1440)
   const portrait=Buffer.concat(Array.from({length:104},(_,n)=>{
    const start=4*((188+n)*img.width+130)
    return img.data.subarray(start,start+144*4)
   }))
   firstPortrait??=portrait
   assert.ok(portrait.equals(firstPortrait),'Portrait changed in inventory')
   fs.copyFileSync(path.join(frame.logs,'ZanState.log'),path.join(out,label+'.log'))
   save=fs.readFileSync(path.join(frame.logs,'../Save/_0000.dat'))
   const actual=stats(save,uid)
   console.log(label,actual)
   assert.deepEqual(actual,expected)
  }finally{await play({mode:'stop',steps:[]})}
 }
 assert.deepEqual(original,fs.readFileSync(process.argv[2]))
 }finally{fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3})}
}
run().catch(e=>{console.error(e);process.exitCode=1})
