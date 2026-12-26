// Runs the SQL of the filter example on PostgreSQL. Only the build and the
// tests use this. The page gets the rows.
import {PGlite} from "@electric-sql/pglite"
import {notes, snoop} from "./src/demos.ts"
import type {Engine, Found, Viewer} from "./src/engine.ts"

export const readers = ["visitor", "Ada", "head gardener"] as const satisfies Viewer[]

/** The rows that PostgreSQL finds for each reader. */
export async function record(engine: Engine): Promise<Record<string, Found>> {
  const db = new PGlite()
  try {
    await db.exec(`
      CREATE TABLE trees (id bigint PRIMARY KEY, variety text NOT NULL);
      CREATE TABLE notes (id bigint PRIMARY KEY, tree_id bigint NOT NULL REFERENCES trees, author text NOT NULL, text text NOT NULL)`)
    const {trees} = engine.run("{ trees(limit: 12) { id variety } }").body.data as {trees: {id: string; variety: string}[]}
    for (const t of trees) await db.query("INSERT INTO trees VALUES ($1, $2)", [t.id, t.variety])
    for (const [i, n] of notes.entries()) await db.query("INSERT INTO notes VALUES ($1, $2, $3, $4)", [i + 1, n.tree, n.author, n.text])
    const found: Record<string, Found> = {}
    for (const reader of readers) {
      const {sql} = engine.search(snoop, reader)
      if (sql.length > 1) throw new Error(`The filter example sent ${sql.length} statements`)
      found[reader] = sql[0] ? (await db.query<Found[number]>(sql[0].text, sql[0].values)).rows : []
    }
    return found
  } finally { await db.close() }
}
