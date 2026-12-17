'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {compileCampaign}=require('../compiler/portrait-campaign.cjs')
const {sheet,extract,decode}=require('../compiler/portraits.cjs')
const {split,encode}=require('../compiler/scenes.cjs')
const {snapshot}=require('../compiler/tables.cjs')
const project=path.resolve(__dirname,'../../ZanZarah/Global Mod Compatible'),stock=path.join(project,'inputs')
const mod=JSON.parse(fs.readFileSync(path.join(project,'global-mod-compatible.zan.json')))
const game={mod,dir:project}
const file=i=>'Data/_fb0x0'+i+'.fbs'
const read=f=>fs.readFileSync(path.join(stock,f===sheet?'base.bmp':f))
const snap=files=>snapshot(Object.fromEntries([1,2,3,4,5,6].map(i=>[i,files[file(i)]||read(file(i))])),'ru').tables
const old=snap({}),db=mod.database
const keys=['hp','text','damage','use','trigger','text']
const ref=compileCampaign(stock,[game],read)
const original=snap(ref.files)
const scene=mod.scenes.find(s=>s.edits[0].value?.position&&s.edits[0].before===null)
const scn='Resources/Worlds/'+scene.name+'.scn'
const dest=path.resolve(__dirname,'../../ZanZarah/MergeTests')
const mkdir=f=>fs.mkdirSync(f,{recursive:true})
const samples=new Map()
for(const x of ref.resources.files.values()){
 const ext=path.extname(x.name).toLowerCase()
 if(!samples.has(ext)||fs.statSync(x.file).size<fs.statSync(samples.get(ext).file).size)samples.set(ext,x)
}
assert.equal(samples.size,8)
for(const clash of [false,true]){
 const modId=clash?'probe-conflict':'probe-independent',dir=path.join(dest,modId)
 mkdir(path.join(dir,'icons'))
 const changes=keys.map((key,i)=>{
  const dbId=i+1
  const row=old[dbId].rows.find(r=>db.sequence.find(q=>q.db===dbId).order.includes(r.uid)&&
    Object.hasOwn(r.row,key)&&db.changes.some(q=>q.uid===r.uid&&q.key===key)===clash)
  const expected=row.row[key]
  const value=typeof expected==='number'?expected+7:typeof expected==='string'?'Probe': ['setCamera.1001','']
  return {db:dbId,uid:row.uid,key,expected,value}
 })
 const edit=structuredClone(scene.edits[0]);edit.value.position[0]+=10
 if(!clash){edit.value.id=98765;edit.key='98765:0'}
 const uid=mod.icons[0].uid,icon='icons/'+uid+'.png'
 // A new portrait in the independent probe uses an unclaimed fixture UID.
 const icons=[{db:1,uid,file:icon}]
 const database={lang:'ru',changes}
 if(!clash){
  const added=structuredClone(db.add.find(a=>a.db===1))
  added.uid='FEA000A0';added.values.cardId=188*65536+512
  database.add=[added];icons[0].uid=added.uid
 }
 const probe={version:1,modId,database,icons,scenes:[{name:scene.name,sha256:scene.sha256,edits:[edit]}]}
 const art=fs.readFileSync(path.join(project,mod.icons[1].file))
 fs.writeFileSync(path.join(dir,icon),art)
 fs.writeFileSync(path.join(dir,modId+'.zan.json'),JSON.stringify(probe,null,2))
 const names=[]
 for(const [ext,x] of samples){
  const name=clash?x.name:'Resources/Probe/example'+ext
  const target=path.join(dir,name);mkdir(path.dirname(target))
  const alt=Array.from(ref.resources.files.values()).find(v=>v.name!==x.name&&path.extname(v.name).toLowerCase()===ext)
  if(!fs.existsSync(target))fs.copyFileSync(alt.file,target)
  assert.ok(fs.readFileSync(alt.file).equals(fs.readFileSync(target)));names.push(name)
 }
 for(const after of [false,true]){
  const other={mod:probe,dir}
  const out=compileCampaign(stock,after?[game,other]:[other,game],read)
  const tables=snap(out.files),wins=!clash||after
  const get=(t,c)=>t[c.db].rows.find(r=>r.uid===c.uid).row[c.key]
  for(const c of changes)assert.deepEqual(get(tables,c),wins?c.value:get(original,c),c.key)
  const merged=split(out.files[scn]).rows,prior=split(ref.files[scn]).rows
  assert.ok(merged.get(edit.key).equals(wins?encode(edit.value):prior.get(edit.key)))
  if(!clash)assert.ok(merged.get(scene.edits[0].key).equals(prior.get(scene.edits[0].key)))
  const n=tables[1].rows.find(r=>r.uid===icons[0].uid).row.cardId>>>16
  const bitmap=decode(out.files[sheet])
  assert.ok(extract(bitmap,n).equals(wins?art:extract(decode(ref.files[sheet]),n)))
  assert.equal(out.resources.conflicts.length,clash?8:0)
  for(const name of names)assert.equal(out.resources.files.get(name.toLowerCase()).owner,wins?modId:mod.modId)
  const label=modId+(after?'-after':'-before')
  const conflicts=out.report.filter(r=>r.includes(modId)&&r.includes(mod.modId))
  assert.equal(conflicts.length,clash?16:0,JSON.stringify(conflicts))
  fs.writeFileSync(path.join(dest,label+'.png'),extract(bitmap,n))
  fs.writeFileSync(path.join(dest,label+'.txt'),conflicts.join('\n'))
  console.log('PASS',label,n,conflicts.length)
 }
}
