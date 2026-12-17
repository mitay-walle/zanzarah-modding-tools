'use strict'
const fs=require('node:fs'),path=require('node:path')
const {isDeepStrictEqual:same}=require('node:util')
const {snapshot,verify,addRecords,patch}=require('./tables.cjs')
const {fields}=require('./campaign.cjs')
const native=require('./native.js')(require('./commands.json'),require('./language.js'))
const version=/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/
const idPattern=/^[a-z0-9][a-z0-9.-]{0,63}$/
function check(ok,msg){if(!ok)throw Error(msg)}
function supports(actual,min){
 if(!actual||!version.test(min))return false
 const a=actual.split('.'),b=min.split('.')
 for(let i=0;i<3;i++)if(a[i]!==b[i])return +a[i]>+b[i]
 return true
}
function inputs(entries,ordered){
 check(Array.isArray(entries)&&entries.length&&entries.length<=128,'Select 1–128 source files')
 const ids=new Map()
 const mods=entries.map(({name,mod})=>{
  const id=mod.modId??name.toLowerCase().replace(/\.(zan|events|mod)\.json$|\.json$/,'')
  check(typeof id==='string'&&idPattern.test(id)&&mod.version===1,'Invalid v1 mod '+id)
  check(!ids.has(id),'Duplicate mod '+id)
  const release=mod.release??'1.0.0'
  check(typeof release==='string'&&version.test(release),'Invalid release '+id)
  ids.set(id,release)
  for(const key of Object.keys(mod))check(['version','modId','release','requires','handlers','database','scripts','assets','scenes','state'].includes(key),id+' unknown field '+key)
  check(['scripts','handlers','assets','scenes','state'].some(k=>mod[k]?.length)||mod.database?.changes?.length||mod.database?.add?.length||mod.database?.sequence?.length,'Empty mod '+id)
  for(const k of ['scripts','handlers','assets','scenes','state'])if(k in mod)check(Array.isArray(mod[k]),id+' invalid '+k)
  if(mod.database){
   const {add=[],changes=[]}=mod.database
   check(Array.isArray(add)&&Array.isArray(changes)&&(add.length+changes.length>0||mod.database.sequence?.length)&&add.length<=4096,id+' invalid database')
   const seen=new Set()
   for(const {db,uid} of add){
    check(Number.isInteger(db)&&db>=1&&db<=6&&typeof uid==='string'&&/^[A-F0-9]{8}$/.test(uid)&&!seen.has(db+'-'+uid),id+' invalid or duplicate record '+uid)
    seen.add(db+'-'+uid)
   }
   return {...mod,modId:id,database:{...mod.database,add,changes}}
  }
  return {...mod,modId:id}
 })
 if(!ordered)mods.sort((a,b)=>a.modId<b.modId?-1:1)
 for(const {modId,requires={}} of mods){
  check(requires&&typeof requires==='object'&&!Array.isArray(requires),'Invalid requirements '+modId)
  for(const [id,min] of Object.entries(requires))
   check(id!==modId&&typeof min==='string'&&supports(ids.get(id),min),modId+' needs '+id+' >= '+min+' (selected '+(ids.get(id)||'none')+')')
 }
 return mods
}
// Walk backwards so later Vortex mods own exclusive slots. Subscribers stack.
function resolveOrder(mods,report){
 const owners=new Map()
 const slots={ItemUsed:'4-use',NpcInteraction:'5-trigger',NpcModelReady:'5-init',NpcDefeated:'5-defeated'}
 for(let order=mods.length-1;order>=0;order--){
  const m=mods[order],seen=new Set()
  const keep=(key,shared=false)=>{
   check(!seen.has(key),m.modId+' duplicate '+key)
   seen.add(key)
   const prior=owners.get(key)
   if(!prior)owners.set(key,{id:m.modId,shared})
   else if(!shared||!prior.shared){
    report.push(key+' · '+m.modId+' → '+prior.id)
    return false
   }
   return true
  }
  if(m.database){
   const changes=m.database.changes.filter(c=>keep([c.db,c.key,c.uid].join('-')))
   m.database={...m.database,changes}
  }
  if(m.scripts)m.scripts=m.scripts.filter(s=>{
   const [db,uid,j]=s.id.split('-')
   check((db==='4'||db==='5')&&fields[db][j],m.modId+' invalid script')
   return keep([db,fields[db][j],uid].join('-'))
  })
  if(m.handlers)m.handlers=m.handlers.filter(h=>{
   check(Object.hasOwn(slots,h.event),m.modId+' invalid event')
   if(h.quest?.defeat){
    const target=h.quest.defeat.uid
    const keys=['5-quest-'+h.uid,'5-quest-'+target,'5-trigger-'+h.uid,'5-defeated-'+target]
    const collision=keys.find(k=>owners.has(k)&&!owners.get(k).shared)
    if(collision){
     check(owners.get(collision).id!==m.modId,'Duplicate quest owner '+collision)
     report.push(collision+' '+m.modId+' -> '+owners.get(collision).id)
     return false
    }
    keep('5-quest-'+target)
    keep('5-defeated-'+target,true)
   }
   if(!keep(slots[h.event]+'-'+h.uid,h.event!=='NpcModelReady'))return false
   return h.quest===undefined||keep('5-quest-'+h.uid)
  }).map(h=>({...h,order}))
 }
}
// Campaign order is guarded by the original table digest. Discarding a row
// requires an explicit UID. Other mods' new records retain their relative order.
function sequence(bytes,mods,readBase,report){
 const plans=new Map()
 for(const m of mods){
  const layouts=m.database?.sequence??[]
  check(Array.isArray(layouts),'Invalid table sequence')
  for(const plan of layouts){
   const {db}=plan
   check(Number.isInteger(db)&&db>=1&&db<=6,'Invalid sequence table')
   const prior=plans.get(db)
   check(!prior||(readBase&&prior.id!==m.modId),'Table sequence conflict '+db)
   if(prior)report.push('sequence '+db+' '+prior.id+' -> '+m.modId)
   plans.set(db,{...plan,id:m.modId})
  }
 }
 function reorder(db,order){
  const data=bytes[db],parts=new Map()
  for(const {uid,cells} of native.rows(data)){
   const last=cells.at(-1)
   parts.set(uid,data.subarray(cells[0].offset-20,last.offset+last.size))
  }
  const header=Buffer.alloc(4)
  header.writeUInt32LE(order.length)
  bytes[db]=Buffer.concat([header,...order.map(uid=>parts.get(uid))])
 }
 for(const [db,{sha256,remove=[],order}] of plans){
  check(require('node:crypto').createHash('sha256').update(bytes[db]).digest('hex')===sha256,'Sequence base changed '+db)
  const ids=native.rows(bytes[db]).map(r=>r.uid),drop=new Set(remove)
  check(Array.isArray(remove)&&drop.size===remove.length&&remove.every(k=>ids.includes(k)),'Invalid removal '+db)
  check(Array.isArray(order)&&order.length&&new Set(order).size===order.length,'Invalid sequence '+db)
  reorder(db,ids.filter(k=>!drop.has(k)))
 }
 return files=>{
  for(const [db,{order}] of plans){
   const remaining=new Set(native.rows(bytes[db]).map(r=>r.uid))
   for(const k of order)check(remaining.delete(k),'Missing ordered record '+k)
   reorder(db,[...order,...remaining])
   files[native.filename(db)]=bytes[db]
  }
 }
}
function merge(root,entries,readBase){
 const mods=inputs(entries,!!readBase),report=[],files={},claims=new Map(),events=[],scripts=[],changes=[]
 const requestedMirror=mods.some(m=>m.handlers?.some(h=>h.quest?.defeat))
 if(readBase)resolveOrder(mods,report)
 const bytes=Object.fromEntries([1,2,3,4,5,6].map(i=>[i,readBase?readBase(native.filename(i)):fs.readFileSync(path.join(root,native.filename(i)))]))
 const langs=new Set(mods.map(m=>m.database?.lang).filter(Boolean))
 check(langs.size<=1,'Conflicting database encodings')
 const lang=[...langs][0]||'en'
 check(['en','ru'].includes(lang),'Expected en or ru database encoding')
 const rules=require('./rules.cjs').stateFile(mods)
 if(rules||requestedMirror)files['Configs/ZanState.rules']=rules||Buffer.from('ZANRULES1\n')
 const records=new Map()
 for(const m of mods)for(const r of m.database?.add||[]){
  const key=r.db+'-'+r.uid,prior=records.get(key)
  check(!prior||readBase,'Record conflict '+key+' '+prior?.id+' / '+m.modId)
  report.push(key+' record '+(prior?prior.id+' -> ':'')+m.modId)
  records.set(key,{id:m.modId,row:r})
 }
 const revision=records.size||mods.some(m=>m.database?.sequence?.length)?snapshot(bytes,lang).revision:undefined
 const finishSequence=sequence(bytes,mods,readBase,report)
 Object.assign(files,addRecords(bytes,Array.from(records.values(),x=>x.row),lang))
 finishSequence(files)
 const emptyItems=new Set()
 for(const m of mods)for(const h of m.handlers||[]){
  if(h.event==='ItemUsed'&&records.has('4-'+h.uid))emptyItems.add(h.uid)
 }
 const state=snapshot(bytes,lang),catalog=native.catalog(bytes,emptyItems)
 catalog.items=new Set(state.tables[4].rows.map(r=>r.row.cardId>>>16))
 const rows=Object.fromEntries(Object.entries(state.tables).map(([id,t])=>[id,new Map(t.rows.map(r=>[r.uid,r]))]))
 function claim(key,owner,value,shared=true){
  const prior=claims.get(key)
  if(prior){
   check(shared&&prior.shared&&same(value,prior.value),key+' conflict: '+prior.owner+' '+JSON.stringify(prior.value).slice(0,120)+' / '+owner+' '+JSON.stringify(value).slice(0,120))
   if(!value?.event)report.push(owner+' · '+key+' = '+prior.owner)
   return false
  }
  claims.set(key,{owner,value,shared})
  return true
 }
 for(const mod of mods){
  const {modId:id,database:d}=mod
  if(d){
   check(d.lang===lang,id+' invalid database')
   for(const c of d.changes){
    const {db,uid,key,value}=c,slot=db+'-'+uid+'-'+key,row=rows[db]?.get(uid)
    check(Number.isInteger(db)&&typeof key==='string'&&row&&Object.hasOwn(row.types,key),id+' unknown field '+slot)
    const base=row.row[key]
    check(Object.hasOwn(c,'expected')?same(c.expected,base):d.revision===(revision??state.revision)&&!records.has(db+'-'+uid),id+' base changed or missing expected value at '+slot)
    verify(c,row)
    if(same(value,base))continue
    if(row.types[key]==='ref')check(typeof value.uid==='string'&&rows[2].has(value.uid),id+' invalid reference '+slot)
    if(claim(slot,id,value)){
     changes.push(c)
     report.push(id+' · '+slot+' '+JSON.stringify(base).slice(0,100)+' → '+JSON.stringify(value).slice(0,100))
    }
   }
  }
  for(const s of mod.scripts||[]){
   const original=catalog.scripts.find(x=>x.id===s.id)
   check(original&&original.source.replaceAll('\r','')===s.expected&&typeof s.source==='string',id+' check script base '+s.id)
   const slot=s.id.split('-'),key=slot[0]+'-'+slot[1]+'-'+fields[slot[0]][slot[2]]
   if(claim(key,id,s.source)){scripts.push(s);report.push(id+' · '+key+' script')}
  }
  if(mod.handlers?.length){
   events.push({version:1,modId:id,handlers:mod.handlers})
   for(const h of mod.handlers){
    const [db,key]=({ItemUsed:[4,'use'],NpcInteraction:[5,'trigger'],NpcModelReady:[5,'init'],NpcDefeated:[5,'defeated']})[h.event]||[]
    const slot=db+'-'+h.uid+'-'+key
    claim(slot,id,{event:h.event})
    report.push(id+' · '+slot+' '+h.event+' '+(h.commands||[]).join(', '))
   }
  }
 }
 for(const m of events)for(const h of m.handlers)if(h.quest){
  if(h.quest.defeat){
   const target=h.quest.defeat.uid
   claim('5-'+target+'-defeated',m.modId,{event:'NpcDefeated'})
   check(!changes.some(c=>c.db===5&&[target,h.uid].includes(c.uid)&&['trigger','init','update','defeated','victorious'].includes(c.key))
    &&!scripts.some(s=>s.id.startsWith('5-'+target+'-')),'Quest state conflict '+target)
  }
  const prefix='5-'+h.uid+'-'
  check(!changes.some(c=>c.db===5&&c.uid===h.uid&&['init','update','defeated','victorious'].includes(c.key)&&c.value.some(x=>/^(ifNpcModifierHasValue|setNpcModifier|raw )/.test(x)))
   &&!scripts.some(s=>s.id.startsWith(prefix)), 'Quest state conflict '+h.uid)
 }
 if(events.some(m=>m.handlers.some(h=>h.transformations!==undefined))){
  const finalIds=new Map(state.tables[1].rows.map(r=>[r.uid,r.row.cardId]))
  for(const c of changes)if(c.db===1&&c.key==='cardId')finalIds.set(c.uid,c.value)
  catalog.fairies=new Set(Array.from(finalIds.values(),id=>id>>>16))
 }
 const composed=events.length?require('./events.cjs').compose(catalog,events).scripts:[]
 scripts.push(...composed)
 if(scripts.length){
  Object.assign(files,native.compile(bytes,{version:1,scripts},emptyItems))
  for(const id of [4,5]){
   const name=native.filename(id)
   if(files[name])files[name]=bytes[id]=Buffer.from(files[name])
  }
  const result=new Map(native.catalog(bytes).scripts.map(s=>[s.id,s.source.replaceAll('\r','')]))
  for(const {id,expected,offset} of composed){
   const text=result.get(id)
   check(text&&text.length>expected.length&&text.startsWith(expected.slice(0,offset))&&text.endsWith('\n'+expected.slice(offset)),'Cannot preserve original '+id)
  }
 }
 for(const [name,data] of Object.entries(patch(bytes,changes,lang)))files[name]=Buffer.from(data,'base64')
 for(const db of [1,3,4]){
  if(!records.size||!files[native.filename(db)])continue
  const cards=new Map()
  for(const [uid,row] of Object.entries(require('./campaign.cjs').unpack(db,files[native.filename(db)]))){
   const other=cards.get(row.cardId)
   check(!other,'Duplicate card ID '+row.cardId+' in table '+db+' '+other+' / '+uid)
   cards.set(row.cardId,uid)
  }
 }
 require('./scenes.cjs').combineScenes(root,mods,files,report,readBase)
 require('./rules.cjs').checkPlacements(mods,rel=>files[rel]||(readBase?readBase(rel):fs.readFileSync(path.join(root,rel))))
 require('./asset-merge.cjs').combine(root,mods,files,report,readBase)
 check(Object.keys(files).length,'No changes')
 return {report,files}
}
async function archive(files){
 const JSZip=fs.existsSync(path.join(__dirname,'jszip.min.js'))?require('./jszip.min.js'):require('jszip/dist/jszip.min.js')
 const zip=new JSZip()
 for(const name of Object.keys(files).sort())zip.file(name,files[name],{date:new Date('2000-01-01T00:00:00Z'),createFolders:false})
 return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
}
module.exports={merge,archive}
if(require.main===module)(async()=>{
 const [output,...paths]=process.argv.slice(2)
 const root=process.env.ZAN_GAME||require('./db.cjs').root
 if(output==='--asset')return require('./asset-merge.cjs').generate(root,...paths)
 check(output==='--check'||output?.toLowerCase().endsWith('.zip'),'Expected --check or a new ZIP path')
 const {report,files}=merge(root,paths.map(p=>({name:path.basename(p),mod:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(p)))})))
 console.log(report.join('\n'),Object.keys(files))
 if(output!=='--check'){
  const data=await archive(files)
  const tmp=fs.mkdtempSync(path.join(path.dirname(output),'.zan-'))
  const file=path.join(tmp,'output.zip')
  try{
   fs.writeFileSync(file,data,{flag:'wx'})
   fs.linkSync(file,output) // publish only complete bytes, never replace an existing ZIP
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
 }
})().catch(e=>{console.error(e.message);process.exitCode=1})
