import {useCallback,useEffect,useState} from 'react';

type Update = {version:string;bytes:number};
type Status = {version:string;update:Update|null};

export function useAppUpdate() {
  const [status,setStatus]=useState<Status>();
  const [message,setMessage]=useState('');
  const [phase,setPhase]=useState<'check'|'install'>();
  const [progress,setProgress]=useState<number>();
  const check=useCallback(async(quiet=false)=>{
    if(!window.snipaiDesktop)return;
    if(!quiet){setPhase('check');setMessage('');}
    try{
      const data=await window.snipaiDesktop.invoke<Status>('check_app_update');
      setStatus(data);
      if(!quiet&&!data.update)setMessage('You’re up to date.');
    }catch{if(!quiet)setMessage('Could not check for updates. Try again later.');}
    finally{if(!quiet)setPhase(undefined);}
  },[]);
  useEffect(()=>{
    const timer=setTimeout(()=>void check(true),3000);
    const unsubscribe=window.snipaiDesktop?.on('app-update-progress',value=>setProgress(Number(value)));
    return ()=>{clearTimeout(timer);unsubscribe?.();};
  },[check]);
  async function install(){
    if(!status?.update||phase)return;
    setPhase('install');setProgress(undefined);setMessage('');
    try{
      const result=await window.snipaiDesktop?.invoke<{opened:string}>('install_app_update',{version:status.update.version});
      setMessage(result?.opened==='dmg'?'Download opened. Install the DMG when it finishes.':'Installer opened.');
    }catch(error){setMessage(error instanceof Error?error.message.replace(/^Error invoking remote method .*?: Error: /,''):String(error));}
    finally{setPhase(undefined);}
  }
  return {status,message,phase,progress,check,install};
}

export function AppUpdatePanel({state,busy}:{state:ReturnType<typeof useAppUpdate>;busy:boolean}){
  const {status,message,phase,progress,check,install}=state;
  return <section className="settings-card app-update-card">
    <div className="settings-card-title"><div><strong>App updates</strong><span>{status?.version ? `Installed version ${status.version}` : 'Check for the latest version of your edition.'}</span></div></div>
    {status?.update && <p>Version {status.update.version} available · {Math.round(status.update.bytes/1048576)} MB</p>}
    {phase==='install' && progress!==undefined && <progress aria-label="Update download progress" value={progress} max={100}/>}
    {message && <p role="status">{message}</p>}
    <button type="button" className="ghost-page-button" disabled={Boolean(phase)||busy&&!!status?.update}
      onClick={()=>void (status?.update?install():check())}>
      {phase==='check'?'Checking…':phase==='install'?'Preparing update…':status?.update?'Update':'Check for updates'}
    </button>
  </section>;
}
