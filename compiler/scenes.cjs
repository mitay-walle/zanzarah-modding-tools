'use strict'
const fs=require('node:fs'),path=require('node:path')
const {createHash}=require('node:crypto')
const marker=Buffer.from('\x0a\0\0\0[Triggers]')
const shapes=['box','sphere','point']
const digest=b=>createHash('sha256').update(b).digest('hex')
function check(ok,msg){if(!ok)throw Error(msg)}
function split(data){
 const start=data.indexOf(marker)
 check(start>=0&&start===data.lastIndexOf(marker),'Missing or ambiguous triggers')
 const head=data.subarray(0,start+marker.length)
 let at=head.length
 const word=()=>{check(at+4<=data.length,'Truncated trigger');const v=data.readUInt32LE(at);at+=4;return v}
 const rows=new Map(),seen=new Map()
 const count=word()
 check(count<=65535,'Too many triggers')
 for(let n=0;n<count;n++){
  const pos=at,id=word(),shape=word()
  check(shape<3,'Invalid trigger shape')
  at+=36
  const len=word()
  at+=len+[24,16,12][shape]
  check(at<=data.length,'Truncated trigger')
  const index=seen.get(id)||0
  seen.set(id,index+1)
  rows.set(id+':'+index,data.subarray(pos,at))
 }
 check(data[at+4]===91,'Missing scene section')
 return {head,tail:data.subarray(at),rows}
}
function encode(row){
 const parts=[]
 function word(x){
  check(Number.isInteger(x)&&x>=0&&x<=0xffffffff,'Invalid trigger integer')
  const b=Buffer.alloc(4);b.writeUInt32LE(x);parts.push(b)
 }
 function float(x){
  check(Number.isFinite(x)&&Number.isFinite(Math.fround(x)),'Invalid trigger float')
  const b=Buffer.alloc(4);b.writeFloatLE(x);parts.push(b)
 }
 function vector(x,n,write){
  check(Array.isArray(x)&&x.length===n,'Invalid trigger vector')
  x.forEach(write)
 }
 word(row.id);word(shapes.indexOf(row.shape));word(row.look)
 vector(row.direction,3,float);word(row.kind);vector(row.args,4,word)
 check(typeof row.text==='string'&&!/[^\x00-\xff]/.test(row.text),'Invalid trigger text encoding')
 const text=Buffer.from(row.text,'latin1')
 word(text.length);parts.push(text)
 vector(row.position,3,float)
 if(row.shape==='box')vector(row.end,3,float)
 if(row.shape==='sphere')float(row.radius)
 return Buffer.concat(parts)
}
function combineScenes(root,mods,files,report,readBase){
 const scenes=new Map()
 for(const {modId,scenes:entries=[]} of mods)for(const {name,sha256,edits} of entries){
  check(typeof name==='string'&&/^s[cd]_\d{4}( - [\p{L} ]+)?$/u.test(name)&&name.length<=90&&!name.endsWith(' '),'Invalid scene name')
  const file='Resources/Worlds/'+name+'.scn'
  if(!scenes.has(file)){
   const data=readBase?readBase(file):fs.readFileSync(path.join(root,file))
   scenes.set(file,{...split(data),hash:digest(data),owners:new Map()})
  }
  const {hash,rows,owners}=scenes.get(file)
  check(sha256===hash&&Array.isArray(edits)&&edits.length,'Scene base changed or missing edits '+name)
  for(const e of edits){
   const key=e.key
   check(typeof key==='string'&&/^(0|[1-9]\d{0,9}):(0|[1-9]\d{0,4})$/.test(key),'Invalid trigger key')
   const exists=rows.has(key)
   check(exists||e.value!=null,'Missing trigger '+key)
   check(exists?e.before===undefined:e.before==null||rows.has(e.before),'Invalid insertion anchor '+key)
   check(e.value===null||e.value.id===Number(key.split(':')[0]),'Trigger ID mismatch')
   const prev=owners.get(key)
   check(!prev||(readBase&&prev.id!==modId),'Trigger conflict '+name+' '+key)
   if(prev)report.push(name+' '+key+' '+prev.id+' -> '+modId)
   owners.set(key,{id:modId,before:e.before??null,data:e.value===null?null:encode(e.value)})
  }
 }
 for(const [file,{head,tail,rows,owners}] of scenes){
  const before=new Map(),result=[]
  for(const [key,e] of owners)if(!rows.has(key)){
   if(!before.has(e.before))before.set(e.before,[])
   before.get(e.before).push(e.data)
  }
  for(const [key,base] of rows){
   result.push(...before.get(key)||[])
   const data=owners.has(key)?owners.get(key).data:base
   if(data)result.push(data)
  }
  result.push(...before.get(null)||[])
  check(result.length<=65535,'Too many merged triggers')
  const count=Buffer.alloc(4);count.writeUInt32LE(result.length)
  const data=Buffer.concat([head,count,...result,tail])
  split(data)
  files[file]=data
 }
}
module.exports={combineScenes,split,encode}
