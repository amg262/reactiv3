-- AlterTable
ALTER TABLE "User" ADD COLUMN     "recordingDisclosure" TEXT,
ADD COLUMN     "twilioPhoneNumber" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_twilioPhoneNumber_key" ON "User"("twilioPhoneNumber");

