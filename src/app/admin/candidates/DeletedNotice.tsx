"use client";

import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import type { DeleteOutcome } from "./delete-outcome";

/**
 * Says what deleting a candidate did with their CV file. The delete reports it,
 * and without this the page went straight back to the list, so nobody could
 * tell whether the file had actually left storage.
 */
export default function DeletedNotice({ files, removed, left }: DeleteOutcome) {
  const router = useRouter();
  const plural = files === 1 ? "their CV file" : `their ${files} CV files`;

  const dismiss = (
    <button
      type="button"
      onClick={() => router.replace("/admin/candidates")}
      className="ml-auto -mr-1 -mt-1 rounded-md p-1 text-current opacity-60 hover:opacity-100"
      aria-label="Dismiss"
    >
      <X className="h-4 w-4" />
    </button>
  );

  if (removed) {
    return (
      <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900">
        <p className="text-[13px] font-semibold">
          Candidate deleted.
          {files > 0 && (
            <span className="font-normal text-emerald-800">
              {" "}
              {files === 1 ? "Their CV file was" : `Their ${files} CV files were`} removed from storage.
            </span>
          )}
        </p>
        {dismiss}
      </div>
    );
  }

  return (
    <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-amber-900">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-amber-900">
          Candidate deleted, but {plural} could not be removed from storage.
        </p>
        <p className="text-[13px] text-amber-800 mt-1">
          {files === 1
            ? "It needs removing by hand. Its location, with * in place of the file's own name:"
            : "They need removing by hand. Their locations, with * in place of each file's own name:"}
        </p>
        {left.length > 0 && (
          <ul className="mt-1.5 space-y-0.5">
            {left.map((path) => (
              <li key={path} className="font-mono text-[12px] text-amber-900 break-all">
                {path}
              </li>
            ))}
          </ul>
        )}
      </div>
      {dismiss}
    </div>
  );
}
