// Pure FBS reader and patcher used by Studio, CLI and MCP. No filesystem access.
function nativeScripts(commands,language){
 const filename=id=>'Data/_fb0x0'+id+'.fbs'
 const text=new TextDecoder('windows-1251')
 const encoder=new TextEncoder()
 function rows(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  let p=0
  function word(){const n=view.getUint32(p,true);p+=4;return n}
  const out=[],seen=new Set()
  for(let n=word();n>0;n--){
   const uid=word().toString(16).padStart(8,'0').toUpperCase()
   if(seen.has(uid))throw Error('Duplicate UID '+uid)
   seen.add(uid)
   const cells=[]
   for(let count=word();count>0;count--){
    const type=word(),col=word(),size=word(),offset=p
    p+=size
    if(p>bytes.length)throw Error('Truncated field '+uid)
    const value=type===0?text.decode(bytes.subarray(offset,p)).replace(/\0$/,''):''
    cells.push({type,col,offset,size,text:value})
   }
   out.push({uid,cells})
  }
  if(p!==bytes.length)throw Error('Unsupported FBS layout')
  return out
 }
 function catalog(tables,emptyItems){
  const scripts=[],dialog={},api=Object.entries(commands).map(([op,name])=>({op,name,forms:[],examples:[]}))
  for(const {uid,cells} of rows(tables[6]))dialog[uid]=cells[0].text
  for(const db of [5,4])for(const {uid,cells} of rows(tables[db])){
   for(const i of db===5?[1,2,3,4,5]:[4]){
    const cell=cells[i]
    // A newly created item can get its first use script from ItemUsed.
    if(!cell?.text.trim()&&!(db===4&&cell?.text===''&&cell.size===1&&emptyItems?.has(uid)))continue
    if(cell.type!==0 || !(db===5?cell.col===23+i:[19,32].includes(cell.col)) ||
       tables[db][cell.offset+cell.size-1]!==0 || /[^\x01-\x7f]/.test(cell.text))throw Error('Unsupported script field '+uid)
    const type=db===4?'Item':['','Trigger','Init','Update','Defeated','Victorious'][i]
    scripts.push({id:db+'-'+uid+'-'+i,db,uid,type,name:db===5?(cells[6]?.text||uid):'Item '+uid,source:cell.text,offset:cell.offset,size:cell.size})
    for(const raw of cell.text.split(/\r?\n/)){
     const line=raw.trim(),entry=api.find(c=>c.op===line[0])
     if(!entry)continue
     const count=(line.slice(1).match(/\.(?:"(?:\\.|[^"])*"|[^.]+)/g)||[]).length
     if(!entry.forms.includes(count))entry.forms.push(count)
     if(entry.examples.length<3&&!entry.examples.includes(line))entry.examples.push(line)
    }
   }
  }
  return {scripts,dialog,api}
 }
 function compile(tables,project,emptyItems){
  if(project?.version!==1||!Array.isArray(project.scripts)||!project.scripts.length)throw Error('Expected a version 1 script mod')
  const {scripts,dialog,api}=catalog(tables,emptyItems),lang=language(api,dialog)
  const patches=new Map(),seen=new Set()
  for(const {id,source,expected} of project.scripts){
   const entry=scripts.find(s=>s.id===id)
   if(!entry||seen.has(id))throw Error('Missing or duplicate script '+id)
   seen.add(id)
   if(typeof source!=='string'||source.length>250000)throw Error('Invalid source for '+id)
   const result=lang.analyze(source)
   const baseline=new Set(lang.analyze(entry.source).errors.map(e=>e.message))
   const problem=result.errors.find(e=>e.severity==='error'||!baseline.has(e.message))
   if(problem)throw Error(id+' line '+problem.line+': '+problem.message)
   if(!result.compiled.trim()||/[^\x20-\x7e\n]/.test(result.compiled))throw Error('Empty or non-ASCII instructions for '+id)
   const original=entry.source.replaceAll('\r','')
   if(expected!==undefined&&original!==expected&&original!==result.compiled)throw Error('Base script changed: '+id)
   if(original===result.compiled)continue
   const lines=new Set(original.split('\n'))
   for(const line of result.compiled.trimEnd().split('\n')){
    if(lines.has(line))continue
    const {entry:command,args}=lang.parse(line)
    if(!command?.forms.length)throw Error('No observed signature for '+line)
    if(!scripts.some(s=>s.type===entry.type&&s.source.split('\n').some(l=>l[0]===command.op&&lang.parse(l).args?.length===args.length)))throw Error('Wrong command context: '+line)
    if(command.op===';'&&!args.every(x=>/^-?\d+$/.test(x)&&Number(x)>=-2147483648&&Number(x)<=2147483647))throw Error('Expected two integers for modifyWizform')
   }
   const data=encoder.encode(result.compiled.replaceAll('\n',entry.source.includes('\r\n')?'\r\n':'\n')+'\0')
   const group=patches.get(entry.db)??[]
   group.push({...entry,data})
   patches.set(entry.db,group)
  }
  const output={}
  for(const [db,changes] of patches){
   const base=tables[db]
   const dest=new Uint8Array(changes.reduce((n,c)=>n+c.data.length-c.size,base.length))
   const view=new DataView(dest.buffer)
   let from=0,to=0
   for(const c of changes.sort((a,b)=>a.offset-b.offset)){
    dest.set(base.subarray(from,c.offset),to)
    to+=c.offset-from
    view.setUint32(to-4,c.data.length,true)
    dest.set(c.data,to)
    to+=c.data.length
    from=c.offset+c.size
   }
   dest.set(base.subarray(from),to)
   rows(dest)
   output[filename(db)]=dest
  }
  return output
 }
 return {rows,filename,catalog,compile}
}
if(typeof module!=='undefined')module.exports=nativeScripts
