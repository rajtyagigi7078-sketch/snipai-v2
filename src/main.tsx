import React, { useCallback, useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import {AppErrorBoundary,UnexpectedErrorNotice} from './RecoveryPanel';
import LicenseActivationScreen from "./LicenseActivationScreen";
import { KeyRound, LockKeyhole, X } from "lucide-react";
import { getFreePlan, getStoredLicenseState, prepareLegacyDevice, activateLifetimeLicense, UPGRADE_LABEL, type FreePlan } from "./lib/license";
import { openUrl } from "./lib/desktop";
import "./free-plan.css";
import "./refinement.css";
import "./creative.css";
import "./preview-workspace.css";
import "./generation-layout.css";
import "./ui-polish.css";
import "./CompactWorkspace.css";
import "./editor-layout.css";
import "./studio-dark.css";
import "./reference-studio.css";

function LoadingScreen() {
  return <div className="studio-startup" role="status"><img src="./snip-logo-mark.png" alt=""/><span>Opening your studio</span><i/></div>;
}

function UpgradeDialog({ onClose, onActivated }: { onClose: () => void; onActivated: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="free-upgrade-dialog" aria-labelledby="upgrade-title" onClose={onClose}>
    <button className="free-upgrade-close" type="button" aria-label="Close upgrade" disabled={busy} onClick={onClose}><X size={18}/></button>
    <LockKeyhole size={24} aria-hidden="true"/>
    <h2 id="upgrade-title">{UPGRADE_LABEL}</h2>
    <p>Get the Preview editor, all typography captions and unlimited link imports and generations with one lifetime purchase.</p>
    <button className="free-upgrade-primary" type="button" onClick={() => void openUrl("https://snipai.co.in/product.html?product=snip-ai").catch(reason => setError(String(reason)))}>Get Snip AI for ₹99 ↗</button>
    <form onSubmit={async event => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try { await activateLifetimeLicense(key); await onActivated(); }
      catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
      finally { setBusy(false); }
    }}>
      <label htmlFor="free-upgrade-key">Already have a key?</label>
      <input id="free-upgrade-key" value={key} onChange={event => setKey(event.target.value)} placeholder="SNIP-AI-XXXXX-XXXXX-XXXXX" autoComplete="off" required disabled={busy}/>
      <button type="submit" disabled={busy || !key.trim()}><KeyRound size={15}/> {busy ? "Activating…" : "Activate key"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </dialog>;
}

function Root() {
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(false);
  const [plan, setPlan] = useState<FreePlan | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const refreshPlan = useCallback(async () => {
    const current = await getFreePlan().catch(() => null);
    setPlan(current);
    setActive(current?.paid ?? getStoredLicenseState().active);
  }, []);
  useEffect(() => {
    const refresh = () => { void refreshPlan(); };
    window.addEventListener("snip-license-changed", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("snip-license-changed", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshPlan]);
  useEffect(() => {
    // This app now activates directly with a Snip Store key. Remove any
    // Supabase Auth session left by older email/password/OTP builds.
    try {
      const projectRef = new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split(".")[0];
      localStorage.removeItem(`sb-${projectRef}-auth-token`);
      localStorage.removeItem(`sb-${projectRef}-auth-token-code-verifier`);
    } catch { /* keep app startup available if local storage is unavailable */ }
    void prepareLegacyDevice().then(refreshPlan).finally(() => setLoading(false));
  }, [refreshPlan]);
  useEffect(()=>{if(!loading)window.snipaiDesktop?.reportUiReady?.(active || plan ? 'workspace' : 'activation');},[loading,active,plan !== null]);
  if (loading) return <LoadingScreen />;
  if (!active && !plan) return <LicenseActivationScreen onLicenseActivated={() => setActive(true)} />;
  return <>
    <App freePlan={plan && !plan.paid ? plan : null} onUpgrade={() => setUpgradeOpen(true)} onRefreshPlan={refreshPlan} />
    {upgradeOpen && <UpgradeDialog onClose={() => setUpgradeOpen(false)} onActivated={async () => { await refreshPlan(); setUpgradeOpen(false); }} />}
  </>;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode><AppErrorBoundary><Root /><UnexpectedErrorNotice/></AppErrorBoundary></React.StrictMode>,
);
