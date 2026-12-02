'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { uploadResume, resumeFileProblem, RESUME_MAX_MB } from '@/lib/upload-resume';
import { estimatedMinutes } from '@/lib/sitting-length';
import ConsentCheckbox from '@/components/ConsentCheckbox';
import CvUploadProblem from '@/components/CvUploadProblem';

export default function AssessInviteClient({
  token,
  companyName,
  candidateName,
  roleName,
  packageName,
  scenarioCount,
  platformName,
  resuming,
  uploadPrefix,
  consentStatement,
  consentVersion,
  consentRequired,
}: {
  token: string;
  companyName: string;
  candidateName: string;
  roleName: string | null;
  packageName: string | null;
  /** How many scenarios this sitting runs; null when it is already under way. */
  scenarioCount: number | null;
  platformName: string;
  resuming: boolean;
  /** Where this candidate's upload is allowed to land; checked server-side. */
  uploadPrefix: string;
  consentStatement: string;
  consentVersion: string;
  consentRequired: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [uploadProblem, setUploadProblem] = useState('');
  const [stage, setStage] = useState('');
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false);
  // Someone coming back to an assessment already in progress consented when
  // they started it, so asking again would be noise. If the server disagrees -
  // the only way it can is if there turned out to be no sitting to resume, in
  // which case this is a fresh start - the control is revealed rather than
  // leaving an error on screen with nothing to act on.
  const [needsConsent, setNeedsConsent] = useState(consentRequired && !resuming);

  function handleFile(f: File | null) {
    if (!f) return;
    const problem = resumeFileProblem(f);
    if (problem) {
      setError(problem);
      return;
    }
    setFile(f);
    setError('');
    setUploadProblem('');
  }

  async function begin({ withoutCv = false }: { withoutCv?: boolean } = {}) {
    setError('');
    setUploadProblem('');
    if (needsConsent && !consent) {
      setError('Please confirm the consent statement to continue.');
      return;
    }
    setLoading(true);

    // The resume goes straight to storage from here, so the request below
    // stays small whatever the file size. It is optional, so a failed upload
    // stops here with a choice rather than blocking the start.
    let resumeDocumentId: string | undefined;
    if (file && !withoutCv) {
      setStage('Uploading your resume…');
      try {
        const uploaded = await uploadResume(file, { prefix: uploadPrefix, inviteToken: token });
        resumeDocumentId = uploaded.documentId;
      } catch (err) {
        setUploadProblem(err instanceof Error ? err.message : 'Your CV could not be uploaded.');
        setLoading(false);
        setStage('');
        return;
      }
    }
    if (withoutCv) setFile(null);

    // The 45 seconds start here rather than before the upload, which on a slow
    // connection could use them all up before this request was even sent.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);

    try {
      setStage('Preparing your assessment…');
      const res = await fetch('/api/assess/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, resumeDocumentId, consentAccepted: consent }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      let json: { sessionId?: string; error?: string } = {};
      try {
        json = await res.json();
      } catch {
        // Fall through to the status-based message below.
      }

      if (res.status === 400 && json.error?.toLowerCase().includes('consent')) {
        setNeedsConsent(true);
      }
      if (!res.ok) throw new Error(json.error || `Could not start the assessment (HTTP ${res.status}).`);
      if (!json.sessionId) throw new Error('Assessment session could not be created.');

      router.push(`/assessment/${json.sessionId}`);
    } catch (err) {
      clearTimeout(timeout);
      if (err instanceof Error && err.name === 'AbortError') {
        setError('That took too long. Please check your connection and try again.');
      } else if (err instanceof TypeError) {
        setError('Network connection interrupted. Please try again.');
      } else {
        setError(err instanceof Error ? err.message : 'Something went wrong.');
      }
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#0B1220] text-[#F3F5FA] px-4 py-12 sm:py-16">
      <div className="max-w-xl mx-auto">
        <div className="text-center mb-8">
          <p className="text-[11px] text-[#5B6580] tracking-[0.1em] uppercase font-semibold">
            {platformName}
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-white mt-3 leading-snug">
            {companyName} invites you to take an assessment
            {roleName ? (
              <>
                {' '}for the <span className="text-[#5B8CFF]">{roleName}</span> position
              </>
            ) : null}
          </h1>
          <p className="text-[14px] text-[#97A2BE] mt-3">
            Hello {candidateName}.{' '}
            {packageName ? (
              <>
                Your assessment is <span className="text-white">{packageName}</span>.{' '}
              </>
            ) : null}
            Each scenario describes a situation and asks what you would do. There are no right
            answers, only choices.
          </p>
          {scenarioCount ? (
            <p className="mt-4 inline-flex flex-wrap items-center justify-center gap-x-2 rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-[13px] text-[#F3F5FA]">
              <span>
                {scenarioCount} scenario{scenarioCount === 1 ? '' : 's'}
              </span>
              <span aria-hidden className="text-[#5B6580]">·</span>
              <span>
                about {estimatedMinutes(scenarioCount).low}–{estimatedMinutes(scenarioCount).high}{' '}
                minutes
              </span>
            </p>
          ) : null}
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-300">
            {error}
          </div>
        )}

        {uploadProblem && (
          <CvUploadProblem
            message={uploadProblem}
            onRetry={() => begin()}
            onSkip={() => begin({ withoutCv: true })}
            skipLabel="Begin without my CV"
            disabled={loading}
          />
        )}

        {resuming && (
          <div className="mb-4 rounded-lg border border-[#5B8CFF]/30 bg-[#5B8CFF]/10 px-3.5 py-2.5 text-[13px] text-[#9DB9FF]">
            You have already started this assessment. Continuing will take you back to where you
            left off.
          </div>
        )}

        {!resuming && (
          <div className="bg-white/5 border border-white/10 rounded-2xl p-5 sm:p-7 backdrop-blur-md shadow-xl">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#5B8CFF] border-b border-white/10 pb-3 mb-4">
              Resume / CV
              <span className="ml-2 text-[10px] text-[#97A2BE] normal-case tracking-normal font-medium">
                optional
              </span>
            </h2>

            <div
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleFile(e.dataTransfer.files?.[0] ?? null);
              }}
              className={`border-2 border-dashed rounded-xl p-7 text-center cursor-pointer transition-all ${
                dragging ? 'border-[#5B8CFF] bg-[#5B8CFF]/5' : 'border-white/15 hover:border-white/25'
              }`}
            >
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
              />
              {file ? (
                <div className="flex items-center justify-center gap-3">
                  <div className="text-left min-w-0">
                    <p className="text-[13px] font-medium text-white truncate">{file.name}</p>
                    <p className="text-[12px] text-[#97A2BE]">
                      {(file.size / 1024).toFixed(0)} KB · ready
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFile(null);
                      setUploadProblem('');
                    }}
                    className="text-[#5B6580] hover:text-[#FF6B6B] transition-colors p-1"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-[13px] font-medium text-white">Drag your resume here</p>
                  <p className="text-[11.5px] text-[#5B6580] mt-1">
                    or click to browse — PDF or DOCX, up to {RESUME_MAX_MB} MB
                  </p>
                </>
              )}
            </div>

            <p className="text-[11px] text-[#5B6580] mt-3">
              Your resume is stored for {companyName} to read. It is not read by the assessment
              and does not affect your results.
            </p>
          </div>
        )}

        {needsConsent && (
          <div className="mt-5">
            <ConsentCheckbox
              statement={consentStatement}
              version={consentVersion}
              checked={consent}
              onChange={setConsent}
              disabled={loading}
            />
          </div>
        )}

        <button
          onClick={() => begin()}
          disabled={loading}
          className="w-full mt-6 bg-[#2E63F6] text-white text-[15px] font-semibold px-4 py-3.5 rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_4px_14px_rgba(46,99,246,0.4)] hover:bg-[#5B8CFF] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading
            ? stage || 'Preparing…'
            : resuming
              ? 'Continue assessment'
              : 'Begin assessment'}
        </button>
      </div>
    </main>
  );
}
