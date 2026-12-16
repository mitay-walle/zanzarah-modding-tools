'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict')
const {merge,archive}=require('./merge.cjs')
const {generate}=require('./asset-merge.cjs')
const {unpack}=require('./campaign.cjs')
let root=process.env.ZAN_GAME
const test=fs.mkdtempSync(path.join(os.tmpdir(),'zan-merge-'))
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))
async function main(){
 const source=(modId,extra)=>({mod:{modId,version:1,...extra}})
 const change=(id,key,value,expected=7)=>source(id,{database:{lang:'ru',changes:[{db:3,uid:'82C63C12',key,value,expected}]}})
 const a=change('prices','priceA',9),b=change('damage','damage',4,2)
 b.mod.requires={prices:'1.0.0'}
 const run=(...inputs)=>merge(root,inputs)
 const ordered=(...entries)=>merge(root,entries,rel=>fs.readFileSync(path.join(root,rel)))
 const rival=change('other','priceA',11)
 for(const [mods,price] of [[[a,b,rival],11],[[rival,b,a],9]]){
  const row=unpack(3,ordered(...mods).files['Data/_fb0x03.fbs'])['82C63C12']
  assert.equal(row.damage,4);assert.equal(row.priceA,price)
 }
 const merged=run(a,b,change('copy','priceA',9))
 const spell=unpack(3,merged.files['Data/_fb0x03.fbs'])['82C63C12']
 assert.equal(spell.damage,4);assert.equal(spell.priceA,9);assert.equal(spell.priceB,7)
 assert.deepEqual(await archive(merged.files),await archive(run(b,a).files))
 assert.throws(()=>run(a,change('other','priceA',11)),/priceA conflict: other 11 \/ prices 9/)
 assert.throws(()=>run(a,a),/Duplicate mod/)
 assert.throws(()=>run(change('bad','priceA',100,1)),/base changed/)
 assert.throws(()=>run(change('bad','priceA',256)),/Invalid priceA/)
 assert.throws(()=>run(b),/needs prices/)
 assert.throws(()=>run({...a,mod:{...a.mod,release:'0.9.9'}},b),/needs prices/)
 const e=source('heal',{handlers:[{event:'ItemUsed',uid:'23173793',expected:';.0.20\n',commands:['modifyWizform.0.5']}]})
 const item=source('special',{database:{lang:'ru',changes:[{db:4,uid:'23173793',key:'special',expected:1,value:0}]}})
 const patched=unpack(4,run(e,item).files['Data/_fb0x04.fbs'])['23173793']
 assert.equal(patched.special,0);assert.deepEqual(patched.use,['modifyWizform.0.5','modifyWizform.0.20',''])
 assert.throws(()=>run(e,{name:'healing.zan.json',mod:read(path.join(__dirname,'Healing.zan.json'))}),/conflict/)
 const lab=process.env.LAB
 if(lab){
  const events=['small-balm-plus-five','small-balm-plus-ten','endeva-greetings'].map(id=>({mod:read(path.join(lab,id+'.events.json'))}))
  const result=run(...events)
  assert.equal(Object.keys(result.files).length,2)
  for(const [name,data] of Object.entries(result.files))assert.deepEqual(Buffer.from(data),fs.readFileSync(path.join(lab,'merged-reference',name)))
  console.log('Both deployed event tables reproduced exactly')
 }
 // Exercise texture and audio merges even on installs with packed resources.
 fs.mkdirSync(path.join(test,'Data'))
 for(const file of fs.readdirSync(path.join(root,'Data')).filter(f=>/\.fbs$/i.test(f)))
  fs.copyFileSync(path.join(root,'Data',file),path.join(test,'Data',file))
 root=test
 function fixture(name){
  const file=path.join(test,name)
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const b=Buffer.alloc(1152)
  if(name.endsWith('.DDS')){
   b.write('DDS ');b.writeUInt32LE(124,4);b.writeUInt32LE(32,88)
  }else if(name.endsWith('.BMP')){
   b.write('BM');b.writeUInt32LE(54,10);b.writeUInt32LE(40,14)
   b.writeInt32LE(16,18);b.writeInt32LE(16,22);b.writeUInt16LE(32,28)
  }else{
   b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVE',8)
  }
  fs.writeFileSync(file,b)
 }
 function asset(name,id,index,delta){
  const original=fs.readFileSync(path.join(root,name))
  original[index]^=delta
  const p=path.join(test,id+path.extname(name))
  fs.writeFileSync(p,original)
  generate(root,id,name,p,p+'.json')
  return {mod:read(p+'.json')}
 }
 for(const ext of ['BMP','DDS']){
  const name='Resources/TEXTURES/MISC/BMS000M.'+ext
  fixture(name)
  const first=asset(name,'first',300,1),second=asset(name,'second',800,1)
  const expected=fs.readFileSync(path.join(root,name));expected[300]^=1;expected[800]^=1
  assert.deepEqual(run(first,second).files[name],expected)
  const third=asset(name,'third',300,2)
  assert.throws(()=>run(first,third),/conflict/)
  assert.deepEqual(ordered(first,second,third).files[name][300],fs.readFileSync(path.join(test,'third.'+ext))[300])
  assert.deepEqual(ordered(third,second,first).files[name],expected)
  first.mod.assets[0].runs[0][0]=0
  assert.throws(()=>run(first),/Invalid pixel/)
 }
 const wav='Resources/Audio/Music/Test_Music.wav'
 fixture(wav)
 const audio=asset(wav,'track',100,1)
 assert.deepEqual(run(audio).files[wav],fs.readFileSync(path.join(test,'track.wav')))
 const competing=asset(wav,'other-track',200,1)
 assert.throws(()=>run(audio,competing),/conflict/)
 assert.deepEqual(ordered(audio,competing).files[wav],fs.readFileSync(path.join(test,'other-track.wav')))
 assert.deepEqual(ordered(competing,audio).files[wav],fs.readFileSync(path.join(test,'track.wav')))
 audio.mod.assets[0].name='Resources/Audio/../../bad.wav'
 assert.throws(()=>run(audio),/Unsupported asset path/)
 console.log('Merge, deterministic ZIP, dependencies, conflicts, BMP, DDS and WAV passed')
}
main().finally(()=>fs.rmSync(test,{recursive:true,force:true}))
