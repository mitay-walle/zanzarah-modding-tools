'use strict'
module.exports=function(req,res,host,root,send){
 const h=req.headers
 if(req.method!=='POST'||h.host!==host||h.origin!=='http://'+host||h['sec-fetch-site']!=='same-origin'||
    h['content-type']!=='application/json'||h['x-zz-editor']!=='1'||!(Number(h['content-length'])<=16777216))return res.writeHead(403).end()
 let body=''
 req.setEncoding('utf8')
 req.on('data',s=>body+=s)
 req.on('end',async()=>{
  try{
   const request=JSON.parse(body)
   if(request.op==='savedMods')return send(res,JSON.stringify(savedMods(root)))
   if(request.op==='deployment')return send(res,JSON.stringify(deployment(root)))
   res.writeHead(400).end()
  }catch(e){send(res,JSON.stringify({error:e.code?'Check the installed game files.':e.message}))}
 })
}

function deployment(root){
 const fs=require('node:fs'),path=require('node:path')
 const game='zanzarahthehiddenportal'
 const staging=path.join(process.env.APPDATA,'Vortex-MCP',game,'mods')
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'vortex.deployment.root.json'),'utf8').replace(/^\uFEFF/,''))
 const same=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase()
 if(manifest.gameId!==game||!same(root,manifest.targetPath)||!same(staging,manifest.stagingPath))throw Error('Check Vortex staging and game folders')
 const entries=[],orders={},names=new Map()
 let total=0
 for(const file of manifest.files){
  const match=/^Data[\\/]_fb0x0([1-6])\.fbs$/i.exec(file.relPath)
  const scene=/^Resources[\\/]Worlds[\\/]([^\\/]+)\.scn$/i.exec(file.relPath)
  if((!scene&&!match)||file.source!=='__merged.root'||!file.merged?.length)continue
  const order=orders[scene?scene[1].toLowerCase():match[1]]=[]
  for(const owner of file.merged){
   if(!/^[^\\/:*?"<>|]+$/.test(owner)||/[. ]$/.test(owner))throw Error('Invalid mod folder')
   if(!names.has(owner)){
    const dir=path.join(staging,owner,'Configs','ZanMerge')
    if(!same(fs.realpathSync(dir),dir))throw Error('Unexpected source location')
    const files=fs.readdirSync(dir).filter(n=>/^[a-z0-9][a-z0-9.-]{0,63}\.json$/i.test(n))
    if(files.length!==1)throw Error('Expected one patch source · '+owner)
    const name=files[0],source=path.join(dir,name),stat=fs.lstatSync(source)
    total+=stat.size
    if(!stat.isFile()||total>16777216)throw Error('Source limit · 16 MiB')
    const mod=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(source)))
    const id=mod.modId||name.slice(0,-5)
    names.set(owner,id)
    entries.push({name,mod})
   }
   order.push(names.get(owner))
  }
 }
 return {entries,orders}
}

// Studio only reads namespace, schema and key names. Values stay in the save.
function savedMods(root){
 const fs=require('node:fs'),path=require('node:path')
 const reader=require('node:fs').existsSync(path.join(__dirname,'state-data.js'))?
  require('./state-data.js'):require('../../../vortex-extensions/games/zanzarahthehiddenportal/src/state-data.js')
 const dir=path.join(root,'Save')
 if(!fs.existsSync(dir))return []
 const read=(name,max)=>{
  const file=path.join(dir,name),stat=fs.lstatSync(file)
  if(!stat.isFile()||stat.size>max)throw Error('Invalid slot')
  return fs.readFileSync(file)
 }
 return fs.readdirSync(dir).filter(name=>/^(?:_\d{4}|ZanGlobals)\.zmod$/i.test(name)).sort().map(name=>{
  try{
   const data=read(name,1048576)
   const dat=name.startsWith('_')?read(name.slice(0,-5)+'.dat',67108864):undefined
   return {name,owners:reader.inspect(data,dat)}
  }catch{return {name,invalid:true}}
 })
}