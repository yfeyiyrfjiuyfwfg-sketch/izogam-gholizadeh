const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff"
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
function letterCount(value) { return (String(value ?? "").match(/\p{L}/gu) || []).length; }
function distinctCount(value) { return new Set(Array.from(String(value ?? "").toLowerCase().replace(/\s/g, ""))).size; }
function looksFake(value) {
  const t = String(value ?? "").trim().toLowerCase();
  if (!t || /(.)\1{4,}/u.test(t)) return true;
  const compact = t.replace(/[\s\p{P}\p{S}]/gu, "");
  if (compact.length >= 6 && distinctCount(compact) <= 2) return true;
  return /^(test|تست|asdf|qwerty|ندارم|هیچی|نمیدانم|نامشخص|abc|12345|[.\-]{4,})$/iu.test(t);
}
function validateReview(name, text, rating, clientId) {
  if (typeof clientId !== "string" || !/^[a-zA-Z0-9-]{16,100}$/.test(clientId)) return "شناسه مرورگر معتبر نیست؛ صفحه را تازه‌سازی کنید.";
  if (name.length < 3 || name.length > 60 || letterCount(name) < 3 || distinctCount(name) < 4 || looksFake(name)) return "نام واقعی با حداقل ۳ حرف وارد کنید.";
  if (text.length < 20 || text.length > 700 || letterCount(text) < 8 || distinctCount(text) < 8 || looksFake(text)) return "نظر واقعی را با حداقل ۲۰ نویسه وارد کنید؛ متن کوتاه یا تکراری پذیرفته نمی‌شود.";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return "انتخاب امتیاز یک تا پنج ستاره الزامی است.";
  return null;
}
async function getRecentReviews(kv) {
  const listing = await kv.list({ prefix: "review:", limit: 1000 });
  const keys = listing.keys.slice().sort((a, b) => b.name.localeCompare(a.name)).slice(0, 100);
  const values = await Promise.all(keys.map(key => kv.get(key.name, "json")));
  return values.filter(Boolean).sort((a, b) => Number(b.createdAt) - Number(a.createdAt)).slice(0, 100);
}
async function handleReviews(request, env) {
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "روش درخواست پشتیبانی نمی‌شود." }, 405);
  if (!env.REVIEWS_KV) return json({ error: "فضای KV متصل نیست؛ در تنظیمات Cloudflare یک KV Namespace با نام متغیر REVIEWS_KV وصل کنید." }, 503);
  const kv = env.REVIEWS_KV;
  try {
    if (request.method === "GET") {
      const url = new URL(request.url);
      const clientId = url.searchParams.get("clientId") || "";
      const validClientId = /^[a-zA-Z0-9-]{16,100}$/.test(clientId);
      const [reviews, marker] = await Promise.all([
        getRecentReviews(kv),
        validClientId ? kv.get("client:" + clientId, "json") : Promise.resolve(null)
      ]);
      return json({ reviews, hasReviewed: Boolean(marker) });
    }
    const origin = request.headers.get("Origin");
    if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: "درخواست از مبدأ مجاز نیست." }, 403);
    const lengthHeader = Number(request.headers.get("content-length") || "0");
    if (lengthHeader > 12000) return json({ error: "حجم درخواست بیش از حد است." }, 413);
    let body;
    try { body = await request.json(); } catch { return json({ error: "متن درخواست معتبر نیست." }, 400); }
    if (String(body.website || "").trim()) return json({ error: "درخواست معتبر نیست." }, 400);
    const name = String(body.name || "").trim().replace(/\s+/g, " ");
    const text = String(body.text || "").trim().replace(/\s+/g, " ");
    const rating = Number(body.rating);
    const clientId = String(body.clientId || "");
    const validationError = validateReview(name, text, rating, clientId);
    if (validationError) return json({ error: validationError }, 400);
    const markerKey = "client:" + clientId;
    const previous = await kv.get(markerKey, "json");
    if (previous) return json({ error: "از این مرورگر قبلاً نظر ثبت شده است." }, 409);
    const createdAt = Date.now();
    const id = crypto.randomUUID ? crypto.randomUUID() : String(createdAt) + "-" + Math.random().toString(36).slice(2);
    const review = { id, name, text, rating, createdAt };
    // KV is an eventually-consistent key/value store, not a transactional database.
    // Separate review keys avoid overwriting other reviews during ordinary concurrent submissions.
    const reviewKey = "review:" + String(createdAt).padStart(13, "0") + ":" + id;
    await kv.put(reviewKey, JSON.stringify(review));
    await kv.put(markerKey, JSON.stringify({ reviewId: id, createdAt }));
    const recent = await kv.list({ prefix: "review:", limit: 1000 });
    if (recent.keys.length > 100) {
      const oldest = recent.keys.sort((a, b) => a.name.localeCompare(b.name)).slice(0, recent.keys.length - 100);
      await Promise.all(oldest.map(key => kv.delete(key.name)));
    }
    return json({ review }, 201);
  } catch (error) {
    return json({ error: "ذخیره‌سازی نظر موقتاً در دسترس نیست. دوباره امتحان کنید." }, 500);
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/reviews") return handleReviews(request, env);
    if (url.pathname.startsWith("/api/")) return json({ error: "مسیر API پیدا نشد." }, 404);
    return env.ASSETS.fetch(request);
  }
};
