-- ============================================================================
-- Archivage permanent des médias
-- ============================================================================
-- À exécuter dans l'éditeur SQL Supabase, APRÈS supabase-schema.sql.
-- Ce fichier est indépendant : il ne rejoue aucune des politiques déjà créées.
--
-- Pourquoi : kie.ai supprime les fichiers générés au bout de 14 jours et les
-- fichiers envoyés (images de référence) au bout de 3 jours. Sans copie, les
-- dossiers rangent des images qui finissent par disparaître, et les vignettes
-- de référence de l'historique cassent au bout de 72 h.
-- ============================================================================

-- 1. Colonnes de suivi de l'archivage
--    On garde les URL kie.ai d'origine : elles restent valides quelques jours
--    et servent d'affichage immédiat pendant que la copie se fait.
alter table generations add column if not exists storage_paths text[] default '{}';
alter table generations add column if not exists ref_paths text[] default '{}';
-- 'pending' | 'done' | 'partial' | 'failed' | 'skipped'
alter table generations add column if not exists archive_state text default 'pending';

-- 2. Le seau. Privé : les URL sont signées à la demande et expirent, sinon
--    n'importe qui devinant un chemin lirait les images d'un autre compte.
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 52428800)  -- 50 Mo par fichier
on conflict (id) do nothing;

-- 3. Cloisonnement par utilisateur.
--    Convention de chemin : <user_id>/<generation_id>/<n>.<ext>
--    Le premier segment doit être l'identifiant du demandeur — c'est ce que
--    vérifient les quatre politiques ci-dessous.
drop policy if exists "media read own" on storage.objects;
create policy "media read own" on storage.objects for select
  to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "media insert own" on storage.objects;
create policy "media insert own" on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "media update own" on storage.objects;
create policy "media update own" on storage.objects for update
  to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "media delete own" on storage.objects;
create policy "media delete own" on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 4. Poids total archivé par utilisateur.
--    Le quota Storage est facturé par projet, pas par compte : sans ce compteur
--    un seul utilisateur peut saturer le Go partagé par tout le monde.
create or replace function media_usage()
returns table (bytes bigint, files bigint)
language sql
security invoker
set search_path = ''
as $$
  select
    coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint,
    count(*)::bigint
  from storage.objects o
  where o.bucket_id = 'media'
    and (storage.foldername(o.name))[1] = auth.uid()::text;
$$;
