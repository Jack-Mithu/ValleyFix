"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { AlertCircle, CheckCircle2, Loader2, LockKeyhole } from "lucide-react";
import type { ActionState } from "@/app/lib/action-state";
import { resetPasswordAction } from "../actions";

const input =
  "h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm text-oxford-900 outline-none focus:border-oxford-500 focus:ring-4 focus:ring-oxford-500/10";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-oxford-900 text-sm font-bold text-white transition hover:bg-oxford-700 disabled:opacity-60"
    >
      {pending && <Loader2 size={16} className="animate-spin" />}
      Reset password
    </button>
  );
}

export default function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState<ActionState, FormData>(resetPasswordAction, null);

  if (state?.ok) {
    return (
      <div role="status" className="rounded-2xl bg-green-50 p-5 text-sm text-green-800">
        <CheckCircle2 size={22} className="mb-2" />
        <p className="font-semibold">{state.message}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex rounded-xl bg-oxford-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-oxford-700"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="token" value={token} />
      {(["newPassword", "confirmPassword"] as const).map((name) => (
        <div key={name}>
          <label htmlFor={name} className="mb-1.5 block text-sm font-semibold text-slate-700">
            {name === "newPassword" ? "New password" : "Confirm new password"}
          </label>
          <div className="relative">
            <LockKeyhole size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input id={name} name={name} type="password" required minLength={8} maxLength={72} autoComplete="new-password" className={input} />
          </div>
          {name === "newPassword" && (
            <p className="mt-1.5 text-xs text-slate-500">At least 8 characters (10 for admin accounts).</p>
          )}
        </div>
      ))}
      {state && !state.ok && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-3 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>
            {state.message}{" "}
            {state.message.includes("expired") && (
              <Link href="/forgot-password" className="font-semibold underline">Request a new link</Link>
            )}
          </span>
        </p>
      )}
      <Submit />
    </form>
  );
}
