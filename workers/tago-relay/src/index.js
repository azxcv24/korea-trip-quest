// CORS relay for the TAGO (국토교통부) timetable APIs on data.go.kr, for when a browser is not
// allowed to call them directly. It forwards GET requests for the three services the app uses,
// unchanged, and adds CORS headers to the answer. Nothing is stored or logged: the traveller's
// service key travels in the query string as it would to data.go.kr itself.

const UPSTREAM = "https://apis.data.go.kr/1613000";
const PATH = /^\/(TrainInfoService|ExpBusInfoService|SuburbsBusInfoService)\/([A-Za-z]{1,64})$/;

export default {
  /**
   * @param {Request} request
   * @param {{ ALLOWED_ORIGINS?: string }} env  comma-separated origins allowed to use this relay;
   *   empty or unset allows any origin
   */
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowed = (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim().replace(/\/$/, ""))
      .filter(Boolean);
    const allowOrigin = !allowed.length ? "*" : origin && allowed.includes(origin) ? origin : null;
    const cors = {
      ...(allowOrigin ? { "Access-Control-Allow-Origin": allowOrigin } : {}),
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };

    if (allowed.length && origin && !allowOrigin) return text(403, "origin not allowed", cors);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return text(405, "method not allowed", { ...cors, Allow: "GET, OPTIONS" });

    const url = new URL(request.url);
    const match = PATH.exec(url.pathname);
    if (!match) return text(404, "unknown TAGO operation", cors);

    let upstream;
    try {
      upstream = await fetch(`${UPSTREAM}/${match[1]}/${match[2]}${url.search}`, {
        headers: { Accept: "application/json" },
        redirect: "manual",
      });
    } catch {
      return text(502, "data.go.kr did not answer", cors);
    }
    const headers = new Headers(cors);
    headers.set("Content-Type", upstream.headers.get("Content-Type") ?? "application/json");
    headers.set("Cache-Control", "no-store");
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};

function text(status, body, headers) {
  return new Response(body, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
}
