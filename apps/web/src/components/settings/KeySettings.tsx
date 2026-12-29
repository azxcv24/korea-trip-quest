"use client";

import { ArrowLeft, CircleCheck, CircleX, ExternalLink, KeyRound, LoaderCircle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Alert, Button, Switch, cx } from "@/components/ui";
import type { ProviderError } from "@/engine/services";
import { recentErrors } from "@/lib/engine";
import { type ProbeId, probe } from "@/lib/probes";
import { type Settings, clearSettings, saveSettings, useSettings } from "@/lib/settings";

type ProbeState = { status: "running" } | { status: "ok"; text: string } | { status: "error"; text: string };

const inputClass =
  "h-11 w-full min-w-0 rounded-xl bg-white px-3 font-mono text-sm ring-1 ring-zinc-300 outline-none ring-inset placeholder:font-sans placeholder:text-zinc-400 focus:ring-2 focus:ring-blue-500 dark:bg-zinc-900 dark:ring-zinc-700";

function Guide({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 font-semibold text-blue-700 hover:underline dark:text-blue-400">
      {children}
      <ExternalLink className="size-3" />
    </a>
  );
}

function ProbeResult({ state }: { state: ProbeState | undefined }) {
  if (!state) return null;
  if (state.status === "running")
    return (
      <p className="mt-1.5 flex items-center gap-1 text-xs text-zinc-500">
        <LoaderCircle className="size-3.5 animate-spin" /> 확인 중…
      </p>
    );
  return (
    <p className={cx("mt-1.5 flex items-start gap-1 text-xs", state.status === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400")}>
      {state.status === "ok" ? <CircleCheck className="mt-px size-3.5 shrink-0" /> : <CircleX className="mt-px size-3.5 shrink-0" />}
      <span className="break-all">{state.text}</span>
    </p>
  );
}

export function KeySettings() {
  const saved = useSettings();
  const [draft, setDraft] = useState<Settings>(saved);
  const [probes, setProbes] = useState<Partial<Record<ProbeId, ProbeState>>>({});
  const [errors, setErrors] = useState<ProviderError[]>([]);
  const [origin, setOrigin] = useState("");
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => setDraft(saved), [saved]);
  useEffect(() => {
    setOrigin(window.location.origin);
    setErrors(recentErrors());
  }, []);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const check = async (id: ProbeId, value: string) => {
    setProbes((p) => ({ ...p, [id]: { status: "running" } }));
    try {
      const text = await probe(id, value, draft.tagoRelayUrl);
      setProbes((p) => ({ ...p, [id]: { status: "ok", text } }));
    } catch (e) {
      setProbes((p) => ({ ...p, [id]: { status: "error", text: e instanceof Error ? e.message : String(e) } }));
    }
  };

  const keyField = (id: Exclude<ProbeId, "osrm">, field: "kakaoJsKey" | "odsayKey" | "tmapKey" | "tagoKey", label: string, placeholder: string, children: React.ReactNode, probeNote?: string) => (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
      <label htmlFor={field} className="block font-bold">
        {label}
      </label>
      <div className="mt-1 space-y-1 text-xs leading-relaxed text-zinc-500">{children}</div>
      <div className="mt-3 flex gap-2">
        <input
          id={field}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={draft[field]}
          placeholder={placeholder}
          onChange={(e) => set(field, e.target.value)}
          className={inputClass}
        />
        <Button variant="secondary" disabled={!draft[field].trim() || probes[id]?.status === "running"} onClick={() => check(id, draft[field].trim())}>
          연결 확인
        </Button>
      </div>
      {probeNote && draft[field].trim() && !probes[id] && <p className="mt-1.5 text-xs text-zinc-400">{probeNote}</p>}
      <ProbeResult state={probes[id]} />
    </section>
  );

  return (
    <main className="mx-auto max-w-2xl px-4 pt-[max(env(safe-area-inset-top),1rem)] pb-28 md:px-8">
      <header className="flex items-center gap-1 pb-2">
        <Link href="/" aria-label="홈으로" className="-ml-2 rounded-full p-2 hover:bg-zinc-200/70 dark:hover:bg-zinc-800">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-xl font-bold">API 키 설정</h1>
      </header>

      <div className="flex gap-3 rounded-2xl bg-blue-50 p-4 text-sm leading-relaxed text-blue-900 dark:bg-blue-950 dark:text-blue-100">
        <ShieldCheck className="mt-0.5 size-5 shrink-0" />
        <div>
          <p>
            키가 없어도 앱은 동작합니다(노선은 실제 노선망, <b>시각·요금은 모의 데이터</b>). 직접 발급한 키를 넣으면 그 서비스의 무료
            한도 안에서 실제 데이터로 바뀝니다.
          </p>
          <p className="mt-1.5">
            키는 <b>이 브라우저에만</b> 저장되고, 이 기기에서 각 서비스로 바로 전송됩니다. 이 사이트에는 서버가 없어 키를 받거나 보관하지
            않습니다. 공용 기기에서는 다 쓴 뒤 &lsquo;모두 지우기&rsquo;를 누르세요.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-3">
        {keyField(
          "kakao",
          "kakaoJsKey",
          "카카오 JavaScript 키 — 장소 검색·카카오 지도",
          "JavaScript 키",
          <>
            <p>
              <Guide href="https://developers.kakao.com/console/app">카카오 개발자 콘솔</Guide>에서 앱을 만들고 <b>앱 키 → JavaScript 키</b>를 넣으세요.{" "}
              <b>플랫폼 → Web → 사이트 도메인</b>에 <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">{origin || "이 사이트 주소"}</code>를 등록해야 동작합니다. 앱 설정에서
              카카오맵 사용을 켜야 할 수도 있습니다.
            </p>
          </>,
        )}
        {draft.kakaoJsKey.trim() && (
          <div className="-mt-1 rounded-2xl bg-white px-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
            <Switch
              checked={draft.kakaoMap}
              onChange={(v) => set("kakaoMap", v)}
              label="지도도 카카오 지도로 보기"
              description="끄면 오프라인에서도 보이는 OpenStreetMap 지도를 씁니다. 카카오 지도를 못 불러오면 자동으로 돌아갑니다."
            />
          </div>
        )}

        {keyField(
          "odsay",
          "odsayKey",
          "ODsay LAB 키 — 도시 안 버스·지하철 경로",
          "ODsay API 키",
          <>
            <p>
              <Guide href="https://lab.odsay.com/">ODsay LAB</Guide>에서 애플리케이션을 등록할 때 플랫폼을 <b>Web</b>으로 하고 URI에{" "}
              <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">{origin || "이 사이트 주소"}</code>를 넣으세요. 무료(Basic)는 하루 30건 정도라 도시 안 구간에만
              씁니다. 결과는 약관에 따라 저장하지 않습니다.
            </p>
          </>,
          "확인 한 번에 하루 무료 호출 1건을 씁니다.",
        )}

        {keyField(
          "tmap",
          "tmapKey",
          "TMAP 대중교통 appKey — ODsay가 없을 때 대신",
          "appKey",
          <>
            <p>
              <Guide href="https://openapi.sk.com/">SK open API</Guide>에서 대중교통 API를 신청한 앱의 appKey입니다. 무료는 <b>하루 10건</b>이라 ODsay 키가 있으면 쓰지
              않습니다.
            </p>
          </>,
          "확인 한 번에 하루 무료 10건 중 1건을 씁니다.",
        )}

        {keyField(
          "tago",
          "tagoKey",
          "공공데이터포털 TAGO 서비스 키 — 열차·고속·시외버스 실제 시간표",
          "일반 인증키 (Decoding)",
          <>
            <p>
              <Guide href="https://www.data.go.kr/">공공데이터포털</Guide>에서 국토교통부 <b>열차정보·고속버스정보·시외버스정보</b>를 활용신청하고 일반 인증키(Decoding)를
              넣으세요. Encoding 키를 넣어도 됩니다. 시간표는 이 기기에 6시간 동안 저장해 호출을 아낍니다.
            </p>
          </>,
        )}
        <section className="-mt-1 rounded-2xl bg-white p-4 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
          <label htmlFor="tagoRelayUrl" className="block text-sm font-semibold">
            TAGO 중계 주소 <span className="font-normal text-zinc-500">(선택)</span>
          </label>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500">
            공공데이터포털이 브라우저에서 바로 부르는 것을 막으면(&lsquo;연결 실패 … CORS&rsquo;) 저장소의 <code>workers/tago-relay</code>를 Cloudflare Workers(무료)에 배포하고 그
            주소를 넣으세요. 비워 두면 직접 호출합니다.
          </p>
          <input
            id="tagoRelayUrl"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={draft.tagoRelayUrl}
            placeholder="https://tago-relay.<이름>.workers.dev"
            onChange={(e) => set("tagoRelayUrl", e.target.value)}
            className={cx(inputClass, "mt-2")}
          />
        </section>

        <section className="rounded-2xl bg-white px-4 py-2 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
          <Switch
            checked={draft.osrm}
            onChange={(v) => set("osrm", v)}
            label="도로·보행로 경로선 (키 필요 없음)"
            description="도보·버스 구간을 실제 길 모양으로 그립니다. FOSSGIS의 공개 OSRM 서버(공정 사용)를 쓰고 결과는 이 기기에 저장합니다."
          />
          {draft.osrm && (
            <div className="pb-2">
              <Button variant="ghost" size="sm" disabled={probes.osrm?.status === "running"} onClick={() => check("osrm", "")}>
                연결 확인
              </Button>
              <ProbeResult state={probes.osrm} />
            </div>
          )}
        </section>
      </div>

      {errors.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-bold">최근 외부 API 오류</h2>
          <ul className="space-y-1 text-xs text-zinc-600 dark:text-zinc-400">
            {errors.slice(0, 8).map((e, i) => (
              <li key={i} className="break-all">
                <span className="text-zinc-400">{new Date(e.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}</span>{" "}
                <span className="font-semibold">{e.source}</span> · {e.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-zinc-50/95 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-2xl items-center gap-2 md:px-4">
          {savedAt && !dirty ? (
            <p className="flex-1 text-sm text-emerald-700 dark:text-emerald-400">저장했어요. 다음 계획부터 적용됩니다.</p>
          ) : (
            <p className="flex-1 text-xs text-zinc-500">{dirty ? "저장하지 않은 변경이 있어요" : <><KeyRound className="mr-1 inline size-3.5" />키는 이 브라우저에만 저장됩니다</>}</p>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              if (!window.confirm("이 브라우저에 저장한 키를 모두 지울까요?")) return;
              clearSettings();
              setProbes({});
              setSavedAt(null);
            }}
          >
            모두 지우기
          </Button>
          <Button
            disabled={!dirty}
            onClick={() => {
              saveSettings({ ...draft, tagoRelayUrl: draft.tagoRelayUrl.trim() });
              setSavedAt(Date.now());
            }}
          >
            저장
          </Button>
        </div>
      </div>
      {!origin.startsWith("https://") && origin && !origin.startsWith("http://localhost") && (
        <div className="mt-4">
          <Alert tone="warning">HTTPS가 아닌 주소에서는 일부 API와 위치 기능이 막힐 수 있어요.</Alert>
        </div>
      )}
    </main>
  );
}
