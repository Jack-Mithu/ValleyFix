import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { Role } from '../auth/roles.js';
import type { AuthenticatedUser } from '../auth/jwt.strategy.js';
import { BookingPhotoKind, BookingStatus, ExtraChargeStatus } from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import { UploadsService } from '../uploads/uploads.service.js';
import {
  addDays,
  dayOfWeek,
  fromMinutes,
  toMinutes,
  ukDate,
  ukTime,
  ukToUtc,
} from '../common/uk-time.js';
import type {
  AvailabilityQueryDto,
  CreateBookingDto,
  CreateExtraChargeDto,
  UploadPhotoDto,
} from './dto/bookings.dto.js';
import { MailService } from '../mail/mail.service.js';
import {
  bookingCancelledForCustomer,
  bookingCancelledForTechnician,
  bookingConfirmed,
  bookingRequestReceived,
  extraChargeAnswered,
  extraChargeRequested,
  jobCompleted,
  newBookingRequest,
  requestExpired,
  type BookingSummary,
  type ExtraChargeSummary,
} from '../mail/templates.js';

/*
 * HOW BOOKING WORKS
 *  1. A customer picks a time when at least one suitable technician is free.
 *     The booking is created as a REQUEST (status PENDING, no technician).
 *  2. Every approved technician who offers that service, covers that town and
 *     is working + free at that time sees it under "Booking requests".
 *  3. The first technician to accept gets the job (status CONFIRMED). Row
 *     locks make sure only one technician can win, and nobody is double-booked.
 *  4. Requests nobody accepted before their start time expire (CANCELLED).
 *  5. While the job is IN_PROGRESS the technician can add before/after photos
 *     and ask for an EXTRA CHARGE (materials / extra labour). It only counts
 *     once the customer approves it; the job can't be completed while one is
 *     still waiting. On completion finalPrice = booked price + approved extras.
 */

// ---- Booking rules (one place to change them) ----
const SLOT_STEP_MINUTES = 60; // offer a start time every hour
const MIN_NOTICE_MINUTES = 120; // bookings need 2 hours' notice
const MAX_DAYS_AHEAD = 30; // and can be up to 30 days ahead
const START_EARLY_MINUTES = 60; // a technician may start a job up to 1 hour early
const MAX_EXTRA_CHARGE_REQUESTS = 10; // per booking, so customers aren't spammed
const MAX_PHOTOS_PER_KIND = 10; // before photos and after photos, each

const toPounds = (value: Prisma.Decimal | number) => Math.round(Number(value) * 100) / 100;

// Bookings in these states hold a technician's time.
const ACTIVE_STATUSES: BookingStatus[] = [
  BookingStatus.PENDING,
  BookingStatus.CONFIRMED,
  BookingStatus.IN_PROGRESS,
];

const bookingInclude = {
  service: { select: { id: true, name: true, durationInMinutes: true } },
  address: {
    select: { addressLine1: true, addressLine2: true, city: true, postalCode: true },
  },
  // Emails are loaded for sending notifications only; present() never returns them.
  technicianProfile: {
    select: { id: true, userId: true, firstName: true, lastName: true, user: { select: { email: true } } },
  },
  customerProfile: {
    select: { userId: true, user: { select: { name: true, phone: true, email: true } } },
  },
  extraCharges: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      reason: true,
      materialsCost: true,
      labourCost: true,
      status: true,
      createdAt: true,
      respondedAt: true,
      responseNote: true,
    },
  },
  // Storage keys stay on the server; clients load photos by id.
  photos: {
    orderBy: { createdAt: 'asc' },
    select: { id: true, kind: true, caption: true, createdAt: true },
  },
} satisfies Prisma.BookingInclude;

type ExtraChargeRow = BookingWithRelations['extraCharges'][number];

const chargeTotal = (c: { materialsCost: Prisma.Decimal; labourCost: Prisma.Decimal }) =>
  toPounds(Number(c.materialsCost) + Number(c.labourCost));

const chargeSummary = (c: ExtraChargeRow): ExtraChargeSummary => ({
  reason: c.reason,
  materials: toPounds(c.materialsCost),
  labour: toPounds(c.labourCost),
  total: chargeTotal(c),
});

/** Booked price + every approved extra (what the customer will pay). */
function priceOf(b: BookingWithRelations) {
  const booked = toPounds(b.estimatedPrice);
  const approvedExtras = toPounds(
    b.extraCharges.filter((c) => c.status === ExtraChargeStatus.APPROVED).reduce((sum, c) => sum + chargeTotal(c), 0),
  );
  return { booked, approvedExtras, total: b.finalPrice !== null ? toPounds(b.finalPrice) : toPounds(booked + approvedExtras) };
}

type BookingWithRelations = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

/** What we need to know about a technician to decide if they can take a job. */
type TechnicianSchedule = {
  id: number;
  approvalStatus: string;
  services: Map<number, number>; // serviceId -> technician's price (0 = use base price)
  cities: Set<string>; // lower-case
  availability: { dayOfWeek: number; startTime: string; endTime: string }[];
  exceptions: { exceptionDate: Date; startTime: string; endTime: string }[];
};

/** "CF14 3AB" -> "CF14": enough to judge distance, without the exact street. */
function postcodeArea(postcode: string) {
  const clean = postcode.trim().toUpperCase();
  return clean.includes(' ') ? clean.split(/\s+/)[0] : clean.slice(0, Math.max(2, clean.length - 3));
}

/** The Prisma fields needed to build a TechnicianSchedule. */
const scheduleSelect = () =>
  ({
    id: true,
    approvalStatus: true,
    technicianServices: { where: { isActive: true }, select: { serviceId: true, price: true } },
    technicianServiceAreas: {
      where: { isActive: true },
      select: { serviceArea: { select: { city: true } } },
    },
    technicianAvailability: {
      where: { isAvailable: true },
      select: { dayOfWeek: true, startTime: true, endTime: true },
    },
    technicianExceptions: {
      where: { isAvailable: false, exceptionDate: { gte: new Date(Date.now() - 86_400_000) } },
      select: { exceptionDate: true, startTime: true, endTime: true },
    },
  }) satisfies Prisma.TechnicianProfileSelect;

type ScheduleRow = Prisma.TechnicianProfileGetPayload<{ select: ReturnType<typeof scheduleSelect> }>;

function toSchedule(tech: ScheduleRow): TechnicianSchedule {
  return {
    id: tech.id,
    approvalStatus: tech.approvalStatus,
    services: new Map(tech.technicianServices.map((s) => [s.serviceId, Number(s.price)])),
    cities: new Set(tech.technicianServiceAreas.map((a) => a.serviceArea.city.toLowerCase())),
    availability: tech.technicianAvailability,
    exceptions: tech.technicianExceptions,
  };
}

/** Is the technician working (and not on a day off) for this whole time? */
function worksAt(tech: TechnicianSchedule, start: Date, end: Date) {
  const date = ukDate(start);
  const from = toMinutes(ukTime(start));
  const to = from + Math.round((end.getTime() - start.getTime()) / 60_000);
  const weekday = dayOfWeek(date);

  const inHours = tech.availability.some(
    (a) => a.dayOfWeek === weekday && toMinutes(a.startTime) <= from && to <= toMinutes(a.endTime),
  );
  const dayOff = tech.exceptions.some(
    (ex) => ukDate(ex.exceptionDate) === date && toMinutes(ex.startTime) < to && toMinutes(ex.endTime) > from,
  );
  return inHours && !dayOff;
}

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);
  private expiring = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly uploads: UploadsService,
  ) {}

  /**
   * Every 5 minutes: cancel requests nobody accepted before their start time
   * and email those customers, even if nobody opens a page in the meantime.
   * (Listing bookings still expires them too, so nothing waits on this job.)
   */
  @Interval('expire-stale-requests', 5 * 60_000)
  async expireStaleRequestsJob() {
    if (this.expiring) return; // the previous run is still going
    this.expiring = true;
    try {
      await this.expireStaleRequests();
    } catch (error) {
      this.logger.error(`Expiring stale requests failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.expiring = false;
    }
  }

  // =========================================================================
  // Helpers
  // =========================================================================

  private async customerProfileId(user: AuthenticatedUser) {
    const profile = await this.prisma.customerProfile.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!profile) throw new ForbiddenException('Only customers can book services.');
    return profile.id;
  }

  /** The service, the customer's own address, and the service area covering it. */
  private async bookingContext(user: AuthenticatedUser, serviceId: number, addressId: number) {
    const [service, address] = await Promise.all([
      this.prisma.service.findFirst({
        where: { id: serviceId, isActive: true },
        select: { id: true, name: true, basePrice: true, durationInMinutes: true },
      }),
      this.prisma.address.findFirst({
        // Customers can only book at their OWN addresses.
        where: { id: addressId, userId: user.id },
        select: { id: true, city: true },
      }),
    ]);

    if (!service) throw new NotFoundException('That service is not available.');
    if (!address) throw new NotFoundException('Address not found.');

    const area = await this.prisma.serviceArea.findFirst({
      where: { isActive: true, city: { equals: address.city.trim(), mode: 'insensitive' } },
      select: { id: true, city: true },
    });
    if (!area) {
      throw new BadRequestException(`Sorry, ValleyFix doesn't cover ${address.city} yet.`);
    }

    return { service, address, area };
  }

  private assertBookableDate(date: string) {
    const today = ukDate(new Date());
    if (date < today || date > addDays(today, MAX_DAYS_AHEAD)) {
      throw new BadRequestException(
        `Please choose a date between today and ${MAX_DAYS_AHEAD} days from now.`,
      );
    }
  }

  /** Load the parts of a technician's profile that decide which jobs they can do. */
  private async technicianSchedule(userId: number): Promise<TechnicianSchedule | null> {
    const tech = await this.prisma.technicianProfile.findUnique({
      where: { userId },
      select: scheduleSelect(),
    });
    return tech ? toSchedule(tech) : null;
  }

  /**
   * Approved technicians who would see this request in their portal right now
   * (same rules as requests()): they get a "new booking request" email.
   */
  private async techniciansToNotify(booking: BookingWithRelations) {
    const candidates = await this.prisma.technicianProfile.findMany({
      where: {
        approvalStatus: 'APPROVED',
        user: { isActive: true },
        technicianServices: { some: { serviceId: booking.serviceId, isActive: true } },
        technicianServiceAreas: {
          some: { isActive: true, serviceArea: { city: { equals: booking.address.city.trim(), mode: 'insensitive' } } },
        },
      },
      select: { ...scheduleSelect(), firstName: true, user: { select: { email: true } } },
      take: 50,
    });

    const available = candidates.filter((t) => worksAt(toSchedule(t), booking.scheduledStart, booking.scheduledEnd));
    if (available.length === 0) return [];

    const busy = await this.prisma.booking.findMany({
      where: {
        technicianProfileId: { in: available.map((t) => t.id) },
        status: { in: ACTIVE_STATUSES },
        scheduledStart: { lt: booking.scheduledEnd },
        scheduledEnd: { gt: booking.scheduledStart },
      },
      select: { technicianProfileId: true },
    });
    const busyIds = new Set(busy.map((b) => b.technicianProfileId));
    return available.filter((t) => !busyIds.has(t.id));
  }

  /** Booking details for emails. Open requests only reveal the town and postcode area. */
  private emailSummary(b: BookingWithRelations, fullAddress: boolean): BookingSummary {
    const a = b.address;
    return {
      reference: b.booking_reference,
      service: b.service.name,
      start: b.scheduledStart,
      end: b.scheduledEnd,
      location: fullAddress
        ? [a.addressLine1, a.addressLine2, a.city, a.postalCode].filter(Boolean).join(', ')
        : `${a.city}, ${postcodeArea(a.postalCode)}`,
      description: b.description,
    };
  }

  private async approvedTechnician(user: AuthenticatedUser) {
    const tech = await this.technicianSchedule(user.id);
    if (!tech) throw new ForbiddenException('Technician account required.');
    if (tech.approvalStatus !== 'APPROVED') {
      throw new ForbiddenException('Your account must be approved before you can take jobs.');
    }
    return tech;
  }

  /**
   * Requests nobody accepted before their start time can never happen:
   * mark them cancelled so customers see a clear outcome. (Run whenever
   * bookings are listed; a scheduled job could do this in the background.)
   */
  private async expireStaleRequests() {
    const stale = await this.prisma.booking.findMany({
      where: { status: BookingStatus.PENDING, technicianProfileId: null, scheduledStart: { lte: new Date() } },
      include: bookingInclude,
    });
    if (stale.length === 0) return;

    const reason = 'No technician was available at this time.';
    for (const booking of stale) {
      // Conditional update: if two requests expire the same booking at once,
      // only one "wins" (count === 1), so the customer gets exactly one email.
      const { count } = await this.prisma.booking.updateMany({
        where: { id: booking.id, status: BookingStatus.PENDING, technicianProfileId: null },
        data: { status: BookingStatus.CANCELLED, cancelledAt: new Date(), cancellationReason: reason },
      });
      if (count !== 1) continue;

      await this.prisma.bookingStatusHistory.create({
        data: { bookingId: booking.id, status: BookingStatus.CANCELLED, note: reason },
      });
      const customer = booking.customerProfile.user;
      this.mail.queue({
        to: customer.email,
        ...requestExpired(customer.name, this.emailSummary(booking, true), this.mail.link('/book')),
      });
    }
  }

  /**
   * Every start time on `date` that can still take a new request: at least one
   * suitable technician is free, after allowing for requests already waiting
   * for a technician in the same town at overlapping times.
   */
  private async computeSlots(serviceId: number, durationMinutes: number, area: { id: number; city: string }, date: string) {
    const weekday = dayOfWeek(date);
    const dayStart = ukToUtc(date, '00:00');
    const dayEnd = ukToUtc(addDays(date, 1), '00:00');

    const technicians = await this.prisma.technicianProfile.findMany({
      where: {
        approvalStatus: 'APPROVED',
        user: { isActive: true },
        technicianServices: { some: { serviceId, isActive: true } },
        technicianServiceAreas: { some: { serviceAreaId: area.id, isActive: true } },
        technicianAvailability: { some: { dayOfWeek: weekday, isAvailable: true } },
      },
      select: {
        id: true,
        technicianAvailability: {
          where: { dayOfWeek: weekday, isAvailable: true },
          select: { startTime: true, endTime: true },
        },
        // Exceptions are stored as dates; a day either side covers time zones.
        technicianExceptions: {
          where: {
            isAvailable: false,
            exceptionDate: { gte: new Date(dayStart.getTime() - 86_400_000), lt: new Date(dayEnd.getTime() + 86_400_000) },
          },
          select: { exceptionDate: true, startTime: true, endTime: true },
        },
      },
    });

    const ids = technicians.map((t) => t.id);
    const [busy, waiting] = await Promise.all([
      ids.length
        ? this.prisma.booking.findMany({
            where: {
              technicianProfileId: { in: ids },
              status: { in: ACTIVE_STATUSES },
              scheduledStart: { lt: dayEnd },
              scheduledEnd: { gt: dayStart },
            },
            select: { technicianProfileId: true, scheduledStart: true, scheduledEnd: true },
          })
        : Promise.resolve([]),
      // Requests in this town still waiting for someone to accept them.
      this.prisma.booking.findMany({
        where: {
          status: BookingStatus.PENDING,
          technicianProfileId: null,
          scheduledStart: { lt: dayEnd },
          scheduledEnd: { gt: dayStart },
          address: { city: { equals: area.city, mode: 'insensitive' } },
        },
        select: { scheduledStart: true, scheduledEnd: true },
      }),
    ]);

    const earliestStart = Date.now() + MIN_NOTICE_MINUTES * 60_000;
    const free = new Map<string, { time: string; start: Date; end: Date; technicians: number }>();

    for (const tech of technicians) {
      for (const window of tech.technicianAvailability) {
        const windowEnd = toMinutes(window.endTime);

        for (let m = toMinutes(window.startTime); m + durationMinutes <= windowEnd; m += SLOT_STEP_MINUTES) {
          const time = fromMinutes(m);
          const start = ukToUtc(date, time);
          const end = new Date(start.getTime() + durationMinutes * 60_000);

          if (start.getTime() < earliestStart) continue;

          const dayOff = tech.technicianExceptions.some(
            (ex) =>
              ukDate(ex.exceptionDate) === date &&
              toMinutes(ex.startTime) < m + durationMinutes &&
              toMinutes(ex.endTime) > m,
          );
          if (dayOff) continue;

          const clash = busy.some(
            (b) => b.technicianProfileId === tech.id && b.scheduledStart < end && b.scheduledEnd > start,
          );
          if (clash) continue;

          const slot = free.get(time) ?? { time, start, end, technicians: 0 };
          slot.technicians += 1;
          free.set(time, slot);
        }
      }
    }

    // A slot is bookable only if free technicians outnumber waiting requests.
    return [...free.values()]
      .filter((slot) => {
        const waitingThen = waiting.filter((w) => w.scheduledStart < slot.end && w.scheduledEnd > slot.start).length;
        return slot.technicians > waitingThen;
      })
      .sort((a, b) => a.time.localeCompare(b.time));
  }

  private newReference() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I mix-ups
    let code = '';
    for (let i = 0; i < 8; i++) code += alphabet[randomInt(alphabet.length)];
    return `VF-${code}`;
  }

  /** The shape sent to the website / app. Hides details the viewer shouldn't see. */
  private present(booking: BookingWithRelations, viewer: AuthenticatedUser) {
    const tech = booking.technicianProfile;
    const isCustomer = viewer.role === Role.CUSTOMER;
    const isAdmin = viewer.role === Role.ADMIN || viewer.role === Role.SUPER_ADMIN;
    const isTechnician = viewer.role === Role.TECHNICIAN;
    const isOpenRequest = booking.status === BookingStatus.PENDING && !tech;
    // A technician looking at a request they haven't accepted yet.
    const isRequestView = isTechnician && isOpenRequest;
    const now = Date.now();
    const startsAt = booking.scheduledStart.getTime();
    const inProgress = booking.status === BookingStatus.IN_PROGRESS;
    const isAssignedTech = isTechnician && !isRequestView && tech?.userId === viewer.id;
    const isOwnerCustomer = isCustomer && booking.customerProfile.userId === viewer.id;
    const waitingCharge = booking.extraCharges.some((c) => c.status === ExtraChargeStatus.PENDING);
    const photoCount = (kind: BookingPhotoKind) => booking.photos.filter((p) => p.kind === kind).length;

    return {
      id: booking.id,
      reference: booking.booking_reference,
      status: booking.status,
      service: booking.service,
      scheduledStart: booking.scheduledStart,
      scheduledEnd: booking.scheduledEnd,
      description: booking.description,
      estimatedPrice: Number(booking.estimatedPrice),
      // booked = agreed when accepted; total = booked + approved extra charges.
      price: priceOf(booking),
      extraCharges: isRequestView
        ? []
        : booking.extraCharges.map((c) => ({
            id: c.id,
            reason: c.reason,
            materialsCost: toPounds(c.materialsCost),
            labourCost: toPounds(c.labourCost),
            total: chargeTotal(c),
            status: c.status,
            createdAt: c.createdAt,
            respondedAt: c.respondedAt,
            responseNote: c.responseNote,
          })),
      photos: isRequestView ? [] : booking.photos,
      // Before accepting, technicians see the town and postcode area only.
      address: isRequestView
        ? {
            addressLine1: '',
            addressLine2: null,
            city: booking.address.city,
            postalCode: postcodeArea(booking.address.postalCode),
          }
        : booking.address,
      cancelledAt: booking.cancelledAt,
      cancellationReason: booking.cancellationReason,
      createdAt: booking.createdAt,
      // Customers see their technician's first name and initial only.
      technician: tech
        ? isCustomer
          ? { name: `${tech.firstName} ${tech.lastName.charAt(0)}.` }
          : { id: tech.id, userId: tech.userId, name: `${tech.firstName} ${tech.lastName}` }
        : null,
      // The assigned technician and admins need the customer's name and phone.
      customer:
        isCustomer || isRequestView
          ? undefined
          : {
              name: booking.customerProfile.user.name,
              phone: booking.customerProfile.user.phone,
            },
      // What this viewer may do right now. The website/app uses these flags to
      // show buttons, so the rules live in ONE place (here), not in every client.
      // The action endpoints below still enforce the same rules.
      allowedActions: {
        accept: isRequestView && startsAt > now,
        cancel:
          (isAdmin && ACTIVE_STATUSES.includes(booking.status)) ||
          (isCustomer &&
            (booking.status === BookingStatus.PENDING || booking.status === BookingStatus.CONFIRMED) &&
            startsAt > now),
        start:
          isTechnician &&
          !isRequestView &&
          booking.status === BookingStatus.CONFIRMED &&
          now >= startsAt - START_EARLY_MINUTES * 60_000,
        // Not while an extra charge is still waiting for the customer.
        complete: isAssignedTech && inProgress && !waitingCharge,
        requestExtraCharge:
          isAssignedTech &&
          inProgress &&
          !waitingCharge &&
          booking.extraCharges.length < MAX_EXTRA_CHARGE_REQUESTS,
        withdrawExtraCharge: isAssignedTech && inProgress && waitingCharge,
        respondToExtraCharge: isOwnerCustomer && inProgress && waitingCharge,
        uploadBeforePhoto: isAssignedTech && inProgress && photoCount(BookingPhotoKind.BEFORE) < MAX_PHOTOS_PER_KIND,
        uploadAfterPhoto: isAssignedTech && inProgress && photoCount(BookingPhotoKind.AFTER) < MAX_PHOTOS_PER_KIND,
        deletePhotos: isAssignedTech && inProgress,
      },
      // So clients can explain why "complete" is unavailable.
      waitingForCustomer: inProgress && waitingCharge,
    };
  }

  private async findForViewer(user: AuthenticatedUser, id: number) {
    const booking = await this.prisma.booking.findUnique({ where: { id }, include: bookingInclude });
    if (!booking) throw new NotFoundException('Booking not found.');

    const isAdmin = user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN;
    const isOwner = booking.customerProfile.userId === user.id;
    const isAssigned = booking.technicianProfile?.userId === user.id;

    // Same "not found" for someone else's booking: don't reveal it exists.
    if (!isAdmin && !isOwner && !isAssigned) throw new NotFoundException('Booking not found.');

    return { booking, isAdmin, isOwner, isAssigned };
  }

  private async changeStatus(
    bookingId: number,
    status: BookingStatus,
    actor: AuthenticatedUser,
    extra: Prisma.BookingUpdateInput = {},
    note?: string,
  ) {
    await this.prisma.$transaction([
      this.prisma.booking.update({ where: { id: bookingId }, data: { status, ...extra } }),
      this.prisma.bookingStatusHistory.create({
        data: { bookingId, status, changedById: actor.id, note },
      }),
    ]);
  }

  // =========================================================================
  // Customer
  // =========================================================================

  /** The customer's saved addresses, marking which ones we can serve. */
  async myAddresses(user: AuthenticatedUser) {
    await this.customerProfileId(user);
    const [addresses, areas] = await Promise.all([
      this.prisma.address.findMany({
        where: { userId: user.id },
        orderBy: [{ isDefault: 'desc' }, { id: 'asc' }],
        select: { id: true, addressLine1: true, addressLine2: true, city: true, postalCode: true, isDefault: true },
      }),
      this.prisma.serviceArea.findMany({ where: { isActive: true }, select: { city: true } }),
    ]);
    const covered = new Set(areas.map((a) => a.city.toLowerCase()));
    return addresses.map((a) => ({ ...a, covered: covered.has(a.city.trim().toLowerCase()) }));
  }

  async availability(user: AuthenticatedUser, query: AvailabilityQueryDto) {
    await this.customerProfileId(user);
    const { service, area } = await this.bookingContext(user, query.serviceId, query.addressId);
    this.assertBookableDate(query.date);

    const slots = await this.computeSlots(service.id, service.durationInMinutes, area, query.date);

    return {
      date: query.date,
      area: area.city,
      durationInMinutes: service.durationInMinutes,
      // Never reveal which technicians are free, just the times.
      slots: slots.map(({ time, start, end }) => ({ time, start, end })),
    };
  }

  /** Creates a booking REQUEST; a technician confirms it by accepting. */
  async create(user: AuthenticatedUser, dto: CreateBookingDto) {
    const customerProfileId = await this.customerProfileId(user);
    const { service, address, area } = await this.bookingContext(user, dto.serviceId, dto.addressId);
    this.assertBookableDate(dto.date);

    const slots = await this.computeSlots(service.id, service.durationInMinutes, area, dto.date);
    const slot = slots.find((s) => s.time === dto.time);
    if (!slot) {
      throw new ConflictException('That time is no longer available. Please choose another.');
    }

    const booking = await this.prisma.$transaction(async (tx) => {
      const created = await tx.booking.create({
        data: {
          booking_reference: this.newReference(),
          customerProfileId,
          serviceId: service.id,
          addressId: address.id,
          status: BookingStatus.PENDING,
          scheduledStart: slot.start,
          scheduledEnd: slot.end,
          description: dto.description || null,
          // The accepting technician's own price replaces this, if they set one.
          estimatedPrice: service.basePrice,
        },
        include: bookingInclude,
      });
      await tx.bookingStatusHistory.create({
        data: { bookingId: created.id, status: BookingStatus.PENDING, changedById: user.id, note: 'Requested by customer' },
      });
      return created;
    });

    // Emails go out in the background, after the booking is safely saved.
    const customer = booking.customerProfile.user;
    this.mail.queue({
      to: customer.email,
      ...bookingRequestReceived(customer.name, this.emailSummary(booking, true), this.mail.link('/dashboard')),
    });
    const technicians = await this.techniciansToNotify(booking);
    this.mail.queue(
      ...technicians.map((t) => ({
        to: t.user.email,
        // Technicians only see the town + postcode area until they accept.
        ...newBookingRequest(t.firstName, this.emailSummary(booking, false), this.mail.link('/technician/requests')),
      })),
    );

    return this.present(booking, user);
  }

  // =========================================================================
  // Everyone: their own bookings
  // =========================================================================

  async mine(user: AuthenticatedUser) {
    await this.expireStaleRequests();

    const where: Prisma.BookingWhereInput =
      user.role === Role.TECHNICIAN
        ? { technicianProfile: { userId: user.id } }
        : { customerProfile: { userId: user.id } };

    const bookings = await this.prisma.booking.findMany({
      where,
      include: bookingInclude,
      orderBy: { scheduledStart: 'asc' },
    });
    return bookings.map((b) => this.present(b, user));
  }

  async getOne(user: AuthenticatedUser, id: number) {
    const { booking } = await this.findForViewer(user, id);
    return this.present(booking, user);
  }

  async cancel(user: AuthenticatedUser, id: number, reason?: string) {
    const { booking, isAdmin, isOwner } = await this.findForViewer(user, id);

    if (!isAdmin && !isOwner) {
      throw new ForbiddenException('Please contact ValleyFix support to cancel this job.');
    }

    const cancellable: BookingStatus[] = isAdmin
      ? ACTIVE_STATUSES
      : [BookingStatus.PENDING, BookingStatus.CONFIRMED];

    if (!cancellable.includes(booking.status)) {
      throw new BadRequestException('This booking can no longer be cancelled.');
    }
    if (!isAdmin && booking.scheduledStart.getTime() <= Date.now()) {
      throw new BadRequestException('This booking has already started. Please contact ValleyFix support.');
    }

    const note = reason || (isAdmin ? 'Cancelled by ValleyFix' : 'Cancelled by customer');
    await this.changeStatus(
      booking.id,
      BookingStatus.CANCELLED,
      user,
      { cancelledAt: new Date(), cancellationReason: note },
      note,
    );
    // A cancelled job can't take extra charges any more.
    await this.prisma.bookingExtraCharge.updateMany({
      where: { bookingId: booking.id, status: ExtraChargeStatus.PENDING },
      data: { status: ExtraChargeStatus.WITHDRAWN },
    });

    // Tell whoever didn't do the cancelling.
    const summary = this.emailSummary(booking, true);
    const tech = booking.technicianProfile;
    if (tech) {
      this.mail.queue({
        to: tech.user.email,
        ...bookingCancelledForTechnician(tech.firstName, summary, note, this.mail.link('/technician/accepted')),
      });
    }
    if (isAdmin) {
      const customer = booking.customerProfile.user;
      this.mail.queue({
        to: customer.email,
        ...bookingCancelledForCustomer(customer.name, summary, note, this.mail.link('/book')),
      });
    }

    return this.getOne(user, id);
  }

  // =========================================================================
  // Technicians: requests and doing the job
  // =========================================================================

  /** Open requests this technician could take: right service, town, hours, and free. */
  async requests(user: AuthenticatedUser) {
    const tech = await this.approvedTechnician(user);
    await this.expireStaleRequests();

    const now = new Date();
    const [open, myJobs] = await Promise.all([
      this.prisma.booking.findMany({
        where: {
          status: BookingStatus.PENDING,
          technicianProfileId: null,
          serviceId: { in: [...tech.services.keys()] },
          scheduledStart: { gt: now },
        },
        include: bookingInclude,
        orderBy: { scheduledStart: 'asc' },
        take: 200,
      }),
      this.prisma.booking.findMany({
        where: { technicianProfileId: tech.id, status: { in: ACTIVE_STATUSES }, scheduledEnd: { gt: now } },
        select: { scheduledStart: true, scheduledEnd: true },
      }),
    ]);

    return open
      .filter((b) => tech.cities.has(b.address.city.trim().toLowerCase()))
      .filter((b) => worksAt(tech, b.scheduledStart, b.scheduledEnd))
      .filter((b) => !myJobs.some((j) => j.scheduledStart < b.scheduledEnd && j.scheduledEnd > b.scheduledStart))
      .map((b) => this.present(b, user));
  }

  /** First technician to accept gets the job. */
  async accept(user: AuthenticatedUser, id: number) {
    const tech = await this.approvedTechnician(user);

    await this.prisma.$transaction(async (tx) => {
      // Lock the request: if two technicians accept at the same moment, the
      // second waits here and then sees it's already taken.
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id} FOR UPDATE`;
      const booking = await tx.booking.findUnique({
        where: { id },
        select: {
          status: true,
          technicianProfileId: true,
          serviceId: true,
          scheduledStart: true,
          scheduledEnd: true,
          estimatedPrice: true,
          address: { select: { city: true } },
        },
      });

      if (!booking) throw new NotFoundException('Request not found.');
      if (booking.status !== BookingStatus.PENDING || booking.technicianProfileId) {
        throw new ConflictException('Sorry, this request has already been taken or cancelled.');
      }
      if (booking.scheduledStart.getTime() <= Date.now()) {
        throw new BadRequestException('This request has expired.');
      }

      const suitable =
        tech.services.has(booking.serviceId) &&
        tech.cities.has(booking.address.city.trim().toLowerCase()) &&
        worksAt(tech, booking.scheduledStart, booking.scheduledEnd);
      if (!suitable) {
        throw new ForbiddenException("This request doesn't match your services, areas or working hours.");
      }

      // Lock this technician too, so they can't be booked twice for the same time.
      await tx.$queryRaw`SELECT id FROM technician_profiles WHERE id = ${tech.id} FOR UPDATE`;
      const clash = await tx.booking.count({
        where: {
          technicianProfileId: tech.id,
          status: { in: ACTIVE_STATUSES },
          scheduledStart: { lt: booking.scheduledEnd },
          scheduledEnd: { gt: booking.scheduledStart },
        },
      });
      if (clash > 0) throw new ConflictException('You already have a job at that time.');

      const techPrice = tech.services.get(booking.serviceId) ?? 0;
      await tx.booking.update({
        where: { id },
        data: {
          technicianProfileId: tech.id,
          status: BookingStatus.CONFIRMED,
          ...(techPrice > 0 && { estimatedPrice: techPrice }),
        },
      });
      await tx.bookingStatusHistory.create({
        data: { bookingId: id, status: BookingStatus.CONFIRMED, changedById: user.id, note: 'Accepted by technician' },
      });
    });

    const { booking } = await this.findForViewer(user, id);
    this.notifyCustomer(booking, 'confirmed');
    return this.present(booking, user);
  }

  /** Customer emails that name their technician (first name + initial only). */
  private notifyCustomer(booking: BookingWithRelations, kind: 'confirmed' | 'completed') {
    const tech = booking.technicianProfile;
    if (!tech) return;
    const customer = booking.customerProfile.user;
    const techName = `${tech.firstName} ${tech.lastName.charAt(0)}.`;
    const summary = this.emailSummary(booking, true);
    const url = this.mail.link('/dashboard');
    this.mail.queue({
      to: customer.email,
      ...(kind === 'confirmed'
        ? bookingConfirmed(customer.name, summary, techName, url)
        : jobCompleted(customer.name, summary, techName, url)),
    });
  }

  /** Counts for the technician's sidebar badges. */
  async technicianSummary(user: AuthenticatedUser) {
    const tech = await this.technicianSchedule(user.id);
    if (!tech || tech.approvalStatus !== 'APPROVED') {
      return { requests: 0, accepted: 0, pending: 0, completed: 0 };
    }
    const [requests, mine] = await Promise.all([this.requests(user), this.mine(user)]);
    return {
      requests: requests.length,
      accepted: mine.filter((b) => b.status === BookingStatus.CONFIRMED && !b.allowedActions.start).length,
      pending: mine.filter(
        (b) => b.status === BookingStatus.IN_PROGRESS || (b.status === BookingStatus.CONFIRMED && b.allowedActions.start),
      ).length,
      completed: mine.filter((b) => b.status === BookingStatus.COMPLETED).length,
    };
  }

  private async assignedBooking(user: AuthenticatedUser, id: number) {
    const { booking, isAssigned } = await this.findForViewer(user, id);
    if (!isAssigned) throw new NotFoundException('Booking not found.');
    if (user.approvalStatus !== 'APPROVED') {
      throw new ForbiddenException('Your account must be approved before you can work on jobs.');
    }
    return booking;
  }

  async start(user: AuthenticatedUser, id: number) {
    const booking = await this.assignedBooking(user, id);
    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new BadRequestException('Only confirmed jobs can be started.');
    }
    if (Date.now() < booking.scheduledStart.getTime() - START_EARLY_MINUTES * 60_000) {
      throw new BadRequestException(`You can start this job from ${START_EARLY_MINUTES} minutes before the booked time.`);
    }
    await this.changeStatus(booking.id, BookingStatus.IN_PROGRESS, user);
    return this.getOne(user, id);
  }

  async complete(user: AuthenticatedUser, id: number) {
    const booking = await this.assignedBooking(user, id);

    await this.prisma.$transaction(async (tx) => {
      // Locked so a customer can't approve an extra charge at the same moment.
      const status = await this.lockBooking(tx, id);
      if (status !== BookingStatus.IN_PROGRESS) {
        throw new BadRequestException('Only jobs in progress can be completed.');
      }
      const charges = await tx.bookingExtraCharge.findMany({
        where: { bookingId: id, status: { in: [ExtraChargeStatus.PENDING, ExtraChargeStatus.APPROVED] } },
        select: { status: true, materialsCost: true, labourCost: true },
      });
      if (charges.some((c) => c.status === ExtraChargeStatus.PENDING)) {
        throw new ConflictException(
          'The customer has not answered your extra cost request yet. Wait for their answer or withdraw it first.',
        );
      }
      const extras = charges.reduce((sum, c) => sum + chargeTotal(c), 0);

      await tx.booking.update({
        where: { id },
        data: { status: BookingStatus.COMPLETED, finalPrice: toPounds(Number(booking.estimatedPrice) + extras) },
      });
      await tx.bookingStatusHistory.create({
        data: { bookingId: id, status: BookingStatus.COMPLETED, changedById: user.id },
      });
    });

    this.notifyCustomer(booking, 'completed');
    return this.getOne(user, id);
  }

  /** Locks the booking row for this transaction and returns its current status. */
  private async lockBooking(tx: Prisma.TransactionClient, id: number) {
    const rows = await tx.$queryRaw<{ status: BookingStatus }[]>`
      SELECT status FROM bookings WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('Booking not found.');
    return rows[0].status;
  }

  // =========================================================================
  // Extra charges: the technician asks, the customer approves or declines
  // =========================================================================

  async requestExtraCharge(user: AuthenticatedUser, id: number, dto: CreateExtraChargeDto) {
    const booking = await this.assignedBooking(user, id);
    const materials = toPounds(dto.materialsCost);
    const labour = toPounds(dto.labourCost);
    if (materials + labour <= 0) {
      throw new BadRequestException('Enter a materials cost, a labour cost, or both.');
    }

    const charge = await this.prisma.$transaction(async (tx) => {
      // The lock makes "only one waiting request" safe against double clicks.
      if ((await this.lockBooking(tx, id)) !== BookingStatus.IN_PROGRESS) {
        throw new BadRequestException('You can only ask for extra costs while the job is in progress.');
      }
      const existing = await tx.bookingExtraCharge.findMany({ where: { bookingId: id }, select: { status: true } });
      if (existing.some((c) => c.status === ExtraChargeStatus.PENDING)) {
        throw new ConflictException('You already have an extra cost waiting for the customer.');
      }
      if (existing.length >= MAX_EXTRA_CHARGE_REQUESTS) {
        throw new BadRequestException('This job has reached the limit of extra cost requests. Please contact ValleyFix.');
      }
      return tx.bookingExtraCharge.create({
        data: { bookingId: id, requestedById: user.id, reason: dto.reason, materialsCost: materials, labourCost: labour },
        select: bookingInclude.extraCharges.select,
      });
    });

    const tech = booking.technicianProfile!;
    const customer = booking.customerProfile.user;
    this.mail.queue({
      to: customer.email,
      ...extraChargeRequested(
        customer.name,
        this.emailSummary(booking, true),
        `${tech.firstName} ${tech.lastName.charAt(0)}.`,
        chargeSummary(charge),
        toPounds(priceOf(booking).total + chargeTotal(charge)),
        this.mail.link('/dashboard'),
      ),
    });

    return this.getOne(user, id);
  }

  async withdrawExtraCharge(user: AuthenticatedUser, id: number, chargeId: number) {
    await this.assignedBooking(user, id);
    await this.prisma.$transaction(async (tx) => {
      await this.lockBooking(tx, id);
      const { count } = await tx.bookingExtraCharge.updateMany({
        where: { id: chargeId, bookingId: id, status: ExtraChargeStatus.PENDING },
        data: { status: ExtraChargeStatus.WITHDRAWN, respondedAt: new Date() },
      });
      if (count !== 1) throw new ConflictException('This request has already been answered or withdrawn.');
    });
    return this.getOne(user, id);
  }

  async respondToExtraCharge(user: AuthenticatedUser, id: number, chargeId: number, approve: boolean, note?: string) {
    const { booking, isOwner } = await this.findForViewer(user, id);
    // Only the customer who booked can agree to pay more.
    if (!isOwner) throw new NotFoundException('Booking not found.');

    const charge = await this.prisma.$transaction(async (tx) => {
      // Locked so the technician can't complete or withdraw at the same moment.
      if ((await this.lockBooking(tx, id)) !== BookingStatus.IN_PROGRESS) {
        throw new BadRequestException('This job is no longer in progress.');
      }
      const { count } = await tx.bookingExtraCharge.updateMany({
        where: { id: chargeId, bookingId: id, status: ExtraChargeStatus.PENDING },
        data: {
          status: approve ? ExtraChargeStatus.APPROVED : ExtraChargeStatus.DECLINED,
          respondedAt: new Date(),
          respondedById: user.id,
          responseNote: approve ? null : note || null,
        },
      });
      if (count !== 1) throw new ConflictException('This request has already been answered or withdrawn.');
      return tx.bookingExtraCharge.findUniqueOrThrow({
        where: { id: chargeId },
        select: bookingInclude.extraCharges.select,
      });
    });

    const tech = booking.technicianProfile;
    if (tech) {
      this.mail.queue({
        to: tech.user.email,
        ...extraChargeAnswered(
          tech.firstName,
          this.emailSummary(booking, true),
          approve,
          chargeSummary(charge),
          charge.responseNote,
          this.mail.link('/technician/pending'),
        ),
      });
    }

    return this.getOne(user, id);
  }

  // =========================================================================
  // Before / after photos
  // =========================================================================

  async uploadPhoto(user: AuthenticatedUser, id: number, file: Express.Multer.File | undefined, dto: UploadPhotoDto) {
    const booking = await this.assignedBooking(user, id);
    if (booking.status !== BookingStatus.IN_PROGRESS) {
      throw new BadRequestException('You can add photos while the job is in progress.');
    }
    if (!file) throw new BadRequestException('Please choose a photo.');

    const kind = dto.kind === 'AFTER' ? BookingPhotoKind.AFTER : BookingPhotoKind.BEFORE;
    if (booking.photos.filter((p) => p.kind === kind).length >= MAX_PHOTOS_PER_KIND) {
      throw new BadRequestException(`You can add up to ${MAX_PHOTOS_PER_KIND} ${kind.toLowerCase()} photos.`);
    }

    const { key } = await this.uploads.saveTechnicianFile(file, 'job');
    try {
      await this.prisma.bookingPhoto.create({
        data: { bookingId: id, kind, fileKey: key, caption: dto.caption || null, uploadedById: user.id },
      });
    } catch (error) {
      // Don't leave an orphaned file behind.
      await this.uploads.delete(key).catch(() => undefined);
      throw error;
    }
    return this.getOne(user, id);
  }

  /** Streams a photo to the customer, the assigned technician or an admin. */
  async openPhoto(user: AuthenticatedUser, id: number, photoId: number) {
    await this.findForViewer(user, id);
    const photo = await this.prisma.bookingPhoto.findFirst({
      where: { id: photoId, bookingId: id },
      select: { fileKey: true },
    });
    if (!photo) throw new NotFoundException('Photo not found.');
    return this.uploads.open(photo.fileKey);
  }

  async deletePhoto(user: AuthenticatedUser, id: number, photoId: number) {
    const booking = await this.assignedBooking(user, id);
    if (booking.status !== BookingStatus.IN_PROGRESS) {
      throw new BadRequestException('Photos can only be removed while the job is in progress.');
    }
    const photo = await this.prisma.bookingPhoto.findFirst({
      where: { id: photoId, bookingId: id },
      select: { id: true, fileKey: true },
    });
    if (!photo) throw new NotFoundException('Photo not found.');

    await this.prisma.bookingPhoto.delete({ where: { id: photo.id } });
    await this.uploads.delete(photo.fileKey).catch((error: unknown) => {
      this.logger.warn(`Could not delete photo file ${photo.fileKey}: ${error instanceof Error ? error.message : error}`);
    });
    return this.getOne(user, id);
  }

  // =========================================================================
  // Admins
  // =========================================================================

  async adminList(user: AuthenticatedUser, status?: BookingStatus, page = 1, pageSize = 20) {
    await this.expireStaleRequests();

    const where: Prisma.BookingWhereInput = status ? { status } : {};
    const [total, bookings] = await Promise.all([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        include: bookingInclude,
        orderBy: { scheduledStart: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { total, page, pageSize, bookings: bookings.map((b) => this.present(b, user)) };
  }
}
