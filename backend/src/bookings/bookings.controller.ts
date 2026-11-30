import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Role, Roles } from '../auth/roles.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/jwt.strategy.js';
import { BookingsService } from './bookings.service.js';
import {
  AvailabilityQueryDto,
  CancelBookingDto,
  CreateBookingDto,
  CreateExtraChargeDto,
  DeclineExtraChargeDto,
  UploadPhotoDto,
} from './dto/bookings.dto.js';

@Controller('bookings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  // ----- Customer: making a booking -----

  @Get('my-addresses')
  @Roles(Role.CUSTOMER)
  myAddresses(@CurrentUser() user: AuthenticatedUser) {
    return this.bookings.myAddresses(user);
  }

  @Get('availability')
  @Roles(Role.CUSTOMER)
  availability(@CurrentUser() user: AuthenticatedUser, @Query() query: AvailabilityQueryDto) {
    return this.bookings.availability(user, query);
  }

  @Post()
  @Roles(Role.CUSTOMER)
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateBookingDto) {
    return this.bookings.create(user, dto);
  }

  // ----- Customers and technicians: their own bookings -----

  @Get('mine')
  @Roles(Role.CUSTOMER, Role.TECHNICIAN)
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.bookings.mine(user);
  }

  // ----- Technician: requests to accept -----

  @Get('requests')
  @Roles(Role.TECHNICIAN)
  requests(@CurrentUser() user: AuthenticatedUser) {
    return this.bookings.requests(user);
  }

  @Get('technician-summary')
  @Roles(Role.TECHNICIAN)
  technicianSummary(@CurrentUser() user: AuthenticatedUser) {
    return this.bookings.technicianSummary(user);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @Roles(Role.TECHNICIAN)
  accept(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.accept(user, id);
  }

  // Any logged-in user; the service checks it's their booking (or an admin).
  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.getOne(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles(Role.CUSTOMER, Role.ADMIN, Role.SUPER_ADMIN)
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookings.cancel(user, id, dto.reason);
  }

  // ----- Technician: doing the job -----

  @Post(':id/start')
  @HttpCode(200)
  @Roles(Role.TECHNICIAN)
  start(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.start(user, id);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @Roles(Role.TECHNICIAN)
  complete(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.complete(user, id);
  }

  // ----- Extra charges: technician asks, customer approves or declines -----

  @Post(':id/extra-charges')
  @Roles(Role.TECHNICIAN)
  requestExtraCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateExtraChargeDto,
  ) {
    return this.bookings.requestExtraCharge(user, id, dto);
  }

  @Post(':id/extra-charges/:chargeId/withdraw')
  @HttpCode(200)
  @Roles(Role.TECHNICIAN)
  withdrawExtraCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('chargeId', ParseIntPipe) chargeId: number,
  ) {
    return this.bookings.withdrawExtraCharge(user, id, chargeId);
  }

  @Post(':id/extra-charges/:chargeId/approve')
  @HttpCode(200)
  @Roles(Role.CUSTOMER)
  approveExtraCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('chargeId', ParseIntPipe) chargeId: number,
  ) {
    return this.bookings.respondToExtraCharge(user, id, chargeId, true);
  }

  @Post(':id/extra-charges/:chargeId/decline')
  @HttpCode(200)
  @Roles(Role.CUSTOMER)
  declineExtraCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('chargeId', ParseIntPipe) chargeId: number,
    @Body() dto: DeclineExtraChargeDto,
  ) {
    return this.bookings.respondToExtraCharge(user, id, chargeId, false, dto.note);
  }

  // ----- Before / after photos -----

  // multipart/form-data: photo (file), kind (BEFORE | AFTER), caption (optional)
  @Post(':id/photos')
  @Roles(Role.TECHNICIAN)
  @Throttle({ default: { limit: 30, ttl: 10 * 60_000 } })
  @UseInterceptors(
    // Held in memory; stop oversized uploads early (UploadsService checks again).
    FileInterceptor('photo', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }),
  )
  uploadPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadPhotoDto,
  ) {
    return this.bookings.uploadPhoto(user, id, file, dto);
  }

  // The service checks the viewer is the customer, the technician or an admin.
  @Get(':id/photos/:photoId')
  @Header('Cache-Control', 'private, no-store')
  async photo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('photoId', ParseIntPipe) photoId: number,
  ) {
    const photo = await this.bookings.openPhoto(user, id, photoId);
    return new StreamableFile(photo.stream, { type: photo.contentType, disposition: 'inline' });
  }

  @Delete(':id/photos/:photoId')
  @Roles(Role.TECHNICIAN)
  deletePhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('photoId', ParseIntPipe) photoId: number,
  ) {
    return this.bookings.deletePhoto(user, id, photoId);
  }
}
