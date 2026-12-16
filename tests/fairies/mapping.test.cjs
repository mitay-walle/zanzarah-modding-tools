'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {planFairies}=require('../../compiler/fairy-ids.cjs')
const [a,b]=['a','b'].map(id=>require('./fairy-test-'+id+'.zan.json'))
const base={'12345670':{cardId:512}}
const ab=planFairies(base,[a,b])
const copy=()=>JSON.parse(JSON.stringify(ab.mapping))
test('number survives disable, reorder, JSON round trip and re-enable',()=>{
 const first=planFairies(base,[a])
 assert.deepEqual(planFairies(base,[a,b],first.mapping),ab)
 assert.deepEqual(planFairies(base,[b,a]).mapping,ab.mapping)
 const only=planFairies(base,[b],copy())
 assert.deepEqual(only.mods,[ab.mods[1]])
 assert.deepEqual(planFairies(base,[],only.mapping).mapping,ab.mapping)
 assert.deepEqual(planFairies(base,[b,a],only.mapping).mods,[...ab.mods].reverse())
 assert.notEqual(b.database.add[1].values.cardId,only.mods[0].database.add[1].values.cardId)
})
test('base changes, stale owners and duplicate IDs fail before allocation',()=>{
 const damaged=copy()
 damaged.records[0].number=0
 assert.throws(()=>planFairies(base,[b],damaged),/Conflicting/)
 assert.throws(()=>planFairies(base,[{...a,modId:'other'}],copy()),/owner/)
 assert.throws(()=>planFairies(base,[a,a]),/duplicate/)
 assert.throws(()=>planFairies(base,[a],{version:2}),/Unknown/)
})
test('a patch on an existing fairy allocates nothing',()=>{
 const patch={modId:'patch',database:{changes:[{db:1,uid:'12345670',key:'hp',value:42}]}}
 assert.deepEqual(planFairies(base,[patch]),{mods:[patch],mapping:{version:1,records:[]}})
})
