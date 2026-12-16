'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const packs=require('./language-assets.json')
const JSZip=fs.existsSync(path.join(__dirname,'jszip.min.js'))?require('./jszip.min.js'):require('jszip/dist/jszip.min.js')
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const channels=['interface','dialogue','voices','movies','captions']
function track(src){
  const n=src.readUInt32LE(8),start=60+n*4
  if(src.toString('ascii',0,4)!=='BIKi'||src.readUInt32LE(4)!==src.length-8||src.readUInt32LE(40)!==1||
     !n||n>100000||start>src.length||src.readUInt32LE(start-4)!==src.length)throw Error('Invalid BIK index')
  const header=Buffer.from(src.subarray(0,start)),parts=[header]
  let end=start,max=0
  for(let i=0;i<n;i++){
    const j=56+i*4,pos=src.readUInt32LE(j)&~1,next=src.readUInt32LE(j+4)&~1
    const size=4+src.readUInt32LE(pos)
    if(pos<start||size%2||pos+size>=next||next>src.length)throw Error('Invalid BIK packet')
    header.writeUInt32LE(end,j)
    parts.push(src.subarray(pos,pos+size))
    end+=size;max=Math.max(max,size)
  }
  header.write('ZZA1');header.writeUInt32LE(end,start-4);header.writeUInt32LE(end-8,4);header.writeUInt32LE(max,12)
  return Buffer.concat(parts)
}
function cues(text){
  const result=[]
  const ms=t=>{const [h,m,s,f]=t.split(/[:,]/).map(Number);return ((h*60+m)*60+s)*1000+f}
  let last=0
  for(const block of text.replace(/^\uFEFF/,'').trim().replace(/\r\n/g,'\n').split(/\n[ \t]*\n+/)){
    const lines=block.split('\n')
    if(/^\d+$/.test(lines[0]))lines.shift()
    const m=/^(\d\d:[0-5]\d:[0-5]\d,\d{3}) --> (\d\d:[0-5]\d:[0-5]\d,\d{3})$/.exec(lines.shift())
    const label=lines.join(' ').trim()
    if(!m||ms(m[1])<last||ms(m[2])<=ms(m[1])||!label||label.length>240||/[\x00-\x1f\uFFFD]/.test(label))
      throw Error('Invalid or overlapping subtitle at cue '+(result.length+1))
    last=ms(m[2]);result.push(ms(m[1])+'\t'+last+'\t'+label+'\n')
  }
  if(Buffer.byteLength(result.join(''))>524288)throw Error('Subtitles too large')
  return result.join('')
}
function inventory(staging){
  return Object.entries(packs).map(([name,{locale,files}])=>{
    const folder=path.join(staging,name)
    const counts={}
    for(const f of files)counts[f.channel]=(counts[f.channel]||0)+1
    return {name,locale,counts,installed:fs.existsSync(folder)}
  })
}
async function compile(staging,profile,subtitles){
  if(!profile||!profile.interface||
     Object.keys(profile).some(k=>!channels.includes(k)))throw Error('Expected interface, dialogue, voices and movies')
  const selected=Object.fromEntries(channels.map(k=>[k,profile[k]??(k==='captions'&&profile.interface!=='ru'?'off':profile.interface)]))
  for(const [k,v] of Object.entries(selected))
    if(!(k==='captions'?['off','ru']:['en','ru','uk']).includes(v))throw Error('Unsupported '+k+' language '+v)
  if(selected.interface!=='en'&&selected.dialogue!=='en'&&selected.interface!==selected.dialogue)
    throw Error('Russian and Ukrainian use different glyph sheets. Choose one Cyrillic language for visible text.')
  const zip=new JSZip(),seen=new Set()
  function add(name,data){
    const id=name.toLowerCase()
    if(seen.has(id)||/[:\\]|(^|\/)\.{0,2}(\/|$)/.test(name))throw Error('Conflicting or unsafe asset '+name)
    seen.add(id);zip.file(name,data,{createFolders:false})
  }
  const custom=new Map()
  if(subtitles){
    const disk=typeof subtitles==='string'
    for(const file of disk?fs.readdirSync(subtitles):Object.keys(subtitles)){
      if(!/^_(v00[0-6]|i000)\.srt$/i.test(file))continue
      const name='Resources/Videos/'+file.slice(0,-4).toLowerCase()+'.zsub'
      if(custom.has(name))throw Error('Duplicate SRT '+file)
      custom.set(name,cues(disk?fs.readFileSync(path.join(subtitles,file),'utf8'):subtitles[file]))
    }
    if(!custom.size)throw Error('No supported SRT files')
  }
  for(const [owner,{locale,files}] of Object.entries(packs)){
    for(const file of files){
      let {path:name,channel,sha256}=file
      const font=/\/FNT00[0-3][MT]\.bmp$/i.test(name)
      const language=font && selected.interface==='en'?selected.dialogue:selected[channel]
      if(language!==locale||custom.has(name))continue
      const source=path.join(staging,owner,name)
      if(fs.statSync(source).size>128*1024*1024)throw Error('Oversized source '+name)
      const data=fs.readFileSync(source)
      if(hash(data)!==sha256)throw Error('Source changed: '+owner+'/'+name)
      if(/\.bik$/i.test(name))add(name.slice(0,-4)+'.zza',track(data))
      else add(name,data)
    }
  }
  for(const [name,data] of custom)add(name,data)
  add('Configs/Localization/interface.txt',selected.interface+'\n')
  add('Configs/Localization/profile.json',JSON.stringify(selected,null,2))
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
  await JSZip.loadAsync(bytes,{checkCRC32:true})
  return {bytes,selected,count:seen.size}
}
async function build(staging,profile,output,subtitles){
  if(!output?.toLowerCase().endsWith('.zip'))throw Error('Specify a new ZIP file')
  const {bytes,selected,count}=await compile(staging,profile,subtitles)
  fs.writeFileSync(output,bytes,{flag:'wx'})
  return {selected,files:count,sha256:hash(bytes)}
}
module.exports={build,compile,cues,inventory,track}
if(require.main===module){
  const [staging,input,output,subtitles]=process.argv.slice(2)
  if(!staging)throw Error('node localize.cjs STAGING [profile.json output.zip [subtitle-folder]]')
  if(!input)console.log(inventory(staging))
  else build(staging,JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,'')),output,subtitles)
    .then(console.log).catch(e=>{console.error(e.message);process.exitCode=1})
}
