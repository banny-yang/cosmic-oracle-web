import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { track } from "@/lib/track";
import { pageView } from "@/lib/analytics";
import type { ReactNode } from "react";
import { useAuth, getToken, subscribeAuth, updateToken } from "@/lib/auth";
import { refreshBalance } from "@/lib/balance";
import { preloadShareRef } from "@/lib/share-link";
import { post } from "@/lib/api";
import { getUnreadCount } from "@/lib/ops";
import { useFeatureEnabled } from "@/lib/use-feature-price";
import { CouponEntryPopup } from "@/components/coupon-entry-popup";
import {
  Baby,
  Bell,
  BookOpen,
  Coins,
  Grid3x3,
  Heart,
  HeartHandshake,
  Library,
  Menu,
  PawPrint,
  ScanSearch,
  Telescope,
  Waves,
  type LucideIcon,
} from "lucide-react";

/**
 * 全站顶栏功能菜单：管理端关闭的功能（t_feature.enabled=false）自动隐藏。
 * 价格在各功能页内动态展示，菜单只放入口；lucide 线性图标与右侧胶囊图标风格统一。
 * 顺序口径：取名/姓名文化在前，命理向功能（缘分匹配/八字合婚/六爻/奇门）统一排在末尾。
 */
const FEATURE_MENU = [
  { to: "/naming", code: "BABY_NAMING", icon: Baby, title: "宝宝起名" },
  { to: "/name-eval", code: "NAME_EVAL", icon: ScanSearch, title: "名字评测" },
  { to: "/analysis", code: "INSIGHT_NAME", icon: Waves, title: "姓名共振" },
  { to: "/names", code: "NAME_GALLERY", icon: BookOpen, title: "名字灵感库" },
] as const satisfies ReadonlyArray<{
  to: string;
  code: string;
  icon: LucideIcon;
  title: string;
}>;

/** 命理向功能（同样受管理端开关控制）：按产品口径排在导航最末 */
const FEATURE_MENU_TAIL = [
  { to: "/personality", code: "INSIGHT_PAIR", icon: HeartHandshake, title: "缘分匹配" },
  { to: "/marriage", code: "MARRIAGE_FIT", icon: Heart, title: "八字合婚" },
  { to: "/liuyao", code: "DIVINATION", icon: Coins, title: "六爻占卜" },
  { to: "/qimen", code: "QIMEN_JUDGE", icon: Grid3x3, title: "奇门断局" },
] as const satisfies ReadonlyArray<{
  to: string;
  code: string;
  icon: LucideIcon;
  title: string;
}>;

/** 常显入口（不挂功能开关）：典籍馆/生肖取名/深度洞察是内容/文化页，与业务开关无关。 */
const STATIC_MENU = [
  { to: "/dianji", icon: Library, title: "典籍馆" },
  { to: "/zodiac", icon: PawPrint, title: "生肖取名" },
  { to: "/articles", icon: Telescope, title: "深度洞察" },
] as const satisfies ReadonlyArray<{
  to: string;
  icon: LucideIcon;
  title: string;
}>;

/** 顶栏功能菜单：姓名文化平铺；缘分 / 合婚 / 六爻 / 奇门收进「更多工具」。 */
function FeatureNav({ vertical = false }: { vertical?: boolean }) {
  const path = useLocation().pathname;
  const enabled = {
    BABY_NAMING: useFeatureEnabled("BABY_NAMING"),
    NAME_EVAL: useFeatureEnabled("NAME_EVAL"),
    INSIGHT_NAME: useFeatureEnabled("INSIGHT_NAME"),
    INSIGHT_PAIR: useFeatureEnabled("INSIGHT_PAIR"),
    MARRIAGE_FIT: useFeatureEnabled("MARRIAGE_FIT"),
    DIVINATION: useFeatureEnabled("DIVINATION"),
    QIMEN_JUDGE: useFeatureEnabled("QIMEN_JUDGE"),
    NAME_GALLERY: useFeatureEnabled("NAME_GALLERY"),
  };
  const head: ReadonlyArray<{ to: string; icon: LucideIcon; title: string }> = [
    ...FEATURE_MENU.filter((f) => enabled[f.code] !== false),
    ...STATIC_MENU,
  ];
  const tail = FEATURE_MENU_TAIL.filter((f) => enabled[f.code] !== false);
  const moreActive = tail.some((f) => path === f.to || path.startsWith(f.to + "/"));
  const linkCls = (itemVertical: boolean) =>
    [
      "group relative flex items-center text-sm whitespace-nowrap text-ink-soft transition-colors hover:text-ink",
      itemVertical ? "gap-3 rounded-xl px-3.5 py-2.5 text-[15px] hover:bg-paper-3" : "gap-1 px-2 py-2",
    ].join(" ");
  const activeCls = (itemVertical: boolean) =>
    [
      "relative flex items-center font-medium whitespace-nowrap text-vermilion-deep transition-colors",
      itemVertical
        ? "gap-3 rounded-xl bg-vermilion-wash px-3.5 py-2.5 text-[15px]"
        : "gap-1 px-2 py-2 text-sm after:absolute after:-bottom-px after:left-1/2 after:h-[2px] after:w-4 after:-translate-x-1/2 after:rounded-full after:bg-vermilion",
    ].join(" ");
  const renderLink = (
    f: { to: string; icon: LucideIcon; title: string },
    itemVertical: boolean,
  ) => {
    const Icon = f.icon;
    return (
      <Link
        key={f.to}
        to={f.to}
        className={linkCls(itemVertical)}
        activeProps={{ className: activeCls(itemVertical) }}
      >
        {itemVertical ? <Icon aria-hidden className="size-[18px]" strokeWidth={1.75} /> : null}
        {f.title}
      </Link>
    );
  };
  return (
    <nav
      className={
        vertical ? "flex flex-col items-stretch gap-1" : "flex min-w-0 items-center gap-0.5"
      }
      aria-label="功能菜单"
    >
      {head.map((f) => renderLink(f, vertical))}
      {tail.length ? (
        vertical ? (
          <>
            <p className="px-3.5 pt-3 pb-1 text-xs tracking-wide text-ink-faint">更多工具</p>
            {tail.map((f) => renderLink(f, true))}
          </>
        ) : (
          <details className="group relative">
            <summary
              className={[
                "flex cursor-pointer list-none items-center gap-1 px-2 py-2 text-sm whitespace-nowrap [&::-webkit-details-marker]:hidden",
                moreActive ? "font-medium text-vermilion-deep" : "text-ink-soft hover:text-ink",
              ].join(" ")}
            >
              更多
            </summary>
            <div className="absolute top-full right-0 z-50 mt-1 min-w-40 rounded-xl bg-white p-1.5 shadow-lg">
              {tail.map((f) => renderLink(f, true))}
            </div>
          </details>
        )
      ) : null}
    </nav>
  );
}

/** 内容列与 banner 内层共用同一套宽度约束，保证左对齐一致 */
export const shellCls = "mx-auto max-w-[430px] px-5 md:max-w-3xl md:px-8 lg:max-w-5xl";

/**
 * 已登录用户的头像+昵称入口（需求：登录后右上角展示昵称与头像）。
 * 头像来自微信（在小程序内设置后回写登录态），缺失时用昵称首字占位（与「我的」页同款）；
 * 昵称在窄屏（&lt;430px）隐藏只留头像。
 */
function UserIdentityLink({
  displayName,
  avatarUrl,
}: {
  displayName?: string | undefined;
  avatarUrl?: string | undefined;
}) {
  return (
    <Link
      to="/me"
      aria-label={displayName ? `${displayName} 的我的页面` : "我的"}
      title={displayName || "我的"}
      className="flex min-w-0 items-center gap-2 rounded-full bg-paper-3 p-1.5 transition-colors hover:bg-vermilion-wash min-[430px]:pr-3"
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className="size-7 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-paper-3 text-xs font-semibold text-ink">
          {(displayName || "客")[0]}
        </span>
      )}
      <span className="hidden max-w-[8em] truncate text-sm text-ink-soft min-[430px]:inline">
        {displayName || "未命名用户"}
      </span>
    </Link>
  );
}

/** 品牌标：与微信小程序同源的朱红方章图标 */
export function BrandMark({ className = "size-11 shrink-0 rounded-xl" }: { className?: string }) {
  return <img src="/brand-logo.png" alt="对脉名鉴" className={className} />;
}

/**
 * 顶栏消息入口（用户名旁）：铃铛 + 未读红点。
 * 与「我的」页同用 /ops/messages/unread；60s 轮询 + 窗口聚焦/登录态变化即时刷新。
 */
function MessagesBellLink() {
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    const sync = () => {
      if (!getToken()) {
        setUnread(0);
        return;
      }
      getUnreadCount()
        .then((r) => setUnread(Number(r?.unread || 0)))
        .catch(() => {});
    };
    sync();
    const timer = window.setInterval(sync, 60_000);
    window.addEventListener("focus", sync);
    const unsubscribe = subscribeAuth(sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      unsubscribe();
    };
  }, []);

  return (
    <Link
      to="/messages"
      aria-label={unread > 0 ? `消息中心（${unread} 条未读）` : "消息中心"}
      title="消息中心"
      className="relative grid size-10 shrink-0 place-items-center rounded-full bg-paper-3 text-ink-soft transition-colors hover:text-ink"
    >
      <Bell className="size-[18px]" strokeWidth={1.75} />
      {unread > 0 ? (
        <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-vermilion px-1 text-[11px] font-semibold leading-none text-paper">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}

export function AppShell({ banner, children }: { banner?: ReactNode; children: ReactNode }) {
  // 自建统计（V162）：路由变化上报 PV（仅生产 + VITE_TRACKING=1，失败静默）
  const location = useLocation();
  useEffect(() => {
    pageView(location.pathname);
  }, [location.pathname]);

  // 轻量前端错误监控：未捕获异常 / 资源加载失败 / 未处理 Promise 拒绝 → 埋点。
  // 线上抓到的 js_error 全是 "Script error."（跨域脚本被脱敏），所以补上能定位的维度：
  // 错误对象名、行列号、跨域标记、发生页面；资源加载失败走捕获阶段（error 不冒泡）。
  useEffect(() => {
    const page = () => location.pathname.slice(0, 32);
    /* 同类错误每次会话只报 2 条：一个坏资源会连发十几条同名错误，把真正的新问题挤掉
       （10-27 的 8 条 woff2 失败就是这样堆满一屏的）。 */
    const seen = new Map<string, number>();
    const report = (props: Record<string, string | number | boolean | null | undefined>) => {
      const key = `${props["msg"]}|${props["src"] ?? ""}|${props["line"] ?? ""}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n > 2) return;
      track("js_error", props);
    };
    const onErr = (e: Event) => {
      const el = e.target as (Element & { src?: string; href?: string }) | null;
      if (el && el.tagName) {
        // img/script/link 加载失败：只有捕获阶段能听到
        const rawSrc = String(el.src || el.href || "");
        /* 字体加载中断不报：@font-face 已是 font-display: swap，字池未覆盖或网络慢时
           正文落回系统楷体/宋体，用户无感。这类「错误」原本占全部 js_error 的八成。 */
        if (/\.(woff2?|ttf|otf)(\?|$)/i.test(rawSrc)) return;
        report({
          msg: `resource:${el.tagName.toLowerCase()}`,
          src: rawSrc.slice(-44),
          page: page(),
        });
        return;
      }
      const ev = e as ErrorEvent;
      const msg = String(ev.message || "");
      const file = String(ev.filename || "");
      /* 跨域脚本没配 CORS 时浏览器把消息脱敏成 "Script error." 且不给文件名/行号——
           这类上报拿不到任何定位信息，只会把真实异常埋掉。带文件名的一律保留。 */
      if (msg === "Script error." && !file) return;
      report({
        msg: (msg || "unknown").slice(0, 70),
        src: file.slice(-44),
        name: String((ev.error as Error | undefined)?.name || "").slice(0, 20),
        line: typeof ev.lineno === "number" ? ev.lineno : undefined,
        cross: msg === "Script error." ? true : undefined,
        page: page(),
      });
    };
    const onRej = (e: PromiseRejectionEvent) => {
      const reason = e.reason as { name?: string; message?: string } | undefined;
      report({
        msg: ("unhandledrejection:" + String(reason?.message ?? e.reason)).slice(0, 70),
        name: String(reason?.name ?? "").slice(0, 20),
        page: page(),
      });
    };
    window.addEventListener("error", onErr, true);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr, true);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, []);

  // 登录态持久化：打开页面即静默滑动续期 + 拉一次最新余额（fire-and-forget，失败不打扰）
  useEffect(() => {
    if (!getToken()) return;
    refreshBalance();
    // 邀请码预取：分享链接要同步拼 ?ref=，不能等点击时才去请求
    preloadShareRef();
    post<{ token?: string }>("/api/v1/users/refresh-token", undefined, { timeoutMs: 8000 })
      .then((r) => {
        if (r?.token) updateToken(r.token);
      })
      .catch(() => {});
  }, []);

  const { loggedIn, user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background font-song text-foreground selection:bg-vermilion/20">
      {/* 进站优惠券弹窗：有可领的券才出现，关闭后当日不再打扰 */}
      <CouponEntryPopup />
      {/* 吸顶顶栏：滚动常驻，实色纸色（扁平化：去底边线与毛玻璃）；不能加 overflow-hidden（朱笔下划线需露出） */}
      <header className="sticky top-0 z-40 bg-paper-2">
        {/* xl+ 顶栏比内容栏宽一档（max-w-7xl）：7 项带图标菜单在内容栏宽度（max-w-5xl）内会逐字断行 */}
        <div className={`${shellCls} pt-3.5 pb-3 xl:max-w-7xl`}>
          <div className="flex items-center gap-2">
            <Link to="/" className="flex min-w-0 items-center gap-3">
              <BrandMark />
              <div className="min-w-0 leading-snug">
                <p className="truncate text-lg font-semibold tracking-[0.06em] min-[430px]:tracking-[0.14em]">
                  对脉名鉴
                </p>
                {/* 小屏省略副标题：与右侧控件抢宽度会换行挤压 */}
                <p className="hidden truncate text-sm text-ink-soft min-[430px]:block">
                  起名与姓名文化参考
                </p>
              </div>
            </Link>
            {/* 桌面端功能菜单（xl+ 一排铺开居中）；管理端关闭的项自动隐藏。
                可横向滑动且不显滚动条：极端宽度下兜底，绝不允许压住 logo */}
            <div className="mx-auto hidden min-w-0 overflow-visible pb-0.5 xl:block">
              <FeatureNav />
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {/* 小屏汉堡：功能菜单浮层下拉 */}
              <button
                type="button"
                aria-label="功能菜单"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
                className="grid size-10 place-items-center rounded-full bg-paper-3 text-ink-soft transition-colors hover:text-ink xl:hidden"
              >
                <Menu className="size-5" />
              </button>
              {loggedIn ? (
                /* 右上角：消息红点 + 身份入口；解析记录与点数余额归入「我的」页 */
                <>
                  <MessagesBellLink />
                  <UserIdentityLink displayName={user?.displayName} avatarUrl={user?.avatarUrl} />
                </>
              ) : (
                <Link
                  to="/login"
                  className="rounded-full bg-vermilion-wash px-4 py-2 text-base font-medium text-vermilion-deep"
                >
                  登录
                </Link>
              )}
            </div>
          </div>
        </div>
        {/* 小屏功能菜单浮层（贴顶栏下沿展开，滚动中不推挤页面内容） */}
        {menuOpen ? (
          <div className="absolute inset-x-0 top-full bg-white xl:hidden">
            <div className={`${shellCls} pt-2 pb-4 xl:max-w-7xl`}>
              <FeatureNav vertical />
            </div>
          </div>
        ) : null}
      </header>
      <div className="relative overflow-hidden">{banner}</div>
      <div className={`${shellCls} pt-7 pb-28`}>
        {children}
        <footer className="mt-10 space-y-2 text-center">
          <p className="text-xs leading-relaxed text-ink-faint text-pretty">
            本工具内容基于传统文化整理，仅作文化参考与娱乐用途，不构成任何预测或占卜建议。
          </p>
          <p className="text-xs leading-relaxed text-ink-faint">
            <Link to="/privacy" className="hover:text-ink-soft">
              隐私政策
            </Link>
            <span className="mx-1.5">·</span>
            <Link to="/terms" className="hover:text-ink-soft">
              用户协议
            </Link>
            <span className="mx-1.5">·</span>
            <Link to="/help" className="hover:text-ink-soft">
              帮助中心
            </Link>
            <span className="mx-1.5">·</span>
            <Link to="/baike" className="hover:text-ink-soft">
              名词解释
            </Link>
            <span className="mx-1.5">·</span>
            <Link to="/qiming" className="hover:text-ink-soft">
              地区取名
            </Link>
          </p>
          <p className="text-xs leading-relaxed text-ink-faint">
            © 2026
            <a
              href="https://www.mihaha.com/"
              target="_blank"
              rel="noreferrer"
              className="mx-1 hover:text-ink-soft"
            >
              成都米哈哈科技
            </a>
            ·
            <a
              href="https://beian.miit.gov.cn/"
              target="_blank"
              rel="noreferrer"
              className="ml-1 hover:text-ink-soft"
            >
              蜀ICP备16031368号-2
            </a>
            ·
            <a
              href="https://www.duimai.net/"
              target="_blank"
              rel="noreferrer"
              className="mx-1 hover:text-ink-soft"
            >
              对麦智能
            </a>
          </p>
        </footer>
      </div>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  desc,
}: {
  eyebrow?: string;
  title: string;
  desc?: string;
}) {
  return (
    <div className="ink-in mt-9">
      {eyebrow ? (
        <p className="text-xs tracking-[0.35em] text-vermilion-deep uppercase">{eyebrow}</p>
      ) : null}
      <h1 className="mt-3 max-w-[24ch] text-3xl leading-tight font-semibold text-balance md:text-4xl">
        {title}
      </h1>
      {desc ? (
        <p className="mt-3 max-w-[60ch] text-sm leading-reading text-ink-soft text-pretty">
          {desc}
        </p>
      ) : null}
    </div>
  );
}

/** 面包屑结构化数据：搜索结果展示层级路径（首页自动作为第一级） */
export function BreadcrumbJsonLd({ name, path }: { name: string; path: string }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { name: "首页", path: "/" },
            { name, path },
          ].map((it, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: it.name,
            item: "https://name.duimai.net" + it.path,
          })),
        }),
      }}
    />
  );
}

export function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-xs font-medium text-ink-soft">
        {required ? (
          <span
            aria-hidden
            className="mr-1 inline-block size-1.5 rounded-full bg-vermilion align-[1px]"
          />
        ) : null}
        {label}
      </span>
      {children}
    </label>
  );
}

export const inputCls =
  "w-full rounded-xl bg-paper-3 px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-vermilion md:text-sm";
