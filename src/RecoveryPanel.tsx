import {Component, useEffect, useState, type ReactNode} from 'react';
import {invoke} from './lib/desktop';

export function liveFailure(message: string) {
 const firstLine = message.split(/\r?\n/, 1)[0].replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
 return /^(Stream not started|Replay still processing|Active live stream|Replay duration unavailable|Live stream not found|Stream status unavailable|YouTube sign-in check|YouTube rate limit|Stream unavailable|Stream verification failed|Replay signals unavailable|No highlight moments found|Replay window download failed|Live capture failed|No live moments captured|Live timeline recovery failed): (.+)$/.exec(firstLine);
}

export function errorCause(message:string){
 const live = liveFailure(message);
 if (live) return live[2];
 const firstLine = message.split(/\r?\n/, 1)[0];
 if (/^(INPUT_(?:NO_AUDIO|TOO_SHORT|UNREADABLE|LOGO)|ASR_(?:NO_UNUSED|NO_SPEECH|NO_WORDS|NO_MOMENTS)|OUTPUT_INVALID):/.test(firstLine)) return firstLine.replace(/^[A-Z_]+:\s*/, '');
 if (/ENOSPC|disk full|no space left|not enough.*space/i.test(message)) return 'The output drive ran out of space while saving clips. Free space on that drive and retry.';
 if (firstLine.startsWith('OUTPUT_UNWRITABLE:')) return 'Snip AI could not create or write to the output folder. Check access to Downloads / Snip AI Clips.';
 if (/^(File not found:|Choose a local file|Unsupported file format|Select two split-screen regions|Invalid split-screen selection|The trimmed video is shorter|Trim end must|Choose a supported|Choose between|Choose a clip length|Unsupported caption template)/i.test(firstLine)) return firstLine;
 if (/could not write the processing log/i.test(firstLine)) return 'Snip AI could not write the processing log in the output folder. Check storage and folder access.';
 if (/no word-level caption timings|invalid word timing/i.test(message)) return 'The selected clip could not be captioned because its word timings were missing or invalid. Try another range or choose None for captions.';
 if (/bundled caption font not found|no bundled font mapping/i.test(message)) return 'A font required by this caption style is missing. Choose a different caption style.';
 if (/stopped advancing|stopped reporting progress|exceeded its time limit|one-hour render limit/i.test(message)) return 'A local video processing step stopped making progress. Try a shorter source range or simpler render settings.';
 if (/^EXTRACT AUDIO WINDOW failed/i.test(firstLine)) return 'The video has an audio track, but Snip AI could not decode it. Try a playable MP4 with AAC audio.';
 if (/^WHISPER TRANSCRIPTION failed/i.test(firstLine) && !/RUNTIME_DEPENDENCY|3221225477|missing DLL/i.test(message)) return 'The local speech engine failed while transcribing this video. Try the matching audio language or a shorter range.';
 if (/^VIDEO RENDER failed/i.test(firstLine)) return 'FFmpeg could not render any selected clips. Check the split-screen crops and caption or logo settings.';
 if(/dynamically imported module|module script|Loading chunk|Failed to fetch.*module/i.test(message))return 'A screen module could not load. The app may have updated while open. Restart Snip AI to load the current build.';
 if(/This video is unavailable|Video unavailable|Private video/i.test(message))return 'YouTube could not provide this video. Check that the link opens for you, or import a local video file.';
 if(/network|fetch|offline|429/i.test(firstLine))return 'The service could not respond. Check your connection; rate limits may need time before retrying.';
 if(/permission|access.*denied|EPERM|EACCES/i.test(message))return 'Windows blocked access. Choose a file and output folder you can access.';
 if(/no speech|no audio|no playable|unsupported|invalid.*video/i.test(message))return 'The selected media cannot be processed with these settings. Choose a supported video with clear speech.';
 if(/(?:No usable spoken moments|No clear spoken voice|Voice was detected|No unused clips met the quality threshold|Word timestamps are missing|The selected video is shorter)/i.test(message))return message;
 if(/disk full|ENOSPC|no space left|not enough.*space/i.test(message))return 'There may not be enough free storage. Free space on the output drive before retrying.';
 if(/license|activation|\b(?:invalid|expired|revoked) key\b|\blicen[cs]e key\b/i.test(message))return 'Check your activation key and connection. Resetting the workspace does not change license eligibility.';
 if(/RUNTIME_DEPENDENCY:|missing DLL|3221225477/i.test(message))return 'The local processing engine could not start or stopped unexpectedly. See the technical details for the engine that failed.';
 if(/already running|still stopping/i.test(message))return 'Another media task is still active. Wait for that task to finish stopping, then retry.';
 if (/^Process failed \(/.test(firstLine)) {
   const engineReason = message.split(/\r?\n/).find(line =>
     /^(?:[A-Za-z]+Error:|Error (?:opening|while|initializing)|Output file does not contain)/.test(line.trim())
   );
   if (engineReason) return engineReason.trim();
 }
 return firstLine.replace(/ Full log:.*$/, '') || 'Snip AI did not receive an error reason from the processing engine.';
}

export function RecoveryActions(){
 const [busy,setBusy]=useState(''),[note,setNote]=useState('');
 async function run(kind:'restart'|'runtime'){
  setBusy(kind);setNote('');
  try{await invoke(kind==='restart'?'reset_workspace':'repair_runtime');if(kind==='runtime')setNote('Runtime repair completed. Retry your action.');}
  catch(reason){setNote(`Recovery could not finish: ${String(reason)}. Close and reopen Snip AI; reinstall if bundled files are missing.`);}
  finally{setBusy('');}
 }
 return <div className="recovery-actions"><div><button type="button" disabled={!!busy} onClick={()=>void run('restart')}>{busy==='restart'?'Restarting…':'Fix & restart'}</button><button type="button" disabled={!!busy} onClick={()=>void run('runtime')}>{busy==='runtime'?'Repairing…':'Repair runtime'}</button></div><small>Stops active tasks and clears the current unsaved workspace. Saved videos, history and activation stay safe.</small>{note&&<p role="status">{note}</p>}</div>;
}

export default function RecoveryPanel({message,title='This action needs attention',unexpected=false}:{message:string;title?:string;unexpected?:boolean}){
 return <section className="recovery-panel" role="alert"><strong>{title}</strong><p>{errorCause(message)}</p>{unexpected&&<RecoveryActions/>}<details><summary>Technical details</summary><pre>{message}</pre></details></section>;
}

export class AppErrorBoundary extends Component<{children:ReactNode},{error:string}>{
 state={error:''};
 static getDerivedStateFromError(error:Error){return {error:error.message||'The screen could not load.'};}
 render(){return this.state.error?<main className="recovery-fallback"><RecoveryPanel unexpected title="The screen could not load" message={this.state.error}/></main>:this.props.children;}
}

export function UnexpectedErrorNotice(){
 const [error,setError]=useState('');
 useEffect(()=>{const rejection=(event:PromiseRejectionEvent)=>setError(String(event.reason?.message||event.reason||'Unexpected background error'));window.addEventListener('unhandledrejection',rejection);return()=>window.removeEventListener('unhandledrejection',rejection);},[]);
 return error?<aside className="recovery-notice"><button type="button" aria-label="Dismiss error" onClick={()=>setError('')}>×</button><RecoveryPanel unexpected message={error}/></aside>:null;
}
