-- Run this in your Supabase SQL Editor (https://supabase.com/dashboard)
-- after creating a project.

-- 1. User settings (API key, preferences)
create table if not exists user_settings (
  id uuid primary key references auth.users(id) on delete cascade,
  kie_api_key text default '',
  mcp_token text default '',
  credits_max integer default 0,
  learned_costs jsonb default '{}',
  updated_at timestamptz default now()
);

-- Clé webhook kie.ai (webhookHmacKey) — PROPRE À CHAQUE COMPTE : chaque
-- utilisateur de Planche a son propre compte kie.ai (donc sa propre clé API
-- et son propre webhookHmacKey, généré sur SA page Settings kie.ai à lui).
-- Une seule clé globale pour tout le monde aurait vérifié les callbacks du
-- mauvais compte pour n'importe qui d'autre que le propriétaire de cette
-- clé. Optionnelle : si absente, la vérification de signature du webhook
-- est simplement sautée pour ce compte (voir app/api/workflow/callback),
-- la correspondance de taskId reste la protection de base.
alter table user_settings add column if not exists webhook_hmac_key text default '';

-- Clé API Grsai (second fournisseur d'images, voir lib/grsai.js) — propre à
-- chaque compte, comme la clé kie.ai. Lue uniquement par l'app web (RLS) ;
-- le MCP et l'API REST n'utilisent pas Grsai.
alter table user_settings add column if not exists grsai_api_key text default '';

-- Ordre personnalisé des modèles dans les menus (glisser-déposer, bouton
-- « Trier ») — un objet {image: [id, id, …], video: […], speech: […]},
-- un tableau d'IDs par section. Ajoutée après coup : `if not exists` pour
-- rester sans danger à rejouer même si la colonne existe déjà en prod.
alter table user_settings add column if not exists model_order jsonb default '{}';

alter table user_settings enable row level security;

create policy "Users can read own settings"
  on user_settings for select using (auth.uid() = id);
create policy "Users can insert own settings"
  on user_settings for insert with check (auth.uid() = id);
create policy "Users can update own settings"
  on user_settings for update using (auth.uid() = id);

-- 2. Generation history
create table if not exists generations (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null default 'image',
  prompt text default '',
  model_name text default '',
  model_id text default '',
  aspect_ratio text default '',
  resolution text default '',
  duration text default '',
  mode text default '',
  urls text[] default '{}',
  refs text[] default '{}',
  status text default 'done',
  created_at timestamptz default now(),
  primary key (id, user_id)
);

alter table generations enable row level security;

create policy "Users can read own generations"
  on generations for select using (auth.uid() = user_id);
create policy "Users can insert own generations"
  on generations for insert with check (auth.uid() = user_id);
create policy "Users can update own generations"
  on generations for update using (auth.uid() = user_id);
create policy "Users can delete own generations"
  on generations for delete using (auth.uid() = user_id);

-- 3. Library items (concepts + products for Statics)
create table if not exists library_items (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null default 'concept', -- 'concept' or 'product'
  data_url text default '',
  created_at timestamptz default now(),
  primary key (id, user_id)
);

alter table library_items enable row level security;

create policy "Users can read own library"
  on library_items for select using (auth.uid() = user_id);
create policy "Users can insert own library"
  on library_items for insert with check (auth.uid() = user_id);
create policy "Users can delete own library"
  on library_items for delete using (auth.uid() = user_id);

-- 4. Folders (organize generations into user-defined collections)
create table if not exists folders (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '',
  created_at timestamptz default now(),
  primary key (id, user_id)
);

alter table folders enable row level security;

create policy "Users can read own folders"
  on folders for select using (auth.uid() = user_id);
create policy "Users can insert own folders"
  on folders for insert with check (auth.uid() = user_id);
create policy "Users can update own folders"
  on folders for update using (auth.uid() = user_id);
create policy "Users can delete own folders"
  on folders for delete using (auth.uid() = user_id);

-- 5. Asset metadata (which folders a generation belongs to, favorite flag)
create table if not exists asset_meta (
  item_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  folders text[] default '{}',
  fav boolean default false,
  updated_at timestamptz default now(),
  primary key (item_id, user_id)
);

alter table asset_meta enable row level security;

create policy "Users can read own asset meta"
  on asset_meta for select using (auth.uid() = user_id);
create policy "Users can insert own asset meta"
  on asset_meta for insert with check (auth.uid() = user_id);
create policy "Users can update own asset meta"
  on asset_meta for update using (auth.uid() = user_id);
create policy "Users can delete own asset meta"
  on asset_meta for delete using (auth.uid() = user_id);

-- Function to validate MCP token and return kie API key (bypasses RLS)
-- `security definer` fait tourner cette fonction avec les droits de son
-- propriétaire, pas ceux de l'appelant : c'est nécessaire pour qu'un jeton
-- MCP donne accès à la clé kie.ai sans que l'appelant ait besoin d'être
-- authentifié comme le propriétaire du compte. Mais sans les deux lignes
-- ci-dessous, elle était appelable par QUICONQUE possédant la clé anon —
-- publique par construction (`NEXT_PUBLIC_SUPABASE_ANON_KEY`) — avec
-- n'importe quel jeton deviné ou intercepté, et renvoyait la clé kie.ai en
-- clair. Maintenant que le jeton peut aussi transiter dans une URL collée
-- dans un connecteur externe, cette fonction doit être strictement fermée.
create or replace function validate_mcp_token(p_token text)
returns text as $$
declare
  v_key text;
begin
  if p_token is null or p_token = '' then return null; end if;
  select kie_api_key into v_key from public.user_settings where mcp_token = p_token limit 1;
  return v_key;
end;
$$ language plpgsql security definer set search_path = '';

-- Je n'y ajoute PAS de `revoke execute from anon` : notre propre serveur
-- appelle cette fonction avec la clé anon publique (voir `getSupabaseAdmin`
-- dans app/api/mcp/[[...slug]]/route.js), donc le lui retirer casserait le
-- MCP pour tout le monde tant qu'un client `service_role` ne le remplace pas
-- côté serveur. C'est le prochain pas — il demande une variable d'environnement
-- secrète en plus, que je ne peux pas poser moi-même côté Vercel.

-- Auto-create settings row on signup
create or replace function handle_new_user()
returns trigger as $$
begin
  insert into public.user_settings (id) values (new.id);
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure handle_new_user();

-- Colonnes ajoutées après coup pour l'archivage (voir app/api/archive/route.js
-- et lib/sync.js) : ce fichier de référence ne les avait jamais reçues, alors
-- que le code les lit et les écrit depuis longtemps. `if not exists` : sans
-- danger à rejouer même si elles sont déjà là en prod.
alter table generations add column if not exists storage_paths text[] default '{}';
alter table generations add column if not exists ref_paths text[] default '{}';
alter table generations add column if not exists archive_state text default 'pending';

-- Renvoie la clé kie.ai ET l'identifiant du compte pour un jeton MCP donné.
-- Nécessaire pour que le MCP puisse écrire une génération dans l'historique
-- de SON propriétaire (voir insert_mcp_generation ci-dessous) — jusqu'ici il
-- ne récupérait que la clé, la génération n'existait donc que dans la
-- conversation Claude, jamais dans Planche.
create or replace function get_mcp_user(p_token text)
returns table(kie_api_key text, user_id uuid) as $$
begin
  if p_token is null or p_token = '' then return; end if;
  return query
    select us.kie_api_key, us.id from public.user_settings us where us.mcp_token = p_token limit 1;
end;
$$ language plpgsql security definer set search_path = '';

-- Insère une génération créée depuis le MCP dans l'historique Planche.
-- `security definer` lève RLS pour l'écriture (l'appelant MCP n'a pas de
-- session Supabase, seulement un jeton mcp_token) — mais le jeton est
-- REVALIDÉ ici, à l'intérieur de la fonction, pour ne jamais écrire pour un
-- autre compte que celui à qui il appartient réellement. `archive_state`
-- reste à 'pending' : l'app web archive elle-même les nouvelles générations
-- dès qu'elle les voit (voir la file d'archivage dans app/page.js), le MCP
-- n'a pas besoin de dupliquer cette logique.
create or replace function insert_mcp_generation(
  p_token text,
  p_id text,
  p_type text,
  p_prompt text,
  p_model_name text,
  p_model_id text,
  p_aspect_ratio text,
  p_resolution text,
  p_duration text,
  p_mode text,
  p_urls text[]
)
returns void as $$
declare
  v_user_id uuid;
begin
  if p_token is null or p_token = '' then return; end if;
  select id into v_user_id from public.user_settings where mcp_token = p_token limit 1;
  if v_user_id is null then return; end if;

  insert into public.generations
    (id, user_id, type, prompt, model_name, model_id, aspect_ratio, resolution, duration, mode,
     urls, refs, storage_paths, ref_paths, archive_state, status)
  values
    (p_id, v_user_id, coalesce(p_type, 'image'), coalesce(p_prompt, ''), coalesce(p_model_name, ''),
     coalesce(p_model_id, ''), coalesce(p_aspect_ratio, ''), coalesce(p_resolution, ''),
     coalesce(p_duration, ''), coalesce(p_mode, ''), coalesce(p_urls, '{}'), '{}', '{}', '{}',
     'pending', 'success')
  on conflict (id, user_id) do nothing;
end;
$$ language plpgsql security definer set search_path = '';

-- 6. Workflows (chaînes de génération à nœuds, voir app/components/WorkflowCanvas.js)

-- Définitions réutilisables (le graphe {nodes, edges} au format React Flow,
-- tel quel — aucune transformation côté serveur). Mirror exact de `folders`.
create table if not exists workflows (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '',
  graph jsonb not null default '{}',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  primary key (id, user_id)
);

alter table workflows enable row level security;

create policy "Users can read own workflows"
  on workflows for select using (auth.uid() = user_id);
create policy "Users can insert own workflows"
  on workflows for insert with check (auth.uid() = user_id);
create policy "Users can update own workflows"
  on workflows for update using (auth.uid() = user_id);
create policy "Users can delete own workflows"
  on workflows for delete using (auth.uid() = user_id);

-- État d'exécution d'un run (source de vérité pour la reprise après fermeture
-- d'onglet) : un snapshot immuable du graphe au lancement + l'état par ligne
-- de batch. Écrite uniquement par les routes serveur (app/api/workflow/*),
-- jamais directement par le client — pas de policy insert/update pour
-- l'utilisateur, seulement lecture (pour afficher l'avancement).
create table if not exists workflow_runs (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  workflow_id text not null,
  graph jsonb not null,
  rows jsonb not null default '[]',
  status text not null default 'running',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  primary key (id, user_id)
);

alter table workflow_runs enable row level security;

create policy "Users can read own workflow runs"
  on workflow_runs for select using (auth.uid() = user_id);

-- Range une génération produite par un run de workflow dans un Dossier.
-- Équivalent serveur de `addToFolder` (app/page.js) : appelée depuis le
-- webhook kie.ai (app/api/workflow/callback), qui n'a pas de session
-- Supabase vivante — `security definer` lève RLS, `p_user_id` vient du run
-- déjà chargé côté serveur (jamais fourni par l'appelant externe kie.ai).
-- Fusionne par union comme `addToFolder` : un item déjà rangé ailleurs ne
-- perd pas ses dossiers existants.
create or replace function assign_generation_to_folder(
  p_user_id uuid,
  p_item_id text,
  p_folder_id text
)
returns void as $$
begin
  if p_user_id is null or p_item_id is null or p_folder_id is null then return; end if;
  insert into public.asset_meta (item_id, user_id, folders, fav, updated_at)
  values (p_item_id, p_user_id, array[p_folder_id], false, now())
  on conflict (item_id, user_id) do update
    set folders = array(select distinct unnest(public.asset_meta.folders || array[p_folder_id])),
        updated_at = now();
end;
$$ language plpgsql security definer set search_path = '';

-- 7. Workflows créés depuis Claude via MCP (voir app/api/mcp/[[...slug]]/route.js)
--
-- Le jeton MCP est déjà validé plus haut par `get_mcp_user` (une seule fois,
-- au niveau de la requête) — ces fonctions prennent donc `p_user_id`
-- directement, fourni par NOTRE code serveur après cette validation, jamais
-- par l'appelant MCP lui-même. Même logique que `assign_generation_to_folder`
-- ci-dessus, pas une revalidation par jeton comme `insert_mcp_generation`.

create or replace function list_mcp_workflows(p_user_id uuid)
returns table(id text, name text, graph jsonb, updated_at timestamptz) as $$
begin
  if p_user_id is null then return; end if;
  return query
    select w.id, w.name, w.graph, w.updated_at
    from public.workflows w
    where w.user_id = p_user_id
    order by w.updated_at desc nulls last, w.created_at desc;
end;
$$ language plpgsql security definer set search_path = '';

-- Upsert par id : permet à Claude de RE-créer (mettre à jour) un workflow
-- déjà nommé pareil sans dupliquer, tout en restant visible et modifiable
-- ensuite dans le canvas web (même table, même format de graphe).
create or replace function upsert_mcp_workflow(
  p_user_id uuid,
  p_id text,
  p_name text,
  p_graph jsonb
)
returns void as $$
begin
  if p_user_id is null or p_id is null then return; end if;
  insert into public.workflows (id, user_id, name, graph, created_at, updated_at)
  values (p_id, p_user_id, coalesce(p_name, ''), coalesce(p_graph, '{}'), now(), now())
  on conflict (id, user_id) do update
    set name = coalesce(p_name, public.workflows.name),
        graph = coalesce(p_graph, public.workflows.graph),
        updated_at = now();
end;
$$ language plpgsql security definer set search_path = '';

-- Résout un nom de dossier (donné en langage naturel par Claude) vers son id
-- technique, en créant le dossier s'il n'existe pas encore — insensible à la
-- casse pour ne pas dupliquer "Chaises" et "chaises".
create or replace function get_or_create_mcp_folder(p_user_id uuid, p_name text)
returns text as $$
declare
  v_id text;
begin
  if p_user_id is null or p_name is null or trim(p_name) = '' then return null; end if;
  select id into v_id from public.folders
    where user_id = p_user_id and lower(name) = lower(trim(p_name))
    limit 1;
  if v_id is not null then return v_id; end if;
  v_id := 'f-mcp-' || extract(epoch from clock_timestamp())::bigint || '-' || substr(md5(random()::text), 1, 6);
  insert into public.folders (id, user_id, name, created_at)
  values (v_id, p_user_id, trim(p_name), now());
  return v_id;
end;
$$ language plpgsql security definer set search_path = '';

-- 8. Moteur d'exécution des workflows (voir app/api/workflow/*, lib/workflowEngine.js)
--
-- `workflow_runs` n'a volontairement AUCUNE policy insert/update pour
-- l'utilisateur (voir le commentaire à la création de la table) : toute
-- écriture passe par ces fonctions, appelées soit depuis une route qui a une
-- session utilisateur (POST /api/workflow/run, p_user_id vient de cette
-- session), soit depuis le webhook kie.ai qui n'en a aucune
-- (POST /api/workflow/callback, p_user_id vient de la ligne déjà chargée par
-- get_workflow_run — jamais fourni par l'appelant externe kie.ai).

create or replace function create_workflow_run(
  p_id text,
  p_user_id uuid,
  p_workflow_id text,
  p_graph jsonb,
  p_rows jsonb
)
returns void as $$
begin
  if p_id is null or p_user_id is null then return; end if;
  insert into public.workflow_runs (id, user_id, workflow_id, graph, rows, status, created_at, updated_at)
  values (p_id, p_user_id, coalesce(p_workflow_id, ''), p_graph, p_rows, 'running', now(), now());
end;
$$ language plpgsql security definer set search_path = '';

-- Lecture par id SEUL (pas de p_user_id en entrée) : le webhook n'a que le
-- run id glissé dans son callBackUrl, pas de session pour prouver qui il
-- est. C'est justement CETTE fonction qui révèle le user_id légitime, à
-- utiliser ensuite pour toute écriture dérivée (génération, dossier).
create or replace function get_workflow_run(p_id text)
returns table(id text, user_id uuid, workflow_id text, graph jsonb, rows jsonb, status text) as $$
begin
  return query
    select w.id, w.user_id, w.workflow_id, w.graph, w.rows, w.status
    from public.workflow_runs w
    where w.id = p_id;
end;
$$ language plpgsql security definer set search_path = '';

create or replace function update_workflow_run(p_id text, p_rows jsonb, p_status text)
returns void as $$
begin
  if p_id is null then return; end if;
  update public.workflow_runs
    set rows = coalesce(p_rows, rows),
        status = coalesce(p_status, status),
        updated_at = now()
    where id = p_id;
end;
$$ language plpgsql security definer set search_path = '';

create or replace function list_workflow_runs(p_user_id uuid, p_workflow_id text)
returns table(id text, workflow_id text, rows jsonb, status text, created_at timestamptz) as $$
begin
  if p_user_id is null then return; end if;
  return query
    select w.id, w.workflow_id, w.rows, w.status, w.created_at
    from public.workflow_runs w
    where w.user_id = p_user_id and w.workflow_id = p_workflow_id
    order by w.created_at desc
    limit 20;
end;
$$ language plpgsql security definer set search_path = '';

-- Relit la clé kie.ai du propriétaire d'un run, par user_id — le webhook
-- kie.ai (app/api/workflow/callback) et le filet de sécurité (sweep) n'ont
-- aucune session Supabase, donc aucun accès via la policy RLS habituelle
-- (auth.uid() = id) qui protège user_settings pour tout le reste de l'app.
create or replace function get_kie_api_key(p_user_id uuid)
returns text as $$
declare
  v_key text;
begin
  if p_user_id is null then return null; end if;
  select kie_api_key into v_key from public.user_settings where id = p_user_id;
  return v_key;
end;
$$ language plpgsql security definer set search_path = '';

-- Même besoin, même raison, pour le webhookHmacKey PROPRE au compte (voir le
-- commentaire sur la colonne, tout en haut du fichier).
create or replace function get_webhook_hmac_key(p_user_id uuid)
returns text as $$
declare
  v_key text;
begin
  if p_user_id is null then return null; end if;
  select webhook_hmac_key into v_key from public.user_settings where id = p_user_id;
  return nullif(v_key, '');
end;
$$ language plpgsql security definer set search_path = '';

-- Filet de sécurité (app/api/workflow/sweep) : runs "running" bloqués depuis
-- plus de p_cutoff, tous comptes confondus — nécessairement security
-- definer, RLS empêcherait toute lecture cross-compte même pour un usage
-- légitime comme celui-ci.
create or replace function list_stuck_workflow_runs(p_cutoff timestamptz)
returns table(id text, user_id uuid, workflow_id text, graph jsonb, rows jsonb, status text) as $$
begin
  return query
    select w.id, w.user_id, w.workflow_id, w.graph, w.rows, w.status
    from public.workflow_runs w
    where w.status = 'running' and w.updated_at < p_cutoff
    limit 20;
end;
$$ language plpgsql security definer set search_path = '';

-- Insère le résultat d'un nœud Sortie de workflow dans l'historique Planche
-- (comme insert_mcp_generation, mais p_user_id vient déjà d'un run validé —
-- pas de jeton à revérifier ici).
create or replace function insert_workflow_generation(
  p_user_id uuid,
  p_id text,
  p_type text,
  p_prompt text,
  p_model_name text,
  p_model_id text,
  p_urls text[]
)
returns void as $$
begin
  if p_user_id is null or p_id is null then return; end if;
  insert into public.generations
    (id, user_id, type, prompt, model_name, model_id, aspect_ratio, resolution, duration, mode,
     urls, refs, storage_paths, ref_paths, archive_state, status)
  values
    (p_id, p_user_id, coalesce(p_type, 'image'), coalesce(p_prompt, ''), coalesce(p_model_name, ''),
     coalesce(p_model_id, ''), '', '', '', '', coalesce(p_urls, '{}'), '{}', '{}', '{}',
     'pending', 'success')
  on conflict (id, user_id) do nothing;
end;
$$ language plpgsql security definer set search_path = '';

-- Clé Grsai du propriétaire d'un jeton MCP (voir lib/planche.js, authFromToken).
-- Même garde que validate_mcp_token : on ne renvoie que la clé du compte dont
-- le jeton est présenté — jamais une clé choisie par l'appelant.
create or replace function get_mcp_grsai_key(p_token text)
returns text as $$
declare
  v_key text;
begin
  if p_token is null or p_token = '' then return null; end if;
  select nullif(grsai_api_key, '') into v_key from public.user_settings where mcp_token = p_token limit 1;
  return v_key;
end;
$$ language plpgsql security definer set search_path = '';
