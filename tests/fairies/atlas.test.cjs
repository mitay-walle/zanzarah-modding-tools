const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {PNG}=require('pngjs')
const {compileProfile}=require('../../compiler/portrait-profile.cjs')
const {decode}=require('../../compiler/portraits.cjs')
const {unpack}=require('../../compiler/campaign.cjs')
const root=process.env.ZAN_ATLAS_GAME
test('active symbols compact with regenerated text while item UIDs retain profile numbers',{skip:!root},t=>{
 const {packedSheet}=require('../../../vortex-extensions/games/zanzarahthehiddenportal/src/merge.js')
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zan-symbols-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(path.join(dir,'icons'))
 const read=f=>fs.existsSync(path.join(root,f))?fs.readFileSync(path.join(root,f)):packedSheet(root,f)
 const names=['a','b','c']
 const entries=names.map((modId,i)=>{
  const uid='F0AF000'+i,file='icons/'+modId+'.png'
  const img=new PNG({width:1,height:1})
  img.data.set([30+i,50,100,255])
  fs.writeFileSync(path.join(dir,file),PNG.sync.write(img))
  return {dir,name:modId+'.json',mod:{version:1,modId,icons:[{sheet:'CLS000',uid,file},{db:4,uid,file}],
   database:{lang:'ru',add:[
    {db:4,uid,template:'23173793',values:{}},
    {db:2,uid:'FEAF000'+i,template:'11126631',values:{text:'{304} {icon:CLS000:'+uid+':4} {icon:ITM000:'+uid+':3}'}}
   ]}}}
 })
 const run=(entries,prev)=>compileProfile(root,entries,read,prev&&JSON.parse(JSON.stringify(prev.mapping)))
 const before=run(entries),without=run([entries[2],entries[0]],before),after=run([...entries].reverse(),without)
 const tex='Resources/Bitmaps/CLS000T.BMP',item='Resources/Bitmaps/ITM000T.BMP'
 const n=decode(read(tex),false).frames.length
 for(const [result,extra] of [[before,3],[without,2],[after,3]]){
  const sheet=decode(result.files[tex],false)
  assert.equal(sheet.frames.length,n+extra)
  assert.equal(sheet.buf[sheet.at(sheet.frames.at(-1).x,1)+2],32)
  assert.ok(result.files['Data/_fb0x02.fbs'].includes(Buffer.from('{304} {4'+(n+extra-1)+'}')))
  const row=unpack(4,result.files['Data/_fb0x04.fbs']).F0AF0002
  const idx=decode(read(item)).frames.length+2
  assert.equal(row.cardId>>>16,idx)
  assert.ok(result.files['Data/_fb0x02.fbs'].includes(Buffer.from('{3'+idx+'}')))
  const sprites=decode(result.files[item])
  assert.equal(sprites.buf[sprites.at(sprites.frames[idx].x,1)+2],32)
 }
 for(const key of [tex,tex.replace('T.BMP','M.BMP'),item])assert.ok(after.files[key].equals(before.files[key]))
})
