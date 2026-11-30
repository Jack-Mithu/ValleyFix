import AuthCard from "../auth-card";
import ForgotForm from "./forgot-form";

export const metadata = { title: "Forgot password · ValleyFix" };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter the email you signed up with and we'll send you a link to choose a new password."
    >
      <ForgotForm />
    </AuthCard>
  );
}
