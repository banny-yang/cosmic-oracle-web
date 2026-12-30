import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell, BreadcrumbJsonLd, Field, PageHeader, inputCls } from "@/components/app-shell";
import { BirthplaceInput } from "@/components/birthplace-input";
import { DimRadar } from "@/components/dim-radar";
import { buildNameEvalPoster } from "@/components/name-eval-poster";
import { ReportPosterButtons } from "@/components/report-poster";
import { FeatureClosed } from "@/components/feature-closed";
import { post } from "@/lib/api";
import { getAuthUser } from "@/lib/auth";
import { track } from "@/lib/track";
import { isSrcTag } from "@/lib/src-tag";
import { useFeatureEnabled } from "@/lib/use-feature-price";

/** 接口响应（与后端 NameEvalResponse 一致）。 */
type Dimension = {
  key: string;
  name: string;
  shortName: string;
  weight: number;
  score: number;
  summary: string;
  notes: string[];
};
type Citation = {
  word: string;
  book: string;
  chapter: string | null;
  sentence: string | null;
  meaning: string | null;
  level: string;
};
type Phonetics = {
  pinyins: string[];
  tones: number[];
  pattern: string;
  tier: string | null;
  notes: string[];
};
type DialectRow = { dialect: string; zh?: string | null; status: string; note: string };
type CharRow = {
  ch: string;
  pinyin: string | null;
  tone: number | null;
  strokes: number | null;
  radical: string | null;
  frequency: number | null;
  family: string | null;
  meaning: string | null;
  source: string | null;
  cliche: boolean;
};
type Share = { threshold: number; shareable: boolean; code: string };
type Upgrade = {
  needed: boolean;
  reason: string | null;
  cta: string | null;
  ctaPath: string | null;
};
/** 五行区块：逐字五行 + 分布 + 相邻关系；score 为搭配计分（开启时按规则权重并入总分）。 */
type Wuxing = {
  score: number;
  rows: { ch: string; element: string; role: string }[];
  summary: string;
  notes: string[];
};
/** 三才区块：天/人/地三格数与三才配置；score 为配置计分（并入规则同 Wuxing）。 */
type SanCai = {
  score: number;
  tianGe: number;
  renGe: number;
  diGe: number;
  sanCai: string;
  summary: string;
  notes: string[];
};
/**
 * 接口响应（与后端 NameEvalResponse 一致）。2026-10-22 双态口径：未登录返回精简预览
 * （preview=true，判词/五维/出处等明细字段后端不下发），登录返回完整结果。
 * 以 preview 字面量做可辨识联合，完整态的明细字段保持必填，渲染处无需判空。
 */
type EvalPreview = {
  preview: true;
  surname: string;
  givenName: string;
  fullName: string;
  score: number;
  grade: string;
  gradeLabel: string;
  disclaimer: string;
  /** 高频重名估算档位（95/85/70，null/缺省=不在榜单。公开榜单估算，非户籍重名实数）。 */
  commonNameIndex?: number | null;
  /** 一句亮点（五维最高维度摘要，服务端现算）。 */
  highlight?: string | null;
};
type EvalFull = {
  preview?: false;
  surname: string;
  givenName: string;
  fullName: string;
  score: number;
  grade: string;
  gradeLabel: string;
  verdict: string;
  dimensions: Dimension[];
  citations: Citation[];
  phonetics: Phonetics;
  dialects: DialectRow[];
  chars: CharRow[];
  wuxing?: Wuxing | null;
  sanCai?: SanCai | null;
  share: Share;
  upgrade: Upgrade;
  disclaimer: string;
  /** 高频重名估算档位（95/85/70，null/缺省=不在榜单。公开榜单估算，非户籍重名实数）。 */
  commonNameIndex?: number | null;
};
type NameEvalResult = EvalPreview | EvalFull;

/** 提交与深链解析时清洗：姓 1-2 字（复姓可含间隔号），名 1-3 字。输入期不调用（见输入框处说明）。 */
const cleanSurname = (v: string) => v.replace(/[^\u4e00-\u9fa5·]/g, "").slice(0, 2);
const cleanGiven = (v: string) => v.replace(/[^\u4e00-\u9fa5]/g, "").slice(0, 3);
const hanCount = (v: string) => (v.match(/[\u4e00-\u9fa5]/g) ?? []).length;

export const Route = createFileRoute("/name-eval")({
  component: NameEval,
  // 结果页可静态分享：评测是确定性规则引擎，同一名字每次结果一致，所以只用 URL 参数承载（?x=傅&m=既白）
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    x?: string | undefined;
    m?: string | undefined;
    src?: string | undefined;
    bd?: string | undefined;
    bt?: string | undefined;
    bp?: string | undefined;
    lat?: number | undefined;
    lng?: number | undefined;
  } => {
    const bd =
      typeof search["bd"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search["bd"])
        ? search["bd"]
        : undefined;
    const bt =
      typeof search["bt"] === "string" && /^\d{2}:\d{2}$/.test(search["bt"])
        ? search["bt"]
        : undefined;
    const bp =
      typeof search["bp"] === "string" ? search["bp"].trim().slice(0, 32) || undefined : undefined;
    const latNum = Number(search["lat"]);
    const lngNum = Number(search["lng"]);
    const lat =
      Number.isFinite(latNum) && latNum >= -90 && latNum <= 90 && latNum !== 0 ? latNum : undefined;
    const lng =
      Number.isFinite(lngNum) && lngNum >= -180 && lngNum <= 180 && lngNum !== 0
        ? lngNum
        : undefined;
    return {
      x: typeof search["x"] === "string" ? cleanSurname(search["x"]) || undefined : undefined,
      m: typeof search["m"] === "string" ? cleanGiven(search["m"]) || undefined : undefined,
      // 文章内链会带 ?src=article：原样留着，别让路由把它规范化掉
      src: isSrcTag(search["src"] as string) ? (search["src"] as string) : undefined,
      bd,
      bt,
      bp,
      lat,
      lng,
    };
  },
  head: () => ({
    links: [{ rel: "canonical", href: "https://name.duimai.net/name-eval" }],
    meta: [
      { title: "名字评测 · 对脉名鉴" },
      {
        name: "keywords",
        content:
          "名字评测,姓名评测,名字评分,名字出处,平仄声调,汉字美学,诗经取名,楚辞取名,名字好不好",
      },
      {
        name: "description",
        content:
          "免费名字评测：从典籍文化度、音律平仄度、意象寓意度、避俗辨识度、字形书写美五个维度评分，附判词、典籍出处原句、声调与方言结论，可选看用字五行与三才构成。免登录即可试评，登录查看完整五维报告。",
      },
      { property: "og:url", content: "https://name.duimai.net/name-eval" },
      { property: "og:title", content: "名字评测 · 对脉名鉴" },
      {
        property: "og:description",
        content: "语言学 + 声律学 + 典籍文本的汉字美学评测：看看你的名字的用字、声调与出处。",
      },
    ],
  }),
});

/** 总分环（纯 SVG，随 currentColor 取色）。 */
function ScoreRing({ score, size = 116 }: { score: number; size?: number }) {
  const r = size / 2 - 8;
  const circumference = 2 * Math.PI * r;
  const ratio = Math.min(100, Math.max(0, score)) / 100;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`总分 ${score.toFixed(1)}`}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.14}
        strokeWidth={7}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={7}
        strokeLinecap="round"
        strokeDasharray={`${circumference * ratio} ${circumference}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x={size / 2}
        y={size / 2}
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize={size / 4}
        fontWeight={600}
        fill="currentColor"
      >
        {score.toFixed(1)}
      </text>
      <text
        x={size / 2}
        y={size / 2 + size / 6.2}
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize={Math.max(size / 14, 10)}
        fill="currentColor"
        fillOpacity={0.55}
      >
        总分
      </text>
    </svg>
  );
}

/** 用字五行与生辰喜用对照（POST /api/v1/naming/wuxing-fit）。 */
type WuxingFit = {
  pillars: string[];
  dayMaster: string;
  strength: string;
  primaryElement: string;
  secondaryElement: string;
  reason: string;
  conflict: boolean;
  summary: string;
  chars: { ch: string; role: string; element: string; relation: string; note: string }[];
};

/** 未登录搜不了地点（places 要登录）。常用城市坐标足够做真太阳时校正。 */
const BIRTH_CITIES: { place: string; lat: number; lng: number }[] = [
  { place: "北京", lat: 39.9042, lng: 116.4074 },
  { place: "上海", lat: 31.2304, lng: 121.4737 },
  { place: "杭州", lat: 30.2741, lng: 120.1551 },
  { place: "成都", lat: 30.5728, lng: 104.0668 },
  { place: "广州", lat: 23.1291, lng: 113.2644 },
  { place: "西安", lat: 34.3416, lng: 108.9398 },
];

const FIT_RELATION: Record<string, { label: string; cls: string }> = {
  FIT: { label: "契合喜用", cls: "text-emerald-800" },
  SUPPORT: { label: "可作辅神", cls: "text-emerald-800" },
  CONFLICT: { label: "与喜用冲突", cls: "text-vermilion-deep" },
  NEUTRAL: { label: "无明显冲突", cls: "text-ink-soft" },
  UNKNOWN: { label: "未收录五行", cls: "text-ink-soft" },
};

const DIALECT_STATUS: Record<string, { label: string; cls: string }> = {
  passed: { label: "通过", cls: "text-emerald-800" },
  blocked: { label: "建议规避", cls: "text-vermilion-deep" },
  skipped: { label: "数据未覆盖", cls: "text-ink-soft" },
};

function NameEval() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const featureEnabled = useFeatureEnabled("NAME_EVAL");

  const [surname, setSurname] = useState(search["x"] ?? "");
  const [givenName, setGivenName] = useState(search["m"] ?? "");
  const [result, setResult] = useState<NameEvalResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // 五行/三才两个分析开关：默认开（与后端缺省一致），随请求发送；关闭时后端不算不返回
  const [wuxingOn, setWuxingOn] = useState(true);
  const [sanCaiOn, setSanCaiOn] = useState(true);
  // 生辰对照可选：不填则只评名字。填了才请求喜用冲突，结果不写入分享链接。
  const [birthOn, setBirthOn] = useState(Boolean(search["bd"]));
  const [birthDate, setBirthDate] = useState(search["bd"] ?? "");
  const [birthClock, setBirthClock] = useState(search["bt"] ?? "");
  const [birthLat, setBirthLat] = useState(search["lat"] ?? 0);
  const [birthLng, setBirthLng] = useState(search["lng"] ?? 0);
  const [birthPlace, setBirthPlace] = useState(search["bp"] ?? "");
  const [fit, setFit] = useState<WuxingFit | null>(null);
  const [fitKey, setFitKey] = useState("");
  const [fitLoading, setFitLoading] = useState(false);
  const [fitError, setFitError] = useState("");
  const [fitNoon, setFitNoon] = useState(false);
  // 「姓|名|开关位」最近一次已发起的评测：既防 URL 回填的重复请求，也让主动重测可以重算
  const askedRef = useRef("");
  // 开关当前值（请求与 URL 复算读取；改开关本身不重排结果，只有缺块才补算）
  const optsRef = useRef({ w: true, s: true });

  const evaluate = useCallback(async (x: string, m: string) => {
    const { w, s } = optsRef.current;
    // 匿名试评（2026-10-22 口径）：未登录不拦，后端返回精简预览（总分/等级/亮点/重名估算）；
    // 登录态并入 key，登录后同名字能从预览升级为完整结果
    const logged = !!getAuthUser()?.userId;
    const key = `${x}|${m}|${w ? 1 : 0}${s ? 1 : 0}|${logged ? 1 : 0}`;
    if (askedRef.current === key) return;
    askedRef.current = key;
    setLoading(true);
    setError("");
    try {
      // 登录态判词润色最坏 20 秒（Dify 超时后回落到本地模板）：客户端预算必须大于该上限，
      // 否则服务端仍在计算时就被中断，用户看到的是「网络连接失败」而不是回落判词；
      // 匿名预览服务端跳过润色（纯规则引擎，毫秒级），预算收紧到 8 秒
      const r = await post<NameEvalResult>(
        "/api/v1/name-eval/analyze",
        { surname: x, givenName: m, wuxingAnalysis: w, sanCaiAnalysis: s },
        { auth: logged, timeoutMs: logged ? 30000 : 8000 },
      );
      setResult(r);
      track("name_eval_done", { grade: r.grade, score: Math.round(r.score), preview: !!r.preview });
    } catch (e) {
      askedRef.current = "";
      setError((e as Error).message || "评测失败，请稍后再试");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFit = useCallback(async (x: string, m: string, date: string, clock: string, lat: number, lng: number) => {
    setFitLoading(true);
    setFitError("");
    setFit(null);
    const timePart = clock.length >= 5 ? clock.slice(0, 5) : "12:00";
    try {
      const r = await post<WuxingFit>(
        "/api/v1/naming/wuxing-fit",
        {
          surname: x,
          givenName: m,
          birthTime: `${date}T${timePart}:00`,
          latitude: lat,
          longitude: lng,
        },
        { auth: false, timeoutMs: 15000 },
      );
      setFit(r);
      setFitKey(`${x}|${m}`);
      track("name_eval_wuxing_fit", { conflict: r.conflict ? 1 : 0 });
    } catch (e) {
      setFit(null);
      setFitKey("");
      setFitError((e as Error).message || "生辰对照失败，名字评测本身不受影响");
    } finally {
      setFitLoading(false);
    }
  }, []);

  /** 切分析开关：五行/三才计分随开关并入总分，所以已出结果时任何开关变化都重新评测
      （askedRef 的 key 含开关位，回切同组合不会重复请求）。 */
  const toggleBlock = (which: "w" | "s") => {
    const next = { ...optsRef.current, [which]: !optsRef.current[which] };
    optsRef.current = next;
    if (which === "w") setWuxingOn(next.w);
    else setSanCaiOn(next.s);
    if (!result) return;
    void evaluate(result.surname, result.givenName);
  };

  // 分享链接 / 刷新：URL 带姓与名就直接复算（引擎确定性，同 URL 同结果）
  const sx = search["x"];
  const sm = search["m"];
  useEffect(() => {
    if (!sx || !sm) return;
    setSurname(sx);
    setGivenName(sm);
    void evaluate(sx, sm);
  }, [sx, sm, evaluate]);

  const submit = () => {
    const x = cleanSurname(surname);
    const m = cleanGiven(givenName);
    if (hanCount(x) < 1 || hanCount(m) < 1) {
      setError("请输入姓氏与名字（请使用汉字）");
      return;
    }
    if (birthOn) {
      if (!birthDate) {
        setError("对照生辰需要公历出生日期；不需要对照时关掉「生辰对照」即可");
        return;
      }
      if (!birthPlace) {
        setError("对照生辰需要出生地，用来校正真太阳时");
        return;
      }
    }
    // 校验通过后再把清洗后的值回写输入框（校验失败时保留用户原输入，便于对照修改）
    setSurname(x);
    setGivenName(m);
    track("name_eval_submit", { len: x.length + m.length, birth: birthOn ? 1 : 0 });
    askedRef.current = "";
    void evaluate(x, m);
    if (birthOn) {
      setFitNoon(!birthClock);
      void loadFit(x, m, birthDate, birthClock, birthLat, birthLng);
    } else {
      setFit(null);
      setFitKey("");
      setFitError("");
      setFitNoon(false);
    }
    // 写入 URL：结果页可复制给他人、刷新一致（src 不在结果页参数里，清掉免得残留）
    void navigate({ to: "/name-eval", search: { x, m, src: undefined }, replace: true });
  };

  return (
    <AppShell>
      <BreadcrumbJsonLd name="名字评测" path="/name-eval" />
      {featureEnabled === false ? (
        <FeatureClosed title="名字评测" />
      ) : (
        <>
          <PageHeader
            eyebrow="免费 · 免登录可试评，登录看完整报告"
            title="名字评测"
            desc="基于语言学、声律学与典籍文本的汉字美学评测：五维评分、判词、出处原句与声调方言结论。不测吉凶。五行与三才为可选的传统构成说明；生辰也是可选项，填写后只对照用字五行与八字喜用是否冲突。未登录可先看总分与亮点，登录后免费查看完整五维报告。"
          />

          <section className="ink-in d1 mt-7 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
            {/* 输入期不清洗字符：改写受控值会打断输入法组合，甚至让输入法失同步（表现为「打不进去」）。
                非汉字与超长由 submit 统一清洗并提示，深链参数在解析时清洗 */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="姓" required>
                <input
                  className={inputCls}
                  value={surname}
                  onChange={(e) => setSurname(e.target.value)}
                  placeholder="如 傅 / 欧阳"
                  autoComplete="off"
                />
              </Field>
              <Field label="名" required>
                <input
                  className={inputCls}
                  value={givenName}
                  onChange={(e) => setGivenName(e.target.value)}
                  placeholder="如 既白"
                  autoComplete="off"
                />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-ink-soft">看哪些分析</span>
              <button
                type="button"
                onClick={() => toggleBlock("w")}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${wuxingOn ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
              >
                五行分析
              </button>
              <button
                type="button"
                onClick={() => toggleBlock("s")}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${sanCaiOn ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
              >
                三才分析
              </button>
              <button
                type="button"
                onClick={() => setBirthOn((v) => !v)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${birthOn ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
              >
                生辰对照
              </button>
            </div>
            <p className="mt-1.5 text-xs text-ink-soft">
              五行与三才说明字与字的构成。生辰对照为可选项：填写后看用字五行是否落在八字忌神上，只判断冲突与否。
            </p>
            {birthOn ? (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Field label="公历出生日期" required>
                  <input
                    className={inputCls}
                    type="date"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                  />
                </Field>
                <Field label="出生时刻">
                  <input
                    className={inputCls}
                    type="time"
                    value={birthClock}
                    onChange={(e) => setBirthClock(e.target.value)}
                  />
                </Field>
                <div className="col-span-2">
                  <Field label="出生地（用于真太阳时校正）" required>
                    <BirthplaceInput
                      lat={birthLat}
                      lng={birthLng}
                      place={birthPlace}
                      placeholder="输入城市或地区名，如：杭州"
                      onPick={(v) => {
                        setBirthLat(v.lat);
                        setBirthLng(v.lng);
                        setBirthPlace(v.place || "");
                      }}
                    />
                  </Field>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {BIRTH_CITIES.map((c) => (
                      <button
                        key={c.place}
                        type="button"
                        onClick={() => {
                          setBirthLat(c.lat);
                          setBirthLng(c.lng);
                          setBirthPlace(c.place);
                        }}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${birthPlace === c.place ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                      >
                        {c.place}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="col-span-2 text-xs leading-relaxed text-ink-faint">
                  不填时刻按午时（12:00）推算。可点常用城市，登录后也能搜索具体地点。生辰不会写入分享链接。
                </p>
              </div>
            ) : null}
            <button
              onClick={submit}
              disabled={loading}
              className="mt-4 w-full rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper transition-transform active:scale-[0.99] disabled:opacity-60"
            >
              {loading ? "评测中…" : "免费评测"}
            </button>
            {error ? <p className="mt-2 text-xs text-vermilion-deep">{error}</p> : null}
            <p className="mt-2 text-center text-xs text-ink-soft">
              规则引擎即时出结果，可复制当前链接分享同一个名字的评测
            </p>
          </section>

          {result && !loading ? (
            <ResultBlocks
              r={result}
              showWuxing={wuxingOn}
              showSanCai={sanCaiOn}
              fit={birthOn && fit && fitKey === `${result.surname}|${result.givenName}` ? fit : null}
              fitLoading={birthOn && fitLoading}
              fitError={birthOn ? fitError : ""}
              fitNoon={birthOn && fitNoon}
            />
          ) : null}
        </>
      )}
    </AppShell>
  );
}

/** 高频重名估算 chip：与取名结果（naming.tsx）同款口径——后端公开榜单三档估算，非户籍重名实数。 */
function CommonNameChip({ idx }: { idx: number }) {
  return (
    <span
      title={`该名在近年常见名榜单中的估算档位（${idx}）：同班同学撞名概率偏高。基于公开榜单估算，非户籍重名实数`}
      className="rounded bg-paper-3 px-1.5 py-0.5 text-xs text-ink-soft"
    >
      高频重名 · 估算
    </span>
  );
}

/** 五维名（预览态锁定条用：明细不下发，名字是固定口径）。 */
const DIMENSION_NAMES = ["典籍文化度", "音律平仄度", "意象寓意度", "避俗辨识度", "字形书写美"];

function ResultBlocks({
  r,
  showWuxing,
  showSanCai,
  fit,
  fitLoading,
  fitError,
  fitNoon,
}: {
  r: NameEvalResult;
  showWuxing: boolean;
  showSanCai: boolean;
  fit: WuxingFit | null;
  fitLoading: boolean;
  fitError: string;
  fitNoon: boolean;
}) {
  // 匿名试评的精简卡：总分/等级/一句亮点/重名估算可见，五维与全部明细登录后解锁
  // （明细在后端已裁掉，这里没有任何可解锁渲染的数据）
  if (r.preview) {
    return (
      <>
        <section className="ink-in d1 mt-7 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
          <div className="flex items-center gap-5">
            <div className="shrink-0 text-vermilion-deep">
              <ScoreRing score={r.score} />
            </div>
            <div className="min-w-0">
              <p className="font-seal text-3xl leading-none text-ink">{r.fullName}</p>
              <p className="mt-2 inline-flex items-center rounded-full bg-vermilion px-2.5 py-1 text-[11px] font-semibold text-paper">
                {r.grade} 级 · {r.gradeLabel}
              </p>
              {r.commonNameIndex ? (
                <p className="mt-2">
                  <CommonNameChip idx={r.commonNameIndex} />
                </p>
              ) : null}
            </div>
          </div>
          {r.highlight ? (
            <p className="mt-4 rounded-xl bg-paper-3 p-3.5 text-sm leading-relaxed text-ink">
              {r.highlight}
            </p>
          ) : null}
          <ul className="mt-4 flex flex-wrap gap-2">
            {DIMENSION_NAMES.map((name) => (
              <li
                key={name}
                className="rounded-full bg-paper-3 px-2.5 py-1 text-xs text-ink-faint"
              >
                🔒 {name}
              </li>
            ))}
          </ul>
          <a
            href={
              "/login?redirect=" + encodeURIComponent(`/name-eval?x=${r.surname}&m=${r.givenName}`)
            }
            onClick={() => track("name_eval_login_cta")}
            className="mt-4 block w-full rounded-xl bg-vermilion py-3 text-center text-sm font-semibold text-paper transition-transform active:scale-[0.99]"
          >
            登录看完整五维报告 · 免费
          </a>
          <p className="mt-2 text-center text-xs text-ink-faint">
            微信扫码 3 秒登录（免填手机号）· 新用户首次登录送 5 点
          </p>
          <Link
            to="/naming"
            search={{
              x: r.surname,
              prefer: undefined,
              src: undefined,
              g: undefined,
              cat: undefined,
              book: undefined,
            }}
            className="mt-2 block w-full rounded-xl bg-paper-3 py-2.5 text-center text-xs font-medium text-ink transition-transform active:scale-[0.99]"
          >
            用「{r.surname}」姓 AI 取名，首次免费看 3 个精选名 →
          </Link>
        </section>
        <p className="mt-5 text-center text-xs leading-relaxed text-ink-faint">{r.disclaimer}</p>
      </>
    );
  }

  const toneBits = [
    r.phonetics.pattern ? `平仄 ${r.phonetics.pattern}` : "",
    r.phonetics.tier ?? "",
  ].filter(Boolean);

  return (
    <>
      <section className="ink-in d1 mt-7 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
        <div className="flex items-center gap-5">
          <div className="shrink-0 text-vermilion-deep">
            <ScoreRing score={r.score} />
          </div>
          <div className="min-w-0">
            <p className="font-seal text-3xl leading-none text-ink">{r.fullName}</p>
            <p className="mt-2 inline-flex items-center rounded-full bg-vermilion px-2.5 py-1 text-[11px] font-semibold text-paper">
              {r.grade} 级 · {r.gradeLabel}
            </p>
            {r.commonNameIndex ? (
              <p className="mt-2">
                <CommonNameChip idx={r.commonNameIndex} />
              </p>
            ) : null}
            {toneBits.length ? (
              <p className="mt-2 text-xs text-ink-soft">{toneBits.join(" · ")}</p>
            ) : null}
          </div>
        </div>
        <p className="mt-4 rounded-xl bg-paper-3 p-3.5 text-sm leading-relaxed text-ink">
          {r.verdict}
        </p>

        {r.share.shareable ? (
          <div className="mt-4 rounded-xl bg-paper-3 p-3.5">
            <p className="text-xs font-semibold text-ink">汉字美学评测名片</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-soft">{r.share.code}</p>
            <ReportPosterButtons
              fileName={`名字评测_${r.fullName}`}
              trackKey="name_eval_poster"
              build={() =>
                buildNameEvalPoster({
                  fullName: r.fullName,
                  score: r.score,
                  grade: r.grade,
                  gradeLabel: r.gradeLabel,
                  verdict: r.verdict,
                  dimensions: r.dimensions.map((d) => ({
                    label: d.shortName,
                    score: d.score,
                    weight: d.weight,
                  })),
                  sentence: r.citations[0]?.sentence ?? null,
                  book: r.citations[0]?.book ?? null,
                  shareCode: r.share.code,
                })
              }
            />
          </div>
        ) : (
          <div className="mt-4 rounded-xl bg-paper-3 p-3.5">
            <p className="text-xs font-semibold text-ink">{r.upgrade.reason}</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">{r.upgrade.cta}</p>
            <Link
              to="/naming"
              search={{
                x: r.surname,
                prefer: undefined,
                src: undefined,
                g: undefined,
                cat: undefined,
                book: undefined,
              }}
              className="mt-3 block w-full rounded-xl bg-vermilion py-3 text-center text-sm font-semibold text-paper transition-transform active:scale-[0.99]"
            >
              一键升级 · 生成 10 个同源雅名
            </Link>
          </div>
        )}
      </section>

      <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
        <h2 className="text-lg font-semibold text-ink">五维拆解</h2>
        <p className="mt-1 text-xs text-ink-soft">
          权重合计 100：典籍文化度 30 · 音律平仄度 25 · 意象寓意度 20 · 避俗辨识度 15 · 字形书写美
          10；开启五行/三才分析时，其搭配计分另按规则权重并入总分（见各区块）
        </p>
        <div className="mt-3 text-vermilion-deep">
          <DimRadar
            axes={r.dimensions.map((d) => ({ label: d.shortName, score: d.score }))}
            size={230}
            className="mx-auto"
          />
        </div>
        <ul className="mt-4 space-y-3">
          {r.dimensions.map((d) => (
            <li key={d.key} className="rounded-xl bg-paper-3 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-ink">
                  {d.name}
                  <span className="ml-1.5 font-normal text-ink-soft">权重 {d.weight}%</span>
                </span>
                <span className="text-sm font-semibold text-ink">{d.score}</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="h-full rounded-full bg-vermilion"
                  style={{ width: `${Math.min(100, Math.max(0, d.score))}%` }}
                />
              </div>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{d.summary}</p>
              {d.notes.length ? (
                <ul className="mt-1.5 space-y-0.5">
                  {d.notes.map((n) => (
                    <li key={n} className="text-sm leading-relaxed text-ink-soft">
                      · {n}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {r.citations.length ? (
        <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
          <h2 className="text-lg font-semibold text-ink">典籍出处</h2>
          <ul className="mt-3 space-y-3">
            {r.citations.map((c) => (
              <li key={`${c.word}-${c.book}`} className="rounded-xl bg-paper-3 p-3">
                <p className="text-sm font-semibold text-ink">
                  {c.word}
                  <span className="ml-2 font-normal text-ink-soft">
                    {c.book}
                    {c.chapter ? ` · ${c.chapter}` : ""}
                  </span>
                </p>
                {c.sentence ? (
                  <p className="mt-1.5 text-sm leading-relaxed text-ink">「{c.sentence}」</p>
                ) : (
                  <p className="mt-1.5 text-xs text-ink-soft">语料未收录原句，仅记书目来源</p>
                )}
                {c.meaning ? (
                  <p className="mt-1 text-sm leading-relaxed text-ink-soft">{c.meaning}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
        <h2 className="text-lg font-semibold text-ink">读音与声调</h2>
        <p className="mt-2 text-2xl leading-none tracking-wider text-vermilion-deep">
          {r.phonetics.pinyins.join(" ") || "—"}
        </p>
        {toneBits.length ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {toneBits.map((t) => (
              <span
                key={t}
                className="rounded-full bg-paper-3 px-2.5 py-1 text-[11px] font-medium text-ink-soft"
              >
                {t}
              </span>
            ))}
          </div>
        ) : null}
        {r.phonetics.notes.length ? (
          <ul className="mt-3 space-y-0.5">
            {r.phonetics.notes.map((n) => (
              <li key={n} className="text-sm leading-relaxed text-ink-soft">
                · {n}
              </li>
            ))}
          </ul>
        ) : null}
        {r.dialects.length ? (
          <>
            <h3 className="mt-4 text-sm font-semibold text-ink">方言读音风控</h3>
            <ul className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-3">
              {r.dialects.map((d) => {
                const st = DIALECT_STATUS[d.status] ?? { label: d.status, cls: "text-ink-soft" };
                return (
                  <li key={d.dialect} className="rounded-xl bg-paper-3 p-2.5">
                    <p className="text-xs font-semibold text-ink">
                      {d.zh || d.dialect}
                      <span className={`ml-1.5 font-normal ${st.cls}`}>{st.label}</span>
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-ink-soft">{d.note}</p>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </section>

      <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
        <h2 className="text-lg font-semibold text-ink">逐字用字</h2>
        <ul className="mt-3 space-y-2.5">
          {r.chars.map((c) => (
            <li key={c.ch} className="flex items-start gap-3 rounded-xl bg-paper-3 p-3">
              <span className="font-seal text-2xl leading-none text-ink">{c.ch}</span>
              <div className="min-w-0 flex-1">
                <p className="text-xs leading-relaxed text-ink-faint">
                  {c.pinyin || "读音未收录"} · {c.tone ? `${c.tone} 声` : "声调未识别"}
                  {c.strokes != null ? ` · ${c.strokes} 画` : " · 笔画未收录"}
                  {c.radical ? ` · 部首 ${c.radical}` : ""}
                  {c.family ? ` · 意象系 ${c.family}` : ""}
                  {c.frequency != null ? ` · 语料频次 ${c.frequency}` : ""}
                </p>
                {c.cliche ? (
                  <span className="mt-1 inline-flex rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-medium text-vermilion-deep">
                    近年高频用字
                  </span>
                ) : null}
                {c.meaning ? (
                  <p className="mt-1 text-sm leading-relaxed text-ink-soft">{c.meaning}</p>
                ) : null}
                {c.source ? (
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-faint">
                    出处：{c.source}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {showWuxing && r.wuxing ? (
        <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            五行分析
            <span className="rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-semibold text-vermilion-deep">
              搭配计分 {r.wuxing.score}
            </span>
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            用字五行与姓氏搭配的关系说明；搭配计分随本分析开启计入总分（不含吉凶测算与命理推断）
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {r.wuxing.rows.map((row, i) => (
              <li key={`${row.role}-${row.ch}-${i}`} className="rounded-xl bg-paper-3 px-3 py-2">
                <span className="font-seal text-xl leading-none text-ink">{row.ch}</span>
                <span className="ml-2 text-xs font-semibold text-vermilion-deep">
                  {row.element}
                </span>
                <span className="ml-1 text-xs text-ink-soft">
                  {row.role === "surname" ? "姓" : "名"}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm leading-relaxed text-ink">{r.wuxing.summary}</p>
          {r.wuxing.notes.length ? (
            <ul className="mt-2 space-y-0.5">
              {r.wuxing.notes.map((n) => (
                <li key={n} className="text-sm leading-relaxed text-ink-soft">
                  · {n}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {fitLoading || fit || fitError ? (
        <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            生辰五行对照
            {fit ? (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${fit.conflict ? "bg-vermilion-wash text-vermilion-deep" : "text-emerald-800"}`}
              >
                {fit.conflict ? "用字有冲突" : "用字无冲突"}
              </span>
            ) : null}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            按取名同一套喜用：身强忌生扶，身弱忌克泄。名字用字落在忌神上记为冲突。姓氏只展示，不计入冲突。
          </p>
          {fitLoading ? <p className="mt-3 text-sm text-ink-soft">正在对照生辰…</p> : null}
          {fitError ? <p className="mt-3 text-sm text-vermilion-deep">{fitError}</p> : null}
          {fit ? (
            <>
              <ul className="mt-3 flex flex-wrap gap-2">
                {fit.pillars.map((pillar, i) => (
                  <li key={`${pillar}-${i}`} className="rounded-xl bg-paper-3 px-3 py-2 text-sm text-ink">
                    {["年柱", "月柱", "日柱", "时柱"][i] ?? "柱"} {pillar}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-ink">
                日元 {fit.dayMaster} · {fit.strength} · 喜用 {fit.primaryElement} 为主、{fit.secondaryElement} 为辅
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">{fit.reason}</p>
              {fitNoon ? (
                <p className="mt-1 text-xs text-ink-faint">未填出生时刻，按午时（12:00）推算。</p>
              ) : null}
              <ul className="mt-3 flex flex-wrap gap-2">
                {fit.chars.map((row, i) => {
                  const rel = FIT_RELATION[row.relation] ?? {
                    label: "未收录五行",
                    cls: "text-ink-soft",
                  };
                  return (
                    <li key={`${row.role}-${row.ch}-${i}`} className="rounded-xl bg-paper-3 px-3 py-2">
                      <span className="font-seal text-xl leading-none text-ink">{row.ch}</span>
                      <span className="ml-2 text-xs font-semibold text-ink">{row.element || "—"}</span>
                      <span className={`ml-2 text-xs font-semibold ${rel.cls}`}>{rel.label}</span>
                      <span className="ml-1 text-xs text-ink-soft">{row.role === "surname" ? "姓" : "名"}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-sm leading-relaxed text-ink">{fit.summary}</p>
            </>
          ) : null}
        </section>
      ) : null}

      {showSanCai && r.sanCai ? (
        <section className="ink-in d2 mt-5 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            三才分析
            <span className="rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-semibold text-vermilion-deep">
              配置计分 {r.sanCai.score}
            </span>
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            按康熙笔画取天/人/地三格与三才配置的关系说明；配置计分随本分析开启计入总分（不含吉凶测算与命理推断）
          </p>
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {[
              { label: "天格", ge: r.sanCai.tianGe },
              { label: "人格", ge: r.sanCai.renGe },
              { label: "地格", ge: r.sanCai.diGe },
            ].map((g) => (
              <li key={g.label} className="rounded-xl bg-paper-3 p-2.5 text-center">
                <p className="text-xs text-ink-soft">{g.label}</p>
                <p className="mt-1 text-lg font-semibold leading-none text-ink">{g.ge}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-center gap-2 text-sm text-ink">
            三才配置
            {r.sanCai.sanCai.split("").map((element, i) => (
              <span
                key={`${element}-${i}`}
                className="rounded-full bg-vermilion-wash px-2.5 py-1 text-xs font-semibold text-vermilion-deep"
              >
                {element}
              </span>
            ))}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink">{r.sanCai.summary}</p>
          {r.sanCai.notes.length ? (
            <ul className="mt-2 space-y-0.5">
              {r.sanCai.notes.map((n) => (
                <li key={n} className="text-sm leading-relaxed text-ink-soft">
                  · {n}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <p className="mt-5 text-center text-xs leading-relaxed text-ink-faint">{r.disclaimer}</p>
    </>
  );
}
