const fs=require('node:fs'),path=require('node:path')
const native=require('./native.js')(require('./commands.json'),require('./language.js'))
const game=path.resolve(__dirname,'../..')
const root=process.env.ZAN_GAME || (fs.existsSync(path.join(game,native.filename(4)))?game:'G:/SteamLibrary/steamapps/common/ZanZarah')
const tables=Object.fromEntries([4,5,6].map(id=>[id,fs.readFileSync(path.join(root,native.filename(id)))]))
module.exports={...native.catalog(tables),tables,native,root,rows:id=>native.rows(tables[id])}
