// Work done DURING a job: price breakdown, extra cost requests and before /
// after photos. Shown inside every booking card (customer, technician, admin).
// Which buttons appear is decided by the backend (booking.allowedActions).
import { BadgePoundSterling, ImageIcon, Trash2 } from "lucide-react";
import { ActionForm, SubmitButton } from "@/app/components/action-form";
import {
  extraChargeLabel,
  extraChargeStyle,
  formatPrice,
  type Booking,
  type ExtraCharge,
  type JobPhoto,
} from "@/app/lib/bookings";
import {
  deleteJobPhotoAction,
  requestExtraChargeAction,
  respondExtraChargeAction,
  withdrawExtraChargeAction,
} from "./job-actions";
import PhotoUploader from "./photo-uploader";

type View = "customer" | "technician" | "admin";

const inputClass =
  "h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-oxford-500";

export default function JobWork({ booking, view }: { booking: Booking; view: View }) {
  const b = booking;
  const a = b.allowedActions;
  const hasCharges = b.extraCharges.length > 0;
  const hasPhotos = b.photos.length > 0;
  const canAddPhotos = a.uploadBeforePhoto || a.uploadAfterPhoto;

  if (!hasCharges && !hasPhotos && !a.requestExtraCharge && !canAddPhotos) return null;

  return (
    <div className="mt-5 space-y-5 border-t border-slate-100 pt-5">
      {/* ----- Price ----- */}
      {(hasCharges || b.price.approvedExtras > 0) && (
        <dl className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-sm">
          <div>
            <dt className="text-xs text-slate-500">Booked</dt>
            <dd className="font-semibold text-oxford-900">{formatPrice(b.price.booked)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Approved extras</dt>
            <dd className="font-semibold text-oxford-900">{formatPrice(b.price.approvedExtras)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{b.status === "COMPLETED" ? "Final price" : "Total so far"}</dt>
            <dd className="font-bold text-oxford-900">{formatPrice(b.price.total)}</dd>
          </div>
        </dl>
      )}

      {/* ----- Extra cost requests ----- */}
      {hasCharges && (
        <section>
          <h4 className="flex items-center gap-2 text-sm font-bold text-oxford-900">
            <BadgePoundSterling size={16} className="text-marigold-600" /> Extra costs
          </h4>
          <ul className="mt-2 space-y-3">
            {b.extraCharges.map((c) => (
              <ChargeItem key={c.id} booking={b} charge={c} view={view} />
            ))}
          </ul>
        </section>
      )}

      {a.requestExtraCharge && (
        <details className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer list-none text-sm font-semibold text-oxford-900 hover:underline">
            + Ask the customer for an extra cost
          </summary>
          <ActionForm action={requestExtraChargeAction} className="mt-3 space-y-3">
            <input type="hidden" name="id" value={b.id} />
            <label className="block text-sm">
              <span className="font-medium text-slate-700">What is it for?</span>
              <textarea
                name="reason"
                required
                minLength={5}
                maxLength={500}
                rows={2}
                placeholder="e.g. The valve is corroded and needs replacing (part + 30 min extra work)"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-oxford-500"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium text-slate-700">Materials (£)</span>
                <input name="materialsCost" inputMode="decimal" placeholder="0.00" className={`mt-1 ${inputClass}`} />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-slate-700">Extra labour (£)</span>
                <input name="labourCost" inputMode="decimal" placeholder="0.00" className={`mt-1 ${inputClass}`} />
              </label>
            </div>
            <p className="text-xs text-slate-500">
              The customer is emailed and must approve before it&apos;s added. You can&apos;t complete the job while
              they decide, so explain it to them in person too.
            </p>
            <SubmitButton variant="gold">Send for approval</SubmitButton>
          </ActionForm>
        </details>
      )}

      {/* ----- Photos ----- */}
      {(hasPhotos || canAddPhotos) && (
        <section>
          <h4 className="flex items-center gap-2 text-sm font-bold text-oxford-900">
            <ImageIcon size={16} className="text-marigold-600" /> Before &amp; after photos
          </h4>
          <div className="mt-2 grid gap-4 sm:grid-cols-2">
            <PhotoColumn
              title="Before"
              booking={b}
              photos={b.photos.filter((p) => p.kind === "BEFORE")}
              canAdd={a.uploadBeforePhoto}
              kind="BEFORE"
            />
            <PhotoColumn
              title="After"
              booking={b}
              photos={b.photos.filter((p) => p.kind === "AFTER")}
              canAdd={a.uploadAfterPhoto}
              kind="AFTER"
            />
          </div>
        </section>
      )}
    </div>
  );
}

function ChargeItem({ booking, charge: c, view }: { booking: Booking; charge: ExtraCharge; view: View }) {
  const a = booking.allowedActions;
  const waiting = c.status === "PENDING";

  return (
    <li className={`rounded-xl border p-3 text-sm ${waiting ? "border-gold-400 bg-gold-50" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-medium text-slate-800">{c.reason}</p>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${extraChargeStyle[c.status]}`}>
          {extraChargeLabel[c.status]}
        </span>
      </div>
      <p className="mt-1 text-slate-600">
        {c.materialsCost > 0 && <>Materials {formatPrice(c.materialsCost)} · </>}
        {c.labourCost > 0 && <>Labour {formatPrice(c.labourCost)} · </>}
        <strong className="text-oxford-900">Extra {formatPrice(c.total)}</strong>
      </p>
      {c.responseNote && <p className="mt-1 text-slate-600">Customer&apos;s note: {c.responseNote}</p>}

      {/* Customer: approve or decline */}
      {waiting && view === "customer" && a.respondToExtraCharge && (
        <div className="mt-3 space-y-3">
          <p className="text-slate-700">
            Your technician is asking for this extra cost. If you approve, your new total will be{" "}
            <strong>{formatPrice(booking.price.total + c.total)}</strong>.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            <ActionForm action={respondExtraChargeAction}>
              <input type="hidden" name="id" value={booking.id} />
              <input type="hidden" name="chargeId" value={c.id} />
              <input type="hidden" name="decision" value="approve" />
              <SubmitButton variant="gold">Approve {formatPrice(c.total)}</SubmitButton>
            </ActionForm>
            <details className="min-w-0 flex-1">
              <summary className="cursor-pointer list-none rounded-xl border border-red-200 bg-white px-4 py-2.5 text-center text-sm font-semibold text-red-700 hover:bg-red-50 sm:inline-block">
                Decline
              </summary>
              <ActionForm action={respondExtraChargeAction} className="mt-3 space-y-3">
                <input type="hidden" name="id" value={booking.id} />
                <input type="hidden" name="chargeId" value={c.id} />
                <input type="hidden" name="decision" value="decline" />
                <input name="note" maxLength={500} placeholder="Reason (optional)" className={inputClass} />
                <SubmitButton variant="danger">Yes, decline</SubmitButton>
              </ActionForm>
            </details>
          </div>
        </div>
      )}

      {/* Technician: take it back */}
      {waiting && view === "technician" && a.withdrawExtraCharge && (
        <ActionForm action={withdrawExtraChargeAction} className="mt-3">
          <input type="hidden" name="id" value={booking.id} />
          <input type="hidden" name="chargeId" value={c.id} />
          <SubmitButton variant="ghost">Withdraw request</SubmitButton>
        </ActionForm>
      )}
    </li>
  );
}

function PhotoColumn({
  title,
  booking,
  photos,
  canAdd,
  kind,
}: {
  title: string;
  booking: Booking;
  photos: JobPhoto[];
  canAdd: boolean;
  kind: "BEFORE" | "AFTER";
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {title} ({photos.length})
      </p>
      {photos.length > 0 ? (
        <ul className="mt-2 grid grid-cols-3 gap-2">
          {photos.map((p) => {
            const src = `/api/bookings/${booking.id}/photos/${p.id}`;
            return (
              <li key={p.id} className="relative">
                <a href={src} target="_blank" rel="noopener" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in photo proxy */}
                  <img
                    src={src}
                    alt={p.caption ?? `${title} photo`}
                    loading="lazy"
                    className="aspect-square w-full rounded-lg border border-slate-200 bg-slate-100 object-cover"
                  />
                </a>
                {booking.allowedActions.deletePhotos && (
                  <ActionForm action={deleteJobPhotoAction} className="absolute right-1 top-1">
                    <input type="hidden" name="id" value={booking.id} />
                    <input type="hidden" name="photoId" value={p.id} />
                    <button
                      type="submit"
                      aria-label="Remove photo"
                      className="rounded-md bg-white/90 p-1 text-red-700 shadow hover:bg-white"
                    >
                      <Trash2 size={14} />
                    </button>
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-slate-500">No photos yet.</p>
      )}
      {canAdd && (
        <div className="mt-2">
          <PhotoUploader bookingId={booking.id} kind={kind} />
        </div>
      )}
    </div>
  );
}
