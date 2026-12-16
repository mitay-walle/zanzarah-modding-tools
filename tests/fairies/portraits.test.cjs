'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {PNG}=require('pngjs')

const {decode,build,extract}=require('../../compiler/portraits.cjs')
function fixture(){
 const b=Buffer.alloc(54+120*41)
 b.write('BM')
 for(const [offset,value] of [[2,b.length],[10,54],[14,40],[18,40],[22,41],[28,24],[26,1],[34,120*41]])b.writeUInt32LE(value,offset)
 b.writeUInt16LE(24,28)
 b.fill(255,b.length-3)
 return b
}
function icon(n){
 const img=new PNG({width:40,height:40})
 img.data.fill(255)
 for(let j=0;j<img.data.length;j+=4)img.data[j]=n
 return PNG.sync.write(img)
}
test('188 original-size frames survive the native strip round trip',()=>{
 const icons=new Map()
 for(let n=0;n<188;n++)icons.set(n,icon(n))
 const bmp=build(fixture(),icons),src=decode(bmp)
 assert.equal(src.frames.length,188)
 for(const [id,png] of icons)assert.ok(extract(src,id).equals(png))
 assert.throws(()=>decode(bmp.subarray(0,100)),/Truncated/)
 assert.throws(()=>build(fixture(),new Map([[0,Buffer.alloc(2)]])),/PNG/)
})
test('two fixture mods retain portrait B across profile reload and removal of A',{skip:!process.env.ZAN_GAME},t=>{
 const fs=require('node:fs'),path=require('node:path')
 const {sources,fairy}=require('./cards.cjs')
 const {compileProfile}=require('../../compiler/portrait-profile.cjs')
 const {sheet}=require('../../compiler/portraits.cjs')
 const root=process.env.ZAN_GAME,dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zan-icons-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(path.join(dir,'icons'))
 const entries=structuredClone(sources).map((mod,i)=>{
  const {uid,values}=fairy(mod),file='icons/'+uid+'.png'
  delete values.cardId
  fs.writeFileSync(path.join(dir,file),icon(i+1))
  mod.icons=[{db:1,uid,file}]
  return {mod,dir}
 })
 const read=f=>f===sheet?fixture():fs.readFileSync(path.join(root,f))
 const first=compileProfile(root,entries,read)
 const only=compileProfile(root,entries.slice(1),read,JSON.parse(JSON.stringify(first.mapping)))
 const back=compileProfile(root,entries.slice().reverse(),read,only.mapping)
 const id=first.portraits[1].id
 assert.equal(only.portraits[0].id,id)
 assert.ok(extract(decode(only.files[sheet]),id).equals(icon(2)))
 assert.ok(back.files[sheet].equals(first.files[sheet]))
})
