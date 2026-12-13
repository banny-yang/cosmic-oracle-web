import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppShell, BrandMark } from "@/components/app-shell";
import { HeroBanner } from "@/components/hero-banner";
import { FestivalHero } from "@/components/festival-hero";
import { get } from "@/lib/api";
import { fetchFestival } from "@/lib/festival";
import { track } from "@/lib/track";
import { SEAL_FONT_PRELOAD } from "@/lib/head-links";

export const Route = createFileRoute("/")({
  component: Index,
  // 节日营销 1.5 秒兜底：窗口内且已传素材才整图替换 Hero，否则首页保持默认轮播。
  // 信任数据 3 秒兜底：爬虫快照直接看到真实数字，超时则客户端再补一次。
  loader: async () => {
    const [festival, social] = await Promise.all([
      Promise.race([
        fetchFestival(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]),
      get<SocialProof>("/api/v1/stats/social-proof", {}, { auth: false, timeoutMs: 3000 }).catch(
        () => null,
      ),
    ]);
    return { festival, social };
  },
  head: () => ({
    links: [{ rel: "canonical", href: "https://name.duimai.net/" }, SEAL_FONT_PRELOAD],
    meta: [
      { title: "对脉名鉴 · 起名与姓名文化参考" },
      {
        name: "keywords",
        content: "宝宝起名,在线起名,诗经楚辞起名,生辰五行起名,姓名共振,名字测分,五格数理,起名工具",
      },
      { property: "og:url", content: "https://name.duimai.net/" },
      {
        name: "description",
        content:
          "一次生成 10 个有出处的名字，发到家庭群，投票一起定。按生辰喜用与五格数理，从典籍中取字，引文可回查原文。",
      },
      { property: "og:title", content: "对脉名鉴 · 好名字,有出处、有数理、有温度" },
      {
        property: "og:description",
        content: "一次生成 10 个有出处的名字，发到家庭群，投票一起定。",
      },
    ],
  }),
});

/* ───────── 数据 ───────── */

interface SocialProof {
  todayCount?: number;
  namingFamilies?: number;
  avgMinutes?: number;
  feed?: { type: string; text: string; minutesAgo: number }[];
}

const faqs = [
  {
    q: "对脉名鉴是什么？",
    a: "对脉名鉴（name.duimai.net）是中文起名与姓名文化 Web 应用，浏览器直接使用无需下载。主路径是宝宝起名：一次 10 个有出处的名字，发到家庭群投票一起定。姓名共振在名字文化里；缘分、合婚、六爻、奇门收在「更多工具」。起名引擎基于 118 万句典籍语料，引文可回查古籍原文，内容仅供文化参考。",
  },
  {
    q: "名字是怎么生成的？",
    a: "按出生信息完成真太阳时校正与喜用五行判定后，从候选字库筛选并参考《诗经》《楚辞》、唐诗宋词、宋诗宋文等典籍推演组合，再经五格数理与谐音安全核验，按推荐指数排序呈现。内容由算法基于传统文化整理，仅供文化参考。",
  },
  {
    q: "起名为什么要做真太阳时校正？",
    a: "钟表时间是行政区划时区时间，真太阳时按出生地经度修正得到当地真实太阳时刻，八字排盘的时柱才准确，喜用神判定才可靠——这是选字五行依据的第一步。",
  },
  {
    q: "名字的出处可信吗？",
    a: "每个荐名都标注典籍原文与出处（诗经、楚辞、唐诗、宋词、宋诗、宋文、魏晋文、战国策、山海经、水经注、本草纲目等），后端对引文做原文回查校验，拼接式引用会被判废，出处可以在生成结果里逐条核对。",
  },
  {
    q: "有没有现成的好名字可以直接看？",
    a: "有。名字灵感库（网页版路径 /names，免费浏览）收录 2900 多个好名字，按气质风格、性别、五行与典籍出处筛选，每个名字附拼音、出处原句与意蕴，挑中哪个就能按同款风格生成完整方案。",
  },
  {
    q: "起名怎么收费？",
    a: "首次起名免费看 3 个精选名字。解锁这一份按页面标明的点数扣减，1 点 = 1 元。也可以把名字发给家人投票，达标后免费看完整报告。人已经在手机浏览器里时，点「打开微信继续」完成充值，付完回到网页即可；电脑上再用手机微信扫码。点数与小程序通用。",
  },
  {
    q: "网页端和小程序数据互通吗？",
    a: "完全互通。用同一手机号或微信登录，解析记录、购买点数与解锁内容在网页端和小程序（对脉名鉴）间同步；网页端可用点数直接生成报告，充值在小程序内完成。",
  },
  {
    q: "会不会重名或出现生僻字？",
    a: "候选字库经过筛选，支持指定用字与避用字（如长辈名讳），并可勾选风格与典籍偏好；组合时会校验音律与谐音，减少拗口与歧义。",
  },
  {
    q: "内容可信度如何？",
    a: "对脉名鉴是姓名文化参考工具：字义、出处与数理均基于传统文化与公开典籍整理，仅供文化参考与娱乐，不构成任何决策依据。",
  },
];

const namingSearch = {
  prefer: undefined,
  x: undefined,
  src: undefined,
  g: undefined,
  cat: undefined,
  book: undefined,
};

/** 首页静态示例（展示用，非真实用户数据） */
const sample = {
  name: "沈清嘉",
  pinyin: "shěn qīng jiā",
  chars: [
    { ch: "清", meaning: "水清而明，喻品性澄澈" },
    { ch: "嘉", meaning: "美善吉祥，寓德行温厚" },
  ],
  source: "「重湖叠巘清嘉」—— 宋 · 柳永《望海潮》。",
};

/** Hero 文案块：默认轮播下可见；节日整图下转 sr-only（h1 与简介保留在 DOM，SEO/无障碍不丢） */
function HeroCopy() {
  return (
    <div className="ink-in">
      <p className="text-xs tracking-[0.35em] text-vermilion-deep uppercase">
        新中式 · 起名文化
      </p>
      <h1 className="mt-4 max-w-[22ch] text-3xl leading-tight font-semibold text-balance min-[360px]:text-4xl md:text-5xl">
        好名字，有出处、有数理、有温度
      </h1>
      <p className="mt-4 max-w-[52ch] text-sm leading-relaxed text-ink-soft text-pretty md:text-base">
        一次生成 10 个有出处的名字，发到家庭群，投票一起定。按生辰喜用与五格数理从典籍取字，出处可以回查原文。
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link
          to="/naming"
          search={namingSearch}
          onClick={() => track("home_cta_click", { where: "hero" })}
          className="rounded-2xl bg-vermilion px-7 py-3 text-base font-semibold text-paper transition-colors hover:bg-vermilion-deep"
        >
          开始为TA起名
        </Link>
        <a
          href="#sample"
          className="rounded-2xl bg-paper-3 px-7 py-3 text-base font-medium text-ink transition-colors hover:bg-vermilion-wash"
        >
          先看示例
        </a>
      </div>
    </div>
  );
}

function Index() {
  const { festival, social: socialInitial } = Route.useLoaderData();
  const [social, setSocial] = useState<SocialProof | null>(socialInitial);
  const [namingPrice, setNamingPrice] = useState(10);

  useEffect(() => {
    track("home_view");
    get<{ featureCode: string; price: number }[]>(
      "/api/v1/plans/features",
      {},
      { auth: false, timeoutMs: 6000 },
    )
      .then((list) => {
        const row = (Array.isArray(list) ? list : []).find((it) => it?.featureCode === "BABY_NAMING");
        if (row && typeof row.price === "number") setNamingPrice(row.price);
      })
      .catch(() => {});
  }, []);

  // 信任数据：loader 已 SSR 直出；loader 超时/失败（null）时客户端补拉一次，仍失败静默隐藏
  useEffect(() => {
    if (socialInitial) return;
    get<SocialProof>("/api/v1/stats/social-proof", {}, { auth: false, timeoutMs: 6000 })
      .then(setSocial)
      .catch(() => {});
  }, [socialInitial]);

  const fmt = (n?: number) =>
    n == null ? "" : n >= 10000 ? (n / 10000).toFixed(1) + " 万" : String(n);

  return (
    <>
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              name: "对脉名鉴",
              url: "https://name.duimai.net",
              logo: "https://name.duimai.net/brand-logo.png",
            },
            {
              "@type": "WebSite",
              name: "对脉名鉴",
              url: "https://name.duimai.net",
              inLanguage: "zh-CN",
            },
            {
              "@type": "WebApplication",
              name: "对脉名鉴",
              url: "https://name.duimai.net",
              applicationCategory: "LifestyleApplication",
              operatingSystem: "Web",
              description:
                "中文起名与姓名文化 Web 应用：宝宝起名（典籍语料 + 真太阳时 + 喜用神 + 五格数理）、姓名解析、八字合婚、六爻与奇门，网页直接使用。",
              inLanguage: "zh-CN",
              featureList: [
                "宝宝起名：一次 10 个有出处的名字，引文回查原文",
                "亲友投票一起定名",
                "真太阳时校正与五格数理",
                "名字灵感库免费浏览",
              ],
            },
            {
              "@type": "DefinedTerm",
              name: "真太阳时",
              description:
                "真太阳时是按出生地经度修正钟表时间得到的当地真实太阳时刻；八字排盘以其定时柱，比行政区划时区时间更准确。",
              inDefinedTermSet: { "@type": "DefinedTermSet", name: "起名与命理术语", url: "https://name.duimai.net/baike" },
            },
            {
              "@type": "DefinedTerm",
              name: "喜用神",
              description:
                "喜用神指八字中对日主最有补益作用的五行，由日主旺衰与调候需求判定，是传统起名选字的五行依据。",
              inDefinedTermSet: { "@type": "DefinedTermSet", name: "起名与命理术语", url: "https://name.duimai.net/baike" },
            },
          ],
        }),
      }}
    />
    <AppShell
      banner={
        /* 节日窗口内且已传素材 → 整图成品替换轮播；否则默认轮播（children 即 h1 与简介，两种形态下都保留在 DOM） */
        festival ? (
          <FestivalHero data={festival}>
            <HeroCopy />
          </FestivalHero>
        ) : (
          <HeroBanner>
            <HeroCopy />
          </HeroBanner>
        )
      }
    >
      {/* 真实运营数字：0 与空都不展示 */}

      {/* 运营数据（banner 下方的过渡条）：有真实数字才渲染，0 值隐藏（「今日已生成 0 组」伤信任） */}
      {social && (social.todayCount || social.namingFamilies || social.avgMinutes) ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-ink-faint">
          {social.todayCount ? (
            <span>今日已生成 {fmt(social.todayCount)} 组方案</span>
          ) : null}
          {social.namingFamilies ? <span>累计服务 {fmt(social.namingFamilies)} 个家庭</span> : null}
          {social.avgMinutes ? <span>平均 {Math.round(social.avgMinutes)} 分钟出一批</span> : null}
        </div>
      ) : null}

      {social?.feed?.length ? (
        <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
          {social.feed.slice(0, 6).map((f, i) => (
            <span
              key={i}
              className="shrink-0 rounded-full bg-paper-3 px-3 py-1.5 text-xs text-ink-soft"
            >
              {f.text}
            </span>
          ))}
        </div>
      ) : null}

      <section id="sample" className="mt-8 scroll-mt-6">
        <h2 className="text-lg font-semibold">一张可以核对的名字</h2>
        <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-soft">
          下面是展示用的成品形态。出处写到篇目，可以自己回典籍馆核对，再决定要不要用同一路方法给自家宝宝起名。
        </p>
        <div className="mt-4 rounded-2xl bg-white p-5">
          <p className="font-seal text-4xl leading-none text-ink">{sample.name}</p>
          <p className="mt-2 text-sm tracking-wider text-ink-soft">{sample.pinyin}</p>
          <div className="mt-4 space-y-2 text-sm">
            {sample.chars.map((c) => (
              <p key={c.ch} className="flex gap-2">
                <span className="w-8 shrink-0 text-ink-faint">{c.ch}</span>
                <span>{c.meaning}</span>
              </p>
            ))}
          </div>
          <p className="mt-4 rounded-xl bg-paper-2 p-3 text-xs leading-relaxed text-ink-soft">
            {sample.source}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/dianji"
              className="text-xs font-medium text-vermilion-deep underline underline-offset-2"
            >
              到典籍馆核对这类出处
            </Link>
            <Link
              to="/naming"
              search={{
                prefer: undefined,
                x: undefined,
                src: "songci",
                g: undefined,
                cat: undefined,
                book: undefined,
              }}
              onClick={() => track("home_cta_click", { where: "sample" })}
              className="text-xs font-medium text-vermilion-deep underline underline-offset-2"
            >
              用宋词为宝宝起名
            </Link>
          </div>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-lg font-semibold">发到家庭群，投票一起定</h2>
        <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-soft">
          起名卡住的地方，常常是家里几个人各执一词。生成之后勾出喜欢的几个，一条链接发到家庭群。
        </p>
        <ol className="mt-4 grid gap-3 md:grid-cols-3">
          {(
            [
              ["勾", "从这一批里勾 3 到 5 个喜欢的名字"],
              ["发", "把投票链接发到家庭群，家人免登录就能投"],
              ["定", "票数达标后，这份报告里其余名字免费解锁"],
            ] as const
          ).map(([seal, text]) => (
            <li key={seal} className="flex gap-3 rounded-2xl bg-white p-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink font-seal text-base leading-none text-paper">
                {seal}
              </span>
              <p className="text-sm leading-relaxed text-ink-soft">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-12 rounded-2xl bg-white p-5">
        <h2 className="text-lg font-semibold">价格就这一句</h2>
        <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-ink-soft">
          第一次免费看 3 个名字。想马上看完这一份，{namingPrice} 点（1 点 = 1 元）。也可以把这 3 个发给家人投票，达标后免费看全部。同一晚反复换一批时，再看 24 小时畅享，点数在起名页写明。
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            to="/naming"
            search={namingSearch}
            onClick={() => track("home_cta_click", { where: "price" })}
            className="rounded-xl bg-ink px-5 py-2.5 text-sm font-medium text-paper transition-colors hover:bg-ink-soft"
          >
            开始为 TA 起名
          </Link>
          <Link
            to="/names"
            search={{ keyword: undefined }}
            onClick={() => track("home_cta_click", { where: "gallery" })}
            className="rounded-xl bg-paper-3 px-5 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-vermilion-wash"
          >
            还没有生辰，先逛名字灵感库
          </Link>
        </div>
      </section>


      {/* FAQ */}
      <section className="mt-12">
        <h2 className="text-lg font-semibold">常被问到的</h2>
        <div className="mt-4 space-y-3">
          {faqs.map((f) => (
            <details key={f.q} className="group rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">
                {f.q}
                <span className="text-ink-faint transition-transform group-open:rotate-45">＋</span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-ink-soft text-pretty">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* 底部 CTA */}
      <section className="ink-in d3 mt-12">
        <div className="flex flex-col items-center gap-6 rounded-2xl bg-ink p-8 text-center text-paper md:flex-row md:text-left">
          <div className="flex-1">
            <div className="flex items-center justify-center gap-3 md:justify-start">
              <BrandMark />
              <h2 className="max-w-[26ch] text-xl leading-snug font-semibold text-balance">
                名字是送给孩子的第一件礼物，值得慢慢挑
              </h2>
            </div>
            <Link
              onClick={() => track("home_cta_click", { where: "bottom" })}
              to="/naming"
              search={namingSearch}
              className="mt-5 block w-full max-w-xs rounded-2xl bg-vermilion py-3.5 text-center text-base font-semibold text-paper transition-colors hover:bg-vermilion-deep"
            >
              开始为TA起名
            </Link>
            <p className="mt-3 text-xs text-paper">第一次免费看 3 个名字 · 网页与小程序同一账号</p>
          </div>
        </div>
      </section>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "FAQPage",
                mainEntity: faqs.map((f) => ({
                  "@type": "Question",
                  name: f.q,
                  acceptedAnswer: { "@type": "Answer", text: f.a },
                })),
              },
              {
                "@type": "WebSite",
                name: "对脉名鉴",
                alternateName: "对脉名鉴 · 起名与姓名文化参考",
                url: "https://name.duimai.net",
                inLanguage: "zh-CN",
              },
              {
                "@type": "Organization",
                name: "成都米哈哈科技",
                url: "https://www.mihaha.com",
                logo: "https://name.duimai.net/brand-logo.png",
              },
            ],
          }),
        }}
      />
    </AppShell>
    </>
  );
}
