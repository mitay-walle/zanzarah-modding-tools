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
test('small, large and rectangular PNGs fill a fixed square without changing adjacent frames',()=>{
 function render(w,h){
  const img=new PNG({width:w,height:h})
  img.data.fill(255)
  const side=Math.min(w,h),left=Math.floor((w-side)/2),top=Math.floor((h-side)/2)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   if(x<left||x>=left+side||y<top||y>=top+side)img.data[(y*w+x)*4]=0
  }
  const src=decode(build(fixture(),new Map([[1,PNG.sync.write(img)]])))
  assert.equal(src.width,80)
  assert.equal(src.frames.length,2)
  assert.ok(extract(src,0).equals(extract(decode(fixture()),0)))
  const out=PNG.sync.read(extract(src,1))
  assert.equal(out.width,40)
  assert.equal(out.height,40)
  return (x,y)=>out.data[(y*40+x)*4]
 }
 for(const n of [1,17,41,128,1024]){
  const pixel=render(n,n)
  assert.equal(pixel(0,0),255)
  assert.equal(pixel(39,39),255)
 }
 const wide=render(141,70),tall=render(8,16)
 for(const i of [0,9,10,29,30,39]){
  assert.equal(wide(20,i),255)
  assert.equal(tall(i,20),255)
 }
})
test('downsampling ignores invisible colors and rejects oversized headers',()=>{
 const img=new PNG({width:80,height:80})
 for(let i=0;i<80*80;i++)img.data.writeUInt32BE(i%2?0xff0000ff:0x00ff0000,i*4)
 const png=PNG.sync.write(img)
 const src=decode(build(fixture(),new Map([[0,png]])))
 assert.deepEqual([...PNG.sync.read(extract(src,0)).data.subarray(0,4)],[128,0,0,255])
 png.writeUInt32BE(0xffffffff,16)
 assert.throws(()=>build(fixture(),new Map([[0,png]])),/dimensions/)
})
