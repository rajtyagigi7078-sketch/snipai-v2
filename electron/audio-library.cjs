const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const stock=[['Drift','Music'],['Pop','SFX'],['Spark','SFX']];
async function library(root,cache,origin,remote=false) {
  await fs.mkdir(cache,{recursive:true});
  if(!remote)return Promise.all(stock.map(async ([name,kind])=>{
    const file=name+'.wav',dest=path.join(cache,file);
    await fs.copyFile(path.join(root,'dist','audio',file),dest,1).catch(e=>{if(e.code!=='EEXIST')throw e});
    return {kind,path:dest};
  }));
  if(!origin)return [];
  const base=new URL(origin);
  if(base.protocol!=='https:')throw Error('HTTPS required');
  const get=async(file,limit)=>{
    const res=await fetch(new URL(file,base),{redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!res.ok)throw Error('Library unavailable');
    let size=0;const chunks=[];
    for await(const chunk of res.body){size+=chunk.length;if(size>limit)throw Error('Asset too large');chunks.push(chunk)}
    return Buffer.concat(chunks);
  };
  const list=JSON.parse((await get('/audio/catalog.json',65536)).toString());
  const tracks=[];
  for(const item of list.slice(0,10)){
    const {file,kind,sha256}=item;
    if(!/^[a-zA-Z0-9_-]{1,64}\.mp3$/.test(file)||!['Music','SFX'].includes(kind)||!/^[a-f0-9]{64}$/.test(sha256))throw Error('Invalid catalog');
    const dest=path.join(cache,sha256,file);
    await fs.mkdir(path.dirname(dest),{recursive:true});
    const valid=b=>createHash('sha256').update(b).digest('hex')===sha256;
    if(!valid(await fs.readFile(dest).catch(()=>Buffer.alloc(0)))){
      const data=await get('/audio/'+file,8*1024*1024);
      if(!valid(data))throw Error('Audio integrity check failed');
      const tmp=dest+randomUUID();await fs.writeFile(tmp,data);await fs.rename(tmp,dest);
    }
    tracks.push({kind,path:dest});
  }
  return tracks;
}
module.exports=library;
