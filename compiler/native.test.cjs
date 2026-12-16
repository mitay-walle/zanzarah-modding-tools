const assert=require('node:assert/strict')
const {db,lang,run}=require('./tools.cjs')
const {tables,native,scripts}=db
const test=require('./Healing.zan.json')
const compile=s=>native.compile(tables,{version:1,scripts:s})
const original=Object.values(tables).map(b=>Buffer.from(b))
assert.deepEqual(compile(scripts.map(s=>({id:s.id,source:lang.analyze(s.source).expanded}))),{})
const trigger=scripts.find(s=>s.id==='5-8B410394-1')
const changes=[...test.scripts,{id:trigger.id,source:'say.6D341F95.1\nsay.6D341F95.0\n#\n'}]
const output=compile(changes.reverse())
assert.deepEqual(Object.keys(output).sort(),[native.filename(4),native.filename(5)])
const patched={...tables}
for(const id of [4,5]){
 const name=native.filename(id)
 patched[id]=output[name]
 const old=native.rows(tables[id]),updated=native.rows(patched[id])
 assert.equal(old.length,updated.length)
 for(const [i,row] of old.entries()){
  assert.equal(row.uid,updated[i].uid)
  assert.equal(row.cells.length,updated[i].cells.length)
  row.cells.forEach(({type,col,offset,size},j)=>{
   const cell=updated[i].cells[j]
   assert.equal(type,cell.type)
   assert.equal(col,cell.col)
   const edit=changes.find(s=>s.id===id+'-'+row.uid+'-'+j)
   const expected=edit?Buffer.from(lang.analyze(edit.source).compiled+'\0'):tables[id].subarray(offset,offset+size)
   assert.deepEqual(Buffer.from(patched[id].subarray(cell.offset,cell.offset+cell.size)),expected)
  })
 }
}
assert.deepEqual(native.compile(patched,test),{})
const undo=changes.map(({id})=>({id,source:scripts.find(s=>s.id===id).source}))
for(const [path,data] of Object.entries(native.compile(patched,{version:1,scripts:undo}))){
 assert.deepEqual(Buffer.from(data),tables[path===native.filename(4)?4:5])
}
const item=test.scripts[0]
for(const source of ['','// nothing','badCommand','modifyWizform.0','modifyWizform.0.foo','say.6D341F95.0','modifyWizform.0.99999999999']){
 assert.throws(()=>compile([{...item,source}]),undefined,source)
}
assert.throws(()=>compile([item,item]),/duplicate/)
assert.throws(()=>compile([{...item,expected:'stale'}]),/Base script/)
assert.throws(()=>native.rows(tables[4].subarray(0,-1)))
assert.deepEqual(run('validate_script_mod',{source:JSON.stringify(test)}),[{path:native.filename(4),bytes:patched[4].length}])
assert.deepEqual(Object.values(tables),original)
console.log('Verified native item + NPC changes, byte-exact rollback, unchanged fields, validation and read-only input')
