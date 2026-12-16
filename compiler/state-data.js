'use strict';
const {createHash}=require('node:crypto');
const hash=data=>createHash('sha256').update(data).digest();
function checksum(data){
  let n=0x811c9dc5;
  for(const byte of data)n=Math.imul(n^byte,0x1000193);
  return n>>>0;
}
function position(bytes,save){
  return bytes.length===44&&bytes.toString('latin1',0,4)==='ZP01'&&
    checksum(save)===bytes.readUInt32LE(4)&&checksum(bytes.subarray(0,40))===bytes.readUInt32LE(40);
}
function inspect(bytes,save){
  const check=ok=>{if(!ok)throw Error('Invalid ZanZarah mod state.');};
  check(bytes.length>=72&&bytes.length<=1048576&&bytes.toString('latin1',0,4)==='ZMS1');
  const id=bytes.subarray(4,36);
  check(id.equals(save?hash(save):Buffer.alloc(32)));
  check(hash(Buffer.concat([id,bytes.subarray(68)])).equals(bytes.subarray(36,68)));
  let at=68;
  function number(){check(at+4<=bytes.length);at+=4;return bytes.readUInt32LE(at-4);}
  function text(token){
    const length=number();
    check(length<=(token?64:16384)&&at+length<=bytes.length);
    const raw=bytes.subarray(at,at+length);
    at+=length;
    const value=raw.toString('utf8');
    check(!value.includes('\0')&&Buffer.from(value).equals(raw)&&(!token||/^[a-z0-9._-]+$/.test(value)));
    return value;
  }
  const owners=new Map(),count=number();
  check(count<=256);
  for(let i=0;i<count;i++){
    const owner=text(true),version=number(),size=number(),keys=new Set();
    check(!owners.has(owner)&&version>0&&size<=1024);
    for(let j=0;j<size;j++){
      const key=text(true);
      check(!keys.has(key));keys.add(key);text(false);
    }
    owners.set(owner,{owner,version,keys:[...keys]});
  }
  check(at===bytes.length);
  return [...owners.values()];
}
module.exports={position,inspect};
