'use strict'
const assert=require('node:assert/strict')
const {combineScenes,split,encode}=require('./scenes.cjs')
const api=require('./author.cjs')
const {createHash}=require('node:crypto')
const row={id:7,look:0,kind:49,args:[1,0,0,0],text:'',direction:[0,0,1],position:[1,2,3],shape:'point'}
const base=Buffer.concat([Buffer.from('\x0a\0\0\0[Triggers]\x02\0\0\0'),encode(row),encode(row),Buffer.from('\x04\0\0\0[end]')])
const sha256=createHash('sha256').update(base).digest('hex')
const mod=(modId,edits)=>({modId,scenes:[{name:'sd_0221',sha256,edits}]})
const run=(...mods)=>{
 const files={}
 combineScenes('.',mods,files,[],()=>base)
 return split(files['Resources/Worlds/sd_0221.scn']).rows
}
const a=mod('a',[{key:'7:1',value:{...row,text:'A'}}])
const b=mod('b',[{key:'7:1',value:{...row,text:'B'}}])
assert.deepEqual(run(a,b).get('7:1'),encode({...row,text:'B'}))
assert.deepEqual(run(b,a).get('7:1'),encode({...row,text:'A'}))
assert.deepEqual(run(a).get('7:0'),encode(row))
const add=mod('c',[{key:'9:0',before:'7:1',value:{...row,id:9,shape:'box',end:[2,3,4]}}])
assert.deepEqual([...run(add,a).keys()],['7:0','9:0','7:1'])
assert.deepEqual([...run(add,mod('d',[{key:'7:1',value:null}])).keys()],['7:0','9:0'])
assert.throws(()=>run(a,a),/conflict/)
assert.throws(()=>run(mod('bad',[{key:'9:0',value:row}])),/mismatch/)
assert.throws(()=>run(mod('bad',[{key:'9:0',value:null}])),/Missing/)
assert.throws(()=>encode({...row,radius:Infinity,shape:'sphere'}),/float/)
assert.throws(()=>split(base.subarray(0,40)),/trigger/i)
a.scenes[0].sha256='bad'
assert.throws(()=>run(a),/base changed/)
assert.deepEqual(api.ifState(1,[api.reward(1,0,59),api.setState(2)],[api.fight(277,0)]),
 ['ifNpcModifierHasValue.1','givePlayerCards.1.0.59','setNpcModifier.-1.-1.2','else','fight.277.0','endIf'])
assert.deepEqual(api.hasCards([1,0,70],['exit']),['ifPlayerHasCards.1.0.70','exit','endIf'])
assert.throws(()=>api.randomDeck([]),/decks/)
console.log('Trigger order, duplicate IDs, Vortex winners, stale base and native author commands passed')
