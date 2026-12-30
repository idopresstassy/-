-- Stage 2: enroll 40 additional public, uncached Google Docs (50 total).
-- Only writes to book_sync_state: no book text, URL, membership or Drive edits.
-- Requires the 50-book server release to be LIVE before applying.
do $guard$
declare eligible_count integer;
begin
  select count(*) into eligible_count from public.books b
  left join public.book_sync_state s on s.book_id = b.id
  where b.id = any (array[150001,150002,150003,150004,150005,150006,150007,210004,210005,210006,210007,240001,240002,240003,240004,240005,240006,240007,270001,270002,270003,270004,270005,270006,270007,270008,300001,300002,330001,390001,390002,390003,390004,390005,390006,420001,420002,450001,450002,510009]::bigint[])
    and s.book_id is null
    and b.is_public is true
    and b.content is null
    and b.source_url ~ '^https://docs[.]google[.]com/document/d/[A-Za-z0-9_-]+';
  if eligible_count <> 40 then
    raise exception 'Expected 40 eligible new books, got %; sync list unchanged',eligible_count;
  end if;
end $guard$;

insert into public.book_sync_state (book_id, source_doc_id, enabled)
select b.id, substring(b.source_url from '/document/d/([A-Za-z0-9_-]+)'), true
from public.books b
where b.id = any (array[150001,150002,150003,150004,150005,150006,150007,210004,210005,210006,210007,240001,240002,240003,240004,240005,240006,240007,270001,270002,270003,270004,270005,270006,270007,270008,300001,300002,330001,390001,390002,390003,390004,390005,390006,420001,420002,450001,450002,510009]::bigint[])
  and b.is_public is true
  and b.content is null
  and b.source_url ~ '^https://docs[.]google[.]com/document/d/[A-Za-z0-9_-]+'
on conflict (book_id) do nothing;
