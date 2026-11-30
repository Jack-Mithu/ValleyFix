import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';

import { FileFieldsInterceptor } from '@nestjs/platform-express';

import { Throttle } from '@nestjs/throttler';

import { AuthService } from './auth.service.js';

import { RegisterDto } from './dto/register.dto.js';

import { RegisterTechnicianDto } from './dto/register-technician.dto.js';

import { LoginDto } from './dto/login.dto.js';

import { ChangePasswordDto } from './dto/change-password.dto.js';

import { ForgotPasswordDto, ResetPasswordDto } from './dto/password-reset.dto.js';

import { JwtAuthGuard } from './jwt-auth.guard.js';

import { CurrentUser } from './current-user.decorator.js';

import type { AuthenticatedUser } from './jwt.strategy.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // CUSTOMER REGISTRATION — keep existing functionality
  // Stops mass fake sign-ups: 5 per 10 minutes per IP.
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Post('register')
  register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  // CUSTOMER AND TECHNICIAN LOGIN — keep existing functionality
  // Slows down password guessing: 10 attempts per minute per IP.
  @Throttle({ default: { limit: 10, ttl: 1 * 60_000 } })
  @Post('login')
  login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  // CURRENT USER — requires "Authorization: Bearer <token>"
  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return { user };
  }

  // FORGOT / RESET PASSWORD — public; same reply whether or not the email exists
  // Stops inbox flooding and probing: 5 per 15 minutes per IP.
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  // Stops guessing reset tokens: 10 per 15 minutes per IP.
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.newPassword);
  }

  // CHANGE PASSWORD — any logged-in user; returns a fresh token
  @Patch('password')
  @UseGuards(JwtAuthGuard)
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(user.id, dto);
  }

  // TECHNICIAN REGISTRATION — multipart/form-data
  // Stops mass fake applications (with uploads): 5 per 10 minutes per IP.
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Post('register/technician')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'idProof', maxCount: 1 },
        { name: 'profilePicture', maxCount: 1 },
      ],
      {
        // Files are held in memory, so stop oversized uploads early
        // (UploadsService applies the exact per-type limits afterwards).
        limits: { fileSize: 5 * 1024 * 1024, files: 2 },
      },
    ),
  )
  registerTechnician(
    @Body() registerTechnicianDto: RegisterTechnicianDto,
    @UploadedFiles()
    files: {
      idProof?: Express.Multer.File[];
      profilePicture?: Express.Multer.File[];
    },
  ) {
    const idProof = files?.idProof?.[0];
    const profilePicture = files?.profilePicture?.[0];

    if (!idProof) {
      throw new BadRequestException('Identity document is required.');
    }

    if (!profilePicture) {
      throw new BadRequestException('Profile picture is required.');
    }

    return this.authService.registerTechnician(
      registerTechnicianDto,
      idProof,
      profilePicture,
    );
  }
}