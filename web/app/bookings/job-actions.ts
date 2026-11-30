"use server";

// Server Actions for work DURING a job: extra cost requests and before/after
// photos. Each checks the caller's role here, and the backend checks again
// (the backend is the real security boundary).
import { revalidatePath } from "next/cache";
import { ApiError, apiFetch } from "@/app/lib/admin-api";
import { getCurrentUser } from "@/app/lib/auth";
import type { ActionState } from "@/app/lib/action-state";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Please try again.";

async function hasRole(role: "customer" | "technician") {
  const user = await getCurrentUser();
  return user?.role === role;
}

/** A positive whole number from a form field, or null. */
function idFrom(value: FormDataEntryValue | null) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** "12.50", "£12.50", "1,200" -> 12.5 / 1200. Empty -> 0. Invalid -> NaN. */
function moneyFrom(value: FormDataEntryValue | null) {
  const text = String(value ?? "").replace(/[£,\s]/g, "");
  return text === "" ? 0 : /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : NaN;
}

// Every page that shows bookings: technician portal, customer bookings, admin.
function refreshBookingPages() {
  revalidatePath("/technician", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/admin/bookings");
}

// ----- Technician: ask for / withdraw an extra cost -----

export async function requestExtraChargeAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  if (!(await hasRole("technician"))) return { ok: false, message: "Technicians only." };
  const id = idFrom(form.get("id"));
  const reason = String(form.get("reason") ?? "").trim();
  const materialsCost = moneyFrom(form.get("materialsCost"));
  const labourCost = moneyFrom(form.get("labourCost"));

  if (!id) return { ok: false, message: "Booking not found." };
  if (Number.isNaN(materialsCost) || Number.isNaN(labourCost)) {
    return { ok: false, message: "Enter amounts like 12.50 (pounds and pence)." };
  }
  if (materialsCost + labourCost <= 0) {
    return { ok: false, message: "Enter a materials cost, a labour cost, or both." };
  }

  try {
    await apiFetch(`/bookings/${id}/extra-charges`, {
      method: "POST",
      body: JSON.stringify({ reason, materialsCost, labourCost }),
    });
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
  refreshBookingPages();
  return { ok: true, message: "Sent to the customer for approval." };
}

export async function withdrawExtraChargeAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  if (!(await hasRole("technician"))) return { ok: false, message: "Technicians only." };
  const id = idFrom(form.get("id"));
  const chargeId = idFrom(form.get("chargeId"));
  if (!id || !chargeId) return { ok: false, message: "Request not found." };

  try {
    await apiFetch(`/bookings/${id}/extra-charges/${chargeId}/withdraw`, { method: "POST" });
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
  refreshBookingPages();
  return { ok: true, message: "Request withdrawn." };
}

// ----- Customer: approve or decline -----

export async function respondExtraChargeAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  if (!(await hasRole("customer"))) return { ok: false, message: "Only the customer can answer this." };
  const id = idFrom(form.get("id"));
  const chargeId = idFrom(form.get("chargeId"));
  const decision = form.get("decision");
  const note = String(form.get("note") ?? "").trim();
  if (!id || !chargeId || (decision !== "approve" && decision !== "decline")) {
    return { ok: false, message: "Request not found." };
  }

  try {
    await apiFetch(`/bookings/${id}/extra-charges/${chargeId}/${decision}`, {
      method: "POST",
      body: JSON.stringify(decision === "decline" && note ? { note } : {}),
    });
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
  refreshBookingPages();
  return { ok: true, message: decision === "approve" ? "Extra cost approved." : "Extra cost declined." };
}

// ----- Technician: before / after photos -----

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** Called from the photo picker with an already-shrunk image. */
export async function uploadJobPhotoAction(form: FormData): Promise<ActionState> {
  if (!(await hasRole("technician"))) return { ok: false, message: "Technicians only." };
  const id = idFrom(form.get("id"));
  const kind = form.get("kind");
  const photo = form.get("photo");

  if (!id || (kind !== "BEFORE" && kind !== "AFTER")) return { ok: false, message: "Booking not found." };
  if (!(photo instanceof File) || photo.size === 0) return { ok: false, message: "Please choose a photo." };
  if (photo.size > MAX_PHOTO_BYTES) return { ok: false, message: "That photo is too large (4 MB maximum)." };

  const upload = new FormData();
  upload.append("kind", kind);
  upload.append("photo", photo, photo.name || "photo.jpg");

  try {
    await apiFetch(`/bookings/${id}/photos`, { method: "POST", body: upload });
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
  refreshBookingPages();
  return { ok: true, message: `${kind === "BEFORE" ? "Before" : "After"} photo added.` };
}

export async function deleteJobPhotoAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  if (!(await hasRole("technician"))) return { ok: false, message: "Technicians only." };
  const id = idFrom(form.get("id"));
  const photoId = idFrom(form.get("photoId"));
  if (!id || !photoId) return { ok: false, message: "Photo not found." };

  try {
    await apiFetch(`/bookings/${id}/photos/${photoId}`, { method: "DELETE" });
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
  refreshBookingPages();
  return { ok: true, message: "Photo removed." };
}
