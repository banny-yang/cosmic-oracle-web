import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell, PageHeader, Field, inputCls, BreadcrumbJsonLd } from "@/components/app-shell";
import {
  ACCENT,
  ACCENT_LINE,
  FONT_KAI,
  FONT_SANS,
  FONT_SEAL,
  INK,
  INK_SOFT,
  STEM_ELEMENT,
  createPosterCanvas,
  dayMasterInfo,
  drawHighlightedChars,
  drawInnerFrame,
  drawPaper,
  drawPosterFooter,
  drawPosterHeader,
  drawWuxingPanel,
  elementZh,
  ensurePosterFonts,
  exportPoster,
  fitFontSize,
  normElement,
  wrapText,
  wuxingCounts,
  type WuxingRow,
  type WuxingSeg,
} from "@/lib/poster-kit";
import { CATEGORY_LABELS, categoryToExpectation } from "@/lib/gallery-signals";
import {
  fetchClassicBookTree,
  selectableBooksByCategory,
  type ClassicBookNode,
  type ClassicBookTree,
} from "@/lib/classic-books";
import { BirthplaceInput } from "@/components/birthplace-input";
import { PageBrief } from "@/components/page-brief";
import { streamPost, type StreamHandle } from "@/lib/sse";
import { track } from "@/lib/track";
import { isSrcTag, shareSrcTag } from "@/lib/src-tag";
import { withAttribution } from "@/lib/share-link";
import { claimShareTask } from "@/lib/points";
import { SEAL_FONT_PRELOAD } from "@/lib/head-links";
import { post, get, api } from "@/lib/api";
import { useFeaturePrice, useFeatureEnabled } from "@/lib/use-feature-price";
import { FeatureClosed } from "@/components/feature-closed";
import { ScanBuyPanel } from "@/components/scan-buy";
import { getToken, getAuthUser } from "@/lib/auth";
import { refreshBalance } from "@/lib/balance";
import { setupWxShare } from "@/lib/wx-share";
import { useQrEnv, type QrEnv } from "@/lib/qr-env";

/** 生成请求幂等键（crypto.randomUUID 不可用时退化为时间戳+随机数）。 */
function newRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }
}

/** 表单草稿（匿名预览 → 登录 → 回站续填）；带版本号，结构变更即失效。 */
const FORM_DRAFT_KEY = "naming_form_draft_v1";

interface FormDraft {
  surname?: string;
  gender?: "M" | "F" | "U";
  birthMode?: "born" | "unborn" | "xiyong";
  calType?: "solar" | "lunar";
  birthDate?: string;
  birthTime?: string;
  lunarYear?: number;
  lunarMonth?: number;
  lunarLeap?: boolean;
  lunarDay?: number;
  lat?: number;
  lng?: number;
  placeName?: string;
  nameLength?: "DOUBLE" | "SINGLE";
  twin?: boolean;
  twinGenderB?: string;
  wuxingMatch?: boolean;
  zodiacMatch?: boolean;
  generationChar?: string;
  tabooText?: string;
  stylesSel?: string[];
  expectSel?: string[];
  sourcesSel?: string[];
  booksSel?: string[];
  classicStyle?: "大众" | "小众";
  avoidText?: string;
  manualElements?: string[];
  preferChars?: string[];
}

function readFormDraft(): FormDraft | null {
  try {
    const raw = sessionStorage.getItem(FORM_DRAFT_KEY);
    return raw ? (JSON.parse(raw) as FormDraft) : null;
  } catch {
    return null;
  }
}

function clearFormDraft() {
  try {
    sessionStorage.removeItem(FORM_DRAFT_KEY);
  } catch {
    // ignore
  }
}

/** 小程序码旁的提示：按打开环境分档（小程序内长按 / 微信内长按 / 手机浏览器扫码 / 电脑用手机扫） */
const QR_HINT_LOCK: Record<QrEnv, string> = {
  mp: "长按二维码进入「对脉名鉴」小程序充值",
  "wechat-h5": "长按二维码前往小程序充值（到账后回本页点解锁）",
  mobile: "微信扫码进入「对脉名鉴」小程序充值",
  desktop: "请用手机微信扫码进入「对脉名鉴」小程序充值",
};
const QR_HINT_BUY: Record<QrEnv, string> = {
  mp: "或长按二维码直购（点数充入当前账号，到账自动提示）",
  "wechat-h5": "长按二维码前往小程序直购（点数充入当前账号，到账自动提示）",
  mobile: "点「打开微信继续」充值。付完回到此页，再点「我已完成」。",
  desktop: "或手机微信扫码直购（点数充入当前账号，到账自动提示）",
};
import {
  Baby,
  Users,
  Volume2,
  Image as ImageIcon,
  Heart,
  ThumbsDown,
  X,
  TriangleAlert,
  Scale,
  PenLine,
  ClipboardCheck,
  Clock3,
  ShieldCheck,
  Lock,
  SlidersHorizontal,
  ChevronDown,
  PawPrint,
} from "lucide-react";
import { ZodiacNotice, ZodiacRadicalChips, ZodiacYearHeadline } from "@/components/zodiac-blocks";
import type { ZodiacInfo } from "@/lib/zodiac-guide";

export const Route = createFileRoute("/naming")({
  component: Naming,
  // 环 1：灵感库卡片 CTA 带入风格信号——prefer=偏好字（仅汉字≤4）、src=典籍类目码、
  // g=性别（M/F）、cat=气质分类（映射家长期望预选）；book=《典籍馆》指定书目（按书名取典）
  // x=姓氏（名字评测低分升级 CTA 带入，免重复输入）
  validateSearch: (search: Record<string, unknown>) => ({
    prefer:
      typeof search["prefer"] === "string"
        ? search["prefer"].replace(/[^\u4e00-\u9fa5]/g, "").slice(0, 4)
        : undefined,
    x:
      typeof search["x"] === "string"
        ? search["x"].replace(/[^\u4e00-\u9fa5·]/g, "").slice(0, 2)
        : undefined,
    src:
      // 典籍类目码（深链预选）与外链渠道标记（wx/baidu/…）共用 src，
      // 两者都要原样留在 search 里：返回 undefined 会让路由把整条 ?src= 规范化掉（307）
      typeof search["src"] === "string" &&
      (CATEGORY_LABELS[search["src"]] || isSrcTag(search["src"]))
        ? search["src"]
        : undefined,
    g: search["g"] === "M" || search["g"] === "F" ? search["g"] : undefined,
    cat:
      typeof search["cat"] === "string" && categoryToExpectation(search["cat"])
        ? search["cat"]
        : undefined,
    book:
      typeof search["book"] === "string"
        ? search["book"].replace(/[《》\s]/g, "").slice(0, 12)
        : undefined,
  }),
  head: () => ({
    links: [{ rel: "canonical", href: "https://name.duimai.net/naming" }, SEAL_FONT_PRELOAD],
    meta: [
      { title: "宝宝起名 · 对脉名鉴" },
      {
        name: "keywords",
        content: "宝宝起名,生辰起名,诗经楚辞起名,五格数理,起名推荐指数,亲友投票起名",
      },
      {
        name: "description",
        content:
          "按生辰喜用与五格数理，从典籍中为宝宝取一个有出处、有数理、有温度的名字；支持五维雷达、方言谐音检测与亲友投票。",
      },
      { property: "og:url", content: "https://name.duimai.net/naming" },
      { property: "og:title", content: "宝宝起名 · 对脉名鉴" },
      {
        property: "og:description",
        content: "一次生成 10 个有推荐指数与典籍出处的名字方案，支持亲友投票一起定。",
      },
      { property: "og:image", content: "https://name.duimai.net/og-card.jpg" },
    ],
  }),
});

/* ───────── 类型（与后端契约一致） ───────── */

interface NameCardData {
  name: string;
  pinyin: string;
  tones?: number[];
  charElements?: string[];
  classicCitation?: string;
  classicSource?: string;
  wuxingAnalysis?: string;
  homophoneSafe?: boolean;
  safetyNote?: string;
  nameLength?: string;
  tianGe?: number;
  renGe?: number;
  diGe?: number;
  waiGe?: number;
  zongGe?: number;
  sanCai?: string;
  recommendScore?: number;
  recommended?: boolean;
  recommendReason?: string;
  dimensionScores?: Record<string, number>;
  fusionNote?: string;
  wugeWarning?: string;
  dialectChecks?: { dialect: string; status: string; note?: string }[];
  dialectCheckPassed?: boolean;
  phoneticNotes?: string[];
  classicVerified?: boolean;
  /** 双胞胎性别标注（M/F/U）：龙凤胎按性别侧配对后回填，显示「男宝/女宝」。 */
  twinGender?: string;
  /** 名中多音字标注（后端 polyphones.json 命中，读音以拼音与试听为准）。 */
  polyphoneNotes?: string[];
  /** 名中近年高频用字（与评测页同源字表命中）。 */
  clicheChars?: string[];
  /** 名中低频（生僻倾向）用字。 */
  rareChars?: string[];
  /** 姓名语法连读（自然具象姓+动宾名，如 叶知秋）——后端 V155 下发。 */
  syntaxReading?: boolean;
  classicMeaning?: string;
  charCitations?: { char: string; citation: string; source: string }[];
  sameClassicSource?: boolean;
  /** 姓与名同出一处：姓氏字与名字用字同出一句典籍原文，或同书同篇相邻两句（后端 surnameSameSource）。 */
  surnameSameSource?: boolean;
  /** 姓名同出（同句或上下句）的含姓氏字引文（如「周虽旧邦，其命维新」→ 周维新）。 */
  surnameCitation?: string;
  /** 双胞胎配对序号（twin 模式后端下发）：同对两名同出一部典籍，相邻排列。 */
  pairIndex?: number;
  originalCouplet?: boolean;
  /** 名字命中名字灵感库（后端 goodNameHit）：徽标链回 /names。 */
  goodNameHit?: boolean;
  /** 姓+名整体搭配说明（后端 surnameNote：姓氏融合）——与连读徽章不同，这是一句话结论。 */
  surnameNote?: string;
  /** 生肖用字宜忌命中明细（后端 zodiacHits：命中喜用部首 / 踩到忌用部首 + 一句话说明）。 */
  zodiacHits?: {
    animal?: string;
    branch?: string;
    preferred?: string[];
    forbidden?: string[];
    note?: string;
  } | null;
  /** 出处形态（后端 traceKind）：word/comma/line/couplet，AI 卡由服务端按名反查候选集回填。 */
  traceKind?: string;
  /** 高频重名指数（后端 commonNameIndex：95/85/70 三档估算榜单；缺省=不在榜单）。 */
  commonNameIndex?: number | null;
  /** 越出服务端候选字池（candidate_set=soft 时的放行标记，排序已降权）。 */
  outOfPool?: boolean;
}

/** 起名畅享权益状态（GET /api/v1/naming/pass/status）。 */
type PassStatus = {
  active?: boolean;
  passType?: string;
  expiresAtEpochMs?: number;
  dayPricePoints?: number;
  monthPricePoints?: number;
  batchLockEnabled?: boolean;
};

const DIM_LABELS: [string, string][] = [
  ["bazi", "八字喜用"],
  ["wuge", "五格数理"],
  ["phonetics", "音律韵味"],
  ["culture", "文化底蕴"],
  ["zodiac", "生肖契合"],
];

/** 声调→平仄（1/2 阴平阳平为平，3/4 上声去声为仄）。 */
function pingzeOf(tones?: number[]): string {
  return (tones || []).map((t) => (t === 1 || t === 2 ? "平" : "仄")).join("");
}

/** 出处形态四型：word 原词 / comma 跨逗号 / line 同句 / couplet 上下句（与后端 traceKind 同值域）。 */
const CITE_FORMS = ["word", "comma", "line", "couplet"] as const;
type CiteForm = (typeof CITE_FORMS)[number];

function isCiteForm(value?: string): value is CiteForm {
  return !!value && (CITE_FORMS as readonly string[]).includes(value);
}

/** 三型典源启发式：名字两字在引文中相邻=典故原词 / 同句=同句取字 / 分居句读两侧=上下句取字；无法判定返回 null。 */
function citationFormOf(citation: string, chars: string[]): CiteForm | null {
  const [c1, c2] = chars;
  if (!citation || !c1 || !c2) return null;
  const i1 = citation.indexOf(c1);
  const i2 = citation.indexOf(c2);
  if (i1 < 0 || i2 < 0 || i1 === i2) return null;
  if (Math.abs(i1 - i2) === 1) return "word";
  const samePart = citation
    .split(/[，。！？；、]/)
    .some((seg) => seg.includes(c1) && seg.includes(c2));
  return samePart ? "line" : "couplet";
}

/** 后端 traceKind 精确优先，老卡（无该字段）回落启发式。 */
function resolveCitationForm(traceKind: string | undefined, citation: string, chars: string[]) {
  return isCiteForm(traceKind) ? traceKind : citationFormOf(citation, chars);
}

const FORM_BADGE: Record<CiteForm, { text: string; hint: string }> = {
  word: { text: "典故原词 · 连续成词", hint: "名字两字为典籍原文中的连续词（如 望舒）" },
  comma: { text: "同句取字 · 跨逗号", hint: "名字两字同出一句原文的相邻分句（跨逗号处取字）" },
  line: { text: "同句取字 · 一句成典", hint: "一字上半句、一字下半句，同出一句原文" },
  couplet: { text: "上下句取字 · 集联成典", hint: "一字取上句、一字取下句，同出一联" },
};

/** 出处上下文（GET /api/v1/naming/citation-context）：同书同篇 seq±2 原句窗口。 */
type CitationContext = {
  book?: string;
  chapter?: string;
  sentences?: { seq: number; text: string; hit?: boolean }[];
};

/** 典故引文中高亮名字用字（PRD 出处展示规范：整联一次展示 + 选中字高亮）。 */
function highlightNameChars(text: string, chars: string[]) {
  const set = new Set(chars.filter((c) => c && c.length === 1));
  return Array.from(text).map((ch, i) =>
    set.has(ch) ? (
      <span key={i} className="font-bold text-vermilion-deep">
        {ch}
      </span>
    ) : (
      <span key={i}>{ch}</span>
    ),
  );
}

/** 五维雷达（纯 SVG 五边形，无依赖）。 */
function DimRadar({ scores, size = 150 }: { scores: Record<string, number>; size?: number }) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 34;
  const n = DIM_LABELS.length;
  const pt = (i: number, ratio: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return [cx + Math.cos(a) * r * ratio, cy + Math.sin(a) * r * ratio];
  };
  // 顶点角度按五边形分布：0 顶、1 右、2 右下、3 左下、4 左 → 锚点向内收，防止文本越界
  const ANCHOR = ["middle", "start", "start", "end", "end"] as const;
  const ring = (ratio: number) => DIM_LABELS.map((_, i) => pt(i, ratio).join(",")).join(" ");
  const val = (i: number) => Math.min(100, Math.max(0, scores[DIM_LABELS[i][0]] ?? 60)) / 100;
  const area = DIM_LABELS.map((d, i) => pt(i, val(i)).join(",")).join(" ");
  return (
    <svg
      width={size}
      height={size}
      viewBox={`-14 -8 ${size + 28} ${size + 16}`}
      className="mx-auto"
    >
      {[0.33, 0.66, 1].map((k) => (
        <polygon
          key={k}
          points={ring(k)}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.18}
          strokeWidth={0.8}
        />
      ))}
      {DIM_LABELS.map((_, i) => {
        const [x, y] = pt(i, 1);
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="currentColor"
            strokeOpacity={0.12}
            strokeWidth={0.8}
          />
        );
      })}
      <polygon
        points={area}
        fill="currentColor"
        fillOpacity={0.16}
        stroke="currentColor"
        strokeWidth={1.6}
      />
      {DIM_LABELS.map((d, i) => {
        const [x, y] = pt(i, 1.3);
        return (
          <text
            key={d[0]}
            x={x}
            y={y}
            textAnchor={ANCHOR[i]}
            dominantBaseline="middle"
            fontSize={Math.max(size / 15, 10)}
            fill="currentColor"
            fillOpacity={0.65}
          >
            {d[1]}
          </text>
        );
      })}
    </svg>
  );
}

interface Diagnosis {
  dayMasterElement?: string;
  strength?: string;
  primaryElement?: string;
  secondaryElement?: string;
  reason?: string;
  aiGenerated?: boolean;
  cards?: NameCardData[];
  criticalBoundary?: { type?: string; near?: string; minutes?: number; note?: string } | null;
  avoidSummary?: string | null;
  freeTrial?: boolean;
  lockedCount?: number;
  lockedPreviews?: {
    maskedName: string;
    classicSource?: string | null;
    recommendScore?: number | null;
    elements?: string[];
  }[];
  climateElement?: string;
  unlockTip?: string;
  /** 免登录预览（后端 /naming/preview）：true 时 cards 仅 3 张方向卡，完整报告需登录生成。 */
  preview?: boolean;
  /** 本次报告 ID：试用态凭它解锁剩余名字（/naming/reports/{id}/unlock）。 */
  reportId?: string;
  pillars?: string[];
  poolSize?: number;
  wuxingMatch?: boolean;
  /** 生肖用字宜忌（后端 zodiacGuide：干支/立春区间/宜忌部首，随出生年现算）。 */
  zodiacGuide?: ZodiacInfo | null;
}

/** 维度白话解释（hover title）。 */
const DIM_TIP: Record<string, string> = {
  bazi: "用字五行命中喜用主辅与调候的程度（主 100/调候 85/辅 72）",
  wuge: "康熙笔画五格数理与三才配置（喜用 60% / 数理 40% 融通权重中的数理侧）",
  phonetics: "平仄交替、声母韵母避重与末字响亮度",
  culture: "典籍出处是否通过「引文含名字用字」校验",
  zodiac: "出生年生肖与用字部首的喜忌契合",
};

/** 多名叠加雷达（对比视图）。 */
function MultiRadar({
  items,
  size = 190,
}: {
  items: { name: string; scores: Record<string, number>; color: string }[];
  size?: number;
}) {
  const cx = size / 2,
    cy = size / 2,
    r = size / 2 - 30,
    n = DIM_LABELS.length;
  const pt = (i: number, k: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return [cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k];
  };
  const ANCHOR = ["middle", "start", "start", "end", "end"] as const;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`-14 -8 ${size + 28} ${size + 16}`}
      className="mx-auto"
    >
      {[0.33, 0.66, 1].map((k) => (
        <polygon
          key={k}
          points={DIM_LABELS.map((_, i) => pt(i, k).join(",")).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.15}
          strokeWidth={0.8}
        />
      ))}
      {DIM_LABELS.map((d, i) => {
        const [x, y] = pt(i, 1.28);
        return (
          <text
            key={d[0]}
            x={x}
            y={y}
            textAnchor={ANCHOR[i]}
            dominantBaseline="middle"
            fontSize={Math.max(size / 16, 10)}
            fill="currentColor"
            fillOpacity={0.6}
          >
            {d[1]}
          </text>
        );
      })}
      {items.map((it) => (
        <polygon
          key={it.name}
          points={DIM_LABELS.map((d, i) =>
            pt(i, Math.min(100, it.scores[d[0]] ?? 60) / 100).join(","),
          ).join(" ")}
          fill={it.color}
          fillOpacity={0.12}
          stroke={it.color}
          strokeWidth={1.6}
        />
      ))}
    </svg>
  );
}

/** 读音试听（浏览器 TTS，连读两遍）。 */
function speakName(fullName: string) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    for (let i = 0; i < 2; i++) {
      const u = new SpeechSynthesisUtterance(fullName);
      u.lang = "zh-CN";
      u.rate = 0.85;
      setTimeout(() => synth.speak(u), i * 1400);
    }
  } catch {
    /* 无 TTS 则静默 */
  }
}

/** 起名海报（2x 出图：名字 / 身份 / 引文卡 / 五行卡 / 五维雷达 / 页脚；PNG 下载、JPEG 分享）。 */
async function buildPoster(
  c: NameCardData,
  infoLine: string,
  diag?: Diagnosis,
  opts?: { hint?: string },
): Promise<{ png: string; jpg: string }> {
  const W = 720,
    H = 1280;
  await ensurePosterFonts();
  const { cv, g } = createPosterCanvas(W, H);
  await drawPaper(g, W, H);
  drawInnerFrame(g, W, H);
  await drawPosterHeader(g, W, "五维融通 · 起名鉴赏");

  // 名字（毛笔体，长名自动缩字号）+ 拼音 + 身份行
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const nameSize = fitFontSize(g, c.name, (px) => `${px}px ${FONT_SEAL}`, 146, W - 180, 92);
  g.fillStyle = INK;
  g.font = `${nameSize}px ${FONT_SEAL}`;
  g.fillText(c.name, W / 2, 250);
  if (c.pinyin) {
    g.fillStyle = INK_SOFT;
    g.font = `24px ${FONT_SANS}`;
    g.fillText(c.pinyin, W / 2, 302);
  }
  if (infoLine) {
    const infoSize = fitFontSize(g, infoLine, (px) => `${px}px ${FONT_SANS}`, 20, W - 110, 13);
    g.fillStyle = "rgba(43,36,23,.72)";
    g.font = `${infoSize}px ${FONT_SANS}`;
    g.fillText(infoLine, W / 2, 344);
  }

  // 引文卡：诗句动态字号 + 折行（整联不截断），出处最多两行同样自适应
  const cites = (
    c.charCitations?.length
      ? c.charCitations.map((cc) => ({ tag: cc.char, text: cc.citation, src: cc.source }))
      : c.classicCitation
        ? [
            {
              tag: "",
              text: c.classicCitation,
              src: [c.classicSource, c.classicMeaning ? `「${c.classicMeaning}」` : ""]
                .filter(Boolean)
                .join("  "),
            },
          ]
        : []
  ) as { tag: string; text: string; src: string }[];
  const [c0] = cites;
  const halves = c0 ? c0.text.split("，") : [];
  const wholeCouplet =
    !!c0 && cites.length === 1 && halves.length === 2 && !!halves[0] && !!halves[1];
  let citeLabel = "";
  let citeLines: string[] = [];
  let citeHi = new Set(c.name.slice(1).split("").filter(Boolean));
  let citeSrc = "";
  if (wholeCouplet && c0) {
    citeLabel = "✦ 典籍原文 · 一联成典";
    citeLines = [halves[0] ?? "", halves[1] ?? ""];
    citeSrc = c0.src;
  } else if (c0 && cites.length === 1) {
    citeLabel = "✦ 典籍出处";
    citeLines = [c0.text];
    citeSrc = c0.src;
  } else if (cites.length >= 2) {
    const [c1, c2] = cites;
    citeLabel = c.originalCouplet ? "✒ 原创藏名联" : "✦ 同出一联 · 字字有典";
    citeHi = new Set(cites.map((x) => x.tag).filter(Boolean));
    const sameSentence = c1?.text === c2?.text && c1?.src === c2?.src;
    citeLines = sameSentence ? [c1?.text ?? ""] : [c1?.text ?? "", c2?.text ?? ""];
    citeSrc = sameSentence ? (c1?.src ?? "") : `${c1?.src ?? ""} ／ ${c2?.src ?? ""}`;
  }
  const cardX = 48,
    cardW = W - 96,
    cardTop = 370,
    verseMaxW = cardW - 96;
  let verseSize = 30;
  let verseRows: string[] = [];
  if (citeLines.length) {
    for (; verseSize >= 15; verseSize -= 1) {
      g.font = `${verseSize}px ${FONT_KAI}`;
      const parts = citeLines.map((t) => wrapText(g, t, verseMaxW));
      if (parts.every((p) => p.length <= 2)) {
        verseRows = parts.flat();
        break;
      }
    }
  }
  let srcSize = 18;
  let srcRows: string[] = [];
  if (citeSrc) {
    for (; srcSize >= 12; srcSize -= 1) {
      g.font = `${srcSize}px ${FONT_SANS}`;
      srcRows = wrapText(g, citeSrc, verseMaxW);
      if (srcRows.length <= 2) break;
    }
  }
  type CiteRow = { kind: "label" | "verse" | "src"; text: string; gapTop: number; h: number };
  const citeRows: CiteRow[] = [];
  if (citeLabel) citeRows.push({ kind: "label", text: citeLabel, gapTop: 0, h: 26 });
  verseRows.forEach((t) => {
    citeRows.push({ kind: "verse", text: t, gapTop: 4, h: verseSize + 12 });
  });
  srcRows.forEach((t, i) => {
    citeRows.push({ kind: "src", text: t, gapTop: i === 0 ? 10 : 2, h: srcSize + 8 });
  });
  if (citeRows.length) {
    const cardH = 22 + citeRows.reduce((a, r) => a + r.gapTop + r.h, 0) + 14;
    g.save();
    g.beginPath();
    g.roundRect(cardX, cardTop, cardW, cardH, 12);
    g.fillStyle = "rgba(241,231,215,.55)";
    g.fill();
    g.strokeStyle = ACCENT_LINE;
    g.lineWidth = 1.5;
    g.stroke();
    g.textAlign = "center";
    let by = cardTop + 22;
    for (const r of citeRows) {
      by += r.gapTop;
      if (r.kind === "label") {
        g.fillStyle = ACCENT;
        g.font = `17px ${FONT_SANS}`;
        g.fillText(r.text, W / 2, by + 17);
      } else if (r.kind === "verse") {
        g.font = `${verseSize}px ${FONT_KAI}`;
        drawHighlightedChars(g, r.text, W / 2, by + verseSize + 6, citeHi);
      } else {
        g.fillStyle = "rgba(158,43,37,.9)";
        g.font = `${srcSize}px ${FONT_SANS}`;
        g.fillText(r.text, W / 2, by + srcSize + 4);
      }
      by += r.h;
    }
    g.restore();
  }
  const cardBottom = citeRows.length
    ? cardTop + 22 + citeRows.reduce((a, r) => a + r.gapTop + r.h, 0) + 14
    : cardTop;

  // 五行卡：分布 / 日主喜用 / 用字五行 / 三才 / 姓氏融合（缺数据即整行不画）
  const dist = wuxingCounts(diag?.pillars ?? []);
  const dayStem = (diag?.pillars?.[2] ?? "").slice(0, 1);
  const dm = dayMasterInfo(STEM_ELEMENT[dayStem] ? dayStem : diag?.dayMasterElement);
  const givenStart = Math.max(1, c.name.length - (c.charElements?.length || 2));
  const givenChars = c.name
    .slice(givenStart)
    .split("")
    .map((ch, i) => ({ ch, el: c.charElements?.[i] ?? "" }));
  const wxRows: WuxingRow[] = [];
  const daySegs: WuxingSeg[] = [];
  const strengthZh = STRENGTH_ZH[diag?.strength ?? ""] ?? "";
  if (dm.zh) daySegs.push({ text: dm.zh, el: dm.element, dot: true });
  if (strengthZh) daySegs.push({ text: ` ${strengthZh}`, soft: true });
  if (daySegs.length) wxRows.push({ label: "日主", segs: daySegs });
  const xiSegs: WuxingSeg[] = [];
  const primary = diag?.primaryElement ?? "";
  const secondary = diag?.secondaryElement ?? "";
  const climate = diag?.climateElement ?? "";
  if (elementZh(primary)) {
    xiSegs.push({ text: elementZh(primary), el: primary, dot: true }, { text: " 主", soft: true });
  }
  if (elementZh(secondary)) {
    xiSegs.push(
      { text: ` ${elementZh(secondary)}`, el: secondary, dot: true },
      { text: " 辅", soft: true },
    );
  }
  if (elementZh(climate)) {
    xiSegs.push(
      { text: " 　调候 ", soft: true },
      { text: elementZh(climate), el: climate, dot: true },
    );
  }
  if (xiSegs.length) wxRows.push({ label: "喜用", segs: xiSegs });
  if (dist.length) {
    wxRows.push({
      label: "五行分布",
      chips: dist.map((d) => ({ zh: elementZh(d.el), el: d.el, count: d.count })),
    });
  }
  const charSegs: WuxingSeg[] = [];
  givenChars.forEach((x, i) => {
    if (!x.el) return;
    charSegs.push(
      { text: x.ch, el: x.el, dot: true },
      { text: `${i === 0 ? "" : " "}${elementZh(x.el)} `, soft: true },
    );
  });
  if (charSegs.length) wxRows.push({ label: "用字五行", segs: charSegs });
  const sanCaiChars = (c.sanCai ?? "").split("").filter((ch) => normElement(ch));
  if (sanCaiChars.length) {
    wxRows.push({
      label: "三才",
      chips: sanCaiChars.map((ch) => ({ zh: ch, el: normElement(ch) })),
    });
  }
  if (c.surnameNote) wxRows.push({ note: c.surnameNote });
  const wxTop = cardBottom + 22;
  const wxH = wxRows.length ? drawWuxingPanel(g, cardX, wxTop, cardW, wxRows) : 0;

  // 五维雷达：占五行卡与页脚之间的剩余空间，空间过小则不出（不与其他元素重叠）
  const radarTop = (wxH ? wxTop + wxH : cardBottom) + 16;
  const radarBottom = H - 188;
  const band = radarBottom - radarTop;
  const rr = Math.min(104, Math.floor((band / 2 - 12) / 1.3));
  if (rr >= 54) {
    const cx = W / 2,
      cy = (radarTop + radarBottom) / 2 + 2,
      n = 5;
    const pt = (i: number, k: number): [number, number] => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      return [cx + Math.cos(a) * rr * k, cy + Math.sin(a) * rr * k];
    };
    g.save();
    g.strokeStyle = "rgba(43,36,23,.2)";
    g.lineWidth = 1;
    [0.4, 0.7, 1].forEach((k) => {
      g.beginPath();
      DIM_LABELS.forEach((_, i) => {
        const [x, y] = pt(i, k);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.closePath();
      g.stroke();
    });
    g.beginPath();
    DIM_LABELS.forEach((d, i) => {
      const [x, y] = pt(i, Math.min(100, c.dimensionScores?.[d[0]] ?? 60) / 100);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.closePath();
    g.fillStyle = ACCENT;
    g.globalAlpha = 0.85;
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = ACCENT;
    g.stroke();
    g.fillStyle = INK_SOFT;
    g.font = `16px ${FONT_SANS}`;
    g.textAlign = "center";
    DIM_LABELS.forEach((d, i) => {
      const [x, y] = pt(i, 1.28);
      g.fillText(d[1], x, y + 5);
    });
    g.restore();
  }

  await drawPosterFooter(g, W, H, {
    qrPath: "/naming",
    brand: "对脉名鉴 · 宝宝起名",
    hint: opts?.hint ?? "扫码打开网页版，为宝宝定制好名",
    note: "五行喜用 · 五格数理 · 音律韵味 · 典籍出处",
  });
  return exportPoster(cv);
}

const STAGES = ["真太阳时校正", "喜用五行判定", "候选字库筛选", "AI 典籍推演", "生成完成"];
const STAGE_INDEX: Record<string, number> = {
  bazi: 0,
  xiyong: 1,
  pool: 2,
  ai: 3,
  ai_think: 3,
  fallback: 3,
  result: 4,
};

const ELEMENT_ZH: Record<string, string> = {
  WOOD: "木",
  FIRE: "火",
  EARTH: "土",
  METAL: "金",
  WATER: "水",
};
const STRENGTH_ZH: Record<string, string> = { STRONG: "身强", WEAK: "身弱", BALANCED: "中和" };
const ELEMENT_CLS: Record<string, string> = {
  WOOD: "bg-emerald-800 text-emerald-50",
  FIRE: "bg-red-800 text-red-50",
  EARTH: "bg-amber-800 text-amber-50",
  METAL: "bg-stone-600 text-stone-50",
  WATER: "bg-sky-800 text-sky-50",
};
/** 五行小色点（信息卡四柱/喜用行内标注用）。 */
const ELEMENT_DOT: Record<string, string> = {
  WOOD: "bg-emerald-600",
  FIRE: "bg-red-600",
  EARTH: "bg-amber-600",
  METAL: "bg-stone-500",
  WATER: "bg-sky-600",
};
/** 农历月份（正月…腊月）与日期（初一…三十）文案：农历输入下拉用。 */
const CN_MONTHS = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
const CN_DAYS = [
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];
/** 地支（四柱干支第二字）→ 五行，用于四柱标签色点。 */
const BRANCH_ELEMENT: Record<string, string> = {
  子: "WATER",
  亥: "WATER",
  寅: "WOOD",
  卯: "WOOD",
  巳: "FIRE",
  午: "FIRE",
  丑: "EARTH",
  辰: "EARTH",
  未: "EARTH",
  戌: "EARTH",
  申: "METAL",
  酉: "METAL",
};
/** 出生地短显示：去掉包含其它片段的冗长片段（「广州市 广东省广州市」→「广州市」）。 */
function shortPlace(place: string) {
  const parts = place.split(/[\s,，]+/).filter(Boolean);
  const keep = parts.filter((p) => !parts.some((o) => o !== p && p.includes(o)));
  return (keep.length ? keep : parts).join(" ");
}
/** 非首选卡的名字五行角标降饱和样式（首选卡保留实色，见 ELEMENT_CLS）。 */
const ELEMENT_SOFT: Record<string, string> = {
  WOOD: "bg-emerald-50 text-emerald-800",
  FIRE: "bg-red-50 text-red-800",
  EARTH: "bg-amber-50 text-amber-800",
  METAL: "bg-stone-100 text-stone-700",
  WATER: "bg-sky-50 text-sky-800",
};

/* ───────── 页面 ───────── */

const styleTags = ["典雅古风", "清新自然", "大气开阔", "温润书卷", "坚毅果敢", "诗意悠远"];
const parentExpectTags = [
  "大有可为",
  "健康平安",
  "聪慧睿智",
  "善良仁爱",
  "坚毅勇敢",
  "温文尔雅",
  "乐观开朗",
  "才艺出众",
];
const classicGroups = [
  {
    name: "诗文辞赋",
    items: [
      ["shijing", "诗经"],
      ["chuci", "楚辞"],
      ["tangshi", "唐诗"],
      ["songci", "宋词"],
      ["songshi", "宋诗"],
      ["weijin", "世说文心"],
      ["songwen", "宋文"],
      ["weijinwen", "魏晋文"],
    ],
  },
  {
    name: "思想哲学",
    items: [
      ["zhouyi", "周易"],
      ["lunyu", "论语"],
      ["rujia", "尚书礼记"],
      ["daojia", "道德庄子"],
    ],
  },
  {
    name: "史书博物",
    items: [
      ["shishi", "史记通鉴"],
      ["zhanguoce", "战国策"],
      ["shanhaijing", "山海经"],
      ["shuijingzhu", "水经注"],
      ["bencaogangmu", "本草纲目"],
    ],
  },
  {
    name: "蒙学启蒙",
    items: [["mengxue", "蒙学"]],
  },
] as const;

/** 称谓：U（无法确定，仅未出生）不写性别，只称「宝宝」 */
function genderSuffix(g: "M" | "F" | "U"): string {
  return g === "M" ? "男宝宝" : g === "F" ? "女宝宝" : "宝宝";
}

/** 常见问题：页面可见列表与 FAQPage 结构化数据共用（GEO：AI 答案引擎可直接引用）。 */
const NAMING_FAQ = [
  {
    q: "对脉名鉴的宝宝起名是怎么起的？",
    a: "填写姓氏、生辰与用字偏好后，引擎按生辰喜用与五格数理，从 118 万句典籍语料中为宝宝拟名：一次生成 10 个带推荐指数与出处原句的候选名，并给出逐字详解、五维评分与方言谐音检测结果，供全家挑选用。",
  },
  {
    q: "起名会考虑宝宝的生辰八字吗？",
    a: "会。以出生时间排出四柱、取五行喜用作为优选依据；结果作为起名参考与文化审美说明，不构成任何预测性建议。",
  },
  {
    q: "名字的出处来自哪里？",
    a: "站内典藏 118 万句典籍语料，覆盖诗经、楚辞、唐诗宋词、论语、史记等；每个名字标注出处原句与释义，还可以筛选只看有典籍出处或已核验的名字。",
  },
  {
    q: "起名收费吗？不充值能用吗？",
    a: "每份起名按点位计费；未充值新用户首次免费体验，可先看到 3 个精选名字与它们的评分，充值后解锁全部候选名与完整报告。",
  },
  {
    q: "能和家人朋友一起挑名字吗？",
    a: "可以。收藏 3～5 个候选名后即可发起亲友投票并生成投票页，亲友无需注册就能参与，结果实时汇总，方便全家一起定名。",
  },
];

function Naming() {
  // 环 1：灵感库跳转带入的四信号（prefer/src/g/cat）
  const preferSearch = Route.useSearch();
  const qrEnv = useQrEnv();
  // 表单
  // 姓氏预填：名字评测的低分升级 CTA（/naming?x=傅）免重复输入
  const [surname, setSurname] = useState(() => preferSearch["x"] ?? "");
  // 环 1 预选：灵感库带入的性别（词条 gender）；用户改表单以用户为准
  // U = 无法确定，仅【未出生】可选（出生状态本身不上传，约束做在表单）
  const [gender, setGender] = useState<"M" | "F" | "U">(() =>
    preferSearch["g"] === "M" || preferSearch["g"] === "F" ? preferSearch["g"] : "F",
  );
  // 新生儿场景居多：出生日期与时间默认当前（本地时区）
  const now = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  const [birthDate, setBirthDate] = useState(
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
  );
  const [birthTime, setBirthTime] = useState(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
  // 出生信息三态：已出生（日期+时间）/ 未出生（预产期，按午时推演）/ 不透露生辰（按喜用神取名）
  const [birthMode, setBirthMode] = useState<"born" | "unborn" | "xiyong">("born");
  const born = birthMode === "born";
  const unborn = birthMode === "unborn";
  const manualMode = birthMode === "xiyong";
  // 历法：阳历（公历 date 输入）/ 农历（年+月+闰+日，由后端转阳历后排盘）
  const [calType, setCalType] = useState<"solar" | "lunar">("solar");
  const [lunarYear, setLunarYear] = useState(now.getFullYear());
  const [lunarMonth, setLunarMonth] = useState(1);
  const [lunarLeap, setLunarLeap] = useState(false);
  const [lunarDay, setLunarDay] = useState(1);
  // 喜用神直填（不透露生辰）：按点击顺序=主用/辅用，1-2 个
  const [manualElements, setManualElements] = useState<string[]>([]);
  /** 双胞胎模式：结果两两成对，同对两名同出一部典籍。 */
  const [twin, setTwin] = useState(false);
  /** 龙凤胎/双性别：二宝性别（大宝用 gender）；仅在 twin 模式随请求上报。 */
  const [twinGenderB, setTwinGenderB] = useState("F");
  const [lat, setLat] = useState(39.9);
  const [lng, setLng] = useState(116.4);
  const [nameLength, setNameLength] = useState<"DOUBLE" | "SINGLE">("DOUBLE");
  // 五行匹配开关：关闭后不按喜用五行筛字库，典籍出处名供给更多
  const [wuxingMatch, setWuxingMatch] = useState(true);
  // 生肖用字宜忌开关：关闭后不做生肖忌用部首剔除、不注入宜忌偏好，选字面更宽
  const [zodiacMatch, setZodiacMatch] = useState(true);
  const [generationChar, setGenerationChar] = useState("");
  // 环 1：灵感库带入的风格信号（偏好字 + 典籍 + 性别 + 期望），全部可在「灵感库带入」面板单独移除
  const [preferChars, setPreferChars] = useState<string[]>(() =>
    (preferSearch["prefer"] ?? "").split("").filter(Boolean).slice(0, 2),
  );
  /** 典籍偏好预选：src 合法时预选该类目并切到对应分组；移除面板 chip 清空 sourcesSel */
  const [preferSrc, setPreferSrc] = useState<string | null>(() =>
    preferSearch["src"] && CATEGORY_LABELS[preferSearch["src"]] ? preferSearch["src"] : null,
  );
  /** 性别预选（仅 M/F；用户改表单性别以用户为准） */
  const [preferGender, setPreferGender] = useState<"M" | "F" | null>(() =>
    preferSearch["g"] === "M" || preferSearch["g"] === "F" ? preferSearch["g"] : null,
  );
  /** 家长期望预选（气质分类映射，≤1 个，与用户手选合并） */
  const [preferExpect, setPreferExpect] = useState<string | null>(() =>
    preferSearch["cat"] ? (categoryToExpectation(preferSearch["cat"]) ?? null) : null,
  );
  const [tabooText, setTabooText] = useState("");
  const [stylesSel, setStylesSel] = useState<string[]>([]);
  // 环 1 预选：灵感库带入的典籍类目直接作为初始 sourcesSel（用户可在表单里改）
  const [sourcesSel, setSourcesSel] = useState<string[]>(() =>
    preferSearch["src"] && CATEGORY_LABELS[preferSearch["src"]] ? [preferSearch["src"]] : [],
  );
  // 书名轴（V171）：书目树来自管理端维护的 t_classic_book，取不到时整块隐藏、退化为类目轴
  const [bookTree, setBookTree] = useState<ClassicBookTree | null>(null);
  const [booksSel, setBooksSel] = useState<string[]>([]);
  const [siblingBook, setSiblingBook] = useState("");
  const [siblingHidden, setSiblingHidden] = useState(false);
  useEffect(() => {
    try {
      setSiblingBook(localStorage.getItem("naming_sibling_book") || "");
    } catch {
      /* 读不到就不当上次用过书 */
    }
  }, []);
  /** 《典籍馆》深链带入的书名（可单独移除，与类目偏好互不影响） */
  const [preferBook, setPreferBook] = useState<string | null>(() => preferSearch["book"] ?? null);
  const [classicGroup, setClassicGroup] = useState(() => {
    const src = preferSearch["src"];
    if (!src || !CATEGORY_LABELS[src]) return 0;
    const gi = classicGroups.findIndex((g) => g.items.some(([c2]) => c2 === src));
    return gi >= 0 ? gi : 0;
  });
  const [classicStyle, setClassicStyle] = useState<"大众" | "小众">("大众");
  const [avoidText, setAvoidText] = useState("");
  // 环 1 预选：气质分类映射的期望 tag 并入初始选择（用户可取消）
  const [expectSel, setExpectSel] = useState<string[]>(() => {
    const cat = preferSearch["cat"];
    const tag = cat ? categoryToExpectation(cat) : undefined;
    return tag ? [tag] : [];
  });
  const [formErr, setFormErr] = useState("");
  /** 登录回站后已从草稿恢复表单（只提示，不自动生成）。 */
  const [draftRestored, setDraftRestored] = useState(false);

  // P1：高级选项折叠（起名偏好 + 家族避讳），标题徽标显示已选数量
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedCount =
    (generationChar.trim() ? 1 : 0) +
    (tabooText.trim() ? 1 : 0) +
    (avoidText.trim() ? 1 : 0) +
    stylesSel.length +
    sourcesSel.length +
    booksSel.length;

  /** 生效的书目信号：《典籍馆》深链带入的书名被用户摘除（切分组/取消勾选）后不再视为信号 */
  const bookSignal = preferBook && booksSel.includes(preferBook) ? preferBook : null;

  // 书名轴（V171）：挂载时取一次书目树（管理端可维护；取不到则整块隐藏，退化为类目轴）
  useEffect(() => {
    let cancelled = false;
    fetchClassicBookTree().then((t) => {
      if (!cancelled) setBookTree(t);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** 类目编码 → 用户可选书目。 */
  const booksByCat = useMemo(() => selectableBooksByCategory(bookTree), [bookTree]);
  /** 书名 → 类目编码（切换分组/取消类目时清掉不在范围内的选书）。 */
  const catByBook = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of bookTree?.groups ?? []) {
      for (const c of g.categories) {
        for (const b of c.books) m.set(b.book, c.code);
      }
    }
    return m;
  }, [bookTree]);

  /** 类目编码 → 中文名（书目树口径优先，缺时回落前端既有标签）。 */
  const catNameByCode = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of bookTree?.groups ?? []) {
      for (const c of g.categories) m.set(c.code, c.name);
    }
    return m;
  }, [bookTree]);
  const catName = (code: string) => catNameByCode.get(code) ?? CATEGORY_LABELS[code] ?? code;

  /**
   * 书目行（第二级）：类目被勾选、或该类目下已选书目的类目，展开其可选书目。
   * 行内含「取消类目即收起」的联动——取消类目会同时清掉其下选书（见下方类目 chip）。
   */
  const bookRows = useMemo(() => {
    const rows: { code: string; name: string; books: ClassicBookNode[] }[] = [];
    for (const [code, books] of booksByCat) {
      const active =
        sourcesSel.includes(code) || booksSel.some((b) => catByBook.get(b) === code);
      if (active) rows.push({ code, name: catName(code), books });
    }
    return rows;
  }, [booksByCat, catByBook, sourcesSel, booksSel, catNameByCode]);

  // 《典籍馆》深链：书目树到位后把 ?book= 落到选书——并把该书类目从类目轴摘掉（选书即按书出典）
  useEffect(() => {
    if (!bookTree || !preferBook) return;
    const cat = catByBook.get(preferBook);
    const selectable = cat ? (booksByCat.get(cat) ?? []).some((b) => b.book === preferBook) : false;
    if (!cat || !selectable) {
      // 该书未开放用户选择（管理端 selectable=0）或已下线：忽略深链，不留死状态
      setPreferBook(null);
      return;
    }
    setBooksSel((p) => (p.includes(preferBook) ? p : [...p, preferBook]));
    setSourcesSel((p) => p.filter((c) => c !== cat));
    setClassicGroup((gi) => {
      const idx = classicGroups.findIndex((g) => g.items.some(([c2]) => c2 === cat));
      return idx >= 0 ? idx : gi;
    });
  }, [bookTree, preferBook, catByBook, booksByCat]);

  /** P2：一键填入演示数据，降低新访客尝试门槛。 */
  const fillDemo = () => {
    setSurname("于");
    setGender("F");
    setBirthMode("born");
    setBirthDate(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
    setBirthTime(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
    setLat(23.13);
    setLng(113.27);
    setPlaceName("广东省广州市");
    setNameLength("DOUBLE");
    setFormErr("");
  };

  // 畅享权益：挂载/结果返回时刷新（徽标与升级弹层价格）
  const namingPrice = useFeaturePrice("BABY_NAMING", 10);
  const featureEnabled = useFeatureEnabled("BABY_NAMING");
  const [passInfo, setPassInfo] = useState<PassStatus | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // insufficient=余额不足引导充值/畅享；locked=换批锁定（兼容旧后端码）
  const [upgradeMode, setUpgradeMode] = useState<"insufficient" | "locked">("insufficient");
  const refreshPass = () => {
    // 未登录不打这个受保护接口：401 会被 api.ts 直接 location.href 到 /login，
    // 于是「免登录先看 3 个预览名」在真实路径上不可达（2026-11-12 修）
    if (!getToken()) return;
    get<PassStatus>("/api/v1/naming/pass/status", {}, { timeoutMs: 6000 })
      .then((r) => setPassInfo(r || null))
      .catch(() => {});
  };
  useEffect(() => {
    setLoggedIn(!!getToken());
    refreshPass();
    refreshBalance();
  }, []);

  // 点数购买畅享：余额足直接扣点开通；不足（402）留在弹层提示充值
  const [purchasingPass, setPurchasingPass] = useState<"" | "DAY" | "MONTH">("");
  const [passErr, setPassErr] = useState("");
  const [precheckOpen, setPrecheckOpen] = useState(false);
  const purchasePass = async (passType: "DAY" | "MONTH", autoStart = false) => {
    setPurchasingPass(passType);
    setPassErr("");
    try {
      await post("/api/v1/naming/pass/purchase-points", { passType });
      track("naming_pass_purchased", { passType });
      refreshPass();
      refreshBalance();
      setUpgradeOpen(false);
      setPrecheckOpen(false);
      if (autoStart) start(false); // 从"开始推演"前检进入：开通成功自动开始生成
    } catch (e) {
      const code = (e as Error & { code?: string }).code;
      setPassErr(
        code === "ERR_INSUFFICIENT_BALANCE"
          ? "点数余额不足，请先充值点数"
          : (e as Error).message || "开通失败，请重试",
      );
    } finally {
      setPurchasingPass("");
    }
  };

  // 开始推演前检：未开通畅享且余额足以扣本次点数 → 先弹"开通畅享"建议（点数开通），
  // 用户可选直接生成或先开畅享；余额不足走原流程（服务端 402 弹充值引导）
  const hasBatchRef = useRef(false);
  const handleStartClick = () => {
    if (passInfo?.active || trial) {
      start(false);
      return;
    }
    const balance = getAuthUser()?.tokenBalance ?? 0;
    const dayPrice = passInfo?.dayPricePoints ?? 40;
    // 第一次生成直接走：不在付费前插入畅享选择。同一晚已经出过一批、余额够开 24 小时，再建议畅享。
    if (hasBatchRef.current && balance >= dayPrice) {
      setPrecheckOpen(true);
      return;
    }
    start(false);
  };

  // ── 付费闭环（V198）：试用态 10 个名字已完整落库，解锁只取回、不重新生成、不重复扣点 ──
  const [reportId, setReportId] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockErr, setUnlockErr] = useState("");
  const autoUnlockRef = useRef(false);

  const unlockReport = async (opts: { auto?: boolean } = {}) => {
    if (!reportId || unlocking) return;
    setUnlocking(true);
    setUnlockErr("");
    if (!opts.auto) track("naming_unlock_click", { locked: diagnosis?.lockedCount ?? 0 });
    try {
      const uid = getAuthUser()?.userId;
      const r = await post<{
        reportId: string;
        charged: number;
        result?: Diagnosis;
        cards?: NameCardData[];
      }>(`/api/v1/naming/reports/${reportId}/unlock${uid ? `?user_id=${uid}` : ""}`, {});
      const full = r?.result || {};
      const list = (r?.cards || full.cards || []) as NameCardData[];
      setCards(list);
      setDiagnosis((prev) => ({
        ...(prev || {}),
        ...full,
        lockedCount: 0,
        unlockTip: undefined,
        preview: false,
        reportId: r?.reportId || reportId,
      }));
      setReportId(r?.reportId || reportId);
      refreshBalance();
      refreshPass();
      track("naming_unlock_success", { charged: r?.charged ?? 0, cards: list.length });
    } catch (e) {
      const err = e as Error & { statusCode?: number };
      if (err.statusCode === 402) {
        // 点数不够：打开既有升级弹层（充值/畅享卡），报告保持原位，充完回来可再点
        setUpgradeMode("insufficient");
        setUpgradeOpen(true);
        track("naming_unlock_insufficient");
      } else {
        setUnlockErr(err.message || "解锁失败，请重试");
        track("naming_unlock_error");
      }
    } finally {
      setUnlocking(false);
    }
  };

  // 撞墙弹窗里的免费路径（P0-3，2026-11-12）：0 点用户解锁弹窗原来只有「用点数开卡」
  // 和「扫码充值」，亲友投票免费解锁这条已建好的路没露出来，撞墙即断头
  //（本周 5 人撞墙、3 人点解锁、0 人付款）。收起弹窗、进入勾选态、滚到结果区，
  // 勾 2~5 个名字发起投票后亲友投票达标即服务端免费解锁（复用 createVote 轮询链路）。
  const enterVotePicking = () => {
    setPicking(true);
    setPicked((prev) => (prev.length === 0 ? cards.slice(0, 2).map((c) => c.name) : prev));
  };
  const wallVoteClick = () => {
    track("naming_wall_vote_click", { locked: diagnosis?.lockedCount ?? 0 });
    setUpgradeOpen(false);
    enterVotePicking();
    setTimeout(
      () => document.getElementById("naming-result")?.scrollIntoView({ behavior: "smooth" }),
      80,
    );
  };

  // 回站刷新：小程序里充值/开卡后切回网页，点数与畅享状态自动更新
  useEffect(() => {
    const onWake = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshPass();
      refreshBalance();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, []);


  // 生成状态
  const [loading, setLoading] = useState(false);
  /** 登录态（仅客户端判定，避免 SSR 首屏与客户端不一致）：匿名提交走 /preview 免登录预览 */
  const [loggedIn, setLoggedIn] = useState(false);
  // 等待期阶段文案：后端各阶段（排盘/典籍/五行/校验）耗时不定，前端按经验节奏轮换提示
  const [stageLabel, setStageLabel] = useState("");
  const [stageIdx, setStageIdx] = useState(-1);
  const [stageTick, setStageTick] = useState(0);
  const progressRef = useRef<HTMLElement | null>(null);
  const resultTopRef = useRef<HTMLElement | null>(null);
  const errorRef = useRef<HTMLElement | null>(null);
  const wasLoadingRef = useRef(false);
  const [aiDelta, setAiDelta] = useState("");
  const [error, setError] = useState("");
  const [cards, setCards] = useState<NameCardData[]>([]);
  useEffect(() => {
    hasBatchRef.current = cards.length > 0;
  }, [cards.length]);
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const excludeRef = useRef<string[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [sortKey, setSortKey] = useState<"recommend" | "phonetics" | "culture" | "zodiac">(
    "recommend",
  );
  const [onlyCited, setOnlyCited] = useState(false);
  const [onlyVerified, setOnlyVerified] = useState(false);
  const [hideHotRare, setHideHotRare] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [compareSel, setCompareSel] = useState<string[]>([]);
  const [slowHint, setSlowHint] = useState(false);
  const [excludedCount, setExcludedCount] = useState(0);
  const [poster, setPoster] = useState<{
    name: string;
    url: string;
    jpg: string;
    decided?: boolean;
    source?: string;
  } | null>(null);
  const [shortlist, setShortlist] = useState<string[]>([]);
  const [posterBusy, setPosterBusy] = useState(false);
  const streamRef = useRef<StreamHandle | null>(null);
  /** 本次生成的幂等键（服务端据此保证重连不重复扣点）。 */
  const reqIdRef = useRef("");

  // 投票
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [voting, setVoting] = useState(false);
  const [voteLink, setVoteLink] = useState("");
  /** 投票解锁阈值与标的状态：本会话发起投票后展示「还差 N 票」，达标由服务端解锁。 */
  const [voteThreshold, setVoteThreshold] = useState(0);
  const [voteUnlockGranted, setVoteUnlockGranted] = useState(false);

  // 投票解锁：票在亲友那一侧投，这边只能靠轮询/回站确认。达标即服务端已解锁，
  // 这里把内容取回（unlock 幂等、不扣点），用户不必再点「解锁」。
  const voteLocked = (diagnosis?.lockedCount ?? 0) > 0;
  useEffect(() => {
    if (!voteLink || !reportId || !voteLocked) return;
    const userId = getAuthUser()?.userId;
    if (!userId) return;
    let alive = true;
    const check = async () => {
      try {
        const s = await get<{ unlocked?: boolean; unlockSource?: string }>(
          `/api/v1/naming/reports/${reportId}/status?user_id=${userId}`,
        );
        if (!alive || !s?.unlocked) return;
        setVoteUnlockGranted(true);
        track("naming_unlock_vote_reached", { source: s.unlockSource || "VOTE" });
        track("family_decided", { reason: "vote", source: s.unlockSource || "VOTE" });
        await unlockReport({ auto: true });
      } catch {
        /* 网络抖动：下一轮再查 */
      }
    };
    const timer = setInterval(check, 20000);
    const onWake = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void check();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    void check();
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
    // unlockReport 每次渲染都是新函数，进依赖会无限重挂定时器；reportId/voteLink 足够标识
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voteLink, reportId, voteLocked]);

  const wugeCells = (c: NameCardData) =>
    [
      { label: "天格", value: c.tianGe },
      { label: "人格", value: c.renGe },
      { label: "地格", value: c.diGe },
      { label: "外格", value: c.waiGe },
      { label: "总格", value: c.zongGe },
    ].filter((g) => typeof g.value === "number");

  const body = (exclude: string[]) => ({
    surname,
    gender,
    ...(manualMode
      ? // 喜用神直填：不带生辰/经纬度，后端跳过排盘按指定五行建池
        { preferredElements: manualElements }
      : {
          birthTime:
            calType === "lunar"
              ? `${lunarYear}-${pad(lunarMonth)}-${pad(lunarDay)}T${born ? birthTime || "12:00" : "12:00"}:00`
              : `${birthDate}T${born ? birthTime || "12:00" : "12:00"}:00`,
          ...(calType === "lunar" ? { calendarType: "LUNAR", lunarLeapMonth: lunarLeap } : {}),
          latitude: lat,
          longitude: lng,
        }),
    // 指定字辈时后端会把名字固定为「字辈+单字」，这里显式送双字名（双保险）
    nameLength: generationChar.trim() ? "DOUBLE" : nameLength,
    wuxingMatch,
    zodiacMatch,
    ...(twin ? { twin: true } : {}),
    ...(generationChar.trim() ? { generationChar: generationChar.trim() } : {}),
    ...(preferChars.length ? { preferredChars: preferChars } : {}),
    ...(tabooText.trim()
      ? {
          tabooChars: tabooText
            .split(/[,，、\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        }
      : {}),
    ...(stylesSel.length ? { styleTags: stylesSel } : {}),
    ...(expectSel.length ? { parentExpectations: expectSel } : {}),
    ...(sourcesSel.length ? { classicSources: sourcesSel } : {}),
    ...(booksSel.length ? { classicBooks: booksSel } : {}),
    classicStyle,
    ...(twin ? { twinGenderB } : {}),
    ...(avoidText.trim()
      ? {
          avoidNames: avoidText
            .split(/[,，、\s]+/)
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 8),
        }
      : {}),
    ...(exclude.length ? { excludeNames: exclude } : {}),
  });

  /** 登录墙 CTA：带上当前地址（含偏好信号）回跳，登录后不用重填表单。 */
  const goLogin = (surface = "naming_preview") => {
    saveFormDraft();
    track("login_cta_click", { surface });
    const back = location.pathname + location.search;
    location.href = "/login?redirect=" + encodeURIComponent(back);
  };

  /**
   * 表单续存：匿名预览 → 登录跳走 → 回站，字段不能丢（重填是高流失点）。
   * 只存表单，不自动重跑——避免登录回来被动扣一次点数。
   */
  const saveFormDraft = () => {
    try {
      sessionStorage.setItem(
        FORM_DRAFT_KEY,
        JSON.stringify({
          surname,
          gender,
          birthMode,
          calType,
          birthDate,
          birthTime,
          lunarYear,
          lunarMonth,
          lunarLeap,
          lunarDay,
          lat,
          lng,
          placeName,
          nameLength,
          twin,
          twinGenderB,
          wuxingMatch,
          zodiacMatch,
          generationChar,
          tabooText,
          stylesSel,
          expectSel,
          sourcesSel,
          booksSel,
          classicStyle,
          avoidText,
          manualElements,
          preferChars,
        } satisfies FormDraft),
      );
    } catch {
      // 隐私模式/存储已满：静默降级为不续存
    }
  };

  // 回站恢复：URL 显式带入的信号优先（灵感库深链），其余字段用草稿
  useEffect(() => {
    const draft = readFormDraft();
    if (!draft) return;
    if (!preferSearch["x"] && draft.surname) setSurname(draft.surname);
    if (preferSearch["g"] !== "M" && preferSearch["g"] !== "F" && draft.gender) {
      setGender(draft.gender);
    }
    if (draft.birthMode) setBirthMode(draft.birthMode);
    if (draft.calType) setCalType(draft.calType);
    if (draft.birthDate) setBirthDate(draft.birthDate);
    if (draft.birthTime) setBirthTime(draft.birthTime);
    if (typeof draft.lunarYear === "number") setLunarYear(draft.lunarYear);
    if (typeof draft.lunarMonth === "number") setLunarMonth(draft.lunarMonth);
    if (typeof draft.lunarDay === "number") setLunarDay(draft.lunarDay);
    if (typeof draft.lunarLeap === "boolean") setLunarLeap(draft.lunarLeap);
    if (typeof draft.lat === "number") setLat(draft.lat);
    if (typeof draft.lng === "number") setLng(draft.lng);
    if (draft.placeName) setPlaceName(draft.placeName);
    if (draft.nameLength) setNameLength(draft.nameLength);
    if (typeof draft.twin === "boolean") setTwin(draft.twin);
    if (draft.twinGenderB) setTwinGenderB(draft.twinGenderB);
    if (typeof draft.wuxingMatch === "boolean") setWuxingMatch(draft.wuxingMatch);
    if (typeof draft.zodiacMatch === "boolean") setZodiacMatch(draft.zodiacMatch);
    if (draft.generationChar) setGenerationChar(draft.generationChar);
    if (draft.tabooText) setTabooText(draft.tabooText);
    if (draft.stylesSel?.length) setStylesSel(draft.stylesSel);
    // 灵感库深链带入的信号（URL 里显式写了）优先于草稿，避免旧草稿覆盖新入口
    if (!preferSearch["cat"] && draft.expectSel?.length) setExpectSel(draft.expectSel);
    if (!preferSearch["src"] && draft.sourcesSel?.length) setSourcesSel(draft.sourcesSel);
    if (!preferSearch["book"] && draft.booksSel?.length) setBooksSel(draft.booksSel);
    if (draft.classicStyle) setClassicStyle(draft.classicStyle);
    if (draft.avoidText) setAvoidText(draft.avoidText);
    if (draft.manualElements?.length) setManualElements(draft.manualElements);
    if (!preferSearch["prefer"] && draft.preferChars?.length) setPreferChars(draft.preferChars);
    clearFormDraft();
    setDraftRestored(true);
  }, []);

  /** 免登录预览：只跑确定性路径（不调 AI、不扣点、不写历史），给 3 张方向卡 + 登录 CTA。
   *  文案与后端 PREVIEW_UNLOCK_TIP 一致，避免两端口径漂移。 */
  const startPreview = async (exclude: boolean) => {
    setFormErr("");
    excludeRef.current = exclude ? [...excludeRef.current, ...cards.map((c) => c.name)] : [];
    setExcludedCount(excludeRef.current.length);
    setCards([]);
    setDiagnosis(null);
    setError("");
    setAiDelta("");
    setStageIdx(-1);
    setVoteLink("");
    setPicking(false);
    setPicked([]);
    setLoading(true);
    setStageLabel("正在核对喜用神与典籍方向…");
    setSlowHint(false);
    track("naming_preview_start", { regen: exclude });
    // 预览前存一份表单：登录墙跳转回来时字段还在（不自动重跑，避免被动扣点）
    saveFormDraft();
    try {
      const r = await post<Diagnosis>(
        "/api/v1/naming/preview",
        body(exclude ? excludeRef.current : []),
        { auth: false, timeoutMs: 60_000 },
      );
      const list = r?.cards || [];
      setCards(list);
      setDiagnosis({ ...r, aiGenerated: false, preview: true });
      track("naming_preview_done", { cards: list.length });
      // 登录墙曝光：预览已渲染、CTA 已可见（用于评估「免登录预览 → 注册」转化）
      track("login_wall_view", { surface: "naming_preview", cards: list.length });
    } catch (e) {
      setError(e instanceof Error ? e.message : "预览生成失败，请重试");
      track("naming_preview_error");
    } finally {
      setLoading(false);
    }
  };

  const start = (exclude: boolean) => {
    setFormErr("");
    if (!surname.trim()) return setFormErr("请输入宝宝姓氏");
    if (manualMode) {
      if (manualElements.length < 1) return setFormErr("请选择喜用神五行（1-2 个）");
    } else if (calType === "lunar") {
      if (!lunarYear || lunarYear < 1900 || lunarYear > 2099)
        return setFormErr("请输入合法农历年份（1900-2099）");
    } else if (!birthDate) {
      return setFormErr(born ? "请选择出生日期" : "请选择预产期");
    }
    if (!getToken()) {
      void startPreview(exclude);
      return;
    }
    if (exclude) {
      excludeRef.current = [...excludeRef.current, ...cards.map((c) => c.name)];
    } else {
      excludeRef.current = [];
    }
    setExcludedCount(excludeRef.current.length);
    setCards([]);
    setDiagnosis(null);
    setError("");
    setAiDelta("");
    setStageIdx(-1);
    setVoteLink("");
    setPicking(false);
    setPicked([]);
    setLoading(true);
    setStageLabel("正在排盘定喜用神…");
    setSlowHint(false);
    track("naming_generate_start", { regen: exclude });
    // 计费幂等键：一次「开始推演」一个，断线重连沿用同一个值，服务端不会二次扣点
    reqIdRef.current = newRequestId();
    streamRef.current = streamPost({
      path: "/api/v1/naming/generate/stream",
      data: { ...body(exclude ? excludeRef.current : []), requestId: reqIdRef.current },
      idleTimeoutMs: 480_000,
      onEvent: (ev) => {
        const idx = STAGE_INDEX[String(ev.stage)];
        if (idx !== undefined) setStageIdx(idx);
        if (ev.stage === "bazi" && ev.data?.pillars) {
          setDiagnosis((d) => ({ ...(d || {}), pillars: ev.data.pillars as string[] }));
        } else if (ev.stage === "pool" && ev.data) {
          setDiagnosis((d) => ({ ...(d || {}), poolSize: Number(ev.data.poolSize) || 0 }));
        } else if (ev.stage === "xiyong" && ev.data) {
          setDiagnosis((d) => ({ ...(d || {}), ...(ev.data as Diagnosis) }));
        } else if (ev.stage === "result" && ev.data) {
          const d = ev.data as Diagnosis;
          setCards(d.cards || []);
          setReportId(d.reportId || "");
          autoUnlockRef.current = false;
          track("naming_generate_done", { cards: (d.cards || []).length, trial: !!d.freeTrial });
          const usedBook = booksSel[0];
          if (usedBook) {
            try {
              localStorage.setItem("naming_sibling_book", usedBook);
            } catch {
              /* 隐私模式写不进去不影响出结果 */
            }
          }
          setDiagnosis((prev) => ({ ...(prev || {}), ...d, aiGenerated: d.aiGenerated !== false }));
          setLoading(false);
          refreshPass();
          // 本次生成已扣点：立即刷新登录态余额，页头实时变化
          refreshBalance();
        } else if (ev.stage === "error") {
          setError(String(ev.message || ev.error || "生成失败，请重试"));
          setLoading(false);
          track("naming_generate_error");
          // 失败可能伴随点数退还（refundedCoins）：刷新余额兜底
          refreshBalance();
        } else if ((ev.stage === "ai" || ev.stage === "ai_think") && ev.delta) {
          setAiDelta(String(ev.delta).slice(0, 60));
        }
      },
      onDone: () => {
        // 流结束但未收到 result/error 事件（服务端异常关闭等）：解除加载态防止「永远生成中」
        setLoading((prev) => {
          if (prev) {
            setError("生成流已结束但未收到结果，请重试");
            track("naming_generate_done_missing", {});
          }
          return false;
        });
      },
      onError: (e) => {
        const code = (e as Error & { code?: string }).code;
        if (code === "ERR_INSUFFICIENT_BALANCE") {
          // 余额不足：弹充值/畅享引导（首免试用由服务端放行，不会走到这里）
          setUpgradeMode("insufficient");
          setUpgradeOpen(true);
          setLoading(false);
          track("naming_insufficient");
          return;
        }
        if (code === "NAMING_BATCH_LOCKED") {
          // 单次 10 个名字已出完：换一批需畅享卡/包月，或再付一次点数生成新一批
          setUpgradeMode("locked");
          setUpgradeOpen(true);
          setLoading(false);
          track("naming_batch_locked");
          return;
        }
        setError(e.message || "连接中断，请重试");
        setLoading(false);
      },
    });
  };

  const togglePick = (name: string) => {
    setPicked((p) =>
      p.includes(name) ? p.filter((n) => n !== name) : p.length < 5 ? [...p, name] : p,
    );
  };

  const createVote = async () => {
    if (picked.length < 2 || picked.length > 5) return;
    setVoting(true);
    track("vote_create", { count: picked.length });
    try {
      const res = await post<{
        sessionToken?: string;
        unlockThreshold?: number;
        unlockGranted?: boolean;
      }>("/api/v1/naming/voting/session", {
        babySurname: surname,
        candidateNames: picked,
        // 带上报告：票数达标后服务端免费解锁这份报告的剩余名字（不扣点）
        ...(reportId ? { reportId } : {}),
      });
      if (res?.sessionToken) {
        setVoteLink(withAttribution(`${location.origin}/vote/${res.sessionToken}`, "vote"));
        setVoteThreshold(Number(res.unlockThreshold || 0));
        setVoteUnlockGranted(!!res.unlockGranted);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "投票创建失败");
    } finally {
      setVoting(false);
    }
  };

  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setSlowHint(true), 90_000);
    return () => clearTimeout(t);
  }, [loading]);

  // 短名单：登录态落库（V188，跨设备）；未登录回落 localStorage
  const shortlistServer = !!getAuthUser();
  useEffect(() => {
    if (shortlistServer) {
      get("/api/v1/naming/shortlist")
        .then((r) => setShortlist(((r as { names?: string[] }).names ?? []).slice(-12)))
        .catch(() => {
          try {
            setShortlist(JSON.parse(localStorage.getItem("naming_shortlist") || "[]"));
          } catch {
            /* 忽略 */
          }
        });
    } else {
      try {
        setShortlist(JSON.parse(localStorage.getItem("naming_shortlist") || "[]"));
      } catch {
        /* 忽略 */
      }
    }
  }, [shortlistServer]);
  // 等待期阶段轮换：总耗时约 90 秒，按 15 秒一档推进提示；生成结束即停
  useEffect(() => {
    if (!loading) return;
    const stages = [
      "正在排盘定喜用神…",
      "正在检索典籍原文…",
      "正在匹配五行与生肖宜忌…",
      "正在校验谐音与方言…",
      "正在复核引文出处，即将完成…",
    ];
    let i = 0;
    const setStage = (idx: number) => setStageLabel(stages[idx] ?? "");
    setStage(0);
    setStageTick(0);
    const timer = setInterval(() => {
      i = Math.min(i + 1, stages.length - 1);
      setStage(i);
      setStageTick(i);
    }, 15000);
    return () => clearInterval(timer);
  }, [loading]);
  const toggleShortlist = (name: string) => {
    const adding = !shortlist.includes(name);
    setShortlist((p) => {
      const next = p.includes(name) ? p.filter((x) => x !== name) : [...p, name].slice(-12);
      if (!shortlistServer) {
        try {
          localStorage.setItem("naming_shortlist", JSON.stringify(next));
        } catch {
          /* 忽略 */
        }
      }
      return next;
    });
    track("shortlist_toggle", { name, add: adding });
    if (shortlistServer) {
      const call = adding
        ? post("/api/v1/naming/shortlist", { name })
        : api("/api/v1/naming/shortlist/" + encodeURIComponent(name), { method: "DELETE" });
      call
        .then((r) => setShortlist(((r as { names?: string[] }).names ?? []).slice(-12)))
        .catch(() => undefined);
    }
  };

  // 「不感兴趣」（V191）：本地移除该卡并并入排除名单；登录态同步落库，之后所有设备生成都排除
  const dislikeName = (name: string) => {
    setCards((prev) => prev.filter((c) => c.name !== name));
    if (!excludeRef.current.includes(name)) {
      excludeRef.current = [...excludeRef.current, name];
      setExcludedCount(excludeRef.current.length);
    }
    track("name_dislike", { name });
    if (shortlistServer) {
      post("/api/v1/naming/dislike", { name }).catch(() => undefined);
    }
  };

  // 微信内分享卡片
  useEffect(() => {
    setupWxShare({
      title: "给宝宝起个有出处的好名字",
      desc: "五行喜用 + 五格数理 + 典籍出处，一次生成 10 个名字方案",
    });
  }, []);

  const hasResult = cards.length > 0;
  const ssePct =
    stageIdx >= 0 ? Math.min(95, Math.round(((stageIdx + 1) / STAGES.length) * 100)) : 0;
  const tickPct = [15, 35, 55, 75, 90][stageTick] ?? 15;
  const progressPct = Math.max(ssePct, tickPct);

  // 手机端：开始生成时收起键盘并滚到进度卡；生成结束/报错时滚到结果/错误顶部
  useEffect(() => {
    if (loading) {
      wasLoadingRef.current = true;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      const raf = requestAnimationFrame(() => {
        progressRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      // iOS Safari / 微信 WebView 键盘收起可能产生视口回弹，180ms 后兜底修正一次
      const timer = window.setTimeout(() => {
        const el = progressRef.current;
        if (!el) return;
        const top = el.getBoundingClientRect().top;
        if (top < 0 || top > window.innerHeight * 0.45) {
          el.scrollIntoView({ behavior: "auto", block: "start" });
        }
      }, 180);
      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(timer);
      };
    }
    if (!wasLoadingRef.current) return;
    wasLoadingRef.current = false;
    const raf = requestAnimationFrame(() => {
      if (hasResult && resultTopRef.current) {
        resultTopRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (error && errorRef.current) {
        errorRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [loading, hasResult, error]);
  const zodiacInfo = diagnosis?.zodiacGuide ?? null;
  const trial = !!diagnosis?.freeTrial && (diagnosis?.lockedCount ?? 0) > 0;
  const preview = !!diagnosis?.preview;

  // 畅享卡生效后自动解锁（不扣点）：用户在小程序开卡后切回网页即可看到全部名字。
  // 点数到账不自动解锁——花不花这 10 点由用户自己点。
  useEffect(() => {
    if (!passInfo?.active || !trial || !reportId || autoUnlockRef.current) return;
    autoUnlockRef.current = true;
    void unlockReport({ auto: true });
  }, [passInfo?.active, trial, reportId]);
  const birthLabel = manualMode
    ? `按喜用神（${manualElements.map((e) => ELEMENT_ZH[e] || e).join("·") || "未选"}）`
    : born
      ? calType === "lunar"
        ? `农历${lunarYear}年${lunarLeap ? "闰" : ""}${CN_MONTHS[lunarMonth - 1]}${CN_DAYS[lunarDay - 1]} ${birthTime || ""}`
        : `${birthDate || "-"} ${birthTime || ""}`
      : `预产期 ${birthDate || "-"}`;
  const infoLine = `${surname}家${genderSuffix(gender)} · ${birthLabel}${placeName ? ` · ${shortPlace(placeName)}` : ""}`;
  const sortedCards = useMemo(() => {
    let list = [...cards];
    // 预览卡的典籍/解读字段被后端裁剪，筛选项在预览态一律不生效（否则会把 3 张全筛掉）
    if (!preview) {
      if (onlyCited) list = list.filter((c) => !!c.classicCitation);
      if (onlyVerified) list = list.filter((c) => c.classicVerified === true);
      if (hideHotRare) list = list.filter((c) => !c.clicheChars?.length && !c.rareChars?.length);
    }
    if (sortKey !== "recommend") {
      list.sort(
        (a, b) => (b.dimensionScores?.[sortKey] ?? 0) - (a.dimensionScores?.[sortKey] ?? 0),
      );
    }
    return list;
  }, [cards, sortKey, onlyCited, onlyVerified, hideHotRare, preview]);
  /** 双胞胎分组：按 pairIndex 聚对（同对同典），未配对的孤卡单独渲染。 */
  const twinPairs = useMemo(() => {
    if (!twin) return null;
    const byPair = new Map<number, NameCardData[]>();
    const singles: NameCardData[] = [];
    for (const c of sortedCards) {
      if (c.pairIndex === undefined || c.pairIndex === null) {
        singles.push(c);
      } else {
        byPair.set(c.pairIndex, [...(byPair.get(c.pairIndex) ?? []), c]);
      }
    }
    return { pairs: [...byPair.entries()].sort((a, b) => a[0] - b[0]), singles };
  }, [twin, sortedCards]);
  const chips = "rounded-full px-3 py-1.5 text-xs font-medium transition-colors";
  const paywallCanVote =
    upgradeMode === "insufficient" && !!reportId && (diagnosis?.lockedCount ?? 0) > 0;
  const payPanel = (
    <ScanBuyPanel
      trackWhere="naming_paywall"
      compactPaywall
      continueLabel={paywallCanVote ? "我已完成，继续看报告" : "我已完成，继续生成"}
      onContinue={() => {
        if (paywallCanVote) {
          unlockReport();
          return;
        }
        setUpgradeOpen(false);
        start(false);
      }}
      onArrived={() => {
        if (reportId && (diagnosis?.lockedCount ?? 0) > 0) unlockReport({ auto: true });
      }}
    />
  );

  /** 名字卡渲染（单胎网格 / 双胞胎对内共用）。预览态的「收藏」也走登录墙：
   *  匿名收藏只落 localStorage，用户会误以为结果已保存到账号。 */
  const renderCard = (c: NameCardData, i: number) => (
    <NameCardView
      key={c.name + i}
      c={c}
      picking={picking}
      compareMode={compareMode}
      compareChecked={compareSel.includes(c.name)}
      onCompare={() =>
        setCompareSel((p) =>
          p.includes(c.name)
            ? p.filter((x) => x !== c.name)
            : p.length < 3
              ? [...p, c.name]
              : p,
        )
      }
      onListen={() => {
        track("name_listen", { name: c.name });
        speakName(c.name);
      }}
      onShortlist={preview ? () => goLogin("naming_preview_shortlist") : () => toggleShortlist(c.name)}
      shortlisted={shortlist.includes(c.name)}
      onDislike={() => dislikeName(c.name)}
      onPoster={async () => {
        setPosterBusy(true);
        try {
          const shot = await buildPoster(c, infoLine, diagnosis ?? undefined);
          setPoster({ name: c.name, url: shot.png, jpg: shot.jpg });
          track("poster_open", { name: c.name });
        } catch {
          /* 忽略：canvas 异常 */
        } finally {
          setPosterBusy(false);
        }
      }}
      onDecide={
        preview
          ? () => goLogin("naming_decide")
          : async () => {
              if (!shortlist.includes(c.name)) toggleShortlist(c.name);
              track("family_decided", { reason: "chosen", name: c.name });
              setPosterBusy(true);
              try {
                const shot = await buildPoster(c, infoLine, diagnosis ?? undefined, {
                  hint: "家里选定的名字 · 出处见上方原文",
                });
                const source = c.classicSource || "";
                setPoster({
                  name: c.name,
                  url: shot.png,
                  jpg: shot.jpg,
                  decided: true,
                  ...(source ? { source } : {}),
                });
              } catch {
                /* 忽略：canvas 异常 */
              } finally {
                setPosterBusy(false);
              }
            }
      }
      picked={picked.includes(c.name)}
      onPick={() => togglePick(c.name)}
      wuge={wugeCells(c)}
      xiPrimary={diagnosis?.primaryElement}
      preview={preview}
    />
  );

  return (
    <AppShell>
      <BreadcrumbJsonLd name="宝宝起名" path="/naming" />
      {featureEnabled === false ? (
        <FeatureClosed title="宝宝起名" />
      ) : (
        <>
          {/* 常见问题：FAQPage 结构化（与页末可见列表同一份数据，GEO 可引用） */}
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "FAQPage",
                mainEntity: NAMING_FAQ.map((f) => ({
                  "@type": "Question",
                  name: f.q,
                  acceptedAnswer: { "@type": "Answer", text: f.a },
                })),
              }).replace(/</g, "\\u003c"),
            }}
          />
          <PageHeader
            eyebrow={`功能一 · 消耗 ${namingPrice} 点`}
            title="宝宝起名"
            desc="填写姓氏与生辰偏好，为孩子拟一组有来历、有数理的名字。"
          />

          {/* GEO：首屏给一段可摘录的结论 + 深层页面链接，AI 抓走后总结时有据可引、有链接可带 */}
          {!hasResult && !loading ? (
            <PageBrief
              summary="对脉名鉴·宝宝起名是一个中文起名 Web 工具：填入姓氏与出生信息，先做真太阳时校正、排八字取喜用五行，再从 118 万句典籍语料中推演候选字，给出拼音、典籍出处原句与意蕴，并按五格数理与谐音安全核验排序；首次起名可免费体验 3 个名字。"
              points={[
                "取字依据：真太阳时校正后的八字喜用五行，叠加生肖宜用部首与音律筛选。",
                "出处可查：每个名字标注典籍原文与书名（《诗经》《楚辞》、唐诗宋词等），引文经后端原文回查校验。",
                "计费方式：完整 10 个方案按次计点，1 点 = 1 元，页面明示价格后才扣点；充值在小程序「对脉名鉴」完成，点数两端通用。",
              ]}
              links={[
                { label: "现成好名灵感库", to: "/names" },
                { label: "生肖取名宜忌", to: "/zodiac" },
                { label: "典籍馆", to: "/dianji" },
                { label: "姓名测评", to: "/name-eval" },
              ]}
              canonical="https://name.duimai.net/naming"
            />
          ) : null}

          {/* 表单 */}
          {!hasResult && !loading ? (
            <>
              <section
                id="naming-form"
                className="ink-in d1 mt-7 space-y-4 rounded-2xl bg-white p-5"
              >
                {/* P2 信任条 + 示例填充 */}
                <div className="flex items-center justify-between gap-2 text-xs text-ink-soft">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <ShieldCheck aria-hidden className="size-3.5 shrink-0 text-emerald-700" />
                    典藏 118 万句典籍语料 · 信息仅用于本次起名
                  </span>
                  <button
                    type="button"
                    onClick={fillDemo}
                    className="shrink-0 rounded-full bg-paper-3 px-2.5 py-1 text-ink hover:bg-vermilion-wash transition-colors hover:text-vermilion-deep"
                  >
                    填个示例
                  </button>
                </div>

                {siblingBook && !siblingHidden && !booksSel.includes(siblingBook) ? (
                  <div className="flex items-start justify-between gap-3 rounded-xl bg-vermilion-wash px-3 py-2.5">
                    <p className="text-sm leading-relaxed text-ink">
                      上次用《{siblingBook}》起过名。这次沿用同一部书，兄弟姐妹的出处可以在一起。
                    </p>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPreferBook(siblingBook);
                          track("naming_sibling_book", { book: siblingBook });
                        }}
                        className="rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-paper"
                      >
                        沿用
                      </button>
                      <button
                        type="button"
                        onClick={() => setSiblingHidden(true)}
                        aria-label="关闭"
                        className="grid size-7 place-items-center rounded-full text-ink-soft hover:bg-white"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* 小节一：宝宝信息（必填区） */}
                <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <span aria-hidden className="h-4 w-1 rounded-full bg-vermilion" />
                  宝宝信息
                </h3>
                <Field label="姓氏" required>
                  <input
                    className={inputCls}
                    maxLength={4}
                    placeholder="如：沈"
                    value={surname}
                    onChange={(e) => setSurname(e.target.value)}
                  />
                </Field>
                <div className="-mt-1 flex flex-wrap gap-1.5">
                  {["王", "李", "张", "刘", "陈", "杨", "黄", "赵", "吴", "周", "徐", "孙"].map(
                    (s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSurname(s)}
                        className={`rounded-full px-2.5 py-1 text-xs transition-colors ${surname === s ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                      >
                        {s}
                      </button>
                    ),
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2 flex gap-2">
                    {(
                      [
                        ["born", "已出生"],
                        ["unborn", "未出生 · 预产期"],
                        ["xiyong", "按喜用神取名"],
                      ] as const
                    ).map(([v, l]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          setBirthMode(v);
                          // 切回已出生时「无法确定」不再适用，退回女
                          if (v === "born") setGender((g) => (g === "U" ? "F" : g));
                        }}
                        className={`${chips} flex-1 ${birthMode === v ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                  {/* 宝宝数量在前；性别区与双胞胎性别合并——单胎显示单项性别，双胞胎显示大宝/二宝（不再出现两处性别选择） */}
                  <div className="col-span-2">
                    <Field label="宝宝数量">
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            [false, "单胞胎"],
                            [true, "双胞胎"],
                          ] as const
                        ).map(([v, l]) => (
                          <button
                            key={l}
                            type="button"
                            onClick={() => {
                              setTwin(v);
                              // 开启双胞胎时二宝性别预选为大宝的相反值（龙凤胎最常用组合）
                              if (v) {
                                setTwinGenderB(gender === "M" ? "F" : gender === "F" ? "M" : "U");
                              }
                            }}
                            className={`rounded-xl py-2.5 text-sm font-medium transition-colors ${twin === v ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      {twin ? (
                        <p className="mt-1.5 text-sm leading-relaxed text-ink-faint">
                          双胞胎模式：名字两两成对推荐（共 10 个名字、5 组），同对讲究呼应——同字起名（如修远&修竹）或同句拆字（如景和&景明），同出一部典籍；大宝二宝性别可不同（龙凤胎）
                        </p>
                      ) : null}
                    </Field>
                  </div>
                  {!twin ? (
                    <div className="col-span-2">
                      <Field label="性别" required>
                        <div className={`grid gap-2 ${unborn ? "grid-cols-3" : "grid-cols-2"}`}>
                          {(
                            [
                              ["F", "女"],
                              ["M", "男"],
                              ...(unborn ? ([["U", "无法确定"]] as const) : []),
                            ] as const
                          ).map(([v, l]) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => setGender(v)}
                              className={`rounded-xl py-2.5 text-sm font-medium transition-colors ${gender === v ? "bg-vermilion text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                            >
                              {l}
                            </button>
                          ))}
                        </div>
                      </Field>
                    </div>
                  ) : (
                    <div className="col-span-2">
                      <Field label="大宝 / 二宝性别" required>
                        <div className="grid grid-cols-2 gap-2">
                          {([
                            ["F", "女"],
                            ["M", "男"],
                            ...(unborn ? ([["U", "无法确定"]] as const) : []),
                          ] as const).map(([v, l]) => (
                            <button
                              key={`a-${v}`}
                              type="button"
                              onClick={() => setGender(v)}
                              className={`rounded-xl py-2.5 text-sm font-medium transition-colors ${gender === v ? "bg-vermilion text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                            >
                              大宝 · {l}
                            </button>
                          ))}
                          {([
                            ["F", "女"],
                            ["M", "男"],
                            ...(unborn ? ([["U", "无法确定"]] as const) : []),
                          ] as const).map(([v, l]) => (
                            <button
                              key={`b-${v}`}
                              type="button"
                              onClick={() => setTwinGenderB(v)}
                              className={`rounded-xl py-2.5 text-sm font-medium transition-colors ${twinGenderB === v ? "bg-vermilion text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                            >
                              二宝 · {l}
                            </button>
                          ))}
                        </div>
                        {gender !== twinGenderB ? (
                          <p className="mt-1.5 text-xs text-amber-700">
                            龙凤胎模式：男宝名与女宝名按性别画像分别取名，成对同典
                          </p>
                        ) : null}
                      </Field>
                    </div>
                  )}
                  {manualMode ? (
                    /* 喜用神直填：不透露生辰，直接选五行（按点击顺序=主用/辅用） */
                    <div className="col-span-2">
                      <Field label="喜用神五行（选 1-2 个，第一个为主用）" required>
                        <div className="flex flex-wrap gap-2">
                          {Object.entries(ELEMENT_ZH).map(([code, zh]) => {
                            const order = manualElements.indexOf(code);
                            return (
                              <button
                                key={code}
                                type="button"
                                onClick={() =>
                                  setManualElements((p) =>
                                    p.includes(code)
                                      ? p.filter((x) => x !== code)
                                      : p.length < 2
                                        ? [...p, code]
                                        : p,
                                  )
                                }
                                className={`${chips} relative ${order >= 0 ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                              >
                                {zh}
                                {order === 0 ? (
                                  <span className="ml-1 text-[11px] text-vermilion-wash">主</span>
                                ) : order === 1 ? (
                                  <span className="ml-1 text-[11px] text-vermilion-wash">辅</span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 text-sm leading-relaxed text-ink-faint">
                          不透露生辰的模式：跳过八字排盘与生肖/时辰分析，按所选五行直接筛选用字取名
                        </p>
                      </Field>
                    </div>
                  ) : (
                    <>
                      {/* 历法切换：阳历（公历）/ 农历（后端转阳历排盘） */}
                      <div className="col-span-2 flex gap-2">
                        {(
                          [
                            ["solar", "阳历"],
                            ["lunar", "农历"],
                          ] as const
                        ).map(([v, l]) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setCalType(v)}
                            className={`${chips} flex-1 ${calType === v ? "bg-vermilion text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      {calType === "solar" ? (
                        <Field label={born ? "出生日期" : "预产期"} required>
                          <input
                            className={inputCls}
                            type="date"
                            value={birthDate}
                            onChange={(e) => setBirthDate(e.target.value)}
                          />
                        </Field>
                      ) : (
                        <div className="col-span-2 grid grid-cols-3 gap-2">
                          <Field label="农历年" required>
                            <input
                              className={inputCls}
                              type="number"
                              min={1900}
                              max={2099}
                              value={lunarYear}
                              onChange={(e) => setLunarYear(Number(e.target.value))}
                            />
                          </Field>
                          <Field label="农历月" required>
                            <select
                              className={inputCls}
                              value={lunarMonth}
                              onChange={(e) => {
                                setLunarMonth(Number(e.target.value));
                                setLunarLeap(false);
                              }}
                            >
                              {CN_MONTHS.map((m, i) => (
                                <option key={m} value={i + 1}>
                                  {m}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <Field label="农历日" required>
                            <select
                              className={inputCls}
                              value={lunarDay}
                              onChange={(e) => setLunarDay(Number(e.target.value))}
                            >
                              {CN_DAYS.map((d, i) => (
                                <option key={d} value={i + 1}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <label className="col-span-3 flex items-center gap-2 text-xs text-ink-soft">
                            <input
                              type="checkbox"
                              checked={lunarLeap}
                              onChange={(e) => setLunarLeap(e.target.checked)}
                              className="size-3.5"
                            />
                            闰{lunarMonth}月（该年确有闰月时勾选；无则按平月）
                          </label>
                        </div>
                      )}
                      {born ? (
                        <Field label="出生时间">
                          <input
                            className={inputCls}
                            type="time"
                            value={birthTime}
                            onChange={(e) => setBirthTime(e.target.value)}
                          />
                        </Field>
                      ) : (
                        <div className="flex items-end pb-1">
                          <p className="text-xs leading-snug text-ink-faint">
                            预产期方案按当日午时（12:00）推演，宝宝出生后可用实际生辰重新生成精算
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </div>
                {!manualMode ? (
                  <Field
                    label={born ? "出生地（用于真太阳时校正）" : "计划出生地（用于真太阳时校正）"}
                    required
                  >
                    <BirthplaceInput
                      lat={lat}
                      lng={lng}
                      place={placeName}
                      placeholder={born ? "输入城市或地区名，如：杭州" : "计划出生地，如：杭州"}
                      onPick={(v) => {
                        setLat(v.lat);
                        setLng(v.lng);
                        setPlaceName(v.place || "");
                      }}
                    />
                  </Field>
                ) : null}
                <Field label="家长期望（最多 3 个，选填）">
                  <div className="flex flex-wrap gap-2">
                    {parentExpectTags.map((s) => (
                      <button
                        key={s}
                        disabled={!expectSel.includes(s) && expectSel.length >= 3}
                        title={
                          !expectSel.includes(s) && expectSel.length >= 3
                            ? "最多选择 3 个期望"
                            : undefined
                        }
                        onClick={() =>
                          setExpectSel((p) =>
                            p.includes(s) ? p.filter((x) => x !== s) : p.length < 3 ? [...p, s] : p,
                          )
                        }
                        className={`${chips} ${expectSel.includes(s) ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"} disabled:opacity-40`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-ink-soft">
                    选中的期望将用于选字与寓意判词，名字尽量呼应
                  </p>
                </Field>
                {/* 环 1 增强：偏好信号面板——始终可见（不折叠），各信号可单独移除 */}
                {preferChars.length || preferSrc || bookSignal || preferGender || preferExpect ? (
                  <div className="rounded-xl bg-vermilion-wash px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-vermilion-deep">
                        {/* 从《典籍馆》指定书目进来时没有灵感库名字，标题按实际来源写 */}
                        {preferChars.length || preferSrc || preferGender || preferExpect
                          ? "灵感库带入"
                          : "指定典籍"}
                      </span>
                      {preferChars.length ? (
                        <span className="flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 text-[11px]">
                          {preferChars.map((ch) => (
                            <span key={ch} className="font-semibold text-vermilion-deep">
                              {ch}
                            </span>
                          ))}
                          <button
                            type="button"
                            title="移除偏好字"
                            aria-label="移除偏好字"
                            onClick={() => setPreferChars([])}
                            className="-my-1 ml-0.5 grid size-6 place-items-center rounded-full text-ink-faint hover:text-ink"
                          >
                            ×
                          </button>
                        </span>
                      ) : null}
                      {preferSrc ? (
                        <span className="flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 text-xs text-ink-soft">
                          典籍 · {CATEGORY_LABELS[preferSrc]}
                          <button
                            type="button"
                            title="移除典籍偏好"
                            aria-label="移除典籍偏好"
                            onClick={() => {
                              setPreferSrc(null);
                              setSourcesSel([]);
                            }}
                            className="-my-1 grid size-6 place-items-center rounded-full text-ink-faint hover:text-ink"
                          >
                            ×
                          </button>
                        </span>
                      ) : null}
                      {/* 书目信号以实际勾选为准：切分组/取消类目会摘掉书目，此处同步不再显示 */}
                      {bookSignal ? (
                        <span className="flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 text-xs text-ink-soft">
                          书目 · 《{preferBook}》
                          <button
                            type="button"
                            title="移除指定书目"
                            aria-label="移除指定书目"
                            onClick={() => {
                              setBooksSel((p) => p.filter((x) => x !== preferBook));
                              setPreferBook(null);
                            }}
                            className="-my-1 grid size-6 place-items-center rounded-full text-ink-faint hover:text-ink"
                          >
                            ×
                          </button>
                        </span>
                      ) : null}
                      {preferGender ? (
                        <span className="flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 text-xs text-ink-soft">
                          性别 · {preferGender === "M" ? "男" : "女"}
                          <button
                            type="button"
                            title="移除性别预选"
                            aria-label="移除性别预选"
                            onClick={() => setPreferGender(null)}
                            className="-my-1 grid size-6 place-items-center rounded-full text-ink-faint hover:text-ink"
                          >
                            ×
                          </button>
                        </span>
                      ) : null}
                      {preferExpect ? (
                        <span className="flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 text-xs text-ink-soft">
                          期望 · {preferExpect}
                          <button
                            type="button"
                            title="移除期望预选"
                            aria-label="移除期望预选"
                            onClick={() => {
                              setPreferExpect(null);
                              setExpectSel((p) => p.filter((x) => x !== preferExpect));
                            }}
                            className="-my-1 grid size-6 place-items-center rounded-full text-ink-faint hover:text-ink"
                          >
                            ×
                          </button>
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-xs text-ink-faint">
                      {preferChars.length || preferSrc || preferGender || preferExpect
                        ? "按选定名字的风格生成：偏好字优先成卡"
                        : "本次起名的偏好："}
                      {preferSrc ? "、典籍收敛到该出处" : ""}
                      {bookSignal ? "、名字出处限定该书" : ""}
                      {preferExpect ? "、期望呼应其气质" : ""}；点 × 可单独移除任一信号
                    </p>
                  </div>
                ) : null}
                {/* P0 高级选项折叠：起名偏好 + 家族避讳（选填，默认收起） */}
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex w-full items-center justify-between rounded-xl bg-paper-3 px-4 py-2.5 text-sm font-medium text-ink transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal aria-hidden className="size-4" />
                    起名偏好与家族避讳（选填）
                  </span>
                  <span className="flex items-center gap-2">
                    {advancedCount > 0 ? (
                      <span className="rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-semibold text-vermilion-deep">
                        已选 {advancedCount}
                      </span>
                    ) : null}
                    <ChevronDown
                      aria-hidden
                      className={`size-4 transition-transform ${advancedOpen ? "rotate-180" : ""}`}
                    />
                  </span>
                </button>
                {advancedOpen ? (
                  <div className="space-y-3 rounded-xl bg-paper-3 p-3">
                    <h4 className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
                      <span aria-hidden className="h-3 w-0.5 rounded-full bg-vermilion" />
                      起名偏好
                    </h4>
                    <Field label="名字长度">
                      <div className="flex gap-2">
                        {(
                          [
                            ["DOUBLE", "双字名"],
                            ["SINGLE", "单字名"],
                          ] as const
                        ).map(([v, l]) => (
                          <button
                            key={v}
                            onClick={() => setNameLength(v)}
                            disabled={!!generationChar.trim()}
                            title={generationChar.trim() ? "指定字辈后名字固定为「字辈+单字」" : undefined}
                            className={`${chips} ${nameLength === v ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"} disabled:opacity-40`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs text-ink-soft">
                        {generationChar.trim()
                          ? "已按字辈固定为双字名（字辈+单字，三字名）"
                          : nameLength === "DOUBLE"
                            ? "双字名重名率更低、更显雅致"
                            : "单字名更响亮利落"}
                      </p>
                    </Field>
                    <Field label="五行匹配">
                      <div className="flex gap-2">
                        {(
                          [
                            [true, "匹配喜用五行"],
                            [false, "不匹配（典故优先）"],
                          ] as const
                        ).map(([v, l]) => (
                          <button
                            key={String(v)}
                            onClick={() => setWuxingMatch(v)}
                            className={`${chips} ${wuxingMatch === v ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs text-ink-soft">
                        {wuxingMatch
                          ? "用字优先补益宝宝八字喜用五行，五行维度得分更高"
                          : "不限五行取全量字库，双字名优先取典故原文中的词（如 望舒），有典籍出处的名字更多、更雅"}
                      </p>
                    </Field>
                    <Field label="生肖用字宜忌">
                      <div className="flex gap-2">
                        {(
                          [
                            [true, "参考生肖宜忌"],
                            [false, "不参考（选字更宽）"],
                          ] as const
                        ).map(([v, l]) => (
                          <button
                            key={String(v)}
                            onClick={() => setZodiacMatch(v)}
                            className={`${chips} ${zodiacMatch === v ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs text-ink-soft">
                        {zodiacMatch
                          ? "按出生年生肖剔除忌用部首、优先宜用部首（如马年宜艹/禾/木），选字会明显收窄"
                          : "不按生肖筛字，可避开花草等集中用字，名字风格更分散"}
                      </p>
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Field label="指定用字（字辈）">
                          <input
                            className={inputCls}
                            maxLength={1}
                            placeholder="名字首字固定为该字"
                            value={generationChar}
                            onChange={(e) => setGenerationChar(e.target.value.slice(0, 1))}
                          />
                        </Field>
                        {generationChar.trim() ? (
                          <p className="mt-1 text-xs text-vermilion-deep">
                            {`名字将为 ${surname.trim() || "□"}${generationChar.trim()}□（三字名 · 字辈居首，辈分字与名字同典故优先）`}
                          </p>
                        ) : null}
                      </div>
                      <Field label="避用字">
                        <input
                          className={inputCls}
                          maxLength={4}
                          placeholder="如：伟, 强"
                          value={tabooText}
                          onChange={(e) => setTabooText(e.target.value)}
                        />
                      </Field>
                    </div>
                    <Field label="风格偏好（最多 3 个）">
                      <div className="flex flex-wrap gap-2">
                        {styleTags.map((s) => (
                          <button
                            key={s}
                            disabled={!stylesSel.includes(s) && stylesSel.length >= 3}
                            title={
                              !stylesSel.includes(s) && stylesSel.length >= 3
                                ? "最多选择 3 个风格"
                                : undefined
                            }
                            onClick={() =>
                              setStylesSel((p) =>
                                p.includes(s)
                                  ? p.filter((x) => x !== s)
                                  : p.length < 3
                                    ? [...p, s]
                                    : p,
                              )
                            }
                            className={`${chips} ${stylesSel.includes(s) ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"} disabled:opacity-40`}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </Field>
                    <Field label="典籍风格">
                      <div className="flex gap-2">
                        {(["大众", "小众"] as const).map((s) => (
                          <button
                            key={s}
                            title={s === "小众" ? "近年高频字降权，更不易撞名" : "不额外偏好，随五行与典籍自然分布"}
                            onClick={() => setClassicStyle(s)}
                            className={`${chips} ${classicStyle === s ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                          >
                            {s === "小众" ? "小众（避高频）" : "大众（不偏好）"}
                          </button>
                        ))}
                      </div>
                    </Field>
                    <Field label="典籍偏好（限选一组）">
                      <div className="flex gap-2">
                        {classicGroups.map((g, gi) => {
                          const cnt = g.items.filter(([c2]) => sourcesSel.includes(c2)).length;
                          return (
                            <button
                              key={g.name}
                              onClick={() => {
                                setClassicGroup(gi);
                                // 分段互斥：切换分组清空其他组已选（组间类目不重叠），组外选书一并清掉
                                const codes = g.items.map(([c2]) => c2) as readonly string[];
                                setSourcesSel((p) => p.filter((x) => codes.includes(x)));
                                setBooksSel((p) => p.filter((bk) => codes.includes(catByBook.get(bk) ?? "")));
                              }}
                              className={`${chips} flex-1 ${classicGroup === gi ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                            >
                              {g.name}
                              {cnt ? ` · ${cnt}` : ""}
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {classicGroups[classicGroup].items.map(([code, label]) => (
                          <button
                            key={code}
                            onClick={() => {
                              if (sourcesSel.includes(code)) {
                                // 取消类目时同步清掉其下已选书目（书目行随类目一起收起）
                                setBooksSel((bk) => bk.filter((x) => catByBook.get(x) !== code));
                                setSourcesSel((p) => p.filter((x) => x !== code));
                                return;
                              }
                              setSourcesSel((p) => [...p, code]);
                            }}
                            className={`${chips} ${sourcesSel.includes(code) ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs text-ink-soft">
                        可多选类目；切换分组会更换可选类目并清空已选
                      </p>

                      {/* 第二级：书目轴（V171，管理端维护的书单）——选中类目后展开其下书目 */}
                      {bookRows.length ? (
                        <div className="mt-3 space-y-2.5 rounded-xl bg-paper-3 p-3">
                          {bookRows.map(({ code, name, books }) => (
                            <div key={code}>
                              <p className="text-xs font-medium text-ink-soft">
                                {name} · 指定书目
                                <span className="ml-1 font-normal text-ink-faint">
                                  （可多选，选定后只从这些典籍出典）
                                </span>
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-2">
                                {books.map((b) => (
                                  <button
                                    key={b.book}
                                    title={b.intro ?? undefined}
                                    onClick={() => {
                                      if (booksSel.includes(b.book)) {
                                        setBooksSel((p) => p.filter((x) => x !== b.book));
                                        return;
                                      }
                                      // 选书即按书出典：把该书类目从类目轴摘掉，避免两轴口径打架
                                      setSourcesSel((sp) => sp.filter((x) => x !== code));
                                      setBooksSel((p) => [...p, b.book]);
                                    }}
                                    className={`${chips} ${booksSel.includes(b.book) ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                                  >
                                    {b.book}
                                    {b.sentenceCount > 0 ? (
                                      <span className="ml-1 opacity-60">
                                        {b.sentenceCount >= 10000
                                          ? `${Math.round(b.sentenceCount / 10000)}万`
                                          : b.sentenceCount}
                                      </span>
                                    ) : null}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ))}
                          <p className="text-xs text-ink-faint">
                            {booksSel.length
                              ? `已选 ${booksSel.length} 部：名字出处只来自所选书目，可在《典籍馆》看每部书的名句`
                              : "不选书目 = 在所选类目（或全部语料）里自由取典"}
                            <Link
                              to="/dianji"
                              className="ml-1 text-vermilion-deep underline underline-offset-2"
                            >
                              查看典籍馆 →
                            </Link>
                          </p>
                        </div>
                      ) : null}
                    </Field>
                    <h4 className="flex items-center gap-2 pt-1 text-xs font-semibold text-ink-soft">
                      <span aria-hidden className="h-3 w-0.5 rounded-full bg-vermilion" />
                      家族避讳
                    </h4>
                    <Field label="长辈避讳（最多 8 位）">
                      <input
                        className={inputCls}
                        maxLength={40}
                        placeholder="祖辈/父母姓名，逗号分隔；同字同音自动规避"
                        value={avoidText}
                        onChange={(e) => setAvoidText(e.target.value)}
                      />
                    </Field>
                  </div>
                ) : null}

                {/* P2 提交摘要条 */}
                <div className="flex items-center justify-between gap-2 rounded-xl bg-paper-3 px-3 py-2 text-xs text-ink-soft">
                  <span className="min-w-0 truncate">
                    {surname.trim() || "＿"}家{genderSuffix(gender)} · {birthLabel}
                    {placeName ? ` · ${shortPlace(placeName)}` : ""}
                  </span>
                  <span className="shrink-0 text-ink-faint">
                    {loading ? stageLabel : "约 90 秒出 10 个方案"}
                  </span>
                </div>

                {draftRestored ? (
                  <p className="text-xs text-ink-soft">已恢复你上次填写的信息，确认后点「开始推演」。</p>
                ) : null}
                {formErr ? <p role="alert" className="text-xs text-vermilion-deep">{formErr}</p> : null}
                <button
                  onClick={handleStartClick}
                  className="hidden w-full rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper transition-transform active:scale-[0.99] md:block"
                >
                  {loggedIn
                    ? `开始推演 · 消耗 ${namingPrice} 点 · 单次 10 个名字`
                    : "免费预览 3 个方向 · 登录看完整方案"}
                </button>
                <p className="hidden text-center text-xs text-ink-soft md:block">
                  {loggedIn
                    ? "未充值新用户首次免费体验（展示 3 个精选名字，充值解锁全部）"
                    : "免登录先看 3 个方向预览，不扣点；登录后出完整 10 个方案（新用户首次体验仍免费展示 3 张）"}
                </p>
              </section>

              {/* P1 移动端吸底提交（含安全区适配） */}
              <div className="fixed inset-x-0 bottom-0 z-30 bg-paper-2 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
                {formErr ? (
                  <p role="alert" className="mb-1 text-center text-xs text-vermilion-deep">
                    {formErr}
                  </p>
                ) : null}
                <button
                  onClick={handleStartClick}
                  className="w-full rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper transition-transform active:scale-[0.99]"
                >
                  {loggedIn
                    ? `开始推演 · 消耗 ${namingPrice} 点 · 单次 10 个名字`
                    : "免费预览 3 个方向 · 登录看完整方案"}
                </button>
                <p className="mt-1 text-center text-xs text-ink-soft">
                  {loggedIn ? "未充值新用户首次免费（展示 3 个精选名字）" : "免登录可先预览 3 个方向，不扣点"}
                </p>
              </div>
              <div className="h-24 md:hidden" />
            </>
          ) : null}

          {/* 生成进度 */}
          {loading ? (
            <section
              ref={progressRef}
              className="ink-in d1 mt-7 scroll-mt-20 rounded-2xl bg-white p-5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="size-2 animate-pulse rounded-full bg-vermilion" />
                  <p className="text-sm font-medium">正在生成…</p>
                </div>
                <span className="text-xs font-medium text-vermilion-deep">{progressPct}%</span>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="h-full rounded-full bg-vermilion transition-[width] duration-500 ease-out"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {stageLabel ? <p className="mt-2 text-xs text-ink-soft">{stageLabel}</p> : null}
              <ol className="mt-4 space-y-2.5">
                {STAGES.map((s, i) => (
                  <li key={s} className="flex items-center gap-2.5 text-sm">
                    <span
                      className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${
                        i < stageIdx
                          ? "bg-ink text-paper"
                          : i === stageIdx
                            ? "bg-vermilion text-paper"
                            : "bg-paper-3 text-ink-faint"
                      }`}
                    >
                      {i < stageIdx ? "✓" : i + 1}
                    </span>
                    <span className={i <= stageIdx ? "text-ink" : "text-ink-faint"}>{s}</span>
                  </li>
                ))}
              </ol>
              {diagnosis?.pillars?.length ? (
                <div className="mt-4 rounded-xl bg-paper-3 p-3">
                  <p className="text-xs text-ink-soft">真太阳时四柱排定</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {["年柱", "月柱", "日柱", "时柱"].map((l, i) => (
                      <span
                        key={l}
                        className="rounded-lg bg-paper px-2.5 py-1 text-sm font-medium tracking-widest"
                      >
                        <span className="mr-1 text-xs text-ink-soft">{l}</span>
                        {diagnosis.pillars?.[i] || "-"}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
              {stageIdx >= 1 && diagnosis?.primaryElement ? (
                <div className="mt-3 rounded-xl bg-paper-3 p-3 text-sm leading-relaxed text-ink-soft">
                  喜用判定：日主{ELEMENT_ZH[diagnosis.dayMasterElement || ""]}·
                  {STRENGTH_ZH[diagnosis.strength || ""]}，取{ELEMENT_ZH[diagnosis.primaryElement]}
                  为主、
                  {diagnosis.secondaryElement
                    ? ELEMENT_ZH[diagnosis.secondaryElement] + "为辅"
                    : ""}
                  {diagnosis.climateElement
                    ? `；调候喜${ELEMENT_ZH[diagnosis.climateElement]}（加分）`
                    : ""}
                </div>
              ) : null}
              {typeof diagnosis?.poolSize === "number" && diagnosis.poolSize > 0 ? (
                <div className="mt-3 rounded-xl bg-paper-3 p-3 text-xs text-ink-soft">
                  已按喜用五行与避讳筛出 <b className="text-vermilion-deep">{diagnosis.poolSize}</b>{" "}
                  个优选字，进入典籍推演…
                </div>
              ) : null}
              {aiDelta ? (
                <div className="mt-4 rounded-xl bg-paper-3 p-3">
                  <p className="text-xs text-ink-soft">AI 典籍推演</p>
                  <p className="mt-1 truncate text-xs text-ink-faint">{aiDelta}</p>
                </div>
              ) : null}
              {slowHint ? (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  推演仍在进行（典籍配对较耗时，通常 1~3 分钟）——可以先喝口水，结果出来会自动展示
                </p>
              ) : null}
              <button
                onClick={() => {
                  streamRef.current?.abort();
                  setLoading(false);
                  setError("已取消");
                }}
                className="mt-5 w-full rounded-xl bg-paper-3 py-2.5 text-xs font-medium text-ink hover:bg-vermilion-wash"
              >
                取消生成
              </button>
            </section>
          ) : null}

          {error && !loading ? (
            <section
              ref={errorRef}
              className="ink-in mt-7 scroll-mt-20 rounded-2xl bg-white p-5 text-center"
            >
              <p className="text-sm text-vermilion-deep">{error}</p>
              <button
                onClick={handleStartClick}
                className="mt-4 rounded-xl bg-ink px-6 py-2.5 text-sm font-semibold text-paper"
              >
                重试
              </button>
            </section>
          ) : null}

          {/* 宝宝信息 + 五行分析 */}
          {diagnosis && hasResult ? (
            <section
              ref={resultTopRef}
              className="ink-in d1 mt-7 scroll-mt-20 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash"
            >
              {/* 信息头：宝宝为纲，生日/出生地为注，层级分明 */}
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Baby aria-hidden className="size-5 text-ink-soft" />
                    <h2 className="text-lg font-semibold tracking-wide">
                      {surname}家
                      {twin
                        ? `双胞胎 · ${genderSuffix(gender)} + ${genderSuffix(twinGenderB as "M" | "F" | "U")}`
                        : genderSuffix(gender)}
                    </h2>
                    {!born && !manualMode ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        预产期推演
                      </span>
                    ) : null}
                    {manualMode ? (
                      <span className="rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-medium text-vermilion-deep">
                        按喜用神取名
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-xs text-ink-soft">
                    {manualMode
                      ? `喜用神 ${manualElements.map((e) => ELEMENT_ZH[e] || e).join(" · ")}（未提供生辰）`
                      : born
                        ? calType === "lunar"
                          ? `农历${lunarYear}年${lunarLeap ? "闰" : ""}${CN_MONTHS[lunarMonth - 1]}${CN_DAYS[lunarDay - 1]} ${birthTime || ""}`
                          : `${birthDate} ${birthTime}`
                        : `预产期 ${birthDate}`}
                    {!manualMode && placeName ? ` · ${shortPlace(placeName)}` : ""}
                  </p>
                  {!born && !manualMode ? (
                    <p className="mt-1 max-w-md text-sm leading-relaxed text-ink-faint">
                      时柱按当日午时（12:00）推演，宝宝出生后建议用实际生辰重新生成精算
                    </p>
                  ) : null}
                </div>
              </div>

              {/* 四柱：格位化 4 列，地支五行色点呼应；喜用神直填模式无四柱，给提示 */}
              {diagnosis.pillars?.length ? (
                <div className="mt-3 grid grid-cols-4 gap-1.5">
                  {diagnosis.pillars.map((pl, i) => {
                    const el = BRANCH_ELEMENT[pl[pl.length - 1]];
                    return (
                      <div key={i} className="rounded-xl bg-paper-3 px-1 py-1.5 text-center">
                        <p className="flex items-center justify-center gap-1 text-xs text-ink-faint">
                          <span
                            className={`size-1.5 rounded-full ${ELEMENT_DOT[el] || "bg-ink-faint"}`}
                          />
                          {["年柱", "月柱", "日柱", "时柱"][i]}
                        </p>
                        <p className="mt-0.5 font-seal text-lg leading-none tracking-[0.2em] text-ink">
                          {pl}
                        </p>
                        {/* 年柱即生肖（立春为界），点名生肖名便于与下面的宜忌板块对上 */}
                        {i === 0 && zodiacInfo ? (
                          <p className="mt-0.5 text-xs text-ink-faint">
                            属{zodiacInfo.animal}
                          </p>
                        ) : null}
                        {/* 时柱点名时辰（取名与时辰相关的可见化：时支定十二时辰） */}
                        {i === 3 ? (
                          <p className="mt-0.5 text-xs text-ink-faint">
                            {pl[pl.length - 1]}时
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : manualMode ? (
                <p className="mt-3 rounded-xl bg-paper-3 px-3 py-2 text-sm leading-relaxed text-ink-soft">
                  按指定喜用神取名：未提供生辰，已跳过八字排盘与生肖/时辰分析——选字与数理仍按喜用五行全面校验
                </p>
              ) : null}

              {/* 五行分析：核心结论胶囊 + 能量刻度 */}
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-3 px-3 py-1.5 font-medium">
                  <span
                    className={`size-2 rounded-full ${ELEMENT_DOT[diagnosis.dayMasterElement || ""] || "bg-ink-faint"}`}
                  />
                  日主 {ELEMENT_ZH[diagnosis.dayMasterElement || ""] || "-"}
                </span>
                {diagnosis.wuxingMatch === false ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-vermilion-wash px-3 py-1.5 font-medium text-vermilion-deep">
                    典故优先 · 未做五行匹配
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-2 rounded-full bg-paper-3 px-3 py-1.5">
                  {STRENGTH_ZH[diagnosis.strength || ""] || "-"}
                  {(() => {
                    const m = /能量指数\s*(\d+)%/.exec(diagnosis.reason || "");
                    if (!m) return null;
                    const pct = Math.min(100, Math.max(0, Number(m[1])));
                    return (
                      <>
                        <span className="inline-flex h-1.5 w-12 overflow-hidden rounded-full bg-paper-3">
                          <span
                            className="h-full rounded-full bg-vermilion"
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span className="tabular-nums text-xs text-ink-faint">{pct}%</span>
                      </>
                    );
                  })()}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-3 px-3 py-1.5 font-medium">
                  喜用
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`size-2 rounded-full ${ELEMENT_DOT[diagnosis.primaryElement || ""] || "bg-ink-faint"}`}
                    />
                    {ELEMENT_ZH[diagnosis.primaryElement || ""] || "-"}主
                  </span>
                  {diagnosis.secondaryElement ? (
                    <span className="inline-flex items-center gap-1">
                      <span
                        className={`size-2 rounded-full ${ELEMENT_DOT[diagnosis.secondaryElement] || "bg-ink-faint"}`}
                      />
                      {ELEMENT_ZH[diagnosis.secondaryElement] || "-"}辅
                    </span>
                  ) : null}
                </span>
                {diagnosis.climateElement ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-3 px-3 py-1.5 text-ink-soft">
                    <span
                      className={`size-2 rounded-full ${ELEMENT_DOT[diagnosis.climateElement] || "bg-ink-faint"}`}
                    />
                    调候{ELEMENT_ZH[diagnosis.climateElement] || ""} +
                  </span>
                ) : null}
              </div>

              {diagnosis.criticalBoundary?.note ? (
                <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-800">
                  <Clock3 aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {diagnosis.criticalBoundary.note}
                </p>
              ) : null}
              {diagnosis.avoidSummary ? (
                <p className="mt-2 flex items-start gap-1.5 text-sm leading-relaxed text-ink-soft">
                  <Users aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {diagnosis.avoidSummary}
                </p>
              ) : null}
              {diagnosis.reason ? (
                <p className="mt-3 pt-2.5 text-sm leading-relaxed text-ink-faint">
                  {diagnosis.reason}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* 生肖用字宜忌：与生成评分的「生肖契合」同源（规则表与年份区间均由服务端现算） */}
          {zodiacInfo ? (
            <section className="ink-in d1 mt-4 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
              <div className="flex flex-wrap items-center gap-2">
                <PawPrint aria-hidden className="size-5 text-ink-soft" />
                <h2 className="text-lg font-semibold tracking-wide">生肖用字宜忌</h2>
              </div>
              <div className="mt-3">
                <ZodiacYearHeadline info={zodiacInfo} />
                <ZodiacRadicalChips info={zodiacInfo} />
              </div>
              <p className="mt-3 text-sm leading-relaxed text-ink-faint">
                名字卡的「生肖契合」按用字部首是否命中宜用、是否踩到忌用综合计分（展开名字卡可见逐个名字的命中说明）。
                <Link
                  to="/zodiac/$animal"
                  params={{ animal: zodiacInfo.slug }}
                  className="ml-1 text-vermilion-deep transition-colors hover:text-vermilion"
                >
                  看属{zodiacInfo.animal}的完整宜忌与好名 →
                </Link>
              </p>
              <ZodiacNotice />
            </section>
          ) : null}

          {/* 名字卡 */}
          {hasResult ? (
            <>
              <div id="naming-result" className="mt-8 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  名字方案
                  {passInfo?.active ? (
                    <span
                      title={
                        passInfo.passType === "MONTH"
                          ? "包月畅享：30 天内生成与换一批不限次"
                          : "畅享中：24 小时内生成与换一批不限次"
                      }
                      className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                    >
                      {passInfo.passType === "MONTH"
                        ? `包月畅享 · 至 ${new Date(passInfo.expiresAtEpochMs || 0).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}`
                        : `畅享中 · 剩余 ${Math.max(1, Math.round(((passInfo.expiresAtEpochMs || 0) - Date.now()) / 3600000))}h`}
                    </span>
                  ) : null}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {preview ? (
                    <span className="rounded-full bg-vermilion-wash px-2.5 py-1 font-medium text-vermilion-deep">
                      免登录预览 · {cards.length} 个方向
                    </span>
                  ) : trial ? (
                    <span className="rounded-full bg-vermilion-wash px-2.5 py-1 font-medium text-vermilion-deep">
                      {cards.length}/{cards.length + (diagnosis?.lockedCount ?? 0)} 已解锁
                    </span>
                  ) : (
                    <span className="text-ink-faint">{cards.length} 个</span>
                  )}
                  {preview ? (
                    <span className="text-ink-faint">登录后可收藏保存、筛选、对比、看逐字解读</span>
                  ) : (
                    <>
                      <select
                        aria-label="排序方式"
                        value={sortKey}
                        onChange={(e) => setSortKey(e.target.value as typeof sortKey)}
                        className="rounded-lg bg-paper-3 px-2 py-1 text-base md:text-sm"
                      >
                        <option value="recommend">按推荐指数</option>
                        <option value="phonetics">按音律韵味</option>
                        <option value="culture">按文化底蕴</option>
                        <option value="zodiac">按生肖契合</option>
                      </select>
                      <label className="flex items-center gap-1 text-ink-soft">
                        <input
                          type="checkbox"
                          checked={onlyCited}
                          onChange={(e) => setOnlyCited(e.target.checked)}
                        />
                        只看有出处
                      </label>
                      <label className="flex items-center gap-1 text-ink-soft">
                        <input
                          type="checkbox"
                          checked={onlyVerified}
                          onChange={(e) => setOnlyVerified(e.target.checked)}
                        />
                        只看真典籍
                      </label>
                      <label className="flex items-center gap-1 text-ink-soft">
                        <input
                          type="checkbox"
                          checked={hideHotRare}
                          onChange={(e) => setHideHotRare(e.target.checked)}
                        />
                        避开高频/生僻字
                      </label>
                      <button
                        onClick={() => {
                          track("compare_toggle", { on: !compareMode });
                          setCompareMode(!compareMode);
                          setCompareSel([]);
                        }}
                        className={`rounded-full px-2.5 py-1 font-medium ${compareMode ? "bg-ink text-paper" : "bg-paper-3 text-ink hover:bg-vermilion-wash"}`}
                      >
                        {compareMode
                          ? "退出对比"
                          : `对比${compareSel.length ? `(${compareSel.length})` : ""}`}
                      </button>
                    </>
                  )}
                </div>
              </div>
              {shortlist.length ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs">
                  <span className="text-ink-soft">我的短名单（{shortlist.length}）</span>
                  {shortlist.map((nm) => (
                    <button
                      key={nm}
                      onClick={() => toggleShortlist(nm)}
                      title="点击移除"
                      className="inline-flex items-center gap-1 rounded-full bg-vermilion-wash px-2.5 py-1 font-medium text-vermilion-deep"
                    >
                      {nm}
                      <X aria-hidden className="size-3" />
                    </button>
                  ))}
                </div>
              ) : null}
              {compareMode ? (
                <div className="mt-3 rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
                  {compareSel.length < 2 ? (
                    <p className="text-xs text-ink-soft">
                      在下方名字卡勾选 2~3 个名字进入对比（已选 {compareSel.length}）
                    </p>
                  ) : (
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="text-ink-soft">
                        <MultiRadar
                          items={compareSel.map((nm, i) => ({
                            name: nm,
                            scores: cards.find((c) => c.name === nm)?.dimensionScores || {},
                            color: ["#9E2B25", "#1D5B4F", "#8A6D1F"][i % 3],
                          }))}
                        />
                        <div className="mt-2 flex flex-wrap justify-center gap-3 text-[11px]">
                          {compareSel.map((nm, i) => (
                            <span key={nm} className="flex items-center gap-1">
                              <span
                                className="size-2 rounded-full"
                                style={{ background: ["#9E2B25", "#1D5B4F", "#8A6D1F"][i % 3] }}
                              />
                              {nm}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs tabular-nums">
                          <tbody>
                            {[
                              ["推荐指数", (c: NameCardData) => c.recommendScore ?? "-"],
                              [
                                "音律韵味",
                                (c: NameCardData) => c.dimensionScores?.phonetics ?? "-",
                              ],
                              ["文化底蕴", (c: NameCardData) => c.dimensionScores?.culture ?? "-"],
                              ["生肖契合", (c: NameCardData) => c.dimensionScores?.zodiac ?? "-"],
                              ["三才", (c: NameCardData) => c.sanCai || "-"],
                              [
                                "人格/总格",
                                (c: NameCardData) => `${c.renGe ?? "-"}/${c.zongGe ?? "-"}`,
                              ],
                              ["典籍出处", (c: NameCardData) => c.classicSource || "无"],
                              [
                                "方言检测",
                                (c: NameCardData) =>
                                  c.dialectCheckPassed === undefined
                                    ? "-"
                                    : c.dialectCheckPassed
                                      ? "通过"
                                      : "有提示",
                              ],
                            ].map(([label, fn]) => (
                              <tr key={label as string} className="even:bg-paper-2">
                                <th className="w-20 py-2 pr-2 font-normal text-ink">
                                  {label as string}
                                </th>
                                {compareSel.map((nm) => (
                                  <td key={nm} className="py-2 pr-3 font-medium">
                                    {(fn as (c: NameCardData) => string | number)(
                                      cards.find((c) => c.name === nm)!,
                                    )}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
              {twinPairs ? (
                <div className="mt-3 space-y-5">
                  {twinPairs.pairs.length === 0 && twinPairs.singles.length > 0 ? (
                    <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-800">
                      本轮同典配对供给不足（近期生成较多，可选名字受限），以下为独立推荐、未按对分组；
                      点「换一批」可再次尝试成对推荐。
                    </p>
                  ) : null}
                  {twinPairs.pairs.map(([idx, pair]) => (
                    <div key={`pair-${idx}`} className="rounded-2xl bg-vermilion-wash/50 p-3.5">
                      <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-vermilion-deep">
                        <span className="rounded-full bg-vermilion px-2 py-0.5 text-paper">
                          第 {idx + 1} 对
                        </span>
                        同出{pair[0].classicSource ? `「${pair[0].classicSource}」` : "一典"} ·
                        供两个孩子分别使用
                      </p>
                      <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
                        {pair.map((c, j) => renderCard(c, j))}
                      </div>
                    </div>
                  ))}
                  {twinPairs.singles.map((c, i) => renderCard(c, 100 + i))}
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-5">
                  {sortedCards.map((c, i) => renderCard(c, i))}
                </div>
              )}

              {trial ? (
                <section className="mt-5 rounded-2xl border border-vermilion/20 bg-white p-5">
                  <div className="flex items-start gap-2.5">
                    <Lock aria-hidden className="mt-0.5 size-5 shrink-0 text-vermilion-deep" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-vermilion-deep">
                        剩余 {diagnosis?.lockedCount} 个名字已生成
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                        同一份报告直接取回，不必重新生成 ·{" "}
                        {passInfo?.active
                          ? "畅享期内免费解锁，正在取回…"
                          : `${namingPrice} 点解锁全部`}
                      </p>
                    </div>
                  </div>
                  {diagnosis?.lockedPreviews?.length ? (
                    <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {diagnosis.lockedPreviews.map((p, idx) => {
                        const head = p.maskedName.endsWith("*")
                          ? p.maskedName.slice(0, -1)
                          : p.maskedName;
                        const masked = p.maskedName.endsWith("*");
                        return (
                          <div
                            key={`${p.maskedName}-${idx}`}
                            className="rounded-xl bg-paper-2 p-3"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-sm font-semibold text-ink">
                                {head}
                                {masked ? <span className="text-ink-faint">*</span> : null}
                              </span>
                              {typeof p.recommendScore === "number" ? (
                                <span className="shrink-0 rounded bg-vermilion-wash px-1.5 py-0.5 text-[11px] font-medium text-vermilion-deep">
                                  {p.recommendScore} 分
                                </span>
                              ) : null}
                            </div>
                            {p.classicSource ? (
                              <p className="mt-1.5 truncate text-xs text-ink-soft">
                                {p.classicSource}
                              </p>
                            ) : null}
                            {p.elements?.length ? (
                              <p className="mt-0.5 text-[11px] text-ink-faint">
                                {p.elements.join(" · ")}
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <button
                      onClick={() => void unlockReport()}
                      disabled={unlocking || !!passInfo?.active}
                      className="flex-1 rounded-xl bg-vermilion py-2.5 text-sm font-semibold text-paper disabled:opacity-60"
                    >
                      {passInfo?.active
                        ? "畅享期内自动解锁中…"
                        : unlocking
                          ? "解锁中…"
                          : `解锁全部 · ${namingPrice} 点`}
                    </button>
                    <button
                      onClick={enterVotePicking}
                      disabled={!!passInfo?.active}
                      className="flex-1 rounded-xl bg-vermilion-wash py-2.5 text-sm font-medium text-vermilion-deep disabled:opacity-60"
                    >
                      亲友投票免费解锁（满 {voteThreshold || 2} 票）
                    </button>
                  </div>
                  {unlockErr ? (
                    <p role="alert" className="mt-2.5 text-center text-xs text-vermilion-deep">
                      {unlockErr}
                    </p>
                  ) : null}
                  <p className="mt-2.5 text-center text-xs leading-relaxed text-ink-soft">
                    {QR_HINT_LOCK[qrEnv]}
                  </p>
                </section>
              ) : preview ? (
                <section className="mt-5 flex flex-col items-center gap-2 rounded-2xl bg-paper-2 p-6 text-center">
                  <ShieldCheck aria-hidden className="size-6 text-ink-soft" />
                  <p className="text-sm font-semibold text-vermilion-deep">
                    登录后生成完整 {cards.length + (diagnosis?.lockedCount ?? 0)} 个方案
                  </p>
                  <p className="px-4 text-sm leading-relaxed text-ink-soft">
                    免登录仅展示 3 个方向预览；登录后逐字解读、五格音律、生肖契合与亲友投票全部解锁
                  </p>
                  <button
                    onClick={() => goLogin()}
                    className="mt-1 rounded-xl bg-vermilion px-6 py-2.5 text-xs font-semibold text-paper"
                  >
                    登录看完整方案
                  </button>
                  <p className="text-xs text-ink-faint">
                    微信扫一扫 3 秒登录（免填手机号）· 新用户送 5 点
                  </p>
                </section>
              ) : null}

              {picking ? (
                <p className="mt-5 text-center text-xs text-ink-soft">
                  已选 {picked.length}/5，勾选 2~5 个名字发起投票
                </p>
              ) : null}

              <div className="mt-4 flex gap-3">
                {picking ? (
                  <>
                    <button
                      onClick={() => setPicking(false)}
                      className="flex-1 rounded-xl bg-paper-3 py-3 text-sm font-medium text-ink"
                    >
                      取消
                    </button>
                    <button
                      disabled={voting || picked.length < 2}
                      onClick={createVote}
                      className="flex-1 rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper disabled:opacity-50"
                    >
                      {voting ? "创建中…" : `发起投票（${picked.length}）`}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() =>
                        preview ? goLogin() : trial ? void unlockReport() : start(true)
                      }
                      disabled={unlocking}
                      title={trial ? "先解锁本份报告的剩余名字，再换一批" : undefined}
                      className="flex-1 rounded-xl bg-ink py-3 text-sm font-semibold text-paper disabled:opacity-40"
                    >
                      {preview
                        ? "登录后可换一批"
                        : trial
                          ? "先解锁剩余名字"
                          : passInfo?.active
                            ? `换一批${excludedCount ? `（已排除 ${excludedCount} 个）` : ""}`
                            : `换一批 · 再付 ${namingPrice} 点${excludedCount ? `（已排除 ${excludedCount} 个）` : ""}`}
                    </button>
                    <button
                      onClick={() => (preview ? goLogin() : enterVotePicking())}
                      className="flex-1 rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper"
                    >
                      {preview ? "登录后发起亲友投票" : "发起亲友投票"}
                    </button>
                  </>
                )}
              </div>

              {preview ? (
                <div className="mt-6 flex flex-col items-center gap-2 rounded-2xl bg-vermilion-wash p-5 text-center">
                  <p className="text-sm font-semibold text-vermilion-deep">
                    登录后生成完整 {cards.length + (diagnosis?.lockedCount ?? 0)} 个方案
                  </p>
                  <p className="text-sm leading-relaxed text-ink-soft">
                    免登录预览只有 3 个方向、且不含逐字解读与五格音律；
                    登录后可收藏保存、对比筛选，新用户首次体验仍免费展示 3 张、充值解锁全部。
                  </p>
                  <button
                    onClick={() => goLogin()}
                    className="mt-1 rounded-xl bg-vermilion px-6 py-2.5 text-sm font-semibold text-paper"
                  >
                    登录看完整方案
                  </button>
                  <p className="text-xs text-ink-faint">
                    微信扫一扫 3 秒登录（免填手机号）· 新用户送 5 点
                  </p>
                </div>
              ) : !trial ? (
                <div className="mt-6 flex flex-col items-center gap-2 rounded-2xl bg-white p-5 text-center transition-colors hover:bg-vermilion-wash">
                  <p className="text-sm font-medium">对这批名字不满意？</p>
                  <p className="text-xs text-ink-soft">
                    「换一批」自动排除已看过的名字
                    {passInfo?.active ? " · 畅享期内不限次" : ` · 每次再付 ${namingPrice} 点`} ·
                    勾选 2~5 个还可发起亲友投票
                  </p>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-4">
                    <button
                      onClick={() => {
                        // 结果态下表单已卸载（!hasResult 才渲染），须先清结果重挂表单再滚动
                        setCards([]);
                        setDiagnosis(null);
                        setError("");
                        setTimeout(
                          () =>
                            document
                              .getElementById("naming-form")
                              ?.scrollIntoView({ behavior: "smooth" }),
                          60,
                        );
                      }}
                      className="text-xs font-medium text-vermilion-deep underline underline-offset-2"
                    >
                      调整偏好再来一轮 →
                    </button>
                    {!passInfo?.active ? (
                      <button
                        onClick={() => {
                          setUpgradeMode("locked");
                          setUpgradeOpen(true);
                        }}
                        className="text-xs font-medium text-vermilion-deep underline underline-offset-2"
                      >
                        24 小时畅享（{passInfo?.dayPricePoints ?? 40} 点） →
                      </button>
                    ) : null}
                    <button
                      onClick={() => {
                        // 复制必须同步：await 会丢 Safari 的剪贴板手势授权
                        navigator.clipboard?.writeText(
                          withAttribution("https://name.duimai.net/naming", shareSrcTag()),
                        );
                        track("invite_copy", {});
                        // 分享即得点（每日 1 次，服务端台账幂等；失败静默）
                        void claimShareTask().then((r) => {
                          if (r?.granted) track("points_share_granted", { tokens: r.tokens ?? 0 });
                        });
                      }}
                      className="text-xs font-medium text-ink-soft underline underline-offset-2"
                    >
                      把起名工具分享给准爸妈朋友
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-6 flex flex-col items-center gap-2 rounded-2xl bg-vermilion-wash p-5 text-center">
                  <p className="text-sm font-semibold text-vermilion-deep">
                    还有 {diagnosis?.lockedCount ?? 0} 个好名字已生成
                  </p>
                  <p className="text-sm leading-relaxed text-ink-soft">
                    解锁后可「换一批」继续推演；点数网页与小程序通用
                  </p>
                  <button
                    onClick={() => void unlockReport()}
                    disabled={unlocking || !!passInfo?.active}
                    className="mt-1 rounded-xl bg-vermilion px-5 py-2.5 text-xs font-semibold text-paper disabled:opacity-60"
                  >
                    {passInfo?.active
                      ? "畅享期内自动解锁中…"
                      : unlocking
                        ? "解锁中…"
                        : `解锁全部 · ${namingPrice} 点`}
                  </button>
                  {unlockErr ? (
                    <p role="alert" className="text-xs text-vermilion-deep">{unlockErr}</p>
                  ) : null}
                  <p className="text-xs leading-relaxed text-ink-faint">
                    点不够？前往「对脉名鉴」微信小程序 → 我的 → 点数充值
                  </p>
                </div>
              )}

              {voteLink ? (
                <section className="mt-5 rounded-2xl bg-vermilion-wash p-5">
                  <p className="text-sm font-semibold text-vermilion-deep">投票链接已生成</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">
                    {voteUnlockGranted
                      ? "票数已达标，剩余名字已自动解锁。"
                      : trial
                        ? `发给家人投票：满 ${voteThreshold || 2} 票，这份报告的剩余 ${diagnosis?.lockedCount ?? 0} 个名字自动免费解锁，不用花点数。`
                        : "发给家人投票，选出大家都喜欢的那个。"}
                  </p>
                  <p className="mt-2 break-all rounded-lg bg-paper px-3 py-2 text-xs text-ink">
                    {voteLink}
                  </p>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(voteLink);
                      void claimShareTask();
                    }}
                    className="mt-3 rounded-xl bg-vermilion px-5 py-2 text-xs font-semibold text-paper"
                  >
                    复制链接发给亲友
                  </button>
                </section>
              ) : null}

              {/* 低门槛下一步：带入本次宝宝生辰喜用，免费评测家里已有的备选名字 */}
              <section className="mt-5 flex flex-col items-center gap-2 rounded-2xl bg-white p-5 text-center transition-colors hover:bg-vermilion-wash">
                <p className="text-sm font-semibold text-ink">家里已经有备选名字了？</p>
                <p className="text-xs leading-relaxed text-ink-soft">
                  免费测测它的典籍出处、音律声调，
                  {diagnosis?.primaryElement
                    ? `并对照本次宝宝的生辰喜用（喜${ELEMENT_ZH[diagnosis.primaryElement]}）有没有冲突。`
                    : "并对照宝宝的生辰喜用有没有冲突。"}
                </p>
                <Link
                  to="/name-eval"
                  search={{
                    x: surname.trim() || undefined,
                    m: undefined,
                    src: undefined,
                    ...(birthMode !== "xiyong" && calType === "solar" && birthDate
                      ? {
                          bd: birthDate,
                          bt: birthTime || undefined,
                          bp: placeName || undefined,
                          lat: lat || undefined,
                          lng: lng || undefined,
                        }
                      : {}),
                  }}
                  onClick={() => track("naming_to_eval_cta", { trial: trial ? 1 : 0 })}
                  className="mt-1 inline-block rounded-xl bg-paper-3 px-5 py-2 text-xs font-semibold text-vermilion-deep transition-colors hover:bg-vermilion hover:text-paper"
                >
                  免费评测备选名 →
                </Link>
              </section>
            </>
          ) : null}

          {/* 海报预览弹框 */}
          {/* 换一批升级弹层：单次 10 个名字出完 → 畅享卡/包月 或 再付一次点数 */}
          {upgradeOpen ? (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
              onClick={() => setUpgradeOpen(false)}
            >
              <div
                className="ink-in w-full max-w-md rounded-2xl bg-white p-5"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold">
                      {upgradeMode === "insufficient" ? "点数不足" : "这一批已经看完"}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                      {upgradeMode === "insufficient"
                        ? reportId && (diagnosis?.lockedCount ?? 0) > 0
                          ? `先把喜欢的名字发到家庭群。满 ${voteThreshold || 2} 票，这份报告免费解锁。`
                          : `本次需要 ${namingPrice} 点。打开微信充值，付完回到这里继续。`
                        : `还要再换一批的话，先开 24 小时畅享（${passInfo?.dayPricePoints ?? 40} 点）。`}
                    </p>
                  </div>
                  <button
                    onClick={() => setUpgradeOpen(false)}
                    aria-label="关闭"
                    className="grid size-9 place-items-center rounded-full text-ink-soft hover:bg-paper-3 hover:text-ink"
                    title="关闭"
                  >
                    <X className="size-4" />
                  </button>
                </div>
                {/* 免费路径（P0-3）：有未解锁报告时，把「亲友投票达标免费解锁」放在充值前面。
                    0 点用户在旧弹窗里只看到要钱的选项，撞墙即断头 */}
                {upgradeMode === "insufficient" && reportId && (diagnosis?.lockedCount ?? 0) > 0 ? (
                  <button
                    onClick={wallVoteClick}
                    className="mt-4 w-full rounded-xl bg-vermilion py-2.5 text-sm font-semibold text-paper transition-colors hover:bg-vermilion-deep"
                  >
                    用这几个名字发家庭投票
                  </button>
                ) : null}
                {upgradeMode === "locked" ? (
                  <button
                    onClick={() => purchasePass("DAY")}
                    disabled={purchasingPass !== ""}
                    className="mt-4 w-full rounded-xl bg-vermilion py-2.5 text-sm font-semibold text-paper transition-colors hover:bg-vermilion-deep disabled:opacity-50"
                  >
                    {purchasingPass === "DAY"
                      ? "开通中..."
                      : `开通 24 小时畅享（${passInfo?.dayPricePoints ?? 40} 点）`}
                  </button>
                ) : null}
                {passErr ? (
                  <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">
                    {passErr}
                  </p>
                ) : null}
                {paywallCanVote || upgradeMode === "locked" ? (
                  <details className="mt-4 rounded-xl bg-paper-2 p-3">
                    <summary className="cursor-pointer list-none text-xs font-medium text-ink-soft">
                      其他方式
                    </summary>
                    <div className="mt-3 space-y-3">
                      {upgradeMode === "locked" ? (
                        <>
                          <button
                            onClick={() => {
                              setUpgradeOpen(false);
                              start(false);
                            }}
                            className="w-full rounded-xl bg-ink py-2.5 text-sm font-semibold text-paper"
                          >
                            再付 {namingPrice} 点，生成新的一批
                          </button>
                          <button
                            onClick={() => purchasePass("MONTH")}
                            disabled={purchasingPass !== ""}
                            className="w-full rounded-xl bg-paper-3 py-2.5 text-sm font-medium text-ink disabled:opacity-50"
                          >
                            {purchasingPass === "MONTH"
                              ? "开通中..."
                              : `包月畅享（${passInfo?.monthPricePoints ?? 100} 点）`}
                          </button>
                        </>
                      ) : (
                        <p className="text-xs leading-relaxed text-ink-soft">
                          想马上看完这一份：充值 {namingPrice} 点（1 点 = 1 元）。
                        </p>
                      )}
                      {payPanel}
                    </div>
                  </details>
                ) : (
                  <div className="mt-4">{payPanel}</div>
                )}
                {/* 免费出口（2026-11-12）：签到/邀请/投票的「免费得点」早就做在 /me，
                    弹窗里却没有任何链接指过去——生成前就被 402 拦住的用户（无 reportId，
                    连投票卡都不出现）在这里只剩「充值」一条路 */}
                <Link
                  to="/me"
                  onClick={() => setUpgradeOpen(false)}
                  className="mt-3 block text-center text-xs text-ink-soft underline underline-offset-2 hover:text-ink"
                >
                  不想付费？去「我的」签到 / 邀请好友，免费攒够点数 →
                </Link>
              </div>
            </div>
          ) : null}

          {/* 开始推演前检：余额足够时先建议开通畅享（点数开通），可直接生成 */}
          {precheckOpen ? (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
              onClick={() => setPrecheckOpen(false)}
            >
              <div
                className="ink-in w-full max-w-md rounded-2xl bg-white p-5"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold">这一晚还要换一批</h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                      24 小时畅享 {passInfo?.dayPricePoints ?? 40} 点，生成和换一批都不再另扣。也可以只再付 {namingPrice} 点。
                    </p>
                  </div>
                  <button
                    onClick={() => setPrecheckOpen(false)}
                    aria-label="关闭"
                    className="grid size-9 place-items-center rounded-full text-ink-soft hover:bg-paper-3 hover:text-ink"
                    title="关闭"
                  >
                    <X className="size-4" />
                  </button>
                </div>
                <div className="mt-4 space-y-2">
                  <button
                    onClick={() => purchasePass("DAY", true)}
                    disabled={purchasingPass !== ""}
                    className="w-full rounded-xl bg-vermilion py-2.5 text-sm font-semibold text-paper transition-colors hover:bg-vermilion-deep disabled:opacity-50"
                  >
                    {purchasingPass === "DAY"
                      ? "开通中..."
                      : `开通 24 小时畅享（${passInfo?.dayPricePoints ?? 40} 点）`}
                  </button>
                  <button
                    onClick={() => {
                      setPrecheckOpen(false);
                      start(false);
                    }}
                    className="w-full rounded-xl bg-paper-3 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-vermilion-wash"
                  >
                    只再付 {namingPrice} 点，生成这一批
                  </button>
                  <details className="rounded-xl bg-paper-2 p-3">
                    <summary className="cursor-pointer list-none text-xs font-medium text-ink-soft">
                      其他方式
                    </summary>
                    <button
                      onClick={() => purchasePass("MONTH", true)}
                      disabled={purchasingPass !== ""}
                      className="mt-3 w-full rounded-xl bg-ink py-2.5 text-sm font-semibold text-paper disabled:opacity-50"
                    >
                      {purchasingPass === "MONTH"
                        ? "开通中..."
                        : `包月畅享（${passInfo?.monthPricePoints ?? 100} 点）`}
                    </button>
                  </details>
                </div>
                {passErr ? (
                  <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">
                    {passErr}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {poster ? (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
              onClick={() => setPoster(null)}
            >
              <div
                className="ink-in max-h-[92vh] w-full max-w-sm overflow-hidden rounded-2xl bg-white p-4"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold">
                    {poster.decided ? "家里选定" : "起名海报"} · {poster.name}
                  </p>
                  <button
                    onClick={() => setPoster(null)}
                    aria-label="关闭"
                    className="grid size-9 place-items-center rounded-full text-ink-soft hover:bg-paper-3 hover:text-ink"
                    title="关闭"
                  >
                    <X className="size-4" />
                  </button>
                </div>
                <img
                  src={poster.url}
                  alt={`起名海报 ${poster.name}`}
                  className="mt-3 max-h-[64vh] w-full rounded-xl object-contain"
                />
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => {
                      const a = document.createElement("a");
                      a.download = `起名海报_${poster.name}.png`;
                      a.href = poster.url;
                      a.click();
                      track("poster_download", { name: poster.name });
                    }}
                    className="flex-1 rounded-xl bg-ink py-2.5 text-sm font-semibold text-paper"
                  >
                    下载图片
                  </button>
                  {typeof navigator !== "undefined" && "share" in navigator ? (
                    <button
                      onClick={async () => {
                        track("poster_share", { name: poster.name });
                        // 海报分享同样计入「首次分享得点」——分享动作已发生，先上报再说
                        void claimShareTask();
                        try {
                          const blob = await (await fetch(poster.jpg)).blob();
                          const file = new File([blob], `起名海报_${poster.name}.jpg`, {
                            type: "image/jpeg",
                          });
                          if (navigator.canShare?.({ files: [file] })) {
                            await navigator.share({
                              files: [file],
                              title: `起名海报 ${poster.name}`,
                            });
                          } else {
                            await navigator.share({
                              title: poster.decided ? `家里选定 · ${poster.name}` : `起名海报 ${poster.name}`,
                              text: poster.decided
                                ? `我们定了「${poster.name}」${poster.source ? `，出自${poster.source}` : ""}`
                                : `为「${poster.name}」生成的起名海报`,
                              url: withAttribution("https://name.duimai.net/naming", shareSrcTag()),
                            });
                          }
                        } catch {
                          /* 用户取消或浏览器不支持 */
                        }
                      }}
                      className="flex-1 rounded-xl bg-vermilion py-2.5 text-sm font-semibold text-paper"
                    >
                      分享
                    </button>
                  ) : null}
                </div>
                <p className="mt-2 text-center text-xs text-ink-soft">
                  长按图片也可保存或转发（手机端）
                </p>
              </div>
            </div>
          ) : null}
          {posterBusy ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim">
              <p className="rounded-xl bg-paper px-5 py-3 text-sm text-ink">海报生成中…</p>
            </div>
          ) : null}

          {/* 常见问题（与 head 的 FAQPage 结构化数据同一份，GEO 可引用；生成中隐藏避免手机端停留在底部 FAQ） */}
          {!loading ? (
            <section className="ink-in mt-11">
              <h2 className="text-lg font-semibold tracking-wide">常见问题</h2>
              <div className="mt-4 space-y-3">
                {NAMING_FAQ.map((f) => (
                  <div key={f.q} className="rounded-2xl bg-white p-5">
                    <p className="text-sm font-semibold">{f.q}</p>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-soft text-pretty">{f.a}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </AppShell>
  );
}

function NameCardView({
  c,
  picking,
  picked,
  onPick,
  wuge,
  compareMode = false,
  compareChecked = false,
  onCompare,
  onListen,
  onPoster,
  onDecide,
  onShortlist,
  shortlisted = false,
  onDislike,
  xiPrimary,
  preview = false,
}: {
  c: NameCardData;
  picking: boolean;
  picked: boolean;
  onPick: () => void;
  wuge: { label: string; value?: number }[];
  compareMode?: boolean;
  compareChecked?: boolean;
  onCompare?: () => void;
  onListen?: () => void;
  onPoster?: () => void;
  onDecide?: () => void;
  onShortlist?: () => void;
  shortlisted?: boolean;
  onDislike?: () => void;
  xiPrimary?: string;
  /** 免登录预览卡：五维结论与详情未下发，隐藏亮点条避免显示成「数理顺畅 -」这类空结论 */
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [ctxData, setCtxData] = useState<CitationContext | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  // 名字 = 姓(1~2字) + 名;charElements 对应名字部分
  const givenStart = Math.max(1, c.name.length - (c.charElements?.length || 2));
  const chars = useMemo(
    () =>
      c.name
        .slice(givenStart)
        .split("")
        .map((ch, i) => ({ ch, el: c.charElements?.[i] || "" })),
    [c, givenStart],
  );

  // P1 亮点条：五维各留一词一分的结论，次要明细全部折叠进详情
  const wugeVerdict = c.wugeWarning ? "偏弱" : "顺畅";
  const classicVerdict = c.originalCouplet
    ? "藏名一联"
    : c.sameClassicSource
      ? "同出一联"
      : c.charCitations?.length
        ? "字字有典"
        : c.classicCitation
          ? "有典可循"
          : "暂无出处";
  const classicGold = c.sameClassicSource === true;
  const highlights = [
    {
      label: "五行喜用",
      value: c.dimensionScores?.bazi != null ? String(c.dimensionScores.bazi) : "-",
      dot: ELEMENT_DOT[xiPrimary || ""] || "bg-ink-faint",
      cls: "text-ink-soft",
    },
    {
      label: "数理",
      value: wugeVerdict,
      dot: c.wugeWarning ? "bg-amber-600" : "bg-emerald-600",
      cls: c.wugeWarning ? "text-amber-800 bg-amber-50" : "text-emerald-800 bg-emerald-50",
    },
    {
      label: "音律",
      value: c.dimensionScores?.phonetics != null ? String(c.dimensionScores.phonetics) : "-",
      dot: "bg-vermilion",
      cls: "text-ink-soft",
    },
    {
      label: "文化",
      value: classicVerdict,
      dot: classicGold ? "bg-amber-600" : "bg-ink-faint",
      cls: classicGold ? "text-amber-800 bg-amber-50" : "text-ink-soft",
    },
    {
      label: "谐音",
      value: c.homophoneSafe === false ? "需留意" : "安全",
      dot: c.homophoneSafe === false ? "bg-vermilion" : "bg-emerald-600",
      cls: c.homophoneSafe === false ? "text-vermilion-deep bg-vermilion-wash" : "text-ink-soft",
    },
  ];
  const toggleDetails = () => {
    if (!open) track("card_expand", { name: c.name });
    setOpen(!open);
  };

  // 出处上下文（V155）：引文可点 → 展开同书同篇 seq±2 原句窗口
  const openContext = async (citation: string) => {
    if (!citation) return;
    setCtxLoading(true);
    setCtxData(null);
    track("citation_context", { name: c.name });
    try {
      const res = await get<CitationContext>(
        `/api/v1/naming/citation-context?text=${encodeURIComponent(citation)}`,
      );
      setCtxData(res);
    } catch {
      setCtxData({ sentences: [], book: "", chapter: "未收录上下文（原创联或条目库外引文）" });
    } finally {
      setCtxLoading(false);
    }
  };

  return (
    <section
      className={`group relative rounded-2xl p-5 transition-colors ${c.recommended ? "border-t-4 border-amber-600 bg-white" : "bg-white"} ${picking ? "cursor-pointer hover:bg-vermilion-wash" : ""}`}
      onClick={picking ? onPick : undefined}
    >
      {c.recommended ? (
        <span className="absolute -top-2.5 left-4 rounded-full bg-amber-700 px-2.5 py-0.5 text-[11px] font-semibold text-amber-50">
          首选方案
        </span>
      ) : null}
      {compareMode ? (
        <button
          type="button"
          aria-label={compareChecked ? "取消对比" : "加入对比"}
          aria-pressed={!!compareChecked}
          onClick={(e) => {
            e.stopPropagation();
            onCompare?.();
          }}
          className={`absolute right-3.5 top-3.5 z-10 grid size-6 place-items-center rounded-full text-[11px] ${compareChecked ? "bg-ink text-paper" : "bg-paper-3 text-ink-soft"}`}
        >
          {compareChecked ? "✓" : ""}
        </button>
      ) : null}
      {picking ? (
        <button
          type="button"
          aria-label={picked ? "取消选择这个名字" : "选择这个名字"}
          aria-pressed={!!picked}
          onClick={(e) => {
            e.stopPropagation();
            onPick?.();
          }}
          className={`absolute top-3 left-3 grid size-8 place-items-center rounded-full text-xs ${
            picked ? "bg-vermilion text-paper" : "bg-paper-3 text-ink-soft"
          }`}
        >
          {picked ? "✓" : ""}
        </button>
      ) : null}

      <div className={`flex flex-wrap items-center gap-3 ${picking ? "pl-8" : ""}`}>
        <div className="flex items-end gap-1.5">
          {c.name.split("").map((ch, i) => {
            const gi = i - givenStart;
            const el = gi >= 0 ? chars[gi]?.el : "";
            return (
              <span key={i} className="relative">
                <span className="font-seal text-4xl leading-none text-ink">{ch}</span>
                {el ? (
                  <span
                    className={`absolute -top-1 -right-2.5 rounded px-1 text-[11px] leading-4 ${
                      c.recommended
                        ? ELEMENT_CLS[el] || "bg-ink text-paper"
                        : ELEMENT_SOFT[el] || "bg-paper-3 text-ink-soft"
                    }`}
                  >
                    {ELEMENT_ZH[el] || ""}
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <p className="text-xs tracking-wide text-ink-soft">
          {c.pinyin}
          {pingzeOf(c.tones) ? (
            <span className="ml-1.5 rounded bg-paper-3 px-1.5 py-0.5 text-xs text-ink-faint">
              {pingzeOf(c.tones)}
            </span>
          ) : null}
        </p>
        {c.twinGender ? (
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${c.twinGender === "M" ? "bg-sky-50 text-sky-700" : c.twinGender === "F" ? "bg-rose-50 text-rose-700" : "bg-paper-3 text-ink-soft"}`}
          >
            {c.twinGender === "M" ? "男宝" : c.twinGender === "F" ? "女宝" : "宝宝"}
          </span>
        ) : null}
        {c.commonNameIndex ? (
          <span
            title={`该名在近年常见名榜单中的估算档位（${c.commonNameIndex}）：同班同学撞名概率偏高。基于公开榜单估算，非户籍重名实数`}
            className="rounded bg-paper-3 px-1.5 py-0.5 text-xs text-ink-soft"
          >
            高频重名 · 估算
          </span>
        ) : null}
        {(c.clicheChars?.length || c.rareChars?.length) ? (
          <span className="flex flex-wrap items-center gap-1">
            {c.clicheChars?.length ? (
              <span
                title={`近年高频用字：${c.clicheChars.join("、")}（撞名率偏高，可斟酌）`}
                className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800"
              >
                高频字 {c.clicheChars.join("、")}
              </span>
            ) : null}
            {c.rareChars?.length ? (
              <span
                title={`低频（生僻倾向）用字：${c.rareChars.join("、")}（可能常被念错、打不出）`}
                className="rounded bg-paper-3 px-1.5 py-0.5 text-xs text-ink-soft"
              >
                生僻倾向 {c.rareChars.join("、")}
              </span>
            ) : null}
          </span>
        ) : null}
        {c.polyphoneNotes?.length ? (
          <p className="w-full text-xs leading-relaxed text-ink-faint">
            {c.polyphoneNotes.join("；")}
          </p>
        ) : null}
          {c.surnameSameSource ? (
            <span
              title={
                c.surnameCitation
                  ? `姓氏与名字同出一句或上下句：「${c.surnameCitation}」`
                  : "姓氏字与名字用字同出一句典籍原文，或同书同篇相邻两句"
              }
              className="inline-flex items-center gap-1 rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-semibold text-vermilion-deep"
            >
              ✧ 姓名同出典籍
            </span>
          ) : c.syntaxReading ? (
          <span
            title="姓氏与名连读构成主谓/动宾诗意句式（如 叶知秋 · 一叶知秋）"
            className="inline-flex items-center gap-1 rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-medium text-vermilion-deep"
          >
            ✧ 诗联成句
          </span>
        ) : null}
      </div>

      {c.recommended || c.recommendReason ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {c.recommended ? (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold text-vermilion-deep">
              <span className="size-1.5 rounded-full bg-vermilion" />
              推荐{typeof c.recommendScore === "number" ? ` ${c.recommendScore}` : ""}
            </span>
          ) : null}
          {c.recommendReason ? (
            <span className="whitespace-nowrap text-ink-faint">
              {c.recommended ? "· " : ""}
              {c.recommendReason}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* P1 亮点条：一词结论，点击展开详情；移动端横向滚动（预览卡无评分数据，不渲染空结论） */}
      {!preview ? (
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5 text-[11px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {highlights.map((h) => (
            <button
              key={h.label}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!open) toggleDetails();
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full bg-paper-3 px-2.5 py-1 transition-colors hover:bg-vermilion-wash ${h.cls}`}
            >
              <span className={`size-1.5 rounded-full ${h.dot}`} />
              {h.label}
              <span className="font-semibold tabular-nums">{h.value}</span>
            </button>
          ))}
        </div>
      ) : null}

      {/* 环 1 回流：名字命中灵感库 → 徽章链回 /names（深链该名字搜索） */}
      {c.goodNameHit ? (
        <Link
          to="/names"
          search={{ keyword: c.name.slice(1) }}
          onClick={(e) => e.stopPropagation()}
          title="名字命中名字灵感库（人工甄别的好名字清单）"
          className="mt-2 inline-flex items-center gap-1 rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-medium text-vermilion-deep transition-colors hover:bg-paper-3"
        >
          ✦ 灵感库同款 · 点击查看
        </Link>
      ) : null}

      {/* 姓+名整体搭配结论（后端姓氏融合：确定性侧算好，或用模型给的姓氏说明） */}
      {c.surnameNote ? (
        <p className="mt-2 text-xs leading-relaxed text-ink-faint">
          <span className="text-ink-soft">姓+名 ·</span> {c.surnameNote}
        </p>
      ) : null}

      {c.charCitations?.length ? (
        <div className="mt-3 space-y-2">
          {c.originalCouplet ? (
            <span
              title="两字未能同出真实典籍，已按鹤顶格原创藏名联：一字居上句之首、一字居下句之首"
              className="inline-flex items-center gap-1 rounded-full bg-paper-3 px-2 py-0.5 text-[11px] font-medium text-ink-soft"
            >
              <PenLine aria-hidden className="size-3" />
              藏名一联 · 原创嵌名
            </span>
          ) : c.sameClassicSource ? (
            (() => {
              const citeText = Array.from(new Set(c.charCitations!.map((cc) => cc.citation))).join(
                "",
              );
              const form = resolveCitationForm(
                c.traceKind,
                citeText,
                c.charCitations!.map((cc) => cc.char),
              );
              const badge = form ? FORM_BADGE[form] : null;
              return (
                <span
                  title={badge ? badge.hint : "两字同出一典（同句或同联上下句），逐字校验通过"}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                >
                  {badge ? `✦ ${badge.text}` : "✦ 同出一联 · 字字有典"}
                </span>
              );
            })()
          ) : (
            <span
              title="校验规则：每字引文正文均包含该字，出处核验通过"
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-800"
            >
              ✓ 字字有典 · 已校验
            </span>
          )}
          {(c.sameClassicSource || c.originalCouplet) && c.charCitations.length >= 2 ? (
            // 同典/藏名联：整联一次展示（上下句分行），名字用字高亮
            <div className="rounded-xl p-3 bg-paper-3">
              <div className="flex items-center gap-1.5">
                {c.charCitations.map((cc) => (
                  <span
                    key={cc.char}
                    className="grid size-6 place-items-center rounded-full bg-vermilion-wash text-xs font-semibold text-vermilion-deep"
                  >
                    {cc.char}
                  </span>
                ))}
                {c.classicMeaning ? (
                  <span className="ml-1 text-xs text-ink-faint">「{c.classicMeaning}」</span>
                ) : null}
              </div>
              {Array.from(new Set(c.charCitations.map((cc) => cc.citation))).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openContext(t);
                  }}
                  title="查看出处上下文（同篇原句）"
                  className="mt-1.5 block w-full text-left text-sm leading-loose text-ink hover:text-vermilion-deep"
                >
                  {highlightNameChars(
                    t,
                    c.charCitations!.map((cc) => cc.char),
                  )}
                </button>
              ))}
              {c.charCitations[0].source ? (
                <p className="mt-1 text-xs font-medium text-vermilion-deep">
                  「{c.charCitations[0].source}」
                </p>
              ) : null}
              {c.originalCouplet ? (
                <p className="mt-1 text-xs text-ink-faint">原创藏名联，非典籍原文</p>
              ) : null}
            </div>
          ) : (
            c.charCitations.map((cc) => (
              <div
                key={cc.char + cc.citation}
                className="flex items-start gap-2 rounded-xl bg-paper-3 p-3"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-vermilion-wash text-xs font-semibold text-vermilion-deep">
                  {cc.char}
                </span>
                <div className="min-w-0">
                  {cc.source ? (
                    <p className="text-xs font-medium text-vermilion-deep">「{cc.source}」</p>
                  ) : null}
                  <p className="mt-0.5 text-sm leading-relaxed text-ink-soft">
                    {highlightNameChars(cc.citation, [cc.char])}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      ) : c.classicCitation ? (
        <div className="mt-3 rounded-xl bg-paper-3 p-3">
          {c.surnameSameSource && c.surnameCitation ? (
            /* 姓名同出（同句或上下句）：含姓氏字的原文单独展示（姓+名字用字都在引文里） */
            <div className="mb-2 rounded-lg border border-vermilion/20 bg-vermilion-wash/60 px-2.5 py-2">
              <p className="text-[11px] font-medium text-vermilion-deep">姓名同出（同句或上下句）</p>
              <p className="mt-0.5 text-sm leading-relaxed text-ink">「{c.surnameCitation}」</p>
            </div>
          ) : null}
          {c.classicVerified ? (
            <span
              title="校验规则：引文正文包含名字用字，出处核验通过"
              className="mb-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
            >
              ✓ 已校验 · 引文含名
            </span>
          ) : null}
          {c.classicSource ? (
            <p className="text-xs font-medium text-vermilion-deep">「{c.classicSource}」</p>
          ) : null}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openContext(c.classicCitation!);
            }}
            title="查看出处上下文（同篇原句）"
            className="mt-1 block w-full text-left text-sm leading-relaxed text-ink-soft hover:text-vermilion-deep"
          >
            {c.classicCitation}
          </button>
          {c.classicMeaning ? (
            <p className="mt-1 text-sm text-ink-faint">「{c.classicMeaning}」</p>
          ) : null}
        </div>
      ) : null}

      {/* P1 折叠详情：五维评分 / 五格三才 / 方言 / 音律 / 字义全部收纳于此 */}
      {open ? (
        <div className="mt-3 space-y-3 rounded-xl bg-paper-3 p-3">
          {c.dimensionScores && Object.keys(c.dimensionScores).length ? (
            <div className="flex items-center gap-4 text-ink-soft">
              <div className="shrink-0 text-vermilion-deep">
                <DimRadar scores={c.dimensionScores} size={130} />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                {DIM_LABELS.map(([k, label]) => {
                  const v = Math.min(100, Math.max(0, c.dimensionScores?.[k] ?? 60));
                  return (
                    <div key={k} className="flex items-center gap-2">
                      <span className="w-14 shrink-0 text-xs text-ink-soft">{label}</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded bg-paper-3">
                        <div
                          className="h-full rounded bg-vermilion-deep"
                          style={{ width: `${v}%` }}
                        />
                      </div>
                      <span className="w-7 text-right text-[11px] font-semibold tabular-nums text-ink-soft">
                        {v}
                      </span>
                    </div>
                  );
                })}
                {c.fusionNote ? (
                  <p className="flex items-start gap-1.5 pt-0.5 text-sm leading-relaxed text-ink-soft">
                    <Scale aria-hidden className="mt-0.5 size-3 shrink-0" />
                    {c.fusionNote}
                  </p>
                ) : null}
                {c.wugeWarning ? (
                  <p className="text-sm leading-relaxed text-amber-700">· {c.wugeWarning}</p>
                ) : null}
                {c.zodiacHits?.note ? (
                  <p className="flex items-start gap-1.5 pt-0.5 text-sm leading-relaxed text-ink-soft">
                    <PawPrint aria-hidden className="mt-0.5 size-3 shrink-0" />
                    {c.zodiacHits.note}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {wuge.length || c.sanCai ? (
            <div className="flex flex-wrap items-center gap-3">
              {wuge.length ? (
                <div className="grid flex-1 grid-cols-5 gap-1.5">
                  {wuge.map((g) => (
                    <div key={g.label} className="rounded-lg bg-paper-3 py-1.5 text-center">
                      <p className="text-sm font-semibold tabular-nums">
                        {g.value}
                        <span className="text-[11px] font-normal text-ink-soft">画</span>
                      </p>
                      <p className="text-xs text-ink-soft">{g.label}</p>
                    </div>
                  ))}
                </div>
              ) : null}
              {c.sanCai ? (
                <div className="flex items-center gap-1.5 text-xs text-ink-soft">
                  <span>三才</span>
                  {c.sanCai.split("").map((ch, i) => (
                    <span key={i} className="rounded bg-paper-3 px-1.5 py-0.5">
                      {ch}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {c.phoneticNotes?.length ? (
            <div className="flex flex-wrap gap-1">
              {c.phoneticNotes.map((n) => (
                <span
                  key={n}
                  className="rounded bg-vermilion-wash px-1.5 py-0.5 text-[11px] text-vermilion-deep"
                >
                  {n}
                </span>
              ))}
            </div>
          ) : null}

          {(() => {
            if (c.dialectCheckPassed === undefined) return null;
            if (!c.dialectCheckPassed) {
              // 明细内联：哪种方言、什么谐音，不再只给一句话
              const blocked = (c.dialectChecks ?? []).filter(
                (d) => d.status === "blocked" || d.status === "skipped",
              );
              return (
                <div className="text-xs leading-relaxed text-vermilion-deep">
                  <p>方言谐音检测存在风险提示</p>
                  {blocked.length ? (
                    <ul className="mt-0.5 list-none space-y-0.5 text-ink-soft">
                      {blocked.map((d) => (
                        <li key={d.dialect}>
                          {d.dialect}：{d.status === "blocked" ? d.note || "存在风险谐音" : "数据建设中，未覆盖"}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            }
            const passedCount = (c.dialectChecks ?? []).filter((d) => d.status === "passed").length;
            // 无方言数据通过（0 条）时不显示，避免「+ 0 方言」的空洞表述
            if (passedCount === 0) return null;
            return (
              <p className="text-xs text-amber-700">
                已通过普通话 + {passedCount} 方言谐音检测
              </p>
            );
          })()}

          {c.wuxingAnalysis ? (
            <p className="pt-2 text-sm leading-relaxed text-ink-soft">
              <span className="mr-1 font-medium text-ink">字义详解</span>
              {c.wuxingAnalysis}
            </p>
          ) : null}
        </div>
      ) : null}

      {onDecide ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDecide();
          }}
          className="mt-3 w-full rounded-xl bg-vermilion py-2.5 text-sm font-semibold text-paper transition-colors hover:bg-vermilion-deep"
        >
          就定这个
        </button>
      ) : null}

      {/* P2 操作组：图标化常驻（试听 / 海报 / 收藏 / 详情） */}
      <div className="mt-3 flex items-center justify-between gap-2">
        {c.homophoneSafe === false ? (
          <span className="flex min-w-0 items-start gap-1 text-xs leading-snug text-vermilion-deep">
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
            {c.safetyNote || "谐音需留意"}
          </span>
        ) : (
          <span className="text-xs text-ink-faint">✓ 谐音安全</span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <a
            href={`/name-eval?x=${encodeURIComponent(c.name.slice(0, givenStart))}&m=${encodeURIComponent(c.name.slice(givenStart))}`}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            title="用「名字评测」独立复核（免登录，可分享）"
            aria-label="用名字评测独立复核"
            className="grid size-9 place-items-center rounded-full bg-paper-3 text-ink-soft transition-colors hover:bg-vermilion-wash hover:text-vermilion-deep"
          >
            <ClipboardCheck aria-hidden className="size-4" />
          </a>
          {onListen ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onListen();
              }}
              title="读音试听（连读两遍）"
              aria-label="读音试听"
              className="grid size-9 place-items-center rounded-full bg-paper-3 text-ink-soft transition-colors hover:bg-vermilion-wash hover:text-vermilion-deep"
            >
              <Volume2 aria-hidden className="size-4" />
            </button>
          ) : null}
          {onPoster ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onPoster();
              }}
              title="生成海报"
              aria-label="生成海报"
              className="grid size-9 place-items-center rounded-full bg-paper-3 text-ink-soft transition-colors hover:bg-vermilion-wash hover:text-vermilion-deep"
            >
              <ImageIcon aria-hidden className="size-4" />
            </button>
          ) : null}
          {onShortlist ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onShortlist();
              }}
              title={shortlisted ? "移出短名单" : "收藏到短名单"}
              aria-label={shortlisted ? "移出短名单" : "收藏到短名单"}
              aria-pressed={!!shortlisted}
              className={`grid size-9 place-items-center rounded-full transition-colors ${shortlisted ? "bg-vermilion text-paper" : "bg-paper-3 text-ink-soft hover:bg-vermilion-wash hover:text-vermilion-deep"}`}
            >
              <Heart aria-hidden className={`size-4 ${shortlisted ? "fill-current" : ""}`} />
            </button>
          ) : null}
          {!preview ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleDetails();
              }}
              className="inline-flex h-9 items-center gap-1 rounded-full bg-paper-3 px-3 text-[11px] text-ink hover:bg-vermilion-wash transition-colors hover:text-vermilion-deep"
            >
              {open ? "收起详情 ▴" : "评分 · 数理 · 字义 ▾"}
            </button>
          ) : null}
          {onDislike ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDislike();
              }}
              title="不感兴趣：从本批移除，之后生成也不再推荐这个名"
              aria-label="不感兴趣"
              className="grid size-9 place-items-center rounded-full bg-paper-3 text-ink-faint transition-colors hover:bg-paper-3 hover:text-ink-soft"
            >
              <ThumbsDown aria-hidden className="size-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 出处上下文弹层（V155）：同书同篇原句窗口，命中行朱红高亮 */}
      {ctxLoading || ctxData ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-scrim px-4"
          onClick={() => {
            setCtxData(null);
            setCtxLoading(false);
          }}
        >
          <div
            className="max-h-[70vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-seal text-lg leading-none text-ink">
                {ctxData?.book
                  ? `${ctxData.book}${ctxData.chapter ? ` · ${ctxData.chapter}` : ""}`
                  : "出处上下文"}
              </p>
              <button
                onClick={() => {
                  setCtxData(null);
                  setCtxLoading(false);
                }}
                className="grid size-7 place-items-center rounded-full bg-paper-3 text-ink-soft"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
            {ctxLoading ? (
              <p className="mt-6 text-center text-sm text-ink-faint">正在回查典籍原文…</p>
            ) : (ctxData?.sentences?.length ?? 0) > 0 ? (
              <div className="mt-3 space-y-2">
                {ctxData!.sentences!.map((s) => (
                  <p
                    key={s.seq}
                    className={`rounded-lg px-3 py-2 text-sm leading-loose ${s.hit ? "bg-vermilion-wash font-medium text-vermilion-deep" : "text-ink-soft"}`}
                  >
                    {s.text}
                  </p>
                ))}
                <p className="pt-1 text-center text-xs text-ink-faint">
                  同书同篇 · 句序前后各二句
                </p>
              </div>
            ) : (
              <p className="mt-6 text-center text-sm text-ink-faint">
                {ctxData?.chapter || "未收录上下文"}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
