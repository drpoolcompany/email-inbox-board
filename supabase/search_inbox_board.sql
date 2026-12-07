-- NOT APPLIED YET. Needs Daniel's OK, then run once in the Supabase SQL editor (project nulgnedluaydgkcqonoh).
-- Why: get_inbox_board() only returns open items plus items done in the last 7 days, and the tables are locked
-- to signed-in staff (RLS), so the public page cannot query chalkboard_items directly. This read-only function
-- lets the board search ALL items (open and done, any age). Same pattern as get_inbox_board().
-- It matches on title, detail, status_note, contact_email, assigned_to, done_by, tags, id and the linked customer's
-- name/account no. It does NOT return contact_email or status_note (the page is public); it only uses them to match.
create or replace function public.search_inbox_board(p_q text)
returns json
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  words text[];
  cap int := 50;
  fold text := 'áàâäãåéèêëíìîïóòôöõúùûüñçÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÑÇ';
  flat text := 'aaaaaaeeeeiiiiooooouuuuncaaaaaaeeeeiiiiooooouuuunc';
begin
  p_q := left(coalesce(p_q, ''), 100);
  select array_agg(x) into words from unnest(regexp_split_to_array(lower(translate(trim(p_q), fold, flat)), '\s+')) x where x <> '';
  if words is null or length(trim(p_q)) < 2 then
    return json_build_object('items', '[]'::json, 'more', false);
  end if;
  return (
    with hay as (
      select i.id, i.bucket, i.title, i.detail, i.amount, i.link, i.at, i.created_at, i.done, i.done_by, i.done_at,
             i.tags, i.folder, i.reopened, i.assigned_to, i.checked_at, c.name as customer_name,
             lower(translate(concat_ws(' ', i.id, i.title, i.detail, i.status_note, i.contact_email, i.assigned_to, i.done_by,
                    array_to_string(i.tags, ' '), i.amount::text, c.name, c.account_no), fold, flat)) as h
        from public.chalkboard_items i
        left join public.customers c on c.id = i.customer_id
    ), hits as (
      select * from hay
       where not exists (select 1 from unnest(words) w2
                          where position(w2 in h) = 0)
       order by at desc
       limit cap + 1
    )
    select json_build_object(
      'items', coalesce((select json_agg(row_to_json(t) order by t.at desc) from (
                 select id, bucket, title, detail, amount, link, at, created_at, done, done_by, done_at, tags, folder,
                        reopened, assigned_to, checked_at, customer_name from hits order by at desc limit cap) t), '[]'::json),
      'more', (select count(*) > cap from hits));
end $function$;
grant execute on function public.search_inbox_board(text) to anon, authenticated;
