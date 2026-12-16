// Command names from Helco/zzio zzsc, MIT. See LICENSE-zzio.txt.
// Numeric order verified against zzio AnimationType, CardType and zzre
// NPCType, DialogScript.TalkMode/SubGameType and the opcode dispatchers.
const scriptEnums={
 animation:'Idle0 Jump Run RunForwardLeft RunForwardRight Back Dance Fall Rotate Right Left Idle1 Idle2 Talk0 Talk1 Talk2 Talk3 Walk0 Walk1 Walk2 SpecialIdle0 SpecialIdle1 SpecialIdle2 FlyForward FlyBack FlyLeft FlyRight Loadup Hit Joy ThudGround UseFairyPipe UseSeaShell Smith Astonished Surprise0 Surprise1 Stop ThudGround2 PixieFlounder JumpHigh'.split(' '),
 npcType:['Biped','Pixie','PlantBlocker','Flying','Item','Dead'],
 cardType:['Item','Spell','Fairy'],talkMode:['Exit','YesNo','Continue'],gameType:['ChestPuzzle','ElfGame'],
 objectType:['Platforms','Items'],rotationMode:['Hard','Smooth','Billboard'],
 waypointMode:['FarthestFromPlayer','LuckyNearest','Random'],metalDoor:['NonMetal','Metal'],
 special:['HasFivePixies','HasAFairy','HasAtLeastNFairies','HasFairyOfClass'],
 silent:['Spoken','Silent'],solid:['PassThrough','Solid'],actor:['Self','Player']
}
// The scene declares escape zones. Scripts and runtime rules can still affect access.
function arenaHints(rows,ru){
 const tr=(en,localized)=>ru?localized:en
 const byId=new Map(rows.map(r=>[r.id,r.exits]))
 function status(count){
  return count==null?tr('Escape unknown','Выход неизвестен'):count>0?
   tr('Escape zone (NPC retreat may crash)','Есть выход (побег в бою с NPC может вызвать сбой)'):tr('No escape zone','Нет выхода')
 }
 // zzdocs fight.md, revision 85faac2. Include all level bands for the selected mode.
 function random(mode){
  const pool=mode==='0'?[220]:mode==='1'?[1020]:[220,1020]
  const flags=pool.flatMap(first=>Array.from({length:11},(_,i)=>byId.get(first+i)))
  if(flags.some(v=>v==null))return status(null)
  return flags.every(v=>v>0)?status(1):flags.every(v=>v===0)?status(0):
    tr('Escape depends on arena','Выход зависит от арены')
 }
 const describe=(id,mode)=>id==='-1'?tr('Random','Случайная')+' · '+random(mode):
  /^\d+$/.test(id)?'sd_'+id.padStart(4,'0')+' · '+status(byId.get(Number(id))):status(null)
 const items=['-1',...rows.map(r=>String(r.id))].map(value=>({
  value,title:value+' · '+describe(value),detail:tr('Deployed scene · Escape trigger 45','Активная сцена · Триггер выхода 45'),kind:'Reference'
 }))
 return {items,describe}
}
function language(api,dialog,arenas){
 const names=new Map(api.map(a=>[a.name,a])),ops=new Map(api.map(a=>[a.op,a]));
 const params={
  say:'dialogUID.silent',choice:'label.dialogUID',talk:'dialogUID.mode',label:'label',goto:'label',
  setCamera:'cameraMode',changeWaypoint:'waypoint.waypoint',fight:'arena.multipleEnemies',setModel:'model',
  createSceneObjects:'objectType',createDynamicItems:'item.count.trigger',unlockDoor:'id.metalDoor',
  moveSystem:'waypointMode.category',lookAtPlayer:'duration.rotationMode',ifPlayerHasSpecials:'special.value',
  delay:'duration',playAnimation:'animation.duration',playPlayerAnimation:'animation.duration',
  setNpcType:'npcType',playAmyVoice:'sound',setTalkLabels:'label.label.talkMode',
  ifTriggerIsActive:'trigger',ifTriggerIsEnabled:'trigger',modifyTrigger:'enable.scene.trigger',
  removeNpcAtTrigger:'trigger',lookAtTrigger:'duration.trigger',deployNpcAtTrigger:'trigger.actor',
  setNpcModifier:'scene.trigger.value',setCollision:'solid',subGame:'gameType.size.label',
  givePlayerCards:'count.cardType.id',removePlayerCards:'count.cardType.id',ifPlayerHasCards:'count.cardType.id'
 }
 const slot=(a,i)=>params[a.name]?.split('.')[i]
 // Model families observed in the game data. Mixed families fall back to NPC type.
 function category(source){
  const models=new Set(Array.from(source.matchAll(/^C\.(\w+)\r?$/gm),m=>m[1].toLowerCase()))
  const types=new Set(Array.from(source.matchAll(/^O\.([0-5])\r?$/gm),m=>scriptEnums.npcType[m[1]]))
  const model=models.size===1?[...models][0]:''
  const type=types.size===1?[...types][0]:''
  const badges=[
   [/^d0[01]\ds/,'Dwarf','#ffbc65','M1 2h10L9 9l-3 3-3-3z M4 4v3h1V4z M7 4v3h1V4z'],
   [/^(g0[01]\d|u20[01])s/,'Goblin','#abd467','M0 1l4 3h4l4-3-2 6-4 4-4-4z M3 5l2 2V5z M9 5H7v2z'],
   [/^u0[01]\ds/,'Dark elf','#ce9eff','M10 1a5.5 5.5 0 1 0 1 9Q3 10 10 1'],
   [/^(g[23]0\d|w00[01])s/,'Elf','#5ce4c3','M11 1Q0 1 2 9l6-5-5 6q9 1 8-9'],
   [/^x00[02]s/,'Skeleton','#e3dcc7','M1 6a5 5 0 1 1 10 0L9 8v3H3V8z M3 5v2h2V5z M7 5v2h2V5z'],
   [/^i00[0-3]s/,'Object','#f0b778','M1 3l5-3 5 3-5 3z M1 5l4 2v5L1 9z M11 5L7 7v5l4-3z']
  ]
  const match=badges.find(([re])=>re.test(model))
  if(match)return {label:match[1],color:match[2],path:match[3],ref:model}
  const other={
   Flying:['#75dafa','M0 11Q1 1 12 1l-2 3H6l3 1-2 2H4l2 1z'],
   Pixie:['#f5a1dd','M0 1Q6 1 6 6Q6 1 12 1L9 7Q11 12 6 9Q1 12 3 7z'],
   PlantBlocker:['#a4d16e','M5 12V7Q0 7 0 2q6 0 6 4Q6 0 12 0q0 7-5 7v5z'],
   Item:['#efc477','M6 0l5 6-5 6-5-6z'],Dead:['#c4c6ce','M4 1h4v3h3v3H8v5H4V7H1V4h3z']
  }
  if(other[type])return {label:type,color:other[type][0],path:other[type][1],ref:model||type}
 }
 function tokens(line){
  const text=line.trimStart()
  if(!text||text.startsWith('//'))return []
  const parts=[],start=line.length-text.length
  let from=start,quoted=false
  for(let i=start+1;i<line.length;i++){
   if(quoted&&line[i]==='\\'){i++;continue}
   if(line[i]==='"')quoted=!quoted
   if(!quoted&&line[i]==='.'){parts.push({value:line.slice(from,i),from,end:i});from=i+1}
  }
  parts.push({value:line.slice(from),from,end:line.length})
  return parts
 }
 function context(line,column){
  const parts=tokens(line),command=parts[0]?.value,entry=names.get(command)||ops.get(command)
  if(!entry)return
  const i=parts.findIndex(p=>p.end>=column-1)-1
  return {entry,parts,i,key:slot(entry,i),value:parts[i+1]?.value}
 }
 // Keep localized strings in the editor only. Each spelling maps to exactly one ID.
 const literals=new Map(),ids=new Map()
 for(const [id,text] of Object.entries(dialog)){
  let literal=JSON.stringify(text),n=1
  while(ids.has(literal))literal=JSON.stringify(text+' ['+(++n)+']')
  ids.set(literal,id);literals.set(id,literal)
 }
 function translate(source,toIds=false){
  return source.split('\n').map(line=>{
   const parts=tokens(line),cmd=parts[0]?.value,entry=names.get(cmd)||ops.get(cmd)
   if(!entry)return line
   const part=parts.find((p,index)=>slot(entry,index-1)==='dialogUID')
   if(!part)return line
   const replacement=toIds?ids.get(part.value):literals.get(part.value)
   return replacement?line.slice(0,part.from)+replacement+line.slice(part.end):line
  }).join('\n')
 }
 function dialogue(value){return dialog[value.trim().toUpperCase().padStart(8,'0')]}
 function explain(line,column,source,scripts,scene){
  const ctx=context(line,column)
  if(!ctx)return
  const {entry,parts,i,key,value}=ctx
  const purposes={say:'Show dialogue with optional voice playback',choice:'Offer a reply and jump to its label',talk:'Show a dialogue line',goto:'Jump to a label',label:'Define a jump target',setCamera:'Switch camera mode',setModel:'Assign an actor model',setNpcType:'Set NPC behaviour',changeWaypoint:'Change the NPC waypoint',delay:'Pause script execution',waitForUser:'Wait for player input',exit:'End this script',playAnimation:'Play an NPC animation',playPlayerAnimation:'Play a player animation',setCollision:'Set whether the NPC blocks movement'}
  let title=i<0?entry.name:key||'Argument '+(i+1)
  let detail=i<0?purposes[entry.name]||signature(entry):value
  if(key==='dialogUID'){title='Dialogue';detail=ids.has(value)?'Linked to game dialogue':dialogue(value)||'Choose an existing dialogue line'}
  if(arenas&&entry.name==='fight'&&i<=0)detail=arenas.describe(parts[1]?.value,parts[2]?.value)
  const values=scriptEnums[key]
  if(values){
   const n=values.includes(value)?values.indexOf(value):/^\d+$/.test(value)?Number(value):-1
   if(values[n])detail=values[n]+' · '+n+(key==='silent'?(n?' · Skip voice playback':' · Play available voice'):'')
  }
  if(key==='label'&&value){
   const n=source().split('\n').findIndex(l=>{const p=parse(l);return p.entry?.name==='label'&&p.args[0]===value})
   if(n>=0)detail=value+' · Line '+(n+1)
  }
  if(key==='actor'){
   const npc=scripts.find(s=>s.db===5&&s.uid===value.toUpperCase().padStart(8,'0'))
   if(npc)detail=[npc.displayName,npc.name,npc.uid].filter(Boolean).join(' · ')
  }
  if(key==='trigger'||key==='waypoint'){
   const current=scene(),target=entry.name==='modifyTrigger'?parts[2]?.value:entry.name==='setNpcModifier'?parts[1]?.value:null
   if(target==null||+target<0||+target===Number(current.number)){
    const t=current.triggers?.find(t=>String(t.id)===value&&(key==='trigger'||t.kind===5))
    if(t)detail=t.name+' · '+current.name
   }
  }
  if(entry.name==='delay'&&value&&/^\d+$/.test(value))detail=Number(value)/10+' s'
  return {title,detail,entry}
 }
 function format(parsed,raw){
  const {entry,args}=parsed
  return (raw?entry.op:entry.name)+args.map((value,i)=>{
   const values=scriptEnums[slot(entry,i)]
   if(!values)return '.'+value
   const index=values.indexOf(value)
   if(raw)return '.'+(index<0?value:index)
   return '.'+(/^(0|[1-9]\d*)$/.test(value)?values[value]??value:value)
  }).join('')
 }
 function hints(before,source,scripts,scene,raw){
  const text=before.trimStart()
  if(text.startsWith('//'))return []
  const parts=tokens(text).map(p=>p.value)
  const cmd=parts[0],entry=names.get(cmd)||ops.get(cmd)
  if(parts.length<2)return complete(text).map(a=>({value:raw?a.op:a.name,title:a.name,detail:signature(a),doc:a.examples.join('\n'),kind:'Function'}))
  if(!entry)return []
  const i=parts.length-2,key=slot(entry,i),items=[]
  if(key==='arena'&&arenas)return arenas.items.slice()
  const add=(value,title,detail,kind='Reference')=>items.push({value:String(value),title:String(title),detail,kind})
  const values=scriptEnums[key]
  if(values)values.forEach((v,n)=>add(raw?n:v,v,key+' · '+n,'EnumMember'))
  if(key==='dialogUID')for(const [uid,t] of Object.entries(dialog))add(uid,t.replace(/\s+/g,' '),'','Text')
  if(key==='label'&&entry.name!=='label'){
   const labels=new Set()
   for(const line of source.split('\n')){
    const p=parse(line)
    if(p.entry?.name==='label')labels.add(p.args[0])
   }
   for(const id of labels)if(id)add(id,'Label '+id,'Current script')
  }
  if(key==='actor'){
   const seen=new Set()
   for(const s of scripts)if(s.db===5&&!seen.has(s.uid)){seen.add(s.uid);add(s.uid,(s.displayName||s.name)+' · '+s.uid,'NPC · '+s.name)}
  }
  if(key==='trigger'||key==='waypoint'){
   const sceneArg=entry.name==='modifyTrigger'?parts[2]:entry.name==='setNpcModifier'?parts[1]:null
   if(sceneArg!=null && +sceneArg>=0 && +sceneArg!==Number(scene.number))return items
   for(const t of scene.triggers||[])if(key==='trigger'||t.kind===5)add(t.id,t.name,scene.name)
  }
  if(key==='model'){
   const models=new Set()
   for(const s of scripts)for(const m of s.source.matchAll(/^C\.(\w+)/gm))models.add(m[1])
   for(const name of models)add(name,name,'Actor model used by game scripts')
  }
  return items
 }
 function complete(prefix=''){return api.filter(a=>a.name.toLowerCase().includes(prefix.toLowerCase())||a.op===prefix)}
 function signature(a){return a.name+(params[a.name]?'.'+params[a.name]:a.examples[0]?.slice(1)||'')}
 function parse(raw){
  const line=raw.trim(),cmd=line.match(/^.[a-zA-Z0-9_]*/)?.[0],entry=names.get(cmd)||ops.get(cmd)
  if(!entry)return {error:'Unknown command '+cmd}
  const rest=line.slice(cmd.length),args=rest.match(/\.(?:"(?:\\.|[^"\\])*"|-?\w+)/g)||[]
  if(args.join('')!==rest)return {error:'Use dot-separated arguments or a quoted string'}
  return {entry,args:args.map(s=>s.slice(1)),rest}
 }
 function analyze(source){
  const errors=[],labels=new Set(),jumps=[],output=[],long=[]
  const warn=(line,message,severity='error')=>errors.push({line,message,severity})
  source.split(/\r?\n/).forEach((raw,index)=>{
   const line=index+1
   if(!raw.trim()||raw.trim().startsWith('//'))return
   const {error,entry:a,args}=parse(raw)
   if(error)return warn(line,error)
   const parsed={entry:a,args}
   const numeric=format(parsed,true)
   output.push(numeric);long.push(format(parsed,false))
   args.forEach((value,i)=>{
    const key=slot(a,i),values=scriptEnums[key]
    if(values&&!values.includes(value)&&!(/^-?\d+$/.test(value)||key==='actor'&&/^[a-f0-9]{1,8}$/i.test(value)))warn(line,'Unknown '+key+' '+value)
   })
   if(a.forms.length&&!a.forms.includes(args.length))warn(line,'Observed argument count for '+a.name+' is '+a.forms.join(' or '),'warning')
   if(['!','J','"'].includes(a.op)){
    const uid=args[a.op==='"'?1:0]
    if(!/^[a-f0-9]{1,8}$/i.test(uid||''))warn(line,'Expected one to eight hexadecimal digits for dialogue UID')
    else if(!dialog[uid.toUpperCase().padStart(8,'0')])warn(line,'Unknown dialogue UID '+uid,'warning')
   }
   if(['$','K','"'].includes(a.op)){
    if(!/^-?\d+$/.test(args[0]))warn(line,'Expected numeric label')
    if(a.op==='$'){if(labels.has(args[0]))warn(line,'Duplicate label '+args[0],'warning');labels.add(args[0])}
    else jumps.push([line,args[0]])
   }
   if(a.op==='!' && !(/^-?\d+$/.test(args[1])||scriptEnums.silent.includes(args[1])))warn(line,'Missing or invalid silent flag')
  })
  for(const [line,id] of jumps)if(!labels.has(id))warn(line,'Missing label '+id,'warning')
  return {errors,compiled:output.join('\n')+'\n',expanded:long.join('\n')+'\n'}
 }
 return {translate,literals,ids,category,context,dialogue,tokens,explain,analyze,complete,signature,parse,hints,format,slot}
}
if(typeof module!=='undefined')module.exports=language

