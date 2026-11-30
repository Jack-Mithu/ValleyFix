"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { AlertCircle, Loader2, Mail, MailCheck } from "lucide-react";
import type { ActionState } from "@/app/lib/action-state";
import { forgotPasswordAction } from "../actions";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-oxford-900 text-sm font-bold text-white transition hover:bg-oxford-700 disabled:opacity-60"
    >
      {pending && <Loader2 size={16} className="animate-spin" />}
      Send reset link
    </button>
  );
}

export default function ForgotForm() {
  const [state, action] = useActionState<ActionState, FormData>(forgotPasswordAction, null);

  if (state?.ok) {
    return (
      <div role="status" className="rounded-2xl bg-green-50 p-5 text-sm text-green-800">
        <MailCheck size={22} className="mb-2" />
        <p className="font-semibold">Check your inbox</p>
        <p className="mt-1">{state.message} The link works once and expires in 1 hour.</p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5">
      <div>
        <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-slate-700">Email address</label>
        <div className="relative">
          <Mail size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm text-oxford-900 outline-none focus:border-oxford-500 focus:ring-4 focus:ring-oxford-500/10"
          />
        </div>
      </div>
      {state && !state.ok && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-3.5 py-3 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" /> {state.message}
        </p>
      )}
      <Submit />
    </form>
  );
}
