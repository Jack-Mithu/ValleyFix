import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

// POST /auth/forgot-password
export class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(254)
  email: string;
}

// POST /auth/reset-password
export class ResetPasswordDto {
  // 32 random bytes, base64url-encoded = 43 characters.
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'This reset link is invalid.' })
  token: string;

  @IsString()
  @Length(8, 72, { message: 'Your new password must be between 8 and 72 characters' })
  newPassword: string;
}
