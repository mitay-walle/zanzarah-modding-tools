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
// Static SCN records. The same numeric ID may occur several times in one
// section. Keep occurrence keys relative to the original, even after inserts.
const layouts={
 Models_v3:{length:46,color:36,vector:'scale',count:3},
 FOModels_v4:{length:59,color:44,vector:'parameters',count:5}
}
function models(data,section){
 check(Object.hasOwn(layouts,section),'Unsupported model section')
 const layout=layouts[section],token=Buffer.from('['+section+']')
 const at=data.indexOf(token)
 check(at>=4&&data.lastIndexOf(token)===at&&data.readUInt32LE(at-4)===token.length,'Missing or ambiguous '+section)
 const start=at+token.length,count=data.readUInt32LE(start)
 check(count<=65535,'Too many models')
 const rows=new Map(),seen=new Map()
 let p=start+4
 for(let i=0;i<count;i++){
  const id=data.readUInt32LE(p),n=data.readUInt32LE(p+4)
  check(n<=1024&&p+8+n+layout.length<=data.length,'Invalid model length')
  const index=seen.get(id)||0
  seen.set(id,index+1)
  const name=data.toString('latin1',p+8,p+8+n)
  p+=8+n
  rows.set(id+':'+index,{id,name,body:data.subarray(p,p+layout.length)})
  p+=layout.length
 }
 check(data[p+4]===91,'Invalid section after '+section)
 return {start,end:p,rows,layout}
}
function editModel(row,layout,values,add){
 const body=add?Buffer.alloc(layout.length):Buffer.from(row.body)
 const fields=['name','position','direction',layout.vector,'color']
 if(add)fields.push('flags')
 check(values&&typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).length>0&&
  Object.keys(values).every(k=>fields.includes(k))&&(!add||fields.every(k=>Object.hasOwn(values,k))),'Invalid model fields')
 const name=values.name??row.name
 if(Object.hasOwn(values,'name'))check(typeof values.name==='string'&&/^[\w-]{1,128}(?:\.dff)?$/i.test(name),'Invalid model name')
 for(const [field,offset,n] of [['position',0,3],['direction',12,3],[layout.vector,24,layout.count]]){
  if(!Object.hasOwn(values,field))continue
  const vector=values[field]
  check(Array.isArray(vector)&&vector.length===n&&vector.every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v))),'Invalid model '+field)
  vector.forEach((v,i)=>body.writeFloatLE(v,offset+4*i))
 }
 if(Object.hasOwn(values,'color')){
  check(Number.isInteger(values.color)&&values.color>=0&&values.color<=0xffffffff,'Invalid model color')
  body.writeUInt32LE(values.color,layout.color)
 }
 if(add){
  check(typeof values.flags==='string'&&/^[0-9a-f]+$/i.test(values.flags)&&values.flags.length===2*(body.length-layout.color-4),'Invalid model flags')
  body.write(values.flags,layout.color+4,'hex')
 }
 return {id:row.id,name,body}
}
function mergeModels(data,changes,report,ordered){
 for(const [section,entries] of changes){
  const {start,end,rows,layout}=models(data,section)
  const owners=new Map(),insertions=new Map()
  for(const {modId,edit} of entries){
   const {key,values,before}=edit
   check(typeof key==='string'&&/^(0|[1-9]\d{0,9}):(0|[1-9]\d{0,4})$/.test(key),'Invalid model key')
   const id=Number(key.split(':')[0])
   check(id<=0xffffffff,'Invalid model ID')
   const add=!rows.has(key)
   check(add?edit.add===true&&(before==null||rows.has(before)):edit.add===undefined&&before===undefined,'Invalid model target '+key)
   const row=editModel(rows.get(key)||{id},layout,values,add)
   for(const field of add?['add']:Object.keys(values)){
    const label=section+' '+key+' '+field
    const prev=owners.get(label)
    check(!prev||(ordered&&prev!==modId),'Model conflict '+label)
    if(prev)report.push(label+' '+prev+' -> '+modId)
    owners.set(label,modId)
   }
   if(add)insertions.set(key,{before:before??null,row})
   else rows.set(key,row)
  }
  const buckets=new Map(),parts=[],seen=new Map()
  for(const [key,{before,row}] of insertions){
   if(!buckets.has(before))buckets.set(before,[])
   buckets.get(before).push([key,row])
  }
  const count=rows.size+insertions.size
  check(count<=65535,'Too many merged models')
  const header=Buffer.alloc(4);header.writeUInt32LE(count)
  function append(key,{id,name,body}){
   const index=seen.get(id)||0
   check(key===id+':'+index,'Unstable model occurrence '+key)
   seen.set(id,index+1)
   const record=Buffer.alloc(8)
   record.writeUInt32LE(id);record.writeUInt32LE(name.length,4)
   parts.push(record,Buffer.from(name,'latin1'),body)
  }
  for(const [key,row] of rows){
   for(const [k,r] of buckets.get(key)||[])append(k,r)
   append(key,row)
  }
  for(const [k,r] of buckets.get(null)||[])append(k,r)
  data=Buffer.concat([data.subarray(0,start),header,...parts,data.subarray(end)])
  models(data,section)
 }
 return data
}
function combineScenes(root,mods,files,report,readBase){
 const scenes=new Map()
 for(const {modId,scenes:entries=[]} of mods)for(const {name,sha256,edits=[],models:patches=[]} of entries){
  check(typeof name==='string'&&/^s[cd]_\d{4}( - [\p{L} ]+)?$/u.test(name)&&name.length<=90&&!name.endsWith(' '),'Invalid scene name')
  const file='Resources/Worlds/'+name+'.scn'
  if(!scenes.has(file)){
   const data=readBase?readBase(file):fs.readFileSync(path.join(root,file))
   scenes.set(file,{...split(data),hash:digest(data),owners:new Map(),changes:new Map()})
  }
  const {hash,rows,owners,changes}=scenes.get(file)
  check(sha256===hash&&Array.isArray(edits)&&Array.isArray(patches)&&(edits.length||patches.length),'Scene base changed or missing edits '+name)
  for(const edit of patches){
   if(!changes.has(edit.section))changes.set(edit.section,[])
   changes.get(edit.section).push({modId,edit})
  }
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
 for(const [file,{head,tail,rows,owners,changes}] of scenes){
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
  files[file]=mergeModels(data,changes,report,!!readBase)
 }
}
module.exports={combineScenes,split,encode,models}
