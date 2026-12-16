const db=require('./db.cjs'),lang=require('./language.js')(db.api,db.dialog)
const list=db.scripts.map(({source,...meta})=>meta)
function run(name,{query='',id,source}={}){
 switch(name){
 case 'search_scripts':return list.filter(s=>JSON.stringify(s).toLowerCase().includes(query.toLowerCase())).slice(0,100)
 case 'read_script':{
  const s=db.scripts.find(s=>s.id===id)
  if(!s)throw Error('Unknown script ID')
  return {...s,...lang.analyze(s.source)}
 }
 case 'complete_command':return lang.complete(query).map(a=>({...a,signature:lang.signature(a)}))
 case 'analyze_script':return lang.analyze(source)
 case 'validate_script_mod':return Object.entries(db.native.compile(db.tables,JSON.parse(source))).map(([path,data])=>({path,bytes:data.length}))
 case 'lookup_dialogue':return db.dialog[query.toUpperCase().padStart(8,'0')]||null
 case 'ui_overview':return JSON.parse(require('fs').readFileSync(require('path').join(db.root,'Configs/ZanUI/Overview.json'),'utf8').replace(/^\uFEFF/,''))
 default:throw Error('Unknown tool')
 }
}
module.exports={run,db,list,lang}

