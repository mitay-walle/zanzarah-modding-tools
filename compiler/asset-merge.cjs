'use strict'
const fs=require('node:fs'),path=require('node:path')
const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex')
function base(root,name,readBase){
 if(typeof name!=='string'||!/^Resources\/(?:Textures\/(?:[\w-]+\/)*[\w-]+\.(?:bmp|dds)|Audio\/(?:[\w-]+\/)*[\w-]+\.wav)$/i.test(name))throw Error('Unsupported asset path '+name)
 if(readBase)return readBase(name)
 const file=path.join(root,name)
 if(fs.statSync(file).size>33554432)throw Error('Asset exceeds 32 MiB')
 return fs.readFileSync(file)
}
function layout(b,name){
 if(/\.wav$/i.test(name)){
  if(b.toString('latin1',0,4)!=='RIFF'||b.toString('latin1',8,12)!=='WAVE'||b.readUInt32LE(4)!==b.length-8)throw Error('Invalid WAV')
  return null
 }
 if(/\.bmp$/i.test(name)&&b.toString('latin1',0,2)==='BM'&&b.readUInt32LE(14)===40&&b.readUInt32LE(30)===0){
  const start=b.readUInt32LE(10),unit=b.readUInt16LE(28)/8,width=b.readInt32LE(18),height=Math.abs(b.readInt32LE(22))
  const stride=Math.ceil(width*unit/4)*4
  if(start>=54&&width>0&&height>0&&[3,4].includes(unit)&&start+stride*height<=b.length)return {start,unit,width,height,stride}
 }
 if(/\.dds$/i.test(name)&&b.toString('latin1',0,4)==='DDS '&&b.readUInt32LE(4)===124&&b.readUInt32LE(84)===0&&b.readUInt32LE(88)===32&&b.length%4===0&&b.length>128)
  return {start:128,unit:4,width:(b.length-128)/4,height:1,stride:b.length-128}
 throw Error('Expected uncompressed BMP or 32-bit DDS '+name)
}
function generate(root,modId,name,edited,out){
 const original=base(root,name),b=fs.readFileSync(edited),l=layout(original,name)
 const asset={name,expected:hash(original)}
 if(!l){layout(b,name);asset.audio=b.toString('base64')}
 else{
  const {start,width,height,stride,unit}=l
  if(b.length!==original.length||!b.subarray(0,start).equals(original.subarray(0,start)))throw Error('Texture layout changed')
  const runs=asset.runs=[]
  for(let y=0;y<height;y++){
   let first=-1
   for(let x=0;x<=width;x++){
    const at=start+y*stride+x*unit
    if(x<width&&!b.subarray(at,at+unit).equals(original.subarray(at,at+unit))){
     if(first<0)first=at
    }else if(first>=0){runs.push([first,b.subarray(first,at).toString('base64')]);first=-1}
   }
  }
  if(!runs.length)throw Error('No changed pixels')
 }
 fs.writeFileSync(out,JSON.stringify({version:1,modId,assets:[asset]}),{flag:'wx'})
}
function combine(root,mods,files,report,readBase){
 const seen=new Map()
 let total=0
 for(const [index,{assets=[],modId}] of mods.entries())for(const {name,expected,runs,audio} of assets){
  const key=name.toLowerCase()
  if(!seen.has(key)){
   const src=base(root,name,readBase),l=layout(src,name)
   total+=src.length
   if(total>67108864)throw Error('Combined assets exceed 64 MiB')
   const data=Buffer.from(src)
   seen.set(key,{name,l,data,hash:hash(src),owners:l?new Uint8Array(Math.ceil(src.length/l.unit)):null})
   files[name]=data
  }
  const item=seen.get(key),{l,data,owners}=item
  if(expected!==item.hash)throw Error(modId+' asset base changed '+name)
  if(!l){
   if(typeof audio!=='string'||runs!==undefined)throw Error('Expected one WAV')
   const wav=Buffer.from(audio,'base64')
   layout(wav,name)
   if((!readBase||item.owner===modId)&&item.owner&&!files[item.name].equals(wav))throw Error(name+' conflict: '+item.owner+' / '+modId)
   item.owner=modId
   files[item.name]=wav
   report.push(modId+' · '+name)
   continue
  }
  if(!Array.isArray(runs)||!runs.length||audio!==undefined)throw Error('Missing pixels '+name)
  let count=0
  for(const [at,value] of runs){
   const b=Buffer.from(value,'base64'),row=Math.floor((at-l.start)/l.stride),x=at-l.start-row*l.stride
   if(!Number.isSafeInteger(at)||row<0||row>=l.height||x%l.unit||!b.length||b.length%l.unit||x+b.length>l.width*l.unit)throw Error('Invalid pixel range '+name)
   for(let j=0;j<b.length;j+=l.unit){
    const p=at+j,k=Math.floor(p/l.unit),owner=owners[k]
    if((!readBase||owner===index+1)&&owner&&!data.subarray(p,p+l.unit).equals(b.subarray(j,j+l.unit)))throw Error(name+' byte '+p+' conflict: '+mods[owner-1].modId+' / '+modId)
    owners[k]=index+1
    count++
   }
   b.copy(data,at)
  }
  report.push(modId+' · '+name+' · '+count+' pixels')
 }
}
module.exports={generate,combine}
