import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { redeemMpHandoffTicket } from "../lib/mp-handoff";
import { autoOfficialOAuthLogin, redeemOfficialOAuthLogin } from "../lib/official-oauth";
import { runtimeApiBaseUrl } from "../lib/runtime-env";
import { syncToutiaoPush } from "../lib/toutiao-push";

const SITE_URL = "https://name.duimai.net";
const SITE_TITLE = "对脉名鉴 · 起名与姓名文化参考";
const SITE_DESC =
  "对脉名鉴：宝宝起名、姓名共振、缘分伴侣匹配与八字合婚。从字义、音韵与诗句出处出发，为重要的人取一个经得起时间的名字。";

/** 容器环境变量注入的后端地址（docker -e API_BASE_URL=...），仅 SSR 进程能读到 */
const RUNTIME_API_BASE_URL = runtimeApiBaseUrl();

/** 站长平台验证码（百度/Google/Bing/360），构建时经 VITE_*_SITE_VERIFICATION 注入 */
const SITE_VERIFICATIONS = [
  ["baidu-site-verification", import.meta.env.VITE_BAIDU_SITE_VERIFICATION as string | undefined],
  ["google-site-verification", import.meta.env.VITE_GOOGLE_SITE_VERIFICATION as string | undefined],
  ["msvalidate.01", import.meta.env.VITE_BING_SITE_VERIFICATION as string | undefined],
  ["360-site-verification", import.meta.env.VITE_360_SITE_VERIFICATION as string | undefined],
].filter(([, v]) => !!v) as [string, string][];

/** 头条搜索自动收录 token（后台「自动收录」给出），构建时经 VITE_TOUTIAO_AUTO_PUSH 注入 */
const TOUTIAO_AUTO_PUSH = import.meta.env.VITE_TOUTIAO_AUTO_PUSH as string | undefined;

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">页面不存在</h2>
        <p className="mt-2 text-sm text-ink-soft">你要找的页面可能已被移动或删除。</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link
            to="/naming"
            className="inline-flex items-center justify-center rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:bg-ink-soft"
          >
            去起名
          </Link>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-paper-3 px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-vermilion-wash"
          >
            回到首页
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">页面没能加载出来</h1>
        <p className="mt-2 text-sm text-ink-soft">
          我们这边出了点问题，你可以刷新重试，或先回首页看看。
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:bg-ink-soft"
          >
            重试
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md bg-paper-3 px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-vermilion-wash"
          >
            回到首页
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      ...SITE_VERIFICATIONS.map(([name, content]) => ({ name, content })),
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: SITE_TITLE },
      { name: "description", content: SITE_DESC },
      { property: "og:site_name", content: "对脉名鉴" },
      { property: "og:title", content: SITE_TITLE },
      { property: "og:description", content: SITE_DESC },
      { property: "og:type", content: "website" },
      { property: "og:image", content: `${SITE_URL}/og-card.jpg` },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: `${SITE_URL}/og-card.jpg` },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      /* RSS 自动发现：聚合器与 AI 内容管道经此找到深度洞察 feed */
      {
        rel: "alternate",
        type: "application/rss+xml",
        title: "对脉名鉴 · 深度洞察",
        href: `${SITE_URL}/feed.xml`,
      },
      /* llms.txt 自动发现：AI 摘要引擎按 llms.txt 约定经此找到站点说明与文章清单 */
      {
        rel: "alternate",
        type: "text/plain",
        title: "对脉名鉴 · AI 摘要（llms.txt）",
        href: `${SITE_URL}/llms.txt`,
      },
      /* 毛笔字体不再全站预载（1.7MB）：预载在 4G 上会和首屏 JS/CSS 抢带宽，
         而大多数页面只有头像那一枚小字用到它。现在只在印章字撑门面的
         / /naming /names 三条路由的 head 里单独 preload，
         其余页面交给 font-display: swap 惰性加载（生产上 11/14 条 js_error
         就是这条 link 预载超时被中断产生的）。 */
    ],
    scripts: [
      /* 站点 GEO 追踪脚本 */
      {
        src: "https://geo.duimai.net/i/9148fd28200b4d718450120ea3d9ebeb.js",
        async: true,
      },
      /* 头条搜索自动收录：等价于后台给的插入式片段（同一 script src + id="ttzz"），
         改用 async 标签避免第三方 CDN 阻塞首屏渲染 */
      ...(TOUTIAO_AUTO_PUSH
        ? [
            {
              id: "ttzz",
              src: `https://lf1-cdn-tos.bytegoofy.com/goofy/ttzz/push.js?${TOUTIAO_AUTO_PUSH}`,
              async: true,
            },
          ]
        : []),
      /* 运行时 API 地址：SSR 侧读容器环境变量写入 head，客户端业务代码经
         window.__RUNTIME_CONFIG__ 读取（脚本在 body bundle 前同步执行，变量先于一切请求生效） */
      ...(RUNTIME_API_BASE_URL
        ? [
            {
              children: `window.__RUNTIME_CONFIG__=Object.assign(window.__RUNTIME_CONFIG__||{},${JSON.stringify(
                { API_BASE_URL: RUNTIME_API_BASE_URL },
              )});`,
            },
          ]
        : []),
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  /* 头条收录 token 以后台配置为准：库里有值时替换构建时注入的标签，为空则原样保留（见 lib/toutiao-push） */
  useEffect(() => {
    void syncToutiaoPush();
  }, []);

  /* 小程序 web-view 带来的 mp_ticket（若有）：换本站登录态，免二次登录（见 lib/mp-handoff） */
  useEffect(() => {
    void redeemMpHandoffTicket();
  }, []);

  /* 微信内网页授权的 code（若有）：静默换本站登录态（见 lib/official-oauth） */
  useEffect(() => {
    void redeemOfficialOAuthLogin();
  }, []);

  /* 微信内打开未登录：自动发起一次静默授权，回本页由上面的兑换 effect 登录（打开即当前微信身份） */
  useEffect(() => {
    void autoOfficialOAuthLogin();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
    </QueryClientProvider>
  );
}
