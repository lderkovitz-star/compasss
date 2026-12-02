'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type Pkg = { id: string; name: string };
type SavedContext = { id: string; title: string };

export default function InviteGenerator({
  packages,
  savedContexts,
  defaultPackageId,
  seats,
}: {
  packages: Pkg[];
  savedContexts: SavedContext[];
  defaultPackageId: string | null;
  /** Null when this account has no seat limit. */
  seats: { used: number; limit: number | null; remaining: number | null } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** Held in state only — the link is returned once and never listed again. */
  const [generated, setGenerated] = useState<{ name: string; url: string } | null>(null);
  const [useSaved, setUseSaved] = useState(savedContexts.length > 0);

  const [form, setForm] = useState({
    candidateName: '',
    candidateEmail: '',
    packageId: defaultPackageId ?? '',
    sessionDepth: '',
    // Starts empty on purpose: defaulting to the last saved role is how a
    // rushed employer attached the wrong job description to a candidate.
    jobContextId: '',
    jobTitle: '',
    jobDescription: '',
  });

  function reset() {
    setForm({
      candidateName: '',
      candidateEmail: '',
      packageId: defaultPackageId ?? '',
      sessionDepth: '',
      jobContextId: '',
      jobTitle: '',
      jobDescription: '',
    });
    setError('');
  }

  async function generate() {
    setError('');
    if (!form.candidateName.trim()) return setError('Candidate name is required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.candidateEmail.trim())) {
      return setError('A valid candidate email is required.');
    }
    if (useSaved ? !form.jobContextId : !form.jobTitle.trim()) {
      return setError(useSaved ? 'Select a role.' : 'A role title is required.');
    }

    setBusy(true);
    try {
      const res = await fetch('/api/portal/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateName: form.candidateName,
          candidateEmail: form.candidateEmail,
          packageId: form.packageId || undefined,
          // Explicit null, not undefined: it means "run the whole pack", and
          // the API would otherwise fall back to the platform default.
          sessionDepth: form.sessionDepth ? Number(form.sessionDepth) : null,
          ...(useSaved
            ? { jobContextId: form.jobContextId }
            : { jobTitle: form.jobTitle, jobDescription: form.jobDescription }),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not generate the link.');

      setGenerated({ name: form.candidateName.trim(), url: json.url });
      setOpen(false);
      reset();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  // A limit the employer cannot see is a limit they discover by being refused,
  // so it is stated next to the button that spends it.
  const atLimit = seats?.limit != null && seats.remaining === 0;

  return (
    <>
      <div className="flex flex-col items-stretch sm:items-end gap-1">
        <button
          onClick={() => {
            setOpen(true);
            setGenerated(null);
          }}
          disabled={atLimit}
          title={atLimit ? 'No candidate seats remain on this account.' : undefined}
          className="bg-blue-600 text-white text-[13px] font-semibold px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-blue-600 min-h-[44px]"
        >
          Generate Candidate Assessment Link
        </button>
        {seats?.limit != null && (
          <p className={`text-[11.5px] ${atLimit ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>
            {atLimit
              ? `All ${seats.limit} candidate seats are in use — withdraw an unused invitation to free one.`
              : `${seats.remaining} of ${seats.limit} candidate seats remaining`}
          </p>
        )}
      </div>

      {/* The link is shown once; make that unmissable. */}
      {generated && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6">
            <h3 className="font-semibold text-slate-900">
              Assessment link for {generated.name}
            </h3>
            <p className="text-sm text-slate-600 mt-1">
              No email is sent, so copy this link and send it to the candidate yourself. It opens
              their assessment directly — they will not be asked for their name or email, and they
              cannot see the role requirements you attached.
            </p>
            <div className="flex items-center gap-2 mt-4">
              <code className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded font-mono text-xs text-slate-900 break-all">
                {generated.url}
              </code>
              <button
                className="text-[13px] font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
                onClick={() => navigator.clipboard.writeText(generated.url)}
              >
                Copy
              </button>
            </div>
            <div className="flex justify-end mt-5">
              <button
                className="text-[13px] font-medium text-slate-600 hover:text-slate-900 px-3 py-1.5"
                onClick={() => setGenerated(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 my-8">
            <h3 className="font-semibold text-slate-900">Generate candidate assessment link</h3>
            <p className="text-[13px] text-slate-600 mt-1">
              You get a link to send to the candidate yourself, by email or any message. No email
              is sent for you.
            </p>

            {error && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">
                {error}
              </div>
            )}

            <div className="grid gap-4 mt-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-medium text-slate-600 mb-1">
                    Candidate full name
                  </label>
                  <input
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                    value={form.candidateName}
                    onChange={(e) => setForm((f) => ({ ...f, candidateName: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-slate-600 mb-1">
                    Candidate email
                  </label>
                  <input
                    type="email"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                    value={form.candidateEmail}
                    onChange={(e) => setForm((f) => ({ ...f, candidateEmail: e.target.value }))}
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Used to identify the candidate. Nothing is emailed: you send the link yourself.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-slate-600 mb-1">
                  Scenario package
                </label>
                <select
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                  value={form.packageId}
                  onChange={(e) => setForm((f) => ({ ...f, packageId: e.target.value }))}
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-slate-600 mb-1">
                  Assessment length
                </label>
                <select
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                  value={form.sessionDepth}
                  onChange={(e) => setForm((f) => ({ ...f, sessionDepth: e.target.value }))}
                >
                  <option value="">Full pack — every scenario it contains</option>
                  <option value="5">Quick screen — 5 scenarios</option>
                  <option value="10">Short — 10 scenarios</option>
                  <option value="25">Standard — 25 scenarios</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Set per link. A pack with fewer scenarios than this simply runs all of them.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[12px] font-medium text-slate-600">
                    Job context
                  </label>
                  {savedContexts.length > 0 && (
                    <button
                      type="button"
                      className="text-[12px] text-blue-600 hover:text-blue-700"
                      onClick={() => setUseSaved((v) => !v)}
                    >
                      {useSaved ? 'Paste a new description' : 'Use a saved role'}
                    </button>
                  )}
                </div>

                {useSaved ? (
                  <select
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                    value={form.jobContextId}
                    onChange={(e) => setForm((f) => ({ ...f, jobContextId: e.target.value }))}
                  >
                    <option value="" disabled>
                      Choose a saved role…
                    </option>
                    {savedContexts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <input
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Role title, e.g. Chief Operating Officer"
                      value={form.jobTitle}
                      onChange={(e) => setForm((f) => ({ ...f, jobTitle: e.target.value }))}
                    />
                    <textarea
                      rows={6}
                      className="w-full mt-2 px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                      placeholder="Paste the job description here. The candidate never sees this — it is bundled with their assessment for the evaluation."
                      value={form.jobDescription}
                      onChange={(e) => setForm((f) => ({ ...f, jobDescription: e.target.value }))}
                    />
                  </>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-6">
              <button
                className="text-[13px] font-medium text-slate-600 hover:text-slate-900 px-3 py-2"
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                className="bg-blue-600 text-white text-[13px] font-semibold px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                onClick={generate}
                disabled={busy}
              >
                {busy ? 'Generating…' : 'Generate link'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
