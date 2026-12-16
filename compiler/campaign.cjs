// Studio's FBS reader, command dictionary and language service also support
// campaigns with new rows, deleted rows and previously empty event slots.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const commands = require('./commands.json')
const language = require('./language.js')
const native = require('./native.js')(commands,language)
const parser = language(Object.entries(commands).map(([op,name])=>({op,name,forms:[]})),{})
const names = ['', 'Fairies','Text','Spells','Items','NPCs','Dialogue']
const fields = [[],
  'mesh name class cardId secondary level0 level1 level2 level3 level4 level5 level6 level7 level8 level9 info hp evolutionId evolutionLevel speed jump critical sphere glow unknown24 levelUp wingSound',
  'text group define',
  'name type cardId priceA priceB priceC info mana loadup unknown missileEffect impactEffect damage behavior',
  'name cardId info special use unknown',
  'name trigger init update defeated victorious internalName',
  'text npc voice'
].map(x=>typeof x==='string'?x.split(' '):x)
const hex = n=>n.toString(16).toUpperCase().padStart(8,'0')
const hash = data=>createHash('sha256').update(data).digest('hex')
const read = p=>JSON.parse(fs.readFileSync(p,'utf8'))
const save = (p,x)=>fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'})
const event = (db,j)=>db===4?j===4:db===5&&j>=1&&j<=5
const localized = (db,j)=>j===0&&(db===2||db===6)
function check(ok,msg){if(!ok)throw Error(msg)}
function word(x) {
  check(Number.isInteger(x)&&x>=0&&x<=0xffffffff,'Invalid unsigned integer '+x)
  const b=Buffer.alloc(4)
  b.writeUInt32LE(x)
  return b
}
function expand(script) {
  return script.split('\n').map(line=>{
    if(!line)return ''
    const cmd=commands[line[0]]
    if(!cmd || (line.length>1&&!['.','\r'].includes(line[1])))return 'raw '+line
    return cmd+line.slice(1)
  })
}
function compile(lines) {
  check(Array.isArray(lines),'Expected an array of instructions')
  return lines.map(line=>{
    check(typeof line==='string'&&!/[^\x20-\x7e\r]/.test(line),'Invalid instruction')
    if(!line)return ''
    if(line.startsWith('raw '))return line.slice(4)
    const parsed=parser.parse(line)
    if(parsed.entry)return parsed.entry.op+parsed.rest+(line.endsWith('\r')?'\r':'')
    // Some original commands use unquoted arguments outside Studio's grammar.
    const [name]=line.split(/[.\r]/)
    const op=Object.keys(commands).find(k=>commands[k]===name)
    check(op,'Unknown command '+line)
    return op+line.slice(name.length)
  }).join('\n')
}
function value(db,j,type,b) {
  if(localized(db,j))return null
  if(type===0){
    check(b.at(-1)===0,'Missing terminator')
    const s=b.subarray(0,-1).toString('latin1')
    return event(db,j)?expand(s):s
  }
  if(type===1)return b.readInt32LE()
  if(type===3)return {uid:hex(b.readUInt32LE()),metadata:b.readUInt32LE(4)}
  if(type===4)return b.readUInt8()
  throw Error('Unsupported FBS type '+type)
}
function encode(db,j,t,x){
  if(t===0){
    const s=event(db,j)?compile(x):x
    check(typeof s==='string'&&!/[\0\u0100-\uffff]/.test(s),'Invalid FBS string')
    return Buffer.from(s+'\0','latin1')
  }
  if(t===1){check(Number.isInteger(x),'Expected integer'); const b=Buffer.alloc(4);b.writeInt32LE(x);return b}
  if(t===3){check(/^[A-F0-9]{8}$/.test(x.uid),'Invalid reference');return Buffer.concat([word(parseInt(x.uid,16)),word(x.metadata)])}
  if(t===4){check(Number.isInteger(x)&&x>=0&&x<=255,'Invalid byte');return Buffer.from([x])}
  throw Error('Unknown field type '+t)
}
function unpack(db,data){
  const rows={}
  for(const {uid,cells} of native.rows(data)){
    check(cells.length<=fields[db].length,'Unknown schema '+uid)
    const row={layout:cells.map(c=>[c.type,c.col])}
    cells.forEach(({type,offset,size},j)=>{
      if(!localized(db,j))row[fields[db][j]]=value(db,j,type,data.subarray(offset,offset+size))
    })
    rows[uid]=row
  }
  return rows
}
function diff(db,base,target){
  const old=unpack(db,base), next=unpack(db,target)
  const layouts=[], records={}
  for(const [uid,row] of Object.entries(next)){
    const patch={}
    for(const [k,v] of Object.entries(row)){
      if(JSON.stringify(old[uid]?.[k])===JSON.stringify(v))continue
      if(k==='layout'){
        let id=layouts.findIndex(x=>JSON.stringify(x)===JSON.stringify(v))
        if(id===-1)id=layouts.push(v)-1
        patch.layout=id
      }else patch[k]=v
    }
    if(Object.keys(patch).length)records[uid]=patch
  }
  // Object.keys sorts numeric UIDs. Keep the actual on-disk order separately.
  return {baseSHA256:hash(base),order:native.rows(target).map(r=>r.uid),layouts,records}
}
function rebuild(db,base,source,text){
  check(hash(base)===source.baseSHA256,'Unexpected base for '+names[db])
  const old=unpack(db,base), ids=new Set(source.order)
  check(ids.size===source.order.length,'Duplicate UID')
  for(const uid of Object.keys(source.records))check(ids.has(uid),'Unordered record '+uid)
  const out=[word(ids.size)]
  for(const uid of ids){
    check(/^[A-F0-9]{8}$/.test(uid),'Invalid UID '+uid)
    const patch=source.records[uid]||{}
    const layout=patch.layout===undefined?old[uid]?.layout:source.layouts[patch.layout]
    check(layout,'Missing layout '+uid)
    for(const key of Object.keys(patch))check(key==='layout'||fields[db].slice(0,layout.length).includes(key),'Unknown field '+uid+' '+key)
    const row={...old[uid],...patch}
    out.push(word(parseInt(uid,16)),word(layout.length))
    layout.forEach(([type,col],j)=>{
      const key=fields[db][j]
      try{
        const b=localized(db,j)?Buffer.from(text[db+'-'+uid],'base64'):encode(db,j,type,row[key])
        out.push(word(type),word(col),word(b.length),b)
      }catch(e){throw Error(names[db]+' '+uid+' '+key+': '+e.message)}
    })
  }
  const bytes=Buffer.concat(out)
  native.rows(bytes)
  return bytes
}
function run(action,sourceDir,baseDir,targetDir,textPath,localeDir) {
  check(['import','build'].includes(action),'Use import or build')
  const tables={}, text=textPath?read(textPath):{}
  for(let db=1;db<=6;db++){
    const source=path.join(sourceDir,names[db]+'.json')
    const base=fs.readFileSync(path.join(baseDir,native.filename(db)))
    const file=path.join(targetDir,native.filename(db))
    if(action==='import'){
      const target=fs.readFileSync(file)
      save(source,diff(db,base,target))
    }else{
      const patch=read(source)
      const order=localeDir&&path.join(localeDir,names[db]+'.order.json')
      if(order&&fs.existsSync(order))patch.order=read(order)
      tables[db]=rebuild(db,base,patch,text)
      fs.writeFileSync(file,tables[db],{flag:'wx'})
    }
  }
  if(action==='build')console.log(native.catalog(tables).scripts.length,'compiled event slots')
}
if(require.main===module)run(...process.argv.slice(2))
module.exports={diff,rebuild,expand,compile,fields,names,event,unpack,encode}
