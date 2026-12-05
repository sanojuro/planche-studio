import { supabase } from "./supabase";

export async function pullSettings(userId) {
  if (!supabase) return null;
  const { data } = await supabase
    .from("user_settings")
    .select("*")
    .eq("id", userId)
    .single();
  return data;
}

export async function pushSettings(userId, partial) {
  if (!supabase) return { ok: false, error: "Supabase non configuré." };
  const row = { id: userId, updated_at: new Date().toISOString() };
  if (partial.kieApiKey !== undefined) row.kie_api_key = partial.kieApiKey;
  if (partial.webhookHmacKey !== undefined) row.webhook_hmac_key = partial.webhookHmacKey;
  if (partial.grsaiApiKey !== undefined) row.grsai_api_key = partial.grsaiApiKey;
  if (partial.creditsMax !== undefined) row.credits_max = partial.creditsMax;
  if (partial.learnedCosts !== undefined) row.learned_costs = partial.learnedCosts;
  if (partial.modelOrder !== undefined) row.model_order = partial.modelOrder;

  // `upsert`, pas `update`. Un `update` sur une ligne absente ne renvoie
  // AUCUNE erreur — Supabase l'accepte comme « zéro ligne touchée » — donc
  // rien ne le signalait : la clé kie.ai semblait enregistrée côté app (elle
  // reste de toute façon en localStorage, ce qui suffit à l'app web), mais
  // n'atteignait jamais la base. Le MCP, qui ne PEUT lire la clé que depuis
  // la base, échouait alors indéfiniment sans qu'aucun message n'explique
  // pourquoi. La ligne est censée exister via le déclencheur
  // `on_auth_user_created`, mais un upsert ne dépend plus de ce qu'il ait
  // réellement tourné sur ce compte.
  const { error } = await supabase.from("user_settings").upsert(row, { onConflict: "id" });
  if (error) console.error("pushSettings error:", error.message);
  return { ok: !error, error: error?.message };
}

export async function pullGenerations(userId) {
  if (!supabase) return [];
  const { data } = await supabase
    .from("generations")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(200);
  return (data || []).map((r) => ({
    id: r.id,
    type: r.type,
    prompt: r.prompt,
    model: r.model_name || "",
    modelId: r.model_id,
    aspectRatio: r.aspect_ratio,
    resolution: r.resolution,
    duration: r.duration,
    mode: r.mode,
    urls: r.urls || [],
    refs: r.refs || [],
    // Copies permanentes ; les URL kie.ai ci-dessus expirent (14 j / 3 j).
    storagePaths: r.storage_paths || [],
    refPaths: r.ref_paths || [],
    archiveState: r.archive_state || "pending",
    state: (r.status === "done" || !r.status) ? "success" : r.status,
    createdAt: new Date(r.created_at).getTime(),
  }));
}

export async function pushGenerations(userId, items) {
  if (!supabase || !items.length) return;
  const rows = items.slice(0, 200).map((it) => ({
    id: it.id,
    user_id: userId,
    type: it.type || "image",
    prompt: it.prompt || "",
    model_name: it.model || "",
    model_id: it.modelId || "",
    aspect_ratio: it.aspectRatio || "",
    resolution: it.resolution || "",
    duration: it.duration || "",
    mode: it.mode || "",
    urls: it.urls || [],
    refs: it.refs || [],
    storage_paths: it.storagePaths || [],
    ref_paths: it.refPaths || [],
    archive_state: it.archiveState || "pending",
    status: it.state === "success" ? "success" : (it.state || "success"),
    created_at: it.createdAt ? new Date(it.createdAt).toISOString() : new Date().toISOString(),
  }));
  const { error } = await supabase.from("generations").upsert(rows, { onConflict: "id,user_id" });
  if (error) console.error("pushGenerations error:", error.message);
}

export async function deleteGeneration(userId, id) {
  if (!supabase) return;
  await supabase.from("generations").delete().eq("user_id", userId).eq("id", id);
}

export async function deleteGenerations(userId, ids) {
  if (!supabase || !ids.length) return;
  await supabase.from("generations").delete().eq("user_id", userId).in("id", ids);
}

export async function pullLibrary(userId) {
  if (!supabase) return { concepts: [], products: [] };
  const { data } = await supabase
    .from("library_items")
    .select("*")
    .eq("user_id", userId);
  const concepts = [];
  const products = [];
  (data || []).forEach((r) => {
    const item = { id: r.id, dataUrl: r.data_url };
    if (r.category === "product") products.push(item);
    else concepts.push(item);
  });
  return { concepts, products };
}

export async function pushLibrary(userId, concepts, products) {
  if (!supabase) return;
  const rows = [
    ...concepts.map((c) => ({ id: c.id, user_id: userId, category: "concept", data_url: c.dataUrl })),
    ...products.map((p) => ({ id: p.id, user_id: userId, category: "product", data_url: p.dataUrl })),
  ];
  if (!rows.length) return;
  await supabase.from("library_items").upsert(rows, { onConflict: "id,user_id" });
}

export async function deleteLibraryItem(userId, id) {
  if (!supabase) return;
  await supabase.from("library_items").delete().eq("user_id", userId).eq("id", id);
}

export async function pullFolders(userId) {
  if (!supabase) return [];
  const { data } = await supabase
    .from("folders")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  return (data || []).map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: new Date(r.created_at).getTime(),
  }));
}

export async function pushFolders(userId, folders) {
  if (!supabase || !folders.length) return;
  const rows = folders.map((f) => ({
    id: f.id,
    user_id: userId,
    name: f.name,
    created_at: f.createdAt ? new Date(f.createdAt).toISOString() : new Date().toISOString(),
  }));
  await supabase.from("folders").upsert(rows, { onConflict: "id,user_id" });
}

export async function deleteFolderCloud(userId, id) {
  if (!supabase) return;
  await supabase.from("folders").delete().eq("user_id", userId).eq("id", id);
}

export async function pullWorkflows(userId) {
  if (!supabase) return [];
  const { data } = await supabase
    .from("workflows")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  return (data || []).map((r) => ({
    id: r.id,
    name: r.name,
    graph: r.graph || { nodes: [], edges: [] },
    createdAt: new Date(r.created_at).getTime(),
    updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : new Date(r.created_at).getTime(),
  }));
}

// Poussé uniquement sur clic « Enregistrer » dans le canvas, jamais à chaque
// déplacement de nœud — contrairement aux dossiers, le graphe change en
// continu pendant l'édition.
export async function pushWorkflows(userId, workflows) {
  if (!supabase || !workflows.length) return;
  const rows = workflows.map((w) => ({
    id: w.id,
    user_id: userId,
    name: w.name,
    graph: w.graph || { nodes: [], edges: [] },
    created_at: w.createdAt ? new Date(w.createdAt).toISOString() : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));
  await supabase.from("workflows").upsert(rows, { onConflict: "id,user_id" });
}

export async function deleteWorkflowCloud(userId, id) {
  if (!supabase) return;
  await supabase.from("workflows").delete().eq("user_id", userId).eq("id", id);
}

export async function pullAssetMeta(userId) {
  if (!supabase) return {};
  const { data } = await supabase.from("asset_meta").select("*").eq("user_id", userId);
  const meta = {};
  (data || []).forEach((r) => {
    meta[r.item_id] = { folders: r.folders || [], fav: !!r.fav };
  });
  return meta;
}

// Pousse tout l'objet meta d'un coup (utilisé pour la fusion initiale). Les
// mutations ponctuelles (favori, rangement) utilisent pushAssetMetaOne.
export async function pushAssetMeta(userId, meta) {
  if (!supabase) return;
  const entries = Object.entries(meta).filter(([, v]) => (v.folders?.length || v.fav));
  if (!entries.length) return;
  const rows = entries.map(([itemId, v]) => ({
    item_id: itemId,
    user_id: userId,
    folders: v.folders || [],
    fav: !!v.fav,
    updated_at: new Date().toISOString(),
  }));
  await supabase.from("asset_meta").upsert(rows, { onConflict: "item_id,user_id" });
}

export async function pushAssetMetaOne(userId, itemId, meta) {
  if (!supabase) return;
  await supabase.from("asset_meta").upsert(
    {
      item_id: itemId,
      user_id: userId,
      folders: meta.folders || [],
      fav: !!meta.fav,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "item_id,user_id" }
  );
}

function mergeById(local, cloud) {
  const map = new Map();
  cloud.forEach((it) => map.set(it.id, it));
  local.forEach((it) => {
    if (!map.has(it.id)) map.set(it.id, it);
  });
  return Array.from(map.values());
}

// Fusionne deux listes de dossiers par id ; en cas de conflit de nom (même
// id, appareils différents), le nom cloud gagne — un id régénéré localement
// n'entre jamais en collision avec un autre appareil.
function mergeFolders(local, cloud) {
  const map = new Map();
  local.forEach((f) => map.set(f.id, f));
  cloud.forEach((f) => map.set(f.id, f));
  return Array.from(map.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

// Même logique que mergeFolders : le cloud gagne sur collision d'id, un id
// régénéré localement (workflow jamais synchronisé) ne collisionne jamais.
function mergeWorkflows(local, cloud) {
  const map = new Map();
  local.forEach((w) => map.set(w.id, w));
  cloud.forEach((w) => map.set(w.id, w));
  return Array.from(map.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

// Fusion par union : un favori ou un rangement posé sur un appareil ne doit
// jamais être perdu par la synchro d'un autre appareil resté hors ligne.
function mergeAssetMeta(local, cloud) {
  const merged = {};
  for (const id of new Set([...Object.keys(local), ...Object.keys(cloud)])) {
    const l = local[id] || { folders: [], fav: false };
    const c = cloud[id] || { folders: [], fav: false };
    merged[id] = {
      folders: Array.from(new Set([...(l.folders || []), ...(c.folders || [])])),
      fav: !!(l.fav || c.fav),
    };
  }
  return merged;
}

export async function fullSync(userId, local) {
  if (!supabase) return local;
  const [cloudSettings, cloudItems, cloudLib, cloudFolders, cloudMeta, cloudWorkflows] = await Promise.all([
    pullSettings(userId),
    pullGenerations(userId),
    pullLibrary(userId),
    pullFolders(userId),
    pullAssetMeta(userId),
    pullWorkflows(userId),
  ]);

  const mergedItems = mergeById(local.items, cloudItems)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 200);

  const mergedConcepts = mergeById(local.concepts, cloudLib.concepts);
  const mergedProducts = mergeById(local.products, cloudLib.products);
  const mergedFolders = mergeFolders(local.folders || [], cloudFolders);
  const mergedMeta = mergeAssetMeta(local.assetMeta || {}, cloudMeta);
  const mergedWorkflows = mergeWorkflows(local.workflows || [], cloudWorkflows);

  const kieApiKey = cloudSettings?.kie_api_key || local.kieApiKey || "";
  const webhookHmacKey = cloudSettings?.webhook_hmac_key || local.webhookHmacKey || "";
  const grsaiApiKey = cloudSettings?.grsai_api_key || local.grsaiApiKey || "";
  const creditsMax = Math.max(cloudSettings?.credits_max || 0, local.creditsMax || 0);
  const mergedCosts = { ...(cloudSettings?.learned_costs || {}), ...(local.learnedCosts || {}) };
  // Même fusion superficielle que learned_costs : par section (image/video/
  // speech), le local l'emporte s'il existe (c'est l'ordre devant les yeux
  // de l'utilisateur à cet instant), sinon on garde celui du cloud.
  const mergedOrder = { ...(cloudSettings?.model_order || {}), ...(local.modelOrder || {}) };

  await Promise.all([
    supabase.from("user_settings").upsert({
      id: userId,
      kie_api_key: kieApiKey,
      webhook_hmac_key: webhookHmacKey,
      // Seulement s'il y en a une : tant que la colonne n'existe pas en base (migration pas
      // encore jouée), un champ inconnu ferait échouer tout l'upsert, clé kie.ai comprise.
      ...(grsaiApiKey ? { grsai_api_key: grsaiApiKey } : {}),
      credits_max: creditsMax,
      learned_costs: mergedCosts,
      model_order: mergedOrder,
      updated_at: new Date().toISOString(),
    }),
    pushGenerations(userId, mergedItems),
    pushLibrary(userId, mergedConcepts, mergedProducts),
    pushFolders(userId, mergedFolders),
    pushAssetMeta(userId, mergedMeta),
    pushWorkflows(userId, mergedWorkflows),
  ]);

  return {
    items: mergedItems,
    concepts: mergedConcepts,
    products: mergedProducts,
    folders: mergedFolders,
    assetMeta: mergedMeta,
    workflows: mergedWorkflows,
    kieApiKey,
    webhookHmacKey,
    grsaiApiKey,
    creditsMax,
    learnedCosts: mergedCosts,
    modelOrder: mergedOrder,
  };
}
