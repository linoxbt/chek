import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentAccount, useDAppKit } from "@mysten/dapp-kit-react";
import { config } from "../lib/config.ts";
import { chainIds, explorerObj, explorerTx, reader, short } from "../lib/app.ts";
import { parseAttestation, parsePcrs, registerEnclaveTx, updatePcrsTx } from "../lib/admin.ts";
import { Copy, ErrorBox, Field } from "../components/bits.tsx";
import { Empty, Skeleton } from "../components/states.tsx";
import { Dot, StatusWord } from "../components/ui.tsx";

const PLACEHOLDER = "f".repeat(96);

function useSign() {
  const dAppKit = useDAppKit();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<{ digest: string; created: string[] } | null>(null);
  async function sign(tx: Parameters<typeof dAppKit.signAndExecuteTransaction>[0]["transaction"]) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await dAppKit.signAndExecuteTransaction({ transaction: tx });
      if (res.$kind === "FailedTransaction") throw new Error(res.FailedTransaction.status.error?.message ?? "The transaction failed.");
      setDone({ digest: res.Transaction.digest, created: res.Transaction.effects.changedObjects.filter((o) => o.idOperation === "Created").map((o) => o.objectId) });
      await qc.invalidateQueries();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return { sign, busy, error, done };
}

export function Admin() {
  const account = useCurrentAccount();
  const caps = useQuery({ queryKey: ["admin-caps", account?.address], enabled: !!account && !config.demo, queryFn: () => reader.adminCaps(account!.address) });
  const ec = useQuery({ queryKey: ["enclave-config"], enabled: !config.demo, queryFn: () => reader.enclaveConfig() });
  const [pcrText, setPcrText] = useState("");
  const [attText, setAttText] = useState("");
  const pcrs = pcrText ? parsePcrs(pcrText) : null;
  const att = attText ? parseAttestation(attText) : null;
  const update = useSign();
  const register = useSign();

  if (config.demo) return <div className="page"><Empty title="Admin tools work on a live network">Switch off demo mode to use them.</Empty></div>;
  const placeholder = ec.data?.pcrs.every((p) => p === PLACEHOLDER);

  return (
    <div className="page admin">
      <div className="page-head">
        <div>
          <h1 className="app-title">Admin</h1>
          <p className="dim">Owner tools for this deployment on Sui {config.network}. Each action is a transaction you sign with your wallet.</p>
        </div>
      </div>

      <section className="card">
        <header className="card-head"><span className="mono-label">Deployment</span><span className="mono-label">{config.network}</span></header>
        <dl className="kv">
          <dt>Package</dt><dd className="mono"><a href={explorerObj(config.packageId)}>{config.packageId}</a></dd>
          <dt>Enclave config</dt>
          <dd className="mono">
            <a href={explorerObj(config.enclaveConfigId)}>{short(config.enclaveConfigId)}</a>
            {ec.data ? <> · version {ec.data.version} · {placeholder ? <StatusWord tone="warn">placeholder PCRs</StatusWord> : <StatusWord tone="ok">release PCRs</StatusWord>}</> : <Skeleton h={12} w={160} />}
          </dd>
          <dt>Your wallet</dt>
          <dd className="mono">
            {account ? short(account.address) : "not connected"}
            {caps.data && (
              <>
                {" · "}
                {caps.data.pcrAdmin ? <StatusWord tone="ok">holds PcrAdmin</StatusWord> : <StatusWord tone="idle">no PcrAdmin</StatusWord>}
                {" · "}
                {caps.data.adminCap ? <StatusWord tone="ok">holds AdminCap</StatusWord> : <StatusWord tone="idle">no AdminCap</StatusWord>}
              </>
            )}
          </dd>
        </dl>
      </section>

      <section className="card admin-step">
        <header className="card-head"><span className="mono-label"><em>01</em> Set the enclave's real PCRs</span><span className="mono-label">PcrAdmin only</span></header>
        <p className="dim small">
          Paste <code>out/nitro.pcrs</code> from your release build (<code>make ENCLAVE_APP=chek</code>). This bumps the enclave config's version: giveaways
          created before it stay pinned to the old version and refund after their 48 h window, so do it before opening real giveaways.
        </p>
        <Field label="out/nitro.pcrs">
          <textarea rows={4} className="mono" value={pcrText} onChange={(e) => setPcrText(e.target.value)} placeholder={"PCR0=…\nPCR1=…\nPCR2=…"} spellCheck={false} />
        </Field>
        {pcrs && !pcrs.ok && <p className="error small">{pcrs.error}</p>}
        {pcrs?.ok && <p className="ok small mono"><Dot /> 3 release PCRs read: {pcrs.pcrs.pcr0.slice(0, 12)}… / {pcrs.pcrs.pcr1.slice(0, 12)}… / {pcrs.pcrs.pcr2.slice(0, 12)}…</p>}
        {!account ? (
          <p className="dim small">Connect the wallet that holds PcrAdmin.</p>
        ) : caps.data && !caps.data.pcrAdmin ? (
          <p className="dim small">This wallet doesn't hold PcrAdmin. It was sent to the admin address at deployment.</p>
        ) : (
          <button type="button" className="btn coral" disabled={!pcrs?.ok || update.busy || !caps.data?.pcrAdmin} onClick={() => pcrs?.ok && caps.data?.pcrAdmin && void update.sign(updatePcrsTx(chainIds.packageId, caps.data.pcrAdmin, chainIds.enclaveConfigId, pcrs.pcrs))}>
            {update.busy ? "Confirm in your wallet…" : "Update PCRs"}
          </button>
        )}
        {update.error !== null && <ErrorBox error={update.error} />}
        {update.done && <p className="ok small">Updated in <a href={explorerTx(update.done.digest)}>{short(update.done.digest)}</a>. Next: register the enclave.</p>}
      </section>

      <section className="card admin-step">
        <header className="card-head"><span className="mono-label"><em>02</em> Register the running enclave</span><span className="mono-label">any wallet · pays gas</span></header>
        <p className="dim small">
          On your machine run <code>curl http://&lt;enclave-ip&gt;:3000/get_attestation</code> and paste the output. Sui checks the attestation against AWS's
          root certificate and the PCRs above, on-chain, before it registers the enclave's signing key.
        </p>
        <Field label="Attestation (output of /get_attestation)">
          <textarea rows={4} className="mono" value={attText} onChange={(e) => setAttText(e.target.value)} placeholder='{"attestation":"8444a101…"}' spellCheck={false} />
        </Field>
        {att && !att.ok && <p className="error small">{att.error}</p>}
        {!account ? (
          <p className="dim small">Connect any wallet with a little SUI for gas.</p>
        ) : (
          <button type="button" className="btn coral" disabled={!att?.ok || register.busy || placeholder} onClick={() => att?.ok && void register.sign(registerEnclaveTx(chainIds.packageId, chainIds.enclaveConfigId, att.hex))}>
            {register.busy ? "Confirm in your wallet…" : "Register enclave"}
          </button>
        )}
        {placeholder && <p className="hint">Set the real PCRs first: no attestation can match the placeholder.</p>}
        {register.error !== null && <ErrorBox error={register.error} />}
        {register.done && (
          <div className="ok small">
            <p>Registered in <a href={explorerTx(register.done.digest)}>{short(register.done.digest)}</a>.</p>
            {register.done.created.map((id) => (
              <p key={id} className="mono">Enclave object: {id} <Copy text={id} label="Copy" /></p>
            ))}
            <p className="dim">Set this as <code>ENCLAVE_ID</code> on the runner, with <code>ENCLAVE_URL</code> and the same <code>ENCLAVE_HMAC_KEY</code> as in the AWS secret.</p>
          </div>
        )}
      </section>
    </div>
  );
}
