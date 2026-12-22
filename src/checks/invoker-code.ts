// Look before writing as master (foundation 0.8.2, Task 8).
//
// Some checks write to app tables while logged in as master: the handover's own check (verifyHandover, through each
// suite's world and probes) does, and an app's preflight may. A write runs whatever code the table carries, and an ordinary
// (not security definer) function runs with the rights of whoever is writing: here, master's. So before the first such
// write, this looks for that code and refuses.
//
// What counts: an ordinary function, outside pg_catalog and not part of an extension, that a write to (or a read of) an
// app's table would run, through any of these routes:
//   a trigger (its function or its when condition), a column default, a generated column, a constraint (check), a domain
//   used by a column (its check or its default, followed through arrays, domains over domains and composite types), an
//   index expression or predicate, a partition key, a rule (a view's own rule included), a row policy, and a range type
//   used by a column (its subtype_diff and canonical functions, which a GiST index runs on a write).
// A row policy counts because a visitor's write made under a master login can step back to master.
// Found only through the catalog's links (pg_depend, and pg_trigger for the trigger's own function), never by reading text.
// pg_catalog's functions are trusted, except a short named list (BUILTINS_THAT_RUN_TEXT, below) that run SQL given as text or
// change the session: any route reaching one of those is refused, since what it runs has no catalog link. Postgres keeps no
// pg_depend link to its own built-ins, so for these alone the route's stored expression (the parsed node tree the catalog
// keeps, never source text) is searched for the built-in's oid.
//
// Operators, casts and aggregates: the catalog links a use of an operator to the operator, not to the function behind it,
// and an aggregate's own steps aren't linked at all. So any operator, cast or aggregate an app owns (in its schemas, or
// owned by its roles) is refused outright, wherever it is used. Neither app has one. An operator that is reached and not
// the app's (made by master in public, say) is followed to its function and judged like any other.
//
// Whose tables: the ownership map's (foundation.apps where it exists, together with the code map, db/roles/ownership.ts),
// never the current owner's. Before a handover everything still belongs to master, so asking "who owns this?" would find
// nothing. The foundation's own tables are not judged: its code is the foundation's own, reviewed and released with it.
//
// The limit: this looks, then the writes follow. Someone holding an app's deploy password could change a function between
// the look and the write. The real fix is R4.1: run the checks under a login that is not master.
// Not judged either: what a reached function itself calls. A security definer function runs as its owner, so its
// callees do too; an ordinary one is refused before its callees matter.
// Nor a function or operator in public that shares its name with one of Postgres's own, reached by SQL that names it without
// a schema: no table links to it. This look and the checks write Postgres's own functions with their schema, and the
// release steps look for such a name first (docs/database.md, 0.8.2, step C). The suites' worlds and probes: R4.1, as above.
import type pg from 'pg';
import { OWNERSHIP } from '../../db/roles/ownership';
import { loadOwnership } from '../db/ownership-source';
import type { OwnershipMap } from '../db/roles';

// Both maps, joined: the table's apps (a fourth app included) and the code's three, so neither can drop an entry.
async function appEntries(db: pg.Client) {
  const maps: OwnershipMap[] = [OWNERSHIP, (await loadOwnership(db)).map];
  const schemas = new Map<string, string>(), publics = new Map<string, string>(), roles = new Map<string, string>();
  for (const m of maps) {
    for (const app of Object.keys(m.ledgers)) {
      if (app === 'foundation') continue;
      for (const s of m.schemas[app] ?? []) schemas.set(s, app);
      for (const p of m.publicObjects[app] ?? []) publics.set(p, app);
      roles.set(`${app}_owner`, app);
      roles.set(`${app}_deploy`, app);
    }
  }
  return { schemas, publics, roles };
}

// $1/$2 the apps' schemas and whose; $3/$4 their public objects and whose; $5/$6 their roles and whose; $7 the built-ins refused.
const REACHABLE_SQL = `-- invoker code reachable from app tables
with recursive
app_schema as (select s.nspname, s.app from unnest($1::text[], $2::text[]) as s(nspname, app)),
app_public as (select p.relname, p.app from unnest($3::text[], $4::text[]) as p(relname, app)),
app_role as (select r.rolname, r.app from unnest($5::text[], $6::text[]) as r(rolname, app)),
app_rel as (
  select c.oid, coalesce(s.app, p.app) as app, n.nspname, pg_catalog.format('%I.%I', n.nspname, c.relname) as name
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  left join app_schema s on s.nspname = n.nspname
  left join app_public p on n.nspname = 'public' and p.relname = c.relname
  where c.relkind in ('r', 'p', 'v', 'm', 'f') and (s.app is not null or p.app is not null)
),
-- Everything attached to an app table that can hold an expression, as (catalog, object, how it is reached), with the
-- expression as the catalog stores it, parsed (a node tree: each call is ":funcid <oid>"; this is not source text).
route_obj(app, via, classid, objid, tree) as (
  select r.app, pg_catalog.format('trigger %I on %s', t.tgname, r.name), 'pg_catalog.pg_trigger'::pg_catalog.regclass, t.oid, t.tgqual::text
    from pg_catalog.pg_trigger t join app_rel r on r.oid = t.tgrelid
  union all
  select r.app, case when a.attgenerated <> '' then pg_catalog.format('generated column %s.%I', r.name, a.attname)
                     else pg_catalog.format('default of %s.%I', r.name, a.attname) end,
         'pg_catalog.pg_attrdef'::pg_catalog.regclass, ad.oid, ad.adbin::text
    from pg_catalog.pg_attrdef ad join app_rel r on r.oid = ad.adrelid
    join pg_catalog.pg_attribute a on a.attrelid = ad.adrelid and a.attnum = ad.adnum
  union all
  select r.app, pg_catalog.format('constraint %I on %s', co.conname, r.name), 'pg_catalog.pg_constraint'::pg_catalog.regclass, co.oid, co.conbin::text
    from pg_catalog.pg_constraint co join app_rel r on r.oid = co.conrelid
  union all
  select r.app, pg_catalog.format('index %I.%I on %s', r.nspname, ic.relname, r.name), 'pg_catalog.pg_class'::pg_catalog.regclass, i.indexrelid,
         pg_catalog.concat_ws(' ', i.indexprs::text, i.indpred::text)
    from pg_catalog.pg_index i join app_rel r on r.oid = i.indrelid join pg_catalog.pg_class ic on ic.oid = i.indexrelid
  union all
  select r.app, pg_catalog.format('partition key of %s', r.name), 'pg_catalog.pg_class'::pg_catalog.regclass, r.oid,
         (select pt.partexprs::text from pg_catalog.pg_partitioned_table pt where pt.partrelid = r.oid)
    from app_rel r
  union all
  select r.app, case when w.rulename = '_RETURN' then pg_catalog.format('view %s', r.name)
                     else pg_catalog.format('rule %I on %s', w.rulename, r.name) end,
         'pg_catalog.pg_rewrite'::pg_catalog.regclass, w.oid, pg_catalog.concat_ws(' ', w.ev_qual::text, w.ev_action::text)
    from pg_catalog.pg_rewrite w join app_rel r on r.oid = w.ev_class
  union all
  select r.app, pg_catalog.format('row policy %I on %s', pol.polname, r.name), 'pg_catalog.pg_policy'::pg_catalog.regclass, pol.oid,
         pg_catalog.concat_ws(' ', pol.polqual::text, pol.polwithcheck::text)
    from pg_catalog.pg_policy pol join app_rel r on r.oid = pol.polrelid
),
-- The types an app table uses: its columns' types, and every type a route's expression uses (a constant, a cast, a
-- domain coercion), each followed through domains, arrays, composite types, ranges, multiranges, and the types a domain's
-- own check or default uses. The second column says how the table reaches the type.
col_type(t, used, app) as (
  select a.atttypid, pg_catalog.format('a column type of %s', r.name), r.app from pg_catalog.pg_attribute a join app_rel r on r.oid = a.attrelid
  where a.attnum > 0 and not a.attisdropped
  union
  select dep.refobjid, pg_catalog.format('used by %s', ro.via), ro.app from route_obj ro join pg_catalog.pg_depend dep
    on dep.classid = ro.classid and dep.objid = ro.objid and dep.refclassid = 'pg_catalog.pg_type'::pg_catalog.regclass
    -- objsubid 0: what the expression uses. A table's own links to its columns' types carry the column's number; those
    -- types are already its column types, just above.
    and dep.objsubid = 0
  where true -- every type a route's expression uses
  union
  -- An index's expression columns store the expression's result type. Postgres 17 also links the index to that type, but
  -- this does not rest on it: whatever makes the value (a definer function included), the stored column has the type. The
  -- label matches the index's route above, so the two never name the same type twice. Columns copied from the table
  -- (indkey not 0) are already its column types. The other relations attached to a table store only built-in types: its
  -- TOAST table (oid, integer, bytea) and its owned sequences.
  select a.atttypid, pg_catalog.format('used by index %I.%I on %s', r.nspname, ic.relname, r.name), r.app
    from pg_catalog.pg_index i join app_rel r on r.oid = i.indrelid join pg_catalog.pg_class ic on ic.oid = i.indexrelid
    join pg_catalog.pg_attribute a on a.attrelid = i.indexrelid and a.attnum > 0 and i.indkey[a.attnum - 1] = 0
  where true -- every type an index expression column stores
  union
  select x.next, ct.used, ct.app from col_type ct join pg_catalog.pg_type ty on ty.oid = ct.t
  cross join lateral (
    select ty.typbasetype as next where ty.typtype = 'd'
    union all select ty.typelem where ty.typcategory = 'A' and ty.typelem <> 0
    union all select a2.atttypid from pg_catalog.pg_attribute a2
      where ty.typtype = 'c' and a2.attrelid = ty.typrelid and a2.attnum > 0 and not a2.attisdropped
    union all select rg.rngsubtype from pg_catalog.pg_range rg where ty.typtype = 'r' and rg.rngtypid = ty.oid
    union all select rg.rngtypid from pg_catalog.pg_range rg where ty.typtype = 'm' and rg.rngmultitypid = ty.oid
    union all select dc.refobjid from pg_catalog.pg_constraint co join pg_catalog.pg_depend dc
      on dc.classid = 'pg_catalog.pg_constraint'::pg_catalog.regclass and dc.objid = co.oid and dc.refclassid = 'pg_catalog.pg_type'::pg_catalog.regclass
      where ty.typtype = 'd' and co.contypid = ty.oid
    union all select dd.refobjid from pg_catalog.pg_depend dd
      where ty.typtype = 'd' and dd.classid = 'pg_catalog.pg_type'::pg_catalog.regclass and dd.objid = ty.oid
        and dd.refclassid = 'pg_catalog.pg_type'::pg_catalog.regclass
  ) x
),
col_types as (
  select distinct ct.t as oid, ct.used, ct.app, ty.typtype, pg_catalog.format('%I.%I', tn.nspname, ty.typname) as name
  from col_type ct join pg_catalog.pg_type ty on ty.oid = ct.t join pg_catalog.pg_namespace tn on tn.oid = ty.typnamespace
),
-- Every route, and each type the table uses (its checks, its default, a range's functions).
links(app, via, classid, objid, tree) as (
  select ro.app, ro.via, ro.classid, ro.objid, ro.tree from route_obj ro
  union all
  select d.app, pg_catalog.format('domain %s (its check %I), %s', d.name, co.conname, d.used),
         'pg_catalog.pg_constraint'::pg_catalog.regclass, co.oid, co.conbin::text
    from pg_catalog.pg_constraint co join col_types d on d.oid = co.contypid and d.typtype = 'd'
  union all
  -- Every type a column uses, not only domains: a domain's default, and a range type's subtype_diff and canonical functions,
  -- are each linked from the type itself.
  select d.app, case d.typtype when 'd' then pg_catalog.format('domain %s (its default), %s', d.name, d.used)
                               when 'r' then pg_catalog.format('range type %s (its functions), %s', d.name, d.used)
                               else pg_catalog.format('type %s, %s', d.name, d.used) end,
         'pg_catalog.pg_type'::pg_catalog.regclass, d.oid,
         (select ty.typdefaultbin::text from pg_catalog.pg_type ty where ty.oid = d.oid)
    from col_types d where true -- every type a column uses
),
reached(app, via, fn) as (
  select l.app, l.via, dep.refobjid from links l join pg_catalog.pg_depend dep
    on dep.classid = l.classid and dep.objid = l.objid and dep.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
  union
  select l.app, l.via, t.tgfoid from links l join pg_catalog.pg_trigger t
    on l.classid = 'pg_catalog.pg_trigger'::pg_catalog.regclass and t.oid = l.objid
),
reached_op(app, via, op) as (
  select l.app, l.via, dep.refobjid from links l join pg_catalog.pg_depend dep
    on dep.classid = l.classid and dep.objid = l.objid and dep.refclassid = 'pg_catalog.pg_operator'::pg_catalog.regclass
),
-- Ordinary: not security definer, outside pg_catalog, not an extension's.
ordinary as (
  select p.oid, pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)) as name
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where not p.prosecdef and n.nspname <> 'pg_catalog'
    and not exists (select 1 from pg_catalog.pg_depend e where e.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass and e.objid = p.oid and e.deptype = 'e')
),
type_name as (
  select ty.oid, ty.typowner, tn.nspname,
    case when tn.nspname = 'pg_catalog' then pg_catalog.format_type(ty.oid, null) else pg_catalog.format('%I.%I', tn.nspname, ty.typname) end as name
  from pg_catalog.pg_type ty join pg_catalog.pg_namespace tn on tn.oid = ty.typnamespace
),
op_name as (
  select o.oid, o.oprowner, n.nspname, o.oprcode,
    pg_catalog.format('%I.%s(%s, %s)', n.nspname, o.oprname,
      coalesce((select tl.name from type_name tl where tl.oid = o.oprleft), 'none'),
      coalesce((select tr.name from type_name tr where tr.oid = o.oprright), 'none')) as name
  from pg_catalog.pg_operator o join pg_catalog.pg_namespace n on n.oid = o.oprnamespace
),
-- The built-ins refused wherever an app table reaches them ($7, BUILTINS_THAT_RUN_TEXT below). Postgres records no
-- pg_depend link to its own built-in (pinned) functions, so these are found by their oid in each link's stored tree.
risky_builtin as (
  select f.oid from pg_catalog.unnest($7::text[]) b(sig)
  cross join lateral (select pg_catalog.to_regprocedure(b.sig)::pg_catalog.oid as oid) f where f.oid is not null
),
not_extension(classid, objid) as (select e.classid, e.objid from pg_catalog.pg_depend e where e.deptype = 'e'),
found(line) as (
  select distinct pg_catalog.format('built-in %s runs code chosen by a value (SQL given as text, or a type named by text or oid), or changes the session for later statements, reached by %s (%s)',
         (select pg_catalog.format('pg_catalog.%I(%s)', p.proname, pg_catalog.oidvectortypes(p.proargtypes)) from pg_catalog.pg_proc p where p.oid = b.oid),
         r.via, r.app)
    from (select l.app, l.via, b.oid from links l join risky_builtin b
            on pg_catalog.strpos(l.tree, ' :funcid ' || b.oid::text || ' ') > 0) as r(app, via, oid)
    join risky_builtin b on b.oid = r.oid
  union
  select distinct pg_catalog.format('function %s runs with the writer''s rights (not security definer), reached by %s (%s)', o.name, r.via, r.app)
    from reached r join ordinary o on o.oid = r.fn
  union
  select distinct pg_catalog.format('operator %s runs function %s with the writer''s rights (not security definer), reached by %s (%s)', op.name, o.name, r.via, r.app)
    from reached_op r join op_name op on op.oid = r.op join ordinary o on o.oid = op.oprcode::pg_catalog.oid
  union
  select pg_catalog.format('operator %s belongs to %s, and an app''s operators are refused outright (the catalog does not link a use of one to its function)',
         op.name, coalesce(s.app, ro.app))
    from op_name op left join app_schema s on s.nspname = op.nspname left join app_role ro on ro.rolname = pg_catalog.pg_get_userbyid(op.oprowner)
    where (s.app is not null or ro.app is not null)
      and not exists (select 1 from not_extension x where x.classid = 'pg_catalog.pg_operator'::pg_catalog.regclass and x.objid = op.oid)
  union
  select pg_catalog.format('aggregate %I.%I(%s) belongs to %s, and an app''s aggregates are refused outright (the catalog does not link its steps)',
         n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid), coalesce(s.app, ro.app))
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    left join app_schema s on s.nspname = n.nspname left join app_role ro on ro.rolname = pg_catalog.pg_get_userbyid(p.proowner)
    where p.prokind = 'a' and (s.app is not null or ro.app is not null)
      and not exists (select 1 from not_extension x where x.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass and x.objid = p.oid)
  union
  select pg_catalog.format('cast from %s to %s belongs to %s, and an app''s casts are refused outright', src.name, tgt.name,
         coalesce(ss.app, ts.app, fs.app, sr.app, tr.app, fr.app))
    from pg_catalog.pg_cast c
    join type_name src on src.oid = c.castsource join type_name tgt on tgt.oid = c.casttarget
    left join pg_catalog.pg_proc f on f.oid = c.castfunc left join pg_catalog.pg_namespace fn on fn.oid = f.pronamespace
    left join app_schema ss on ss.nspname = src.nspname left join app_schema ts on ts.nspname = tgt.nspname
    left join app_schema fs on fs.nspname = fn.nspname
    left join app_role sr on sr.rolname = pg_catalog.pg_get_userbyid(src.typowner)
    left join app_role tr on tr.rolname = pg_catalog.pg_get_userbyid(tgt.typowner)
    left join app_role fr on fr.rolname = pg_catalog.pg_get_userbyid(f.proowner)
    where coalesce(ss.app, ts.app, fs.app, sr.app, tr.app, fr.app) is not null
      and not exists (select 1 from not_extension x where x.classid = 'pg_catalog.pg_cast'::pg_catalog.regclass and x.objid = c.oid)
      -- A cast Postgres makes itself as part of a type (a range's cast to its multirange) is the type's, judged with it.
      and not exists (select 1 from pg_catalog.pg_depend i where i.classid = 'pg_catalog.pg_cast'::pg_catalog.regclass and i.objid = c.oid and i.deptype = 'i')
)
select line from found order by line`;

// The built-ins in pg_catalog that an app's table must never reach, wherever they sit. Every other pg_catalog function is
// trusted, as the brief says; these are not, because each runs code chosen by a value, which the catalog can't see past.
// Chosen by one pass over pg_catalog (Task 8 fix round 2), by family: every function callable from SQL whose arguments
// name a query, a type, a relation or a function (text, oid, reg*, cstring), plus those that change the session:
//   query_to_xml, query_to_xmlschema, query_to_xml_and_xmlschema, ts_stat and ts_rewrite(tsquery, text) run SQL handed to
//     them as text, so the function named inside that text has no catalog link from the table;
//   table_to_xml…, schema_to_xml… and database_to_xml… (each with its xmlschema and xml_and_xmlschema forms) build and run
//     queries over whatever tables, views or schemas they are given, so a view's code runs with no link from the table either;
//   pg_input_is_valid and pg_input_error_info, and the input functions that take a type's oid (domain_in, array_in,
//     record_in, range_in, multirange_in), run the input of a type chosen by a value: for a domain that is its checks, for
//     an array, a composite or a range the same of the types inside it. A type named as text or by a bare oid has no link;
//   set_config changes a setting (the role, the search path) for the statements that follow in the same transaction.
// Not judging every built-in: this is the short list of those that run SQL or change what later statements do.
export const BUILTINS_THAT_RUN_TEXT = [
  'pg_catalog.query_to_xml(text, boolean, boolean, text)',
  'pg_catalog.query_to_xmlschema(text, boolean, boolean, text)',
  'pg_catalog.query_to_xml_and_xmlschema(text, boolean, boolean, text)',
  'pg_catalog.ts_stat(text)',
  'pg_catalog.ts_stat(text, text)',
  'pg_catalog.ts_rewrite(tsquery, text)',
  ...['table', 'schema', 'database'].flatMap((what) => ['xml', 'xmlschema', 'xml_and_xmlschema'].map((form) => {
    const args = what === 'table' ? 'regclass, boolean, boolean, text' : what === 'schema' ? 'name, boolean, boolean, text' : 'boolean, boolean, text';
    return `pg_catalog.${what}_to_${form}(${args})`;
  })),
  'pg_catalog.pg_input_is_valid(text, text)',
  'pg_catalog.pg_input_error_info(text, text)',
  ...['domain_in', 'array_in', 'record_in', 'range_in', 'multirange_in'].map((f) => `pg_catalog.${f}(cstring, oid, integer)`),
  'pg_catalog.set_config(text, text, boolean)',
];

// The query and its parameters, for the scratch suite's sabotage lines (each runs this query with one part of it taken out).
export const INVOKER_CODE_SQL = REACHABLE_SQL;
export async function invokerCodeParams(db: pg.Client): Promise<unknown[]> {
  const { schemas, publics, roles } = await appEntries(db);
  return [[...schemas.keys()], [...schemas.values()], [...publics.keys()], [...publics.values()], [...roles.keys()], [...roles.values()], BUILTINS_THAT_RUN_TEXT];
}

// Each piece of ordinary code an app's tables would run as the writer, and each operator, cast or aggregate an app owns,
// one line each, naming it and what reaches it. [] when there is none.
export async function invokerCodeReachable(db: pg.Client): Promise<string[]> {
  const rows = (await db.query(REACHABLE_SQL, await invokerCodeParams(db))).rows as { line: string }[];
  return rows.map((r) => r.line);
}

// Throws, naming each one, when there is any: call it before the first write made as master.
export async function refuseIfInvokerCodeReachable(db: pg.Client): Promise<void> {
  const found = await invokerCodeReachable(db);
  if (!found.length) return;
  throw new Error(`not writing as master: ${found.length === 1 ? 'this code' : `these ${found.length} pieces of code`} would run with master's rights when an app's table is written: `
    + `${found.join(' | ')}. Make each function security definer with set search_path = '', or remove it; an app may not own an operator, cast or aggregate, `
    + 'nor reach a built-in that runs code chosen by a value or changes the session');
}
