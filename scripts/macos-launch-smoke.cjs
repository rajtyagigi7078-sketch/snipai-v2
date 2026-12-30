const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
async function main(){
 const release=path.resolve(process.env.TEST_MOUNT || 'release-mac');
 const free=process.env.SNIP_MAC_EDITION==='free';
 const name=free?'Snip AI Free':'Snip AI';
 const directory=process.env.TEST_MOUNT ? '.' : fs.readdirSync(release).find(entry=>fs.existsSync(path.join(release,entry,name+'.app')));
 if(!directory)throw Error('Packaged Mac app is missing');
 const app=path.join(release,directory,name+'.app');
 const report=path.resolve('.build/mac-ui-smoke');fs.mkdirSync(report,{recursive:true});
 let launchError;
 const child=spawn(path.join(app,'Contents/MacOS',name),['--user-data-dir='+path.resolve('.build/mac-test-profile')],{env:{...process.env,SNIPAI_SMOKE_REPORT_DIR:report},stdio:'inherit'});
 child.on('error',error=>{launchError=error;});
 const exited=new Promise(resolve=>child.once('close',resolve));
 try{
  for(let i=0;i<150;i++){
   if(fs.existsSync(path.join(report,'electron-ui.png'))){const result=JSON.parse(fs.readFileSync(path.join(report,'ui-ready.json'),'utf8'));if(result.screen!=='workspace'||result.version!==require('../package.json').version||!result.packaged)throw Error('Unexpected packaged screen: '+JSON.stringify(result));console.log('PACKAGED_MAC_UI_PASS',result);return;}
   if(launchError)throw launchError;
   if(child.exitCode!==null||child.signalCode!==null)throw Error('Packaged app exited before UI was ready');
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
  const log=path.resolve('.build/mac-test-profile/desktop.log');
  if(fs.existsSync(log))console.error(fs.readFileSync(log,'utf8').slice(-1800));
  throw Error('Packaged Mac app did not capture a ready UI within 150 seconds');
 }finally{
  if(child.pid&&child.exitCode===null&&child.signalCode===null){
   child.kill('SIGTERM');
   const forceStop=setTimeout(()=>child.kill('SIGKILL'),5000);
   try{await exited;}finally{clearTimeout(forceStop);}
  }
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});
