"use server";

import { getBackendUrl } from "@/app/lib/auth";
import type { ActionState } from "@/app/lib/action-state";

// Public actions (no login): asking for a reset link, and using it.

async function post(path: string, body: object) {
  const response = await fetch(`${getBackendUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  const message = Array.isArray(data.message) ? data.message.join(". ") : data.message;
  return { ok: response.ok, message: typeof message === "string" ? message : "" };
}

export async function forgotPasswordAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const email = String(form.get("email") ?? "").trim();
  if (!email) return { ok: false, message: "Please enter your email address." };
  try {
    const result = await post("/auth/forgot-password", { email });
    // The backend replies the same way whether or not the account exists.
    return result.ok
      ? { ok: true, message: result.message }
      : { ok: false, message: result.message || "Please enter a valid email address." };
  } catch {
    return { ok: false, message: "Unable to reach ValleyFix. Please try again." };
  }
}

export async function resetPasswordAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "");
  const newPassword = String(form.get("newPassword") ?? "");
  const confirm = String(form.get("confirmPassword") ?? "");
  if (newPassword !== confirm) return { ok: false, message: "The new passwords don't match." };

  try {
    const result = await post("/auth/reset-password", { token, newPassword });
    return result.ok
      ? { ok: true, message: result.message }
      : { ok: false, message: result.message || "Unable to reset your password." };
  } catch {
    return { ok: false, message: "Unable to reach ValleyFix. Please try again." };
  }
}
