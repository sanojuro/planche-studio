import { NextResponse } from "next/server";
import { getApiKey, getGrsaiKey, MISSING_KEY_MSG } from "../../../lib/apiKey";
import { GRSAI_TASK_PREFIX, GRSAI_MISSING_KEY_MSG, grsaiPoll } from "../../../lib/grsai";

const RECORD_INFO_URL = "https://api.kie.ai/api/v1/jobs/recordInfo";

export async function GET(req) {
  const apiKey = getApiKey(req);
  const grsaiKey = getGrsaiKey(req);

  const ids = (new URL(req.url).searchParams.get("ids") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40);

  if (ids.length === 0) {
    return NextResponse.json({ results: [] });
  }
  // Chaque identifiant dit lui-même chez qui il vit (préfixe « grsai: ») : on
  // n'exige donc que la clé du fournisseur réellement concerné.
  const besoinKie = ids.some((id) => !id.startsWith(GRSAI_TASK_PREFIX));
  if (besoinKie && !apiKey) {
    return NextResponse.json({ error: MISSING_KEY_MSG }, { status: 401 });
  }

  const results = await Promise.all(
    ids.map(async (taskId) => {
      if (taskId.startsWith(GRSAI_TASK_PREFIX)) {
        if (!grsaiKey) return { taskId, state: "fail", urls: [], failMsg: GRSAI_MISSING_KEY_MSG };
        return grsaiPoll(grsaiKey, taskId);
      }
      try {
        const res = await fetch(`${RECORD_INFO_URL}?taskId=${encodeURIComponent(taskId)}`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          cache: "no-store",
        });
        const json = await res.json();

        // `json.code` n'était jamais testé : un taskId inconnu, une clé
        // refusée ou une panne côté kie.ai donnaient `data` vide, donc l'état
        // « waiting » par défaut. La carte restait « en cours » indéfiniment et
        // était resondée toutes les 4 s à vie. On distingue désormais l'erreur
        // définitive (on abandonne) de l'incident réseau (on retente).
        if (json.code && json.code !== 200) {
          const definitif = json.code === 404 || json.code === 400 || json.code === 401;
          return {
            taskId,
            state: definitif ? "fail" : "waiting",
            urls: [],
            failMsg: definitif
              ? json.msg || "Tâche introuvable chez kie.ai."
              : "",
            progress: null,
            creditsConsumed: null,
          };
        }

        const d = json.data || {};
        let urls = [];
        try {
          const parsed = JSON.parse(d.resultJson || "{}");
          urls = parsed.resultUrls || parsed.result_urls || [];
        } catch {}
        return {
          taskId,
          state: d.state || "waiting",
          urls,
          failMsg: d.failMsg || "",
          progress: d.progress ?? null,
          creditsConsumed: d.creditsConsumed ?? null,
        };
      } catch (e) {
        return { taskId, state: "waiting", urls: [], failMsg: "", pollError: e.message };
      }
    })
  );

  return NextResponse.json({ results });
}
