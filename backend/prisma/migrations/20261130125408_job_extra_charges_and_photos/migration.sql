-- CreateEnum
CREATE TYPE "ExtraChargeStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "BookingPhotoKind" AS ENUM ('BEFORE', 'AFTER');

-- CreateTable
CREATE TABLE "booking_extra_charges" (
    "id" SERIAL NOT NULL,
    "bookingId" INTEGER NOT NULL,
    "requestedById" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "materialsCost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "labourCost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "status" "ExtraChargeStatus" NOT NULL DEFAULT 'PENDING',
    "respondedAt" TIMESTAMP(3),
    "respondedById" INTEGER,
    "responseNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_extra_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_photos" (
    "id" SERIAL NOT NULL,
    "bookingId" INTEGER NOT NULL,
    "kind" "BookingPhotoKind" NOT NULL,
    "fileKey" TEXT NOT NULL,
    "caption" TEXT,
    "uploadedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "booking_extra_charges_bookingId_status_idx" ON "booking_extra_charges"("bookingId", "status");

-- CreateIndex
CREATE INDEX "booking_extra_charges_requestedById_idx" ON "booking_extra_charges"("requestedById");

-- CreateIndex
CREATE INDEX "booking_extra_charges_respondedById_idx" ON "booking_extra_charges"("respondedById");

-- CreateIndex
CREATE INDEX "booking_photos_bookingId_kind_idx" ON "booking_photos"("bookingId", "kind");

-- CreateIndex
CREATE INDEX "booking_photos_uploadedById_idx" ON "booking_photos"("uploadedById");

-- AddForeignKey
ALTER TABLE "booking_extra_charges" ADD CONSTRAINT "booking_extra_charges_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_extra_charges" ADD CONSTRAINT "booking_extra_charges_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_extra_charges" ADD CONSTRAINT "booking_extra_charges_respondedById_fkey" FOREIGN KEY ("respondedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_photos" ADD CONSTRAINT "booking_photos_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_photos" ADD CONSTRAINT "booking_photos_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
