// Shared HTTP plumbing for upstream adapters, running in the traveller's browser.

import { UpstreamError } from "./base";

export type Fetch = typeof fetch;

export interface RequestOptions {
  method?: "GET" | "POST";
  params?: Record<string, string | number>;
  headers?: Record<string, string>;
  json?: unknown;
  /** OSRM reports "no route" as HTTP 400 with a JSON body: return it instead of throwing */
  jsonErrors?: boolean;
  timeoutMs?: number;
  fetch?: Fetch;
}

export function withParams(url: string, params: Record<string, string | number> = {}): string {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  return qs ? `${url}${url.includes("?") ? "&" : "?"}${qs}` : url;
}

/** Send a request (one retry on network errors) and decode JSON, throwing UpstreamError. */
export async function requestJson(provider: string, url: string, opts: RequestOptions = {}): Promise<unknown> {
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const target = withParams(url, opts.params);
  const init: RequestInit = {
    method: opts.method ?? "GET",
    headers: { ...(opts.json !== undefined ? { "Content-Type": "application/json" } : {}), ...opts.headers },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
    // 키가 쿼리·헤더에 실리므로 다른 곳으로의 리다이렉트를 따라가지 않는다
    redirect: "error",
    credentials: "omit",
  };
  let res: Response | undefined;
  for (const attempt of [1, 2]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
    try {
      res = await doFetch(target, { ...init, signal: controller.signal });
      break;
    } catch (e) {
      if (attempt === 2) {
        const reason = e instanceof Error && e.name === "AbortError" ? "시간 초과" : "네트워크 오류 또는 브라우저 접근 차단(CORS)";
        throw new UpstreamError(provider, `연결 실패: ${reason}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }
  if (!res) throw new UpstreamError(provider, "연결 실패");
  if (res.status === 401 || res.status === 403) throw new UpstreamError(provider, `인증 실패 (HTTP ${res.status}) — API 키와 등록한 사이트 주소를 확인하세요`);
  if (res.status === 429) throw new UpstreamError(provider, "호출 한도 초과 (HTTP 429)");
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new UpstreamError(provider, `JSON이 아닌 응답 (HTTP ${res.status}): ${text.slice(0, 200).replace(/\n/g, " ")}`);
  }
  if (res.status >= 400 && !(opts.jsonErrors && res.status < 500)) {
    throw new UpstreamError(provider, `HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return data;
}
