import Link from "next/link";
import AuthCard from "../auth-card";
import ResetForm from "./reset-form";

// The token is in the URL: never leak it to other sites via the Referer header.
export const metadata = { title: "Reset password · ValleyFix", referrer: "no-referrer" as const };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  // Same shape the backend expects; anything else can't be a real link.
  const valid = typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

  return (
    <AuthCard
      title="Choose a new password"
      description="After resetting, you'll be signed out on every device and can sign in with your new password."
    >
      {valid ? (
        <ResetForm token={token} />
      ) : (
        <p className="rounded-2xl bg-red-50 p-5 text-sm text-red-700">
          This reset link isn&apos;t valid.{" "}
          <Link href="/forgot-password" className="font-semibold underline">Request a new one</Link>.
        </p>
      )}
    </AuthCard>
  );
}
