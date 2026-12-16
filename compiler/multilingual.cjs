'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const Zip=require('./jszip.min.js')
const {translate}=require('./translate.cjs')
const {track}=require('./localize.cjs')
const assets=require('./language-assets.json')
const native=require('./native.js')(require('./commands.json'),require('./language.js'))
const names={en:'English',uk:'Ukrainian',ru:'Russian',fr:'French',de:'German',es:'Spanish',it:'Italian',nl:'Dutch','pt-BR':'Portuguese (Brazil)',sv:'Swedish',off:'Off'}
const languages=Object.keys(names).filter(x=>x!=='off')
const sound=['en','uk','ru','fr']
const channels={text:languages,voices:sound,movies:sound,captions:['off','ru']}
const titles={text:'Interface and dialogue',voices:'Amy voice',movies:'Cutscene audio',captions:'Cutscene subtitles'}
function installer(){
 const groups=Object.entries(channels).map(([key,list])=>{
  const options=list.map((lang,i)=>`<plugin name="${names[lang]}"><description>${titles[key]} - ${names[lang]}</description><files><folder source="${key}\\${lang}" destination="" /></files><typeDescriptor><type name="${i?'Optional':'Recommended'}"/></typeDescriptor></plugin>`)
  return `<group name="${titles[key]}" type="SelectExactlyOne"><plugins order="Explicit">${options.join('')}</plugins></group>`
 })
 return `<?xml version="1.0" encoding="UTF-8"?><config xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://qconsulting.ca/fo3/ModConfig5.0.xsd"><moduleName>ZanZarah Localization</moduleName><installSteps order="Explicit"><installStep name="Languages"><optionalFileGroups order="Explicit">${groups.join('')}</optionalFileGroups></installStep></installSteps></config>`
}
async function build(source,downloads,base,output){
 const read=fs.readFileSync,zip=new Zip(),seen=new Set(),texts={},tables={}
 function add(file,data){
  if(seen.has(file.toLowerCase()))throw Error('Duplicate '+file)
  seen.add(file.toLowerCase());zip.file(file,data,{createFolders:false})
 }
 add('fomod/ModuleConfig.xml',installer())
 add('fomod/info.xml','<fomod><Name>ZanZarah Localization</Name><Version>2.0.0</Version></fomod>')
 for(const [key,list] of Object.entries(channels))for(const lang of list)
  add(key+'/'+lang+'/Configs/Localization/'+(key==='text'?'interface':key)+'.txt',lang+'\n')
 for(const [owner,{locale,files}] of Object.entries(assets)){
  const original=await Zip.loadAsync(read(path.join(downloads,owner+'.zip')))
  for(const file of files){
   let name=file.path,data=await original.file(name).async('nodebuffer')
   if(crypto.createHash('sha256').update(data).digest('hex')!==file.sha256)throw Error('Unexpected input '+name)
   if(name.endsWith('.fbs')){
    const table=path.basename(name,'.fbs')
    ;(texts[locale]??={})[table]=Object.fromEntries(native.rows(data).map(r=>[r.uid,r.cells[0].text]))
    continue
   }
   if(/\.bik$/i.test(name)){name=name.slice(0,-4)+'.zza';data=track(data)}
   add((file.channel==='interface'?'text':file.channel)+'/'+locale+'/'+name,data)
  }
 }
 const french=path.join(source,'localization/fr')
 const amy='audio/SFX/VOICES/AMY'
 for(const name of fs.readdirSync(path.join(french,amy)).filter(n=>/^[\w-]+\.wav$/i.test(n)))
  add('voices/fr/Resources/'+amy+'/'+name,read(path.join(french,amy,name)))
 for(let i=0;i<7;i++)add('movies/fr/Resources/Videos/_v00'+i+'.zza',track(read(path.join(french,'video/_v00'+i+'.bik'))))
 for(const db of [2,6])tables[db]=read(path.join(base,native.filename(db)))
 for(const lang of languages)texts[lang]??=JSON.parse(read(path.join(source,'languages',lang,'texts.json')))
 const catalog={},labels=require('./translation-keys.json')
 for(const [table,rows] of Object.entries(texts.en))for(const [uid,value] of Object.entries(rows)){
  const label=Object.keys(labels).find(k=>labels[k].table===table&&labels[k].uid===uid)
  const words=value.toLowerCase().match(/[a-z0-9]+/g)?.slice(0,8).join('_')||'entry'
  const key=label||(table==='_fb0x02'?'strings.':'dialogue.')+words
  let name=key,i=1
  while(catalog[name])name=key+'_'+(++i)
  catalog[name]={table,uid}
 }
 const out=path.join(path.dirname(output),'translations')
 fs.mkdirSync(out,{recursive:true})
 function editable(file,data){
  const target=path.join(out,file+'.json')
  if(!fs.existsSync(target))fs.writeFileSync(target,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  return JSON.parse(read(target))
 }
 const keys=editable('catalog',catalog)
 if(!require('node:util').isDeepStrictEqual(keys,catalog))throw Error('Source keys changed. Review the existing catalog before rebuilding.')
 for(const lang of languages){
  const strings=editable(lang,Object.fromEntries(Object.entries(catalog).map(([key,{table,uid}])=>[key,texts[lang][table][uid]])))
  if(Object.keys(strings).length!==Object.keys(catalog).length||Object.keys(catalog).some(key=>typeof strings[key]!=='string'))
   throw Error('Incomplete translation '+lang)
  const result=translate(tables,[{modId:'localization',catalog,texts:strings}],['uk','ru'].includes(lang)?lang:'en')
  if(result.missing.length)throw Error('Missing rows '+lang+' '+result.missing.length)
  for(const [name,data] of Object.entries(result.files))add('text/'+lang+'/'+name,data)
 }
 const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
 await Zip.loadAsync(bytes,{checkCRC32:true})
 fs.writeFileSync(output,bytes)
 console.log(languages.length,Object.keys(catalog).length,seen.size,bytes.length)
}
if(require.main===module)build(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
module.exports={build,installer}
