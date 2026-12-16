'use strict'
const api=require('./author.cjs')
const fail=msg=>{throw Error(msg)}
function fields(value,names){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!names.includes(k)))fail('Unknown rule field')
}
function number(x,min=-2147483648,max=2147483647){
 if(!Number.isInteger(x)||x<min||x>max)fail('Invalid rule number')
 return x
}
function key(x){
 if(typeof x!=='string'||!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(x))fail('Invalid variable name')
 return x
}
function stateFile(mods){
 const lines=[]
 for(const m of mods){
  const keys=new Set()
  for(const h of m.handlers||[])if(h.quest?.defeat){
   const q=h.quest
   if(m.modId.length>57||keys.has(q.key))fail('Invalid or duplicate quest key')
   keys.add(key(q.key))
   lines.push([0,'script.'+key(m.modId),q.key,'npc',number(q.scene,1,9999),'*',number(q.trigger,0,65535)].join(' '))
  }
  if(m.state===undefined)continue
  if(!Array.isArray(m.state)||!m.state.length||m.state.length+keys.size>128||m.modId.length>57)fail('Invalid state rules')
  for(const rule of m.state){
   if(keys.has(rule.key))fail("Quest mirror is read-only")
   fields(rule,['event','key','set','add','when'])
   const event=['','NewGame','LoadGame','Saving'].indexOf(rule.event)
   if(event<1||('set' in rule)===('add' in rule))fail('Expected one state action')
   const op='set' in rule?'set':'add'
   if(rule.when!==undefined)fields(rule.when,['key','equals'])
   lines.push([event,'script.'+key(m.modId),key(rule.key),op,number(rule[op]),
     rule.when?key(rule.when.key):'*',rule.when?number(rule.when.equals):0].join(' '))
  }
 }
 if(!lines.length)return
 const data=Buffer.from('ZANRULES1\n'+lines.join('\n')+'\n')
 if(data.length>65536||lines.length>512)fail('Too many state rules')
 return data
}
function item(value,items){
 fields(value,['item','amount'])
 const id=number(value.item,0,65535)
 if(!items?.has(id))fail('Unknown item '+id)
 return [number(value.amount??1,1,999),0,id]
}
function interaction(handler,commands,catalog){
 const {uid,quest,when}=handler
 if(handler.event!=='NpcInteraction')fail('Conditions require NpcInteraction')
 if(quest!==undefined){
  fields(quest,['from','to','reward'])
  const from=number(quest.from,0,254),to=number(quest.to,1,255)
  if(from>=to)fail('Quest stage must advance')
  if(catalog.scripts.some(s=>s.uid===uid&&/^[UV]\./m.test(s.source)))fail('Original NPC already uses quest state '+uid)
  if(quest.reward!==undefined)commands=[...commands,api.reward(...item(quest.reward,catalog.items))]
  commands=api.ifState(from,[...commands,api.setState(to)])
 }
 if(when!==undefined)commands=api.hasCards(item(when,catalog.items),commands)
 return commands
}
// A linked quest uses the game's two placed modifiers. No new VM instructions.
function linked(handler,commands,catalog){
 const {uid,quest:q,when}=handler,d=q.defeat
 fields(q,['key','scene','trigger','defeat','reward'])
 fields(d,['uid','scene','trigger','expected'])
 key(q.key)
 if(handler.event!=='NpcInteraction'||typeof d.uid!=='string'||!/^[A-F0-9]{8}$/.test(d.uid)||uid===d.uid||q.scene===d.scene)
  fail('Expected distinct quest actors in different scenes')
 for(const actor of [q,d]){
  number(actor.scene,1,9999);number(actor.trigger,0,65535)
  const target=actor===q?uid:d.uid
  if(catalog.scripts.some(s=>s.uid===target&&/^[UV]\./m.test(s.source)))fail('Original NPC already uses quest state '+target)
  const write='V.'+actor.scene+'.'+actor.trigger+'.'
  if(catalog.scripts.some(s=>s.source.split('\n').some(line=>line.startsWith(write))))fail('Scene modifier in use '+target)
 }
 const set=(actor,value)=>'setNpcModifier.'+actor.scene+'.'+actor.trigger+'.'+value
 const start=api.ifState(0,[...commands,api.setState(1),set(d,1)])
 const finish=api.ifState(2,[api.reward(...item(q.reward,catalog.items)),api.setState(3)])
 return {
  giver:[...finish,...(when?api.hasCards(item(when,catalog.items),start):start)],
  defeat:api.ifState(1,[set(q,2),api.setState(2)])
 }
}
function checkPlacements(mods,read){
 for(const m of mods)for(const h of m.handlers||[])if(h.quest?.defeat){
  for(const a of [{...h.quest,uid:h.uid},h.quest.defeat]){
   const file='Resources/Worlds/sc_'+String(a.scene).padStart(4,'0')+'.scn'
   const rows=require('./scenes.cjs').split(read(file)).rows
   const row=rows.get(a.trigger+':0')
   if(!row||rows.has(a.trigger+':1')||row.readUInt32LE(24)!==3||
      row.readUInt32LE(28)!==parseInt(a.uid,16)||row.readUInt32LE(32)!==0)
    fail('Quest placement changed '+file+' '+a.trigger)
  }
 }
}
module.exports={stateFile,interaction,linked,checkPlacements}
