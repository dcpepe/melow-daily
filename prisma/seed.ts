import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

// The board's columns. Idempotent: safe to run on every deploy.
export const COLUMNS = [
  { key: "inbox", name: "Inbox", sortOrder: 0, isDone: false },
  { key: "todo", name: "To do", sortOrder: 1, isDone: false },
  { key: "doing", name: "Doing today", sortOrder: 2, isDone: false },
  { key: "waiting", name: "Waiting", sortOrder: 3, isDone: false },
  { key: "review", name: "In review", sortOrder: 4, isDone: false },
  { key: "done", name: "Done", sortOrder: 5, isDone: true },
];

async function main() {
  for (const c of COLUMNS) {
    await db.boardColumn.upsert({
      where: { key: c.key },
      update: {},
      create: c,
    });
  }
  console.log(`[seed] ${COLUMNS.length} board columns present`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
