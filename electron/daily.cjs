const fs=require('node:fs/promises'),path=require('node:path');
module.exports=function daily(dir,paid,clock=()=>new Date()){
  const file=path.join(dir,'daily-imports-v1.json');
  let tail=Promise.resolve();
  function check(use=false){
    const task=tail.then(async()=>{
      if(await paid())return {paid:true,remaining:null,generationsRemaining:null};
      const day=clock().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
      let record;
      try{record=JSON.parse(await fs.readFile(file,'utf8'))}
      catch(e){if(e.code!=='ENOENT')throw e}
      let count=record?.day===day?record.count:0;
      if(!Number.isInteger(count)||count<0||count>2)throw Error('Invalid daily usage');
      if(use){
        if(count>=2)throw Error('Both free imports used. Try after midnight IST or upgrade.');
        await fs.writeFile(file+'.tmp',JSON.stringify({day,count:++count}));
        await fs.rename(file+'.tmp',file);
      }
      return {paid:false,remaining:2-count,generationsRemaining:2-count};
    });
    tail=task.catch(()=>{});
    return task;
  }
  return {status:()=>check(),consume:()=>check(true)};
};
