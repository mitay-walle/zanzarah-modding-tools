const fs=require('node:fs'),path=require('node:path')
const {spawn}=require('node:child_process')
const {createHash}=require('node:crypto')
const native=require('./native.js')(require('./commands.json'),require('./language.js'))
const {fields,names,event,unpack,encode}=require('./campaign.cjs')
// Campaign writes are available only in the local development tree.
const owner=fs.existsSync(path.join(__dirname,'profiler.mjs'))?'../../..':'../..'
const home=path.resolve(__dirname,owner)
const adapter=path.join(home,'GlobalMod/table_source.py')
const hasCampaign=fs.existsSync(adapter)&&fs.existsSync(path.join(home,'ModdingTools/IDE/campaign.cjs'))&&
  fs.existsSync(path.join(home,'GlobalMod/Campaign/Database/NPCs.json'))
const ids=[1,2,3,4,5,6]
function project(root,request){
  return new Promise((resolve,reject)=>{
    const proc=spawn('python',[adapter],{windowsHide:true,env:{...process.env,ZAN_GAME:root,PYTHONIOENCODING:'utf-8'}})
    let out='',err=''
    proc.stdout.setEncoding('utf8').on('data',s=>out+=s)
    proc.stderr.setEncoding('utf8').on('data',s=>err+=s)
    proc.on('error',reject)
    proc.stdin.on('error',reject)
    proc.once('close',code=>{
      if(code)return reject(Error(err.trim().slice(-1100)||'Campaign compiler failed'))
      try{resolve(JSON.parse(out))}catch(e){reject(e)}
    })
    proc.stdin.end(JSON.stringify(request))
  })
}
function codec(lang){
  const decoder=new TextDecoder(lang==='ru'?'windows-1251':'windows-1252')
  const map=new Map(Array.from({length:256},(_,i)=>[decoder.decode(Uint8Array.of(i)),i]))
  return {decode:b=>decoder.decode(b),encode:s=>Buffer.from([...s].map(c=>{
    if(!map.has(c)||c==='\0'||c==='\uFFFD')throw Error('Unsupported character U+'+c.codePointAt(0).toString(16).toUpperCase()+' for '+decoder.encoding)
    return map.get(c)
  }).concat(0))}
}
function snapshot(bytes,lang,source){
  const tables={},code=codec(lang)
  for(const db of ids){
    const data=bytes[db], values=unpack(db,data)
    const rows=native.rows(data).map(({uid,cells})=>{
      const row=values[uid],types={}
      for(const [j,{type,offset,size}] of cells.entries()){
        const key=fields[db][j]
        if(type===0&&!event(db,j)){
          if(source&&key==='text'){
            row.English=source.english[db+'-'+uid]
            row.Russian=source.russian[db+'-'+uid]
            types.English=types.Russian='text'
            continue
          }
          row[key]=code.decode(data.subarray(offset,offset+size-1))
        }
        types[key]=event(db,j)?'script':({0:'text',1:'int',3:'ref',4:'byte'})[type]
      }
      delete row.layout
      return {uid,types,row}
    })
    tables[db]={name:names[db],rows}
  }
  const hash=createHash('sha256')
  for(const id of ids)hash.update(bytes[id])
  return {tables,revision:source?.revision||hash.digest('hex'),hasCampaign}
}
function verify(change,row){
  let {value,key}=change
  if(!row||!Object.hasOwn(row.types,key))throw Error('Unknown field '+key)
  switch(row.types[key]){
    case 'ref':
      if(!/^[A-F0-9]{8}$/.test(value.uid)||value.metadata!==row.row[key].metadata)throw Error('Invalid reference')
      break
    case 'script':
      if(!Array.isArray(value)||!value.every(v=>typeof v==='string'))throw Error('Invalid script')
      break
    case 'byte':case 'int':
      if(!Number.isInteger(value)||value< -2147483648||value>2147483647||
         (row.types[key]==='byte'&&(value<0||value>255)))throw Error('Invalid '+key+' for '+row.uid)
      break
    case 'text':
      if(typeof value!=='string'||value.includes('\0'))throw Error('Invalid string')
  }
}
// Append validated rows before resolving field edits and event subscriptions.
// Clone only from the original base. The template supplies types and defaults.
function addRecords(bytes,records,lang){
 const code=codec(lang),files={}
 const textIds=new Set(native.rows(bytes[2]).map(r=>r.uid))
 for(const r of records)if(r.db===2)textIds.add(r.uid)
 for(const db of ids){
  const extra=records.filter(r=>r.db===db)
  if(!extra.length)continue
  const base=bytes[db],rows=native.rows(base),templates=new Map(rows.map(r=>[r.uid,r]))
  const columns=fields[db].map((_,j)=>new Set(rows.map(r=>r.cells[j]?.col)))
  if(db===3)columns[13].add(8) // Global Mod spell 54BFACB2
  const count=Buffer.alloc(4)
  count.writeUInt32LE(rows.length+extra.length)
  const chunks=[count,base.subarray(4)]
  let size=base.length
  for(const record of extra){
   const {uid,template,values,columns:overrides={}}=record
   const ref=templates.get(template)
   if(typeof template!=='string'||!ref||templates.has(uid)||!values||typeof values!=='object'||Array.isArray(values)
     ||!overrides||typeof overrides!=='object'||Array.isArray(overrides)
     ||Object.keys(record).some(k=>!['db','uid','template','values','columns'].includes(k)))
    throw Error('Invalid template or existing record '+db+'-'+uid)
   const types={}
   ref.cells.forEach(({type},j)=>{types[fields[db][j]]=event(db,j)?'script':({0:'text',1:'int',3:'ref',4:'byte'})[type]})
   for(const key of [...Object.keys(values),...Object.keys(overrides)])
    if(!Object.hasOwn(types,key))throw Error('Unknown field '+key)
   const header=Buffer.alloc(8)
   header.writeUInt32LE(parseInt(uid,16))
   header.writeUInt32LE(ref.cells.length,4)
   chunks.push(header)
   size+=8
   ref.cells.forEach(({type,col,offset,size:length},j)=>{
    const key=fields[db][j]
    if(Object.hasOwn(overrides,key)){
     col=overrides[key]
     if(!columns[j].has(col))throw Error('Invalid column '+key)
    }
    let data=base.subarray(offset,offset+length)
    if(Object.hasOwn(values,key)){
     const value=values[key]
     if(type===3){
      if(!value||typeof value.uid!=='string'||!textIds.has(value.uid))throw Error('Missing text reference '+uid+' '+key)
     }else verify({key,value},{uid,types})
     try{data=type===0&&!event(db,j)?code.encode(value):encode(db,j,type,value)}
     catch(e){throw Error(db+'-'+uid+'-'+key+' '+e.message)}
    }
    size+=12+data.length
    if(size>33554432)throw Error('Table too large '+db)
    const cell=Buffer.alloc(12)
    cell.writeUInt32LE(type)
    cell.writeUInt32LE(col,4)
    cell.writeUInt32LE(data.length,8)
    chunks.push(cell,data)
   })
  }
  bytes[db]=Buffer.concat(chunks)
  native.rows(bytes[db])
  files[native.filename(db)]=bytes[db]
 }
 return files
}
function patch(bytes,changes,lang){
  const files={},code=codec(lang)
  for(const db of ids){
    const edits=changes.filter(c=>c.db===db)
    if(!edits.length)continue
    const base=bytes[db],rows=new Map(native.rows(base).map(r=>[r.uid,r]))
    const replacements=edits.map(({uid,key,value})=>{
      const j=fields[db].indexOf(key)
      const {offset,size,type}=rows.get(uid).cells[j]
      let b
      try{b=type===0&&!event(db,j)?code.encode(value):encode(db,j,type,value)}
      catch(e){throw Error(db+'-'+uid+'-'+key+' '+e.message)}
      return {offset,size,b}
    }).sort((a,b)=>a.offset-b.offset)
    let at=0
    const chunks=[]
    for(const {offset,size,b} of replacements){
      if(offset-4<at)throw Error('Duplicate change')
      const length=Buffer.alloc(4)
      length.writeUInt32LE(b.length)
      chunks.push(base.subarray(at,offset-4),length,b)
      at=offset+size
    }
    const result=Buffer.concat([...chunks,base.subarray(at)])
    native.rows(result)
    files[native.filename(db)]=result.toString('base64')
  }
  return files
}
// Vortex replaces a whole table. Only mark cells that differ from its
// pre-deployment copy. Optional provenance must never block opening a table.
function markOverrides(root,bytes,tables){
  let deployed
  try{
    const manifest=JSON.parse(fs.readFileSync(path.join(root,'vortex.deployment.root.json'),'utf8'))
    deployed=new Map(manifest.files.map(f=>[f.relPath.replaceAll('\\','/').toLowerCase(),f.source]))
  }catch{return}
  for(const db of ids){
    const file=native.filename(db),source=deployed.get(file.toLowerCase())
    if(!source)continue
    try{
      const backup=fs.readFileSync(path.join(root,file+'.vortex_backup'))
      if(backup.equals(bytes[db]))continue
      const original=new Map(native.rows(backup).map(r=>[r.uid,r.cells]))
      const table=tables[db]
      table.mod=source
      for(const [i,{uid,cells}] of native.rows(bytes[db]).entries()){
        const before=original.get(uid)
        const keys=[]
        for(const [j,c] of cells.entries()){
          const prev=before?.[j]
          if(!prev||prev.type!==c.type||!bytes[db].subarray(c.offset,c.offset+c.size)
            .equals(backup.subarray(prev.offset,prev.offset+prev.size)))keys.push(fields[db][j])
        }
        if(keys.length)table.rows[i].modKeys=keys
      }
    }catch{continue}
  }
}
let saving=false
async function handle(root,request){
  const {op,mode,lang,changes,revision}=request
  const campaign=mode==='campaign'
  if(campaign&&!hasCampaign)throw Error('Campaign project unavailable')
  if(!['en','ru'].includes(lang))throw Error('Invalid encoding')
  if(op==='build'&&campaign)return project(root,{op,lang,revision})
  const src=campaign?await project(root,{op:'open'}):null
  const bytes=Object.fromEntries(ids.map(i=>[i,src?Buffer.from(src.tables[i],'base64'):fs.readFileSync(path.join(root,native.filename(i)))]))
  const state=snapshot(bytes,lang,src)
  if(op==='open'){
    if(!campaign)markOverrides(root,bytes,state.tables)
    return state
  }
  if(revision!==state.revision)throw Error('Source changed on disk. Reload before editing.')
  if(op!=='save'||!Array.isArray(changes)||!changes.length)throw Error('Invalid changes')
  for(const c of changes){
    if(!ids.includes(c.db))throw Error('Unknown table')
    verify(c,state.tables[c.db].rows.find(r=>r.uid===c.uid))
  }
  if(!campaign)return {files:patch(bytes,changes,lang)}
  if(saving)throw Error('A campaign save is already running.')
  saving=true
  try{return await project(root,{op,changes,revision})}finally{saving=false}
}
module.exports={handle,snapshot,verify,addRecords,patch,hasCampaign}
