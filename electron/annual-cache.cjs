'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
module.exports=(base,product)=>{
 const root=path.join(base,'annual-access-v1');
 async function device(){
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const file=path.join(root,'device');
  try{await fs.writeFile(file,crypto.randomBytes(32),{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e}
  const k=await fs.readFile(file);
  if(k.length!==32)throw Error('Cannot open this device identity.');
  return k.toString('hex');
 }
 async function key(){return crypto.createHash('sha256').update(product+':cache:'+await device()).digest()}
 async function save(type,value){
  const n=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',await key(),n);
  c.setAAD(Buffer.from(type));
  const b=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
  const file=path.join(root,type),tmp=file+'.'+crypto.randomUUID();
  try{await fs.writeFile(tmp,Buffer.concat([n,c.getAuthTag(),b]),{flag:'wx',mode:0o600});await fs.rename(tmp,file)}
  finally{await fs.rm(tmp,{force:true})}
 }
 async function read(type){
  let b;
  try{b=await fs.readFile(path.join(root,type))}catch(e){if(e.code==='ENOENT')return null;throw e}
  const c=crypto.createDecipheriv('aes-256-gcm',await key(),b.subarray(0,12));
  c.setAAD(Buffer.from(type));c.setAuthTag(b.subarray(12,28));
  return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]).toString())
 }
 return {device,save,read}
}
