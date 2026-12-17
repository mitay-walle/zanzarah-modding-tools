'use strict'
// Run with the same arguments as offscreen.cjs. Restrict log capture to this
// worker's own temp directory. A blocked teleport never reports a fresh load.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const {inventory}=require('./inventory.cjs')
const {base}=require('./cards.cjs')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zan-slot-check-'))
const game=process.env.ZAN_GAME
const original=fs.readFileSync(process.argv[2])
async function test(){
 const {prepare,registerPlayer}=await import(require('node:url').pathToFileURL(path.resolve(process.argv[3])))
 const source=fs.mkdtempSync(path.join(dir,'source-'))
 console.log(dir)
 try{
  await prepare(game,source)
  process.env.TEMP=process.env.TMP=dir
  process.env.ZAN_GAME=source
  let play
  registerPlayer({registerTool(name,options,fn){if(name==='zan_player')play=fn}})
  for(const missing of [true,false]){
   const data=Buffer.from(original)
   const records=inventory(data)
   assert.ok(records.length)
   for(const r of records)data.writeUInt32LE(base[r.uid].cardId,r.at)
   if(missing){
    assert.ok(!base.FEA000A0)
    data.writeUInt32LE(188*65536+512,records[0].at)
    data.writeUInt32LE(0xFEA000A0,records[0].at+8)
   }
   fs.writeFileSync(path.join(source,'Save/_0000.dat'),data)
   let log='',before,after
   function observe(){
    const sub=fs.readdirSync(dir).find(s=>s.startsWith('zan-player-'))
    if(!sub)return
    const dat=path.join(dir,sub,'Save/_0000.dat')
    const file=path.join(dir,sub,'System/ZanState.log')
    try{
     if(fs.existsSync(dat)&&fs.statSync(dat).size){after=fs.readFileSync(dat);before??=after}
     if(fs.existsSync(file))log=fs.readFileSync(file,'utf8')
    }catch(e){if(!['EBUSY','ENOENT','EPERM'].includes(e.code))throw e}
   }
   const poll=setInterval(observe,100)
   try{
    const reply=await play({mode:'teleport',slot:0,scene:'sc_2411',steps:[],screenshot:true})
    observe()
    console.log(log,reply.content[0].text.slice(0,200))
    fs.writeFileSync(path.join(dir,missing?'blocked.log':'valid.log'),log)
    if(missing){
     assert.match(log,/event=6 slot=0 load blocked: fairy FEA000A0 saved=188 current=-1/)
     assert.doesNotMatch(log,/event=[23] slot=0/)
     assert.ok(before&&after&&before.equals(after))
     assert.ok(reply.isError)
    }else{
     assert.ok(!reply.isError)
     assert.match(log,/inventory verified[\s\S]*event=2 slot=0 ok[\s\S]*event=3 slot=0 ok/)
    }
   }finally{clearInterval(poll);await play({mode:'stop',steps:[]})}
  }
  assert.deepEqual(original,fs.readFileSync(process.argv[2]))
 }finally{fs.rmSync(source,{recursive:true,force:true,maxRetries:3})}
}
test().catch(error=>{console.error(error);process.exitCode=1})
