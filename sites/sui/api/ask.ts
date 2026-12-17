/**
 * Ask Sui AI — the @mystenlabs/docs-assistant pipeline on Vercel.
 *
 * Sui's index is large (framework reference + supplementary, ~16k passages), so
 * it is built out-of-band and served from Vercel Blob rather than inlined. This
 * function fetches it from SUI_INDEX_URL once per warm instance, builds the
 * retriever, and answers; per-IP rate limits and a token spend cap use Upstash.
 *
 *   POST /api/ask  { "question": string, "history"?: string[], "page"?: string }
 *   -> { answer, citations: [{url,title,quote}], uncertain }
 *
 * Env: ANTHROPIC_API_KEY (required); SUI_INDEX_URL (the public Blob URL of the
 * built index); UPSTASH_REDIS_REST_URL/_TOKEN (limits); ASSISTANT_* (optional).
 */
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import { answer, type AnswerDeps } from "@mystenlabs/docs-assistant/answer";
import { Bm25Retriever } from "@mystenlabs/docs-assistant/index/retrieve";
import { AnthropicModel } from "@mystenlabs/docs-assistant/model";
import { isSupplementary } from "@mystenlabs/docs-assistant/context";
import { loadConfig } from "@mystenlabs/docs-assistant/config";
import type { Passage } from "@mystenlabs/docs-assistant/index/chunk";

export const maxDuration = 60;

const INDEX_URL = process.env.SUI_INDEX_URL || "";
const MONTHLY_CAP = Number(process.env.ASSISTANT_MONTHLY_TOKEN_CAP || 30_000_000);
const DAILY_CAP = Number(process.env.ASSISTANT_DAILY_TOKEN_CAP || 3_000_000);

let redis: Redis | null = null;
try { if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) redis = Redis.fromEnv(); } catch { redis = null; }
const perMinute = redis && new Ratelimit({ redis, prefix: "rl:sui:m", limiter: Ratelimit.slidingWindow(6, "1 m") });
const perDay = redis && new Ratelimit({ redis, prefix: "rl:sui:d", limiter: Ratelimit.slidingWindow(60, "1 d") });
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

// The index comes from Blob; fetch and build the deps once per warm instance.
let depsPromise: Promise<AnswerDeps | null> | null = null;
function getDeps(): Promise<AnswerDeps | null> {
  if (!depsPromise) {
    depsPromise = (async () => {
      if (!INDEX_URL) return null;
      let passages: Passage[] = [];
      try {
        const r = await fetch(INDEX_URL);
        if (!r.ok) return null;
        const d: any = await r.json();
        passages = (Array.isArray(d) ? d : d.passages) || [];
      } catch { return null; }
      if (!passages.length) return null;
      const extra = passages.filter(isSupplementary);
      const supplementary = extra.length ? new Bm25Retriever(extra) : undefined;
      const docs = extra.length ? passages.filter((p) => !isSupplementary(p)) : passages;
      const bm25 = new Bm25Retriever(docs);
      const config = loadConfig();
      const model = new AnthropicModel({ model: config.model, effort: config.answerEffort, fallbacks: config.fallbacks });
      const translator = config.translate ? new AnthropicModel({ model: config.translateModel, fallbacks: false }) : undefined;
      return {
        retriever: bm25, model, topK: config.topK, maxOutputTokens: config.maxOutputTokens,
        maxDroppedShare: config.maxDroppedShare, translator, lexical: bm25, supplementary,
      };
    })();
  }
  return depsPromise;
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const question = String(req.body?.question || "").trim();
  if (!question) return res.status(400).json({ error: "empty question" });
  if (question.length > 1000) return res.status(400).json({ error: "question too long" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "0.0.0.0";

  if (perMinute && perDay) {
    try {
      const [m, d] = await Promise.all([perMinute.limit(ip), perDay.limit(ip)]);
      if (!m.success || !d.success) {
        res.setHeader("retry-after", String(Math.ceil((Math.max(m.reset, d.reset) - Date.now()) / 1000)));
        return res.status(429).json({ error: "rate limited" });
      }
    } catch { /* fail open */ }
  }
  if (redis) {
    try {
      const [m, d] = await redis.mget<(number | null)[]>(`tokens:${month()}`, `tokens:${day()}`);
      if ((m ?? 0) >= MONTHLY_CAP || (d ?? 0) >= DAILY_CAP) return res.status(503).json({ error: "capacity" });
    } catch { return res.status(503).json({ error: "capacity" }); }
  }
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "assistant not configured" });

  const deps = await getDeps();
  if (!deps) return res.status(503).json({ error: "index unavailable" });

  const history = Array.isArray(req.body?.history)
    ? req.body.history.filter((x: any) => typeof x === "string").slice(-6).map((content: string) => ({ role: "user" as const, content }))
    : undefined;

  let result;
  try {
    result = await answer({ question, site: "sui", history, page: req.body?.page }, deps);
  } catch (err: any) {
    return res.status(502).json({ error: "answer failed", detail: String(err?.message || err).slice(0, 200) });
  }

  if (redis) {
    const used = (result.usage?.input_tokens || 0) + (result.usage?.output_tokens || 0);
    if (used > 0) {
      try {
        await redis.pipeline()
          .incrby(`tokens:${month()}`, used).expire(`tokens:${month()}`, 60 * 60 * 24 * 62)
          .incrby(`tokens:${day()}`, used).expire(`tokens:${day()}`, 60 * 60 * 24 * 2)
          .exec();
      } catch { /* non-fatal */ }
    }
  }

  return res.status(200).json({ answer: result.answer, citations: result.citations, uncertain: result.uncertain });
}
