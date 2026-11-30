"use client";

import { useRef, useState, useTransition } from "react";
import { AlertCircle, Camera, CheckCircle2, Loader2 } from "lucide-react";
import type { ActionState } from "@/app/lib/action-state";
import { uploadJobPhotoAction } from "./job-actions";

const MAX_SIDE = 1600; // pixels: plenty for showing the work, small to upload
const QUALITY = 0.82;

/**
 * Shrinks a phone photo to a JPEG of at most 1600px before uploading, so a
 * 6 MB camera photo becomes a few hundred KB (faster on mobile data, and
 * under the upload limit). Falls back to the original file if the browser
 * can't decode it; the server then checks it as usual.
 */
async function shrink(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

export default function PhotoUploader({ bookingId, kind }: { bookingId: number; kind: "BEFORE" | "AFTER" }) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<ActionState>(null);
  const label = kind === "BEFORE" ? "Add before photo" : "Add after photo";

  function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const chosen = Array.from(files);
    setState(null);

    startTransition(async () => {
      let added = 0;
      for (const file of chosen) {
        const form = new FormData();
        form.append("id", String(bookingId));
        form.append("kind", kind);
        form.append("photo", await shrink(file));
        const result = await uploadJobPhotoAction(form);
        if (!result?.ok) {
          setState(result);
          break;
        }
        added++;
      }
      if (added > 0) {
        setState((current) =>
          current && !current.ok ? current : { ok: true, message: `${added} photo${added === 1 ? "" : "s"} added.` },
        );
      }
      if (input.current) input.current.value = "";
    });
  }

  return (
    <div>
      <label
        className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-oxford-900 transition hover:bg-slate-50 ${
          pending ? "pointer-events-none opacity-60" : ""
        }`}
      >
        {pending ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
        {pending ? "Uploading…" : label}
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          disabled={pending}
          onChange={(e) => upload(e.target.files)}
        />
      </label>
      {state && (
        <p
          role="status"
          className={`mt-2 flex items-start gap-2 text-xs ${state.ok ? "text-green-800" : "text-red-700"}`}
        >
          {state.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
          {state.message}
        </p>
      )}
    </div>
  );
}
