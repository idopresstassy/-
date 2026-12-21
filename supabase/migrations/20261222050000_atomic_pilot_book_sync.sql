-- Repair: updates of changed documents previously sent the full original body
-- in a PostgREST URL filter, which can exceed server URL limits (HTTP 414).
-- This atomic RPC performs its compare-and-swap inside PostgreSQL instead.
-- Service role only: never grant access to public website users.

create or replace function public.apply_pilot_book_sync(
  p_book_id bigint,
  p_expected_updated_at timestamptz,
  p_expected_source_url text,
  p_expected_content_md5 text,
  p_old_hash text,
  p_next_hash text,
  p_new_content text,
  p_checked_at timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_book public.books%rowtype;
  v_sync public.book_sync_state%rowtype;
begin
  select * into v_sync
  from public.book_sync_state
  where book_id = p_book_id and enabled = true
  for update;

  if not found then
    raise exception '동기화 대상으로 등록된 도서가 아닙니다.';
  end if;

  select * into v_book
  from public.books
  where id = p_book_id
  for update;

  if not found then
    raise exception '원본 도서를 찾을 수 없습니다.';
  end if;

  if v_book.source_url is distinct from p_expected_source_url
     or v_sync.source_doc_id is distinct from substring(v_book.source_url from '/document/d/([A-Za-z0-9_-]+)')
     or v_book.updated_at is distinct from p_expected_updated_at
     or md5(coalesce(v_book.content, '')) is distinct from p_expected_content_md5
  then
    raise exception '동기화 중 서버 원고가 변경됐습니다. 기존 내용을 보존했습니다.';
  end if;

  if p_new_content is null
     or char_length(btrim(p_new_content)) < 200
     or octet_length(p_new_content) > 2000000
     or length(p_next_hash) <> 64
     or length(p_old_hash) <> 64
  then
    raise exception '정상적인 신규 원고가 아니므로 저장하지 않았습니다.';
  end if;

  -- The previous non-empty book text is archived in the same SQL transaction
  -- as the content swap. A failure rolls back BOTH operations.
  if coalesce(btrim(v_book.content), '') <> '' then
    insert into public.book_sync_versions
      (book_id, old_content, old_hash, next_hash, original_updated_at, source_url)
    values
      (p_book_id, v_book.content, p_old_hash, p_next_hash,
       v_book.updated_at, v_book.source_url);
  end if;

  update public.books
  set content = p_new_content, updated_at = p_checked_at
  where id = p_book_id;

  update public.book_sync_state
  set last_hash = p_next_hash,
      last_checked_at = p_checked_at,
      last_synced_at = p_checked_at,
      last_status = 'updated',
      last_chars = char_length(p_new_content),
      last_error = null
  where book_id = p_book_id;

  return true;
end
$fn$;

revoke all on function public.apply_pilot_book_sync(
  bigint, timestamptz, text, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.apply_pilot_book_sync(
  bigint, timestamptz, text, text, text, text, text, timestamptz
) to service_role;
