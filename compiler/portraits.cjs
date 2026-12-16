'use strict'
const fs=require('node:fs'),path=require('node:path')
const {PNG}=require('pngjs')
const sheet='Resources/Bitmaps/WIZ000T.BMP'
function check(value,msg){if(!value)throw Error(msg)}
function decode(buf){
 check(Buffer.isBuffer(buf)&&buf.length>=54&&buf.toString('ascii',0,2)==='BM','Expected BMP')
 const width=buf.readInt32LE(18),height=buf.readInt32LE(22),start=buf.readUInt32LE(10)
 check(buf.readUInt32LE(14)===40&&buf.readUInt16LE(26)===1&&buf.readUInt16LE(28)===24&&buf.readUInt32LE(30)===0&&
  width>0&&width<=32768&&height>=2&&height<=1024&&start>=54,'Unsupported fairy sheet')
 const stride=(width*3+3)&~3
 check(start+stride*height<=buf.length,'Truncated fairy sheet')
 const at=(x,y)=>start+(height-1-y)*stride+x*3
 const frames=[]
 let left=0
 for(let x=0;x<width;x++)if(buf.readUIntLE(at(x,0),3)){
  frames.push({x:left,width:x-left+1})
  left=x+1
 }
 check(frames.length>0&&frames.every(f=>f.width===height-1),'Expected square portrait frames')
 return {buf,width,height,stride,start,at,frames,size:height-1}
}
function extract(src,index){
 const frame=src.frames[index]
 check(frame,'Missing portrait '+index)
 const size=src.size,img=new PNG({width:size,height:size})
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const p=src.at(frame.x+x,y+1),q=(y*size+x)*4
  img.data[q]=src.buf[p+2];img.data[q+1]=src.buf[p+1];img.data[q+2]=src.buf[p];img.data[q+3]=255
 }
 return PNG.sync.write(img)
}
const maxBytes=80*1024*1024
// Area averaging for shrinking, bilinear sampling for enlargement.
function samples(length,target){
 const scale=length/target
 return Array.from({length:target},(_,i)=>{
  if(scale<=1){
   const pos=Math.max(0,Math.min(length-1,(i+0.5)*scale-0.5))
   const a=Math.floor(pos),fraction=pos-a
   return fraction?[[a,1-fraction],[a+1,fraction]]:[[a,1]]
  }
  const start=i*scale,end=Math.min(length,(i+1)*scale),weights=[]
  for(let j=Math.floor(start);j<end;j++)
   weights.push([j,(Math.min(end,j+1)-Math.max(start,j))/scale])
  return weights
 })
}
function fit(data,size,id){
 check(Buffer.isBuffer(data)&&data.length>=33&&data.length<=maxBytes&&data.toString('ascii',12,16)==='IHDR','Expected PNG for slot '+id)
 const w=data.readUInt32BE(16),h=data.readUInt32BE(20)
 check(w&&h&&w*h<=16777216&&Math.max(w,h)<=65536,'Invalid PNG dimensions for slot '+id)
 const img=PNG.sync.read(data)
 if(w===size&&h===size)return img
 const scale=size/Math.max(w,h)
 const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale))
 const left=Math.floor((size-width)/2),top=Math.floor((size-height)/2)
 const xs=samples(w,width),ys=samples(h,height),out=Buffer.alloc(size*size*4)
 // Composite onto the native black background before filtering transparent edges.
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  let r=0,g=0,b=0
  for(const [iy,wy] of ys[y])for(const [ix,wx] of xs[x]){
   const p=(iy*w+ix)*4,weight=wy*wx*img.data[p+3]/255
   r+=img.data[p]*weight;g+=img.data[p+1]*weight;b+=img.data[p+2]*weight
  }
  const q=((y+top)*size+x+left)*4
  out[q]=Math.round(r);out[q+1]=Math.round(g);out[q+2]=Math.round(b);out[q+3]=255
 }
 return {data:out}
}
function build(base,icons){
 const src=decode(base),size=src.size
 let count=src.frames.length
 for(const [id] of icons){
  check(Number.isInteger(id)&&id>=0&&(id+1)*size<=32768,'Invalid portrait slot '+id)
  count=Math.max(count,id+1)
 }
 const width=Math.max(src.width,count*size),stride=(width*3+3)&~3
 const buf=width===src.width?Buffer.from(base):Buffer.alloc(src.start+stride*src.height)
 if(width!==src.width){
  base.copy(buf,0,0,src.start)
  buf.writeUInt32LE(buf.length,2);buf.writeInt32LE(width,18);buf.writeUInt32LE(stride*src.height,34)
  for(let i=0;i<src.height;i++)base.copy(buf,src.start+i*stride,src.start+i*src.stride,src.start+i*src.stride+src.width*3)
 }
 const at=(x,y)=>src.start+(src.height-1-y)*stride+x*3
 for(let id=src.frames.length;id<count;id++){
  for(let y=0;y<src.height;y++)buf.fill(0,at(id*size,y),at((id+1)*size,y))
  buf.writeUIntLE(0xffffff,at((id+1)*size-1,0),3)
 }
 for(const [id,data] of icons){
  const img=fit(data,size,id)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const p=at(id*size+x,y+1),q=(y*size+x)*4
   for(let c=0;c<3;c++)buf[p+c]=Math.round(img.data[q+2-c]*img.data[q+3]/255)
  }
 }
 check(decode(buf).frames.length===count,'Portrait marker mismatch')
 return buf
}
function readIcon(root,file){
 check(typeof file==='string'&&/^icons\/[a-zA-Z0-9_-]+\.png$/i.test(file),'Invalid icon path')
 const dir=fs.realpathSync(root),p=fs.realpathSync(path.join(dir,file))
 check(path.dirname(p)===path.join(dir,'icons')&&fs.statSync(p).size<=maxBytes,'Invalid icon source')
 return fs.readFileSync(p)
}
function compose(base,rows,sources,ordered=false){
 const ids=new Map(),icons=new Map(),report=[]
 for(const [uid,row] of Object.entries(rows)){
  const id=row.cardId>>>16
  check((row.cardId>>>8&255)===2&&!ids.has(id),'Invalid or duplicate fairy number '+id)
  ids.set(id,uid)
 }
 for(const {mod,dir} of sources){
  const seen=new Set()
  for(const entry of mod.icons||[]){
   const {db,uid,file}=entry
   check(db===1&&Object.hasOwn(rows,uid)&&!seen.has(uid),'Unknown or duplicate fairy '+uid)
   seen.add(uid)
   const id=rows[uid].cardId>>>16
   check(ordered||!icons.has(id),'Portrait conflict '+uid)
   icons.set(id,readIcon(dir,file))
   report.push({uid,id,source:mod.modId,file})
  }
 }
 return {bmp:build(base,icons),report}
}
module.exports={decode,extract,build,compose,sheet}
