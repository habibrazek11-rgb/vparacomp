import pg from "pg";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split(/\r?\n/).filter(l=>l.includes("=")).map(l=>[l.slice(0,l.indexOf("=")), l.slice(l.indexOf("=")+1)]));
const src = new pg.Client({ connectionString: env.DATABASE_URL });
const dst = new pg.Client({ connectionString: env.NEON_DATABASE_URL.replace("-pooler","") });
await src.connect(); await dst.connect();
const SKIP_ROWS = new Set(["scraping_job_items", "rate_limits"]);
const tables = (await dst.query("select table_name t from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")).rows.map(r=>r.t);
const fks = (await dst.query(`select conrelid::regclass::text tbl, conname, pg_get_constraintdef(oid) def from pg_constraint where contype='f' and connamespace='public'::regnamespace`)).rows;
for (const f of fks) await dst.query(`alter table ${f.tbl} drop constraint "${f.conname}"`);
await dst.query(`truncate ${tables.map(t=>`"${t}"`).join(", ")} restart identity`);
for (const t of tables) {
  if (SKIP_ROWS.has(t)) { console.log(t, "skipped"); continue; }
  const cols = (await dst.query(`select a.attname n from pg_attribute a where a.attrelid='public."${t}"'::regclass and a.attnum>0 and not a.attisdropped and a.attgenerated=''`)).rows.map(r=>r.n);
  const srcCols = new Set((await src.query(`select column_name n from information_schema.columns where table_schema='public' and table_name=$1`,[t])).rows.map(r=>r.n));
  const use = cols.filter(c=>srcCols.has(c)); const list = use.map(c=>`"${c}"`).join(",");
  if (!srcCols.size) { console.log(t, "not in local"); continue; }
  const total = Number((await src.query(`select count(*) c from "${t}"`)).rows[0].c);
  const pk = (await src.query(`select a.attname n from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid='public."${t}"'::regclass and i.indisprimary`)).rows.map(r=>`"${r.n}"`).join(",") || list;
  const B = 1000; let done = 0;
  for (let off = 0; off < total; off += B) {
    const rows = (await src.query(`select coalesce(json_agg(x), '[]') j from (select ${list} from "${t}" order by ${pk} limit ${B} offset ${off}) x`)).rows[0].j;
    await dst.query(`insert into "${t}" (${list}) overriding system value select ${list} from json_populate_recordset(null::"${t}", $1)`, [JSON.stringify(rows)]);
    done += rows.length;
  }
  console.log(t, done, "/", total);
}
for (const f of fks) {
  try { await dst.query(`alter table ${f.tbl} add constraint "${f.conname}" ${f.def}`); }
  catch (e) { console.log("FK fail", f.tbl, f.conname, e.message); }
}
const seqs = (await dst.query(`select s.relname seq, t.relname tbl, a.attname col from pg_class s join pg_depend d on d.objid=s.oid join pg_class t on t.oid=d.refobjid join pg_attribute a on a.attrelid=t.oid and a.attnum=d.refobjsubid where s.relkind='S' and s.relnamespace='public'::regnamespace`)).rows;
for (const s of seqs) await dst.query(`select setval('public."${s.seq}"', coalesce((select max("${s.col}") from "${s.tbl}"), 0) + 1, false)`);
await dst.query("analyze");
console.log("size", (await dst.query("select pg_size_pretty(pg_database_size(current_database())) s")).rows[0].s);
await src.end(); await dst.end();
