const fs=require('node:fs')
const path=require('node:path')
const db=require('./db.cjs')
const {native,tables}=db
const JSZip=fs.existsSync(path.join(__dirname,'jszip.min.js'))?require('./jszip.min.js'):require('jszip/dist/jszip.min.js')
const readMod=input=>JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,''))
async function build(input,output,...inputs){
 const events=input==='--events'
 if(!input||!output?.toLowerCase().endsWith('.zip')||(events?inputs.length===0:inputs.length>0))
  throw Error('Usage: node build.cjs mod.zan.json output.zip OR node build.cjs --events output.zip mod.events.json [...]')
 const mod=events?require('./events.cjs').compose(db,inputs.map(readMod)):readMod(input)
 const files=native.compile(tables,mod)
 if(events){
  // The legacy compiler normalizes script text. Reject any rewrite of the base.
  const updated={...tables}
  for(const id of [4,5])if(files[native.filename(id)])updated[id]=files[native.filename(id)]
  const after=new Map(native.catalog(updated).scripts.map(s=>[s.id,s.source.replaceAll('\r\n','\n')]))
  for(const {id,expected,offset} of mod.scripts){
   const text=after.get(id)
   if(!text || text.length<=expected.length || !text.startsWith(expected.slice(0,offset)) ||
      !text.endsWith('\n'+expected.slice(offset)))throw Error('Cannot preserve original script: '+id)
  }
 }
 if(!Object.keys(files).length)throw Error('No changes')
 const zip=new JSZip()
 for(const [name,bytes] of Object.entries(files))zip.file(name,bytes)
 fs.writeFileSync(output,await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),{flag:'wx'})
 console.log('Built',mod.scripts.length,'native scripts in',Object.keys(files).join(', '),output)
}
build(...process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
