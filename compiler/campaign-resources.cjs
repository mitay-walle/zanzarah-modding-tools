'use strict'
const fs=require('node:fs'),path=require('node:path')
const {sheet}=require('./portraits.cjs')

// Whole-file resources use the same last-writer order as structured mod inputs.
function resources(entries){
 const files=new Map(),conflicts=[]
 for(const {mod,dir} of entries){
  if(!dir)continue
  const root=path.resolve(dir,'Resources')
  if(!fs.existsSync(root))continue
  if(fs.lstatSync(root).isSymbolicLink())throw Error('Linked resource root')
  const seen=new Set()
  function visit(folder){
   for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
    const file=path.join(folder,entry.name)
    if(entry.isDirectory()&&!entry.isSymbolicLink()){visit(file);continue}
    const name='Resources/'+path.relative(root,file).split(path.sep).join('/')
    const key=name.toLowerCase(),prior=files.get(key)
    if(!entry.isFile()||entry.isSymbolicLink()||!/[.](aed|bik|bmp|bsp|dds|dff|ska|wav)$/i.test(name)||key===sheet.toLowerCase()||seen.has(key))
     throw Error('Unsupported or duplicate resource '+name)
    seen.add(key)
    if(prior)conflicts.push({name,from:prior.owner,to:mod.modId})
    files.set(key,{name,file,owner:mod.modId})
   }
  }
  visit(root)
 }
 return {files,conflicts}
}
module.exports={resources}
