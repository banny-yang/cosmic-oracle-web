import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AppShell, PageHeader, BreadcrumbJsonLd, inputCls } from "@/components/app-shell";
import { get } from "@/lib/api";
import { sourceToCategory, categoryToExpectation } from "@/lib/gallery-signals";
import { TOP_SURNAMES, ZODIAC_SLUGS, currentZodiacSlug as currentZodiacByYear } from "@/lib/surnames";
import { SEAL_FONT_PRELOAD } from "@/lib/head-links";
import { hasDetailPage } from "@/lib/name-detail";
import { isSrcTag } from "@/lib/src-tag";
import { track } from "@/lib/track";

export const Route = createFileRoute("/names/")({
  component: NameGallery,
  // 环 1 回流深链：起名结果「灵感库同款」徽章带 ?keyword=名字 直达搜索；生肖页深链带 ?zodiac=ma
  validateSearch: (
    search: Record<string, unknown>,
  ): { keyword?: string | undefined; zodiac?: string | undefined; src?: string | undefined } => ({
    keyword: typeof search["keyword"] === "string" ? search["keyword"].slice(0, 20) : undefined,
    zodiac: typeof search["zodiac"] === "string" ? search["zodiac"].slice(0, 12) : undefined,
    // 文章内链会带 ?src=article：原样留在 search 里，落地理一次就够（src-tag 首次加载即采集）
    src: isSrcTag(search["src"] as string) ? (search["src"] as string) : undefined,
  }),
  // 首屏数据在服务端取好，名字内容随 SSR HTML 直出（AI/搜索引擎不执行 JS 也能读到）
  loaderDeps: ({ search }) => ({ keyword: search.keyword ?? "", zodiac: search.zodiac ?? "" }),
  loader: async ({ deps }) => {
    const [initial, meta] = await Promise.all([
      fetchGallery({ page: 0, keyword: deps.keyword, zodiac: deps.zodiac }).catch(() => null),
      fetchCategories().catch(() => null),
    ]);
    return { initial, meta, keyword: deps.keyword, zodiac: deps.zodiac };
  },
  head: () => ({
    links: [{ rel: "canonical", href: "https://name.duimai.net/names" }, SEAL_FONT_PRELOAD],
    meta: [
      { title: "名字灵感库 · 对脉名鉴" },
      {
        name: "keywords",
        content: "好名字,名字大全,诗经取名,楚辞取名,唐诗宋词取名,男孩名,女孩名",
      },
      { property: "og:url", content: "https://name.duimai.net/names" },
      {
        name: "description",
        content:
          "人工甄别的好名字灵感库：按气质风格、性别、五行、典籍出处筛选，每个名字附拼音、出处原句与意蕴。",
      },
    ],
  }),
});

interface GalleryItem {
  word: string;
  pinyin?: string | null;
  gender?: string | null;
  score?: number | null;
  source?: string | null;
  text?: string | null;
  meaning?: string | null;
  category: string;
  elements?: string[] | string | null;
}

interface GalleryPage {
  items: GalleryItem[];
  total: number;
  page: number;
  size: number;
}

interface CategoryInfo {
  categories: { category: string; count: number }[];
  genders: string[];
  elements: string[];
  /** 生肖筛选项（地支顺序，后端按引擎规则表给出）。 */
  zodiacs?: { branch: string; animal: string; slug: string }[];
}

const GALLERY_PAGE_SIZE = 20;

function fetchGallery(opts: {
  page: number;
  category?: string;
  gender?: string;
  element?: string;
  keyword?: string;
  zodiac?: string;
}) {
  return get<GalleryPage>(
    "/api/v1/naming/name-gallery",
    {
      page: opts.page,
      size: GALLERY_PAGE_SIZE,
      ...(opts.category ? { category: opts.category } : {}),
      ...(opts.gender ? { gender: opts.gender } : {}),
      ...(opts.element ? { element: opts.element } : {}),
      ...(opts.keyword ? { keyword: opts.keyword } : {}),
      ...(opts.zodiac ? { zodiac: opts.zodiac } : {}),
    },
    { auth: false, timeoutMs: 10000 },
  );
}

function fetchCategories() {
  return get<CategoryInfo>(
    "/api/v1/naming/name-gallery/categories",
    {},
    { auth: false, timeoutMs: 8000 },
  );
}

const ELEMENT_ZH: Record<string, string> = {
  WOOD: "木",
  FIRE: "火",
  EARTH: "土",
  METAL: "金",
  WATER: "水",
};

const chips = "rounded-full px-3 py-1.5 text-xs font-medium transition-colors";
const chipOn = "bg-ink text-paper";
const chipOff = "bg-paper-3 text-ink-soft hover:bg-vermilion-wash";

/** 当前生肖年（按公历年粗算，仅用于导航入口；各页面口径仍以立春为准，见 /zodiac）。 */
const currentZodiacSlug = currentZodiacByYear();
const currentZodiacAnimal = ZODIAC_SLUGS.find((z) => z.slug === currentZodiacSlug)?.animal ?? "";

function NameGallery() {
  const keywordSearch = Route.useSearch();
  const loaderKeyword = keywordSearch["keyword"] ?? "";
  const loaderZodiac = keywordSearch["zodiac"] ?? "";
  const { initial, meta: initialMeta } = Route.useLoaderData();
  const [meta, setMeta] = useState<CategoryInfo | null>(initialMeta);
  const [data, setData] = useState<GalleryPage | null>(initial);
  const [loading, setLoading] = useState(!initial);
  const [page, setPage] = useState(0);

  const [category, setCategory] = useState("");
  const [gender, setGender] = useState("");
  const [element, setElement] = useState("");
  const [zodiac, setZodiac] = useState(() => keywordSearch["zodiac"] ?? "");
  const [keywordInput, setKeywordInput] = useState(() => keywordSearch["keyword"] ?? "");
  const [keyword, setKeyword] = useState(() => keywordSearch["keyword"] ?? "");
  const hydrated = useRef(false);

  useEffect(() => {
    if (initialMeta) return;
    fetchCategories()
      .then(setMeta)
      .catch(() => setMeta(null));
  }, [initialMeta]);

  useEffect(() => {
    // 首屏状态与 loader 一致时直接用 SSR 数据，不再重复请求；筛选/翻页仍走客户端
    if (!hydrated.current) {
      hydrated.current = true;
      if (
        initial &&
        page === 0 &&
        !category &&
        !gender &&
        !element &&
        zodiac === loaderZodiac &&
        keyword === loaderKeyword
      ) {
        return;
      }
    }
    let cancelled = false;
    setLoading(true);
    fetchGallery({ page, category, gender, element, keyword, zodiac })
      .then((r) => {
        if (!cancelled) setData(r);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, category, gender, element, zodiac, keyword, initial, loaderKeyword, loaderZodiac]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  const pick = (fn: () => void) => {
    fn();
    setPage(0);
  };

  return (
    <AppShell>
      <BreadcrumbJsonLd name="名字灵感库" path="/names" />
      {data && data.items.length > 0 ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "ItemList",
              name: "名字灵感库 · 好名字列表",
              numberOfItems: data.total,
              itemListElement: data.items.slice(0, GALLERY_PAGE_SIZE).map((n, i) => ({
                "@type": "ListItem",
                position: i + 1,
                name: n.word,
                description: [n.pinyin, n.source, n.meaning].filter(Boolean).join(" · "),
              })),
            }).replace(/</g, "\\u003c"),
          }}
        />
      ) : null}
      <PageHeader
        eyebrow="免费浏览 · 典籍甄选"
        title="名字灵感库"
        desc="人工甄别的好名字：按气质风格分类，附拼音、五行、出处原句与意蕴，喜欢哪个直接用「宝宝起名」生成完整方案。"
      />

      {/* 筛选区：分类为主轴 + 性别/五行/搜索 */}
      <section className="mt-7 space-y-3 rounded-2xl bg-white p-5">
        <div className="flex flex-wrap gap-2">
          <button
            aria-pressed={category === ""}
            className={[chips, category === "" ? chipOn : chipOff].join(" ")}
            onClick={() => pick(() => setCategory(""))}
          >
            全部分类
          </button>
          {(meta?.categories ?? [])
            .filter((c) => c.count > 0)
            .map((c) => (
              <button
                key={c.category}
                aria-pressed={category === c.category}
                className={[chips, category === c.category ? chipOn : chipOff].join(" ")}
                onClick={() => pick(() => setCategory(c.category))}
              >
                {c.category}
                <span className="ml-1 opacity-80">{c.count}</span>
              </button>
            ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            { v: "", label: "不限性别" },
            { v: "M", label: "男孩" },
            { v: "F", label: "女孩" },
          ].map((g) => (
            <button
              key={g.v}
              aria-pressed={gender === g.v}
              className={[chips, gender === g.v ? chipOn : chipOff].join(" ")}
              onClick={() => pick(() => setGender(g.v))}
            >
              {g.label}
            </button>
          ))}
          <button
            aria-pressed={element === ""}
            className={[chips, element === "" ? chipOn : chipOff].join(" ")}
            onClick={() => pick(() => setElement(""))}
          >
            不限五行
          </button>
          {(meta?.elements ?? []).map((e) => (
            <button
              key={e}
              aria-pressed={element === e}
              className={[chips, element === e ? chipOn : chipOff].join(" ")}
              onClick={() => pick(() => setElement(e))}
            >
              {ELEMENT_ZH[e] ?? e}
            </button>
          ))}
          <input
            type="search"
            aria-label="搜索名字或出处"
            // 手机端（含 430px 宽的 Pro Max 机型）搜索框独占整行；≥768px 才回到右对齐窄框
            className={inputCls + " md:ml-auto md:max-w-44"}
            placeholder="搜名字 / 出处…"
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") pick(() => setKeyword(keywordInput.trim()));
            }}
          />
        </div>
        {/* 生肖维度：按出生年地支筛字（宜用部首命中、忌用部首不踩），口径见 /zodiac */}
        {(meta?.zodiacs ?? []).length > 0 ? (
          <div className="flex flex-wrap gap-2 border-t border-paper-3 pt-3">
            <button
              aria-pressed={zodiac === ""}
              className={[chips, zodiac === "" ? chipOn : chipOff].join(" ")}
              onClick={() => pick(() => setZodiac(""))}
            >
              不限生肖
            </button>
            {(meta?.zodiacs ?? []).map((z) => (
              <button
                key={z.slug}
                aria-pressed={zodiac === z.slug}
                className={[chips, zodiac === z.slug ? chipOn : chipOff].join(" ")}
                onClick={() => pick(() => setZodiac(z.slug))}
              >
                属{z.animal}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {/* 姓氏×生肖取名入口：长尾页（/names/{姓氏拼音}/{生肖slug}）的站内发现路径之一 */}
      <section className="mt-5 rounded-2xl bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">姓氏 × 生肖取名</h2>
          <Link
            to="/zodiac"
            className="text-xs text-vermilion-deep transition-colors hover:text-vermilion"
          >
            生肖取名总览 →
          </Link>
        </div>
        <p className="mt-1 text-xs text-ink-faint">
          按姓氏与宝宝生肖查宜用部首、男宝女宝名字推荐与常见问答（当前生肖年：
          {currentZodiacAnimal}
          年）。
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {TOP_SURNAMES.slice(0, 6).map((s) => (
            <Link
              key={s.pinyin}
              to="/names/$surname/$animal"
              params={{ surname: s.pinyin, animal: currentZodiacSlug }}
              className={[chips, chipOff].join(" ")}
            >
              {s.han}姓{currentZodiacAnimal}年
            </Link>
          ))}
          {ZODIAC_SLUGS.map((z) => (
            <Link
              key={z.slug}
              to="/names/$surname/$animal"
              params={{ surname: TOP_SURNAMES[0]!.pinyin, animal: z.slug }}
              className={[chips, chipOff].join(" ")}
            >
              {TOP_SURNAMES[0]!.han}姓{z.animal}年
            </Link>
          ))}
        </div>
      </section>

      {/* 地区取名入口：只链总入口；具体省市县页靠 sitemap 发现（按产品口径页面不列地区） */}
      <section className="mt-5 rounded-2xl bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">按地区找取名</h2>
          <Link
            to="/qiming"
            className="text-xs text-vermilion-deep transition-colors hover:text-vermilion"
          >
            地区取名总入口 →
          </Link>
        </div>
        <p className="mt-1 text-xs text-ink-faint">
          按省份进入对应的小孩取名页：通用选字要点、男宝女宝名字参考与常见问题。
        </p>
      </section>

      {/* 名字卡网格 */}
      {loading ? (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl bg-paper-3" />
          ))}
        </div>
      ) : !data || data.items.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-white p-10 text-center transition-colors hover:bg-vermilion-wash">
          <p className="text-sm text-ink-soft">没有符合条件的名字，换个筛选试试。</p>
        </div>
      ) : (
        <>
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            {data.items.map((n) => {
              const elements = Array.isArray(n.elements)
                ? n.elements
                : typeof n.elements === "string" && n.elements
                  ? n.elements.split(",")
                  : [];
              return (
                <div
                  key={n.word}
                  className="rounded-2xl bg-white p-5 transition-colors hover:bg-vermilion-wash"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      {hasDetailPage(n) ? (
                        <Link
                          to="/names/detail/$word"
                          params={{ word: n.word }}
                          className="block font-seal text-3xl leading-none text-ink transition-colors hover:text-vermilion-deep"
                        >
                          {n.word}
                        </Link>
                      ) : (
                        <p className="font-seal text-3xl leading-none text-ink">{n.word}</p>
                      )}
                      {n.pinyin ? (
                        <p className="mt-1.5 text-xs tracking-wider text-ink-soft">{n.pinyin}</p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {n.gender === "M" ? (
                        <span className="rounded-full bg-ink px-2 py-0.5 text-xs font-medium text-paper">
                          男
                        </span>
                      ) : n.gender === "F" ? (
                        <span className="rounded-full bg-vermilion px-2 py-0.5 text-xs font-medium text-paper">
                          女
                        </span>
                      ) : null}
                      {elements.slice(0, 2).map((e, i) =>
                        ELEMENT_ZH[e] ? (
                          <span
                            key={i}
                            className="rounded-full bg-paper-3 px-2 py-0.5 text-xs text-ink-soft"
                          >
                            {ELEMENT_ZH[e]}
                          </span>
                        ) : null,
                      )}
                      {typeof n.score === "number" ? (
                        <span className="rounded-full bg-vermilion-wash px-2 py-0.5 text-[11px] font-semibold text-vermilion-deep">
                          {n.score} 分
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <p className="mt-3 inline-block rounded-full bg-paper-3 px-2.5 py-0.5 text-xs text-ink-soft">
                    {n.category}
                  </p>

                  {n.meaning ? (
                    <p className="mt-2.5 text-sm leading-relaxed text-ink-soft text-pretty">
                      {n.meaning}
                    </p>
                  ) : null}
                  {n.text || n.source ? (
                    <div className="mt-3 rounded-xl bg-paper-2 p-3">
                      {n.text ? (
                        <p className="text-sm leading-relaxed text-ink-soft text-pretty">
                          {n.text}
                        </p>
                      ) : null}
                      {n.source ? (
                        <p className="mt-1 text-xs text-ink-faint">—— {n.source}</p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* 环 1：带风格信号跳起名页——偏好字 + 典籍出处 + 性别 + 气质分类 */}
                  <Link
                    to="/naming"
                    search={{
                      x: undefined,
                      prefer: n.word,
                      src: sourceToCategory(n.source),
                      g: n.gender === "M" || n.gender === "F" ? n.gender : undefined,
                      cat: categoryToExpectation(n.category) ? n.category : undefined,
                      book: undefined,
                    }}
                    onClick={() => track("naming_entry", { from: "names", word: n.word })}
                    className="mt-4 block w-full rounded-xl bg-ink py-2.5 text-center text-sm font-medium text-paper transition-colors hover:bg-ink-soft"
                  >
                    按「{n.word}」的风格起名 →
                  </Link>
                  {hasDetailPage(n) ? (
                    <Link
                      to="/names/detail/$word"
                      params={{ word: n.word }}
                      className="mt-2 block text-center text-xs text-vermilion-deep transition-colors hover:text-vermilion"
                    >
                      看「{n.word}」的出处与逐字解读 →
                    </Link>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* 分页 */}
          <div className="mt-6 flex items-center justify-between text-sm text-ink-faint">
            <span>共 {data.total} 个名字</span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-xl bg-paper-3 px-4 py-2 text-xs font-medium text-ink transition-colors hover:bg-vermilion-wash disabled:opacity-40"
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
              >
                上一页
              </button>
              <span className="tabular-nums">
                {page + 1} / {totalPages}
              </span>
              <button
                className="rounded-xl bg-paper-3 px-4 py-2 text-xs font-medium text-ink transition-colors hover:bg-vermilion-wash disabled:opacity-40"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
