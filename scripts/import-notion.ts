/**
 * One-time import of the "Pepe + Alex Kanban" Notion board into Melow Daily.
 *
 *   NOTION_TOKEN=secret_xxx npm run import:notion -- --dry-run
 *   NOTION_TOKEN=secret_xxx npm run import:notion
 *   ...                     npm run import:notion -- --include-done
 *
 * Needs POSTGRES_PRISMA_URL / POSTGRES_URL_NON_POOLING (the app's database) and a Notion internal
 * integration token with read access to the board (share the board with it).
 * Safe to re-run: cards already imported (matched by Notion page id) are skipped.
 */
import { PrismaClient, type Priority } from "@prisma/client";

const NOTION_VERSION = "2025-09-03";
const DATA_SOURCE_ID = process.env.NOTION_DATA_SOURCE_ID || "07402604-5230-4e61-b765-22a4fa57d123";

const STATUS_TO_COLUMN: Record<string, string> = {
  "To do": "todo",
  "Doing - Today": "doing",
  Waiting: "waiting",
  "Waiting / Review": "review",
  Done: "done",
};

type RichText = { plain_text: string }[];
type NotionPage = {
  id: string;
  url: string;
  in_trash?: boolean;
  archived?: boolean;
  properties: Record<string, Record<string, unknown>>;
};

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const includeDone = args.has("--include-done");

async function notion(path: string, body: unknown) {
  const token = process.env.NOTION_TOKEN;
  if (!token) throw new Error("Set NOTION_TOKEN to a Notion integration token");
  const res = await fetch(`https://api.notion.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Notion ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function allPages(): Promise<NotionPage[]> {
  const pages: NotionPage[] = [];
  let cursor: string | undefined;
  do {
    const r = await notion(`data_sources/${DATA_SOURCE_ID}/query`, {
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    pages.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return pages;
}

const text = (rt: unknown) => ((rt as RichText) || []).map((t) => t.plain_text).join("").trim();

function read(page: NotionPage) {
  const p = page.properties;
  const status = (p.Status?.status as { name?: string } | null)?.name ?? null;
  const due = (p.Due?.date as { start?: string } | null)?.start ?? null;
  const priority = (p.Priority?.select as { name?: string } | null)?.name ?? null;
  const tags = ((p.Tags?.multi_select as { name: string }[]) || []).map((t) => t.name);
  const ownerEmails = ((p.Owner?.people as { person?: { email?: string } }[]) || [])
    .map((u) => u.person?.email?.toLowerCase())
    .filter((e): e is string => !!e);
  return {
    title: text(p.Task?.title) || "Untitled",
    description: text(p.Notes?.rich_text),
    status,
    due: due ? due.slice(0, 10) : null,
    priority: priority && ["P0", "P1", "P2"].includes(priority) ? (priority as Priority) : null,
    tags,
    ownerEmails,
  };
}

async function main() {
  const db = new PrismaClient();
  try {
    const columns = Object.fromEntries((await db.boardColumn.findMany()).map((c) => [c.key, c]));
    if (!columns.todo) throw new Error("Board columns missing: run `npm run db:seed` first");
    const users = await db.user.findMany();
    const pages = (await allPages()).filter((p) => !p.in_trash && !p.archived);
    console.log(`Found ${pages.length} cards on the Notion board`);

    let created = 0;
    let skipped = 0;
    let order = 0;
    for (const page of pages) {
      const card = read(page);
      const key = card.status ? STATUS_TO_COLUMN[card.status] ?? "inbox" : "inbox";
      if (key === "done" && !includeDone) {
        skipped++;
        continue;
      }
      const exists = await db.task.findUnique({ where: { notionPageId: page.id }, select: { id: true } });
      if (exists) {
        skipped++;
        continue;
      }
      const owners = users.filter((u) => card.ownerEmails.includes(u.email));
      const col = columns[key];
      console.log(`${dryRun ? "[dry run] " : ""}${col.name}: ${card.title}`);
      if (dryRun) continue;

      const task = await db.task.create({
        data: {
          title: card.title.slice(0, 300),
          description: card.description,
          columnId: col.id,
          sortOrder: ++order * 1024,
          priority: card.priority,
          dueDate: card.due ? new Date(`${card.due}T00:00:00.000Z`) : null,
          tags: card.tags,
          owners: { connect: owners.map((o) => ({ id: o.id })) },
          source: "NOTION",
          sourceUrl: page.url,
          notionPageId: page.id,
          completedAt: col.isDone ? new Date() : null,
        },
      });
      await db.taskActivity.create({ data: { taskId: task.id, action: "Imported from Notion", detail: card.status } });
      created++;
    }
    console.log(`${dryRun ? "Would import" : "Imported"} ${dryRun ? pages.length - skipped : created}, skipped ${skipped}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
