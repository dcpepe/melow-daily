-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('PROPOSED', 'ACCEPTED', 'DENIED');

-- CreateEnum
CREATE TYPE "ProposalAction" AS ENUM ('EMAIL', 'MEETING', 'ATTIO', 'NONE');

-- CreateTable
CREATE TABLE "GranolaConnection" (
    "userId" TEXT NOT NULL,
    "authEnc" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lastSyncedAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GranolaConnection_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "GranolaNote" (
    "id" TEXT NOT NULL,
    "granolaId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "webUrl" TEXT,
    "meetingAt" TIMESTAMP(3) NOT NULL,
    "noteUpdatedAt" TIMESTAMP(3) NOT NULL,
    "attendees" JSONB NOT NULL DEFAULT '[]',
    "content" TEXT NOT NULL DEFAULT '',
    "processedAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "extractAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,

    CONSTRAINT "GranolaNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "recipient" TEXT,
    "company" TEXT,
    "dueDate" DATE,
    "ownerHint" TEXT,
    "tag" TEXT,
    "action" "ProposalAction" NOT NULL DEFAULT 'NONE',
    "confidence" INTEGER NOT NULL,
    "status" "ProposalStatus" NOT NULL DEFAULT 'PROPOSED',
    "denyReason" TEXT,
    "taskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GranolaNote_userId_meetingAt_idx" ON "GranolaNote"("userId", "meetingAt");

-- CreateIndex
CREATE UNIQUE INDEX "GranolaNote_userId_granolaId_key" ON "GranolaNote"("userId", "granolaId");

-- CreateIndex
CREATE INDEX "Proposal_userId_status_idx" ON "Proposal"("userId", "status");

-- AddForeignKey
ALTER TABLE "GranolaConnection" ADD CONSTRAINT "GranolaConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GranolaNote" ADD CONSTRAINT "GranolaNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "GranolaNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Supabase exposes the public schema over its REST API; the app only uses Prisma.
ALTER TABLE "GranolaConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GranolaNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Proposal" ENABLE ROW LEVEL SECURITY;
