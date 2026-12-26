import { getDb } from "@/db/client";
import type { Tag } from "@/db/types";

export async function listTags(): Promise<Tag[]> {
  const db = await getDb();
  return db.select<Tag[]>("select * from tags where is_deleted = 0 order by name asc");
}

export async function createTag(name: string, color: string): Promise<number> {
  const db = await getDb();
  const result = await db.execute(
    "insert into tags (name, color) values ($1, $2)",
    [name, color],
  );
  return result.lastInsertId as number;
}

export async function updateTag(id: number, input: { name?: string; color?: string }): Promise<void> {
  const db = await getDb();
  const fields: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  for (const [key, value] of Object.entries(input)) {
    fields.push(`${key} = $${i}`);
    values.push(value);
    i += 1;
  }
  if (fields.length === 0) return;
  values.push(id);
  await db.execute(`update tags set ${fields.join(", ")} where id = $${i}`, values);
}

export async function deleteTag(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("update tags set is_deleted = 1 where id = $1", [id]);
}

/** Wie viele Buchungen einen Tag tragen und was sie zusammen ausmachen */
export async function getTagUsage(): Promise<Map<number, { count: number; cents: number }>> {
  const db = await getDb();
  const rows = await db.select<{ tag_id: number; n: number; cents: number }[]>(
    "select tt.tag_id, count(*) as n, sum(t.amount_cents) as cents from transaction_tags tt join transactions t on t.id = tt.transaction_id where t.is_deleted = 0 group by tt.tag_id",
  );
  return new Map(rows.map((row) => [row.tag_id, { count: row.n, cents: row.cents }]));
}
