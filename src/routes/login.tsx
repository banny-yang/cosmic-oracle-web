import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell, PageHeader, Field, inputCls, BreadcrumbJsonLd } from "@/components/app-shell";
import { get, post, apiBase } from "@/lib/api";
import { saveAuth } from "@/lib/auth";
import { loginAttribution } from "@/lib/attribution";
import { startOfficialOAuth } from "@/lib/official-oauth";
import { track } from "@/lib/track";
import { useQrEnv, type QrEnv } from "@/lib/qr-env";

/** 扫码登录引导语：按打开环境分档（小程序内长按 / 微信内一键登录 / 手机浏览器扫码 / 电脑用手机扫） */
const QR_HINT: Record<QrEnv, string> = {
  mp: "长按二维码 → 前往小程序确认登录，确认后自动返回本页。",
  "wechat-h5": "点击下方按钮即可微信一键登录（无需扫码）；也可长按下方二维码前往小程序确认。",
  mobile: "使用微信扫描二维码，在「对脉名鉴」小程序里确认后自动返回。",
  desktop: "用手机微信扫一扫即可 3 秒登录，无需填写手机号；新用户首次登录即送 5 点，网页与小程序同账号互通。",
};

export const Route = createFileRoute("/login")({
  component: LoginPage,
  head: () => ({
    links: [
      { rel: "canonical", href: "https://name.duimai.net/login" },
    ],
    meta: [
      { title: "登录 · 对脉名鉴" },
      { property: "og:url", content: "https://name.duimai.net/login" },
      { name: "description", content: "手机验证码或微信扫码登录对脉名鉴，同步解析记录与购买内容。" },
    ],
  }),
});

type Tab = "phone" | "wechat";

function LoginPage() {
  const navigate = useNavigate();
  const qrEnv = useQrEnv();
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const redirect = params.get("redirect") || "/";

  const [tab, setTab] = useState<Tab>("phone");

  // 手机验证码登录
  const [phone, setPhone] = useState("");
  const [captchaId, setCaptchaId] = useState("");
  const [captchaImg, setCaptchaImg] = useState("");
  const [captchaInput, setCaptchaInput] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [logging, setLogging] = useState(false);
  const [err, setErr] = useState("");

  // 微信扫码登录
  const [qr, setQr] = useState("");
  const [ticket, setTicket] = useState("");
  const [qrErr, setQrErr] = useState("");
  const [qrLoading, setQrLoading] = useState(false);
  const [qrWaiting, setQrWaiting] = useState(false);
  // 微信内一键登录（服务号 OAuth 静默授权）
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthErr, setOauthErr] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoQrRef = useRef(false);

  const loadCaptcha = useCallback(() => {
    get<{ captchaId: string; imageBase64: string }>("/api/v1/users/phone-captcha", {}, { auth: false })
      .then((r) => {
        setCaptchaId(r.captchaId);
        setCaptchaImg("data:image/png;base64," + r.imageBase64);
      })
      .catch(() => setCaptchaImg(""));
  }, []);

  useEffect(() => {
    loadCaptcha();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadCaptcha]);

  /* 电脑端与微信浏览器默认落在「微信登录」页签：扫码/一键登录比填手机号顺手 */
  useEffect(() => {
    if (qrEnv === "wechat-h5" || qrEnv === "desktop") setTab("wechat");
  }, [qrEnv]);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setInterval(() => setCountdown((c) => c - 1), 1000);
    return () => clearInterval(t);
  }, [countdown]);

  const sendCode = async () => {
    setErr("");
    if (!/^1\d{10}$/.test(phone)) return setErr("请输入正确的手机号");
    if (!captchaInput) return setErr("请输入图形验证码");
    setSending(true);
    try {
      await post(
        "/api/v1/users/send-phone-code",
        { phone, captchaId, captchaCode: captchaInput },
        { auth: false, timeoutMs: 30000 },
      );
      setCountdown(60);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "发送失败");
      setCaptchaInput("");
      loadCaptcha();
    } finally {
      setSending(false);
    }
  };

  const phoneLogin = async () => {
    setErr("");
    if (!/^1\d{10}$/.test(phone)) return setErr("请输入正确的手机号");
    if (!smsCode) return setErr("请输入短信验证码");
    setLogging(true);
    try {
      const res = await post<LoginResponse>(
        "/api/v1/users/phone-login",
        { phone, code: smsCode, ...loginAttribution() },
        { auth: false },
      );
      finish(res, "phone");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "登录失败");
    } finally {
      setLogging(false);
    }
  };

  const createTicket = useCallback(async () => {
    setQrErr("");
    setQr("");
    setQrLoading(true);
    try {
      const r = await post<{ ticket?: string; qrCodeBase64?: string; urlLink?: string }>(
        "/api/v1/users/wechat/login-ticket",
        { mpSource: "self", pagePath: "pages/login/confirm", callbackApiBaseUrl: apiBase() },
        { auth: false },
      );
      if (!r.ticket) throw new Error("登录票据创建失败");
      setTicket(r.ticket);
      setQr(
        r.qrCodeBase64
          ? r.qrCodeBase64.startsWith("data:")
            ? r.qrCodeBase64
            : "data:image/png;base64," + r.qrCodeBase64
          : "",
      );
      startPoll(r.ticket);
    } catch (e) {
      setQrErr(e instanceof Error ? e.message : "二维码生成失败，请重试");
    } finally {
      setQrLoading(false);
    }
  }, []);

  /* 进入微信页签时自动生成一次二维码（失败或过期后不死循环，由用户点刷新重试） */
  useEffect(() => {
    if (tab !== "wechat") {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
        setQrWaiting(false);
      }
      return;
    }
    if (!autoQrRef.current && !qr && !qrLoading && !qrErr) {
      autoQrRef.current = true;
      void createTicket();
    }
  }, [tab, qr, qrLoading, qrErr, createTicket]);

  const wechatOneClickLogin = async () => {
    setOauthErr("");
    setOauthBusy(true);
    track("login_oauth_start", {});
    track("oauth_click", { provider: "wechat_official" });
    const ok = await startOfficialOAuth(redirect);
    if (!ok) {
      setOauthBusy(false);
      setOauthErr("未能发起微信授权（公众号未配置或不在微信内），请改用二维码登录");
    }
  };

  const startPoll = (t: string) => {
    if (pollRef.current) clearInterval(pollRef.current);
    setQrWaiting(true);
    pollRef.current = setInterval(() => {
      get<{ status?: string; jwtToken?: string }>("/api/v1/users/wechat/login-status", { ticket: t }, { auth: false })
        .then((r) => {
          if (r?.status === "done" && r.jwtToken) {
            stopPoll();
            finish(r as unknown as LoginResponse, "wechat");
          } else if (r?.status === "expired") {
            stopPoll();
            setQrErr("二维码已过期，请重新生成");
          }
        })
        .catch(() => {
          // 轮询失败静默重试
        });
    }, 2500);
  };

  const stopPoll = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setQrWaiting(false);
  };

  const finish = (res: LoginResponse, via: "phone" | "wechat") => {
    track("login_success", { via });
    stopPoll();
    saveAuth(res);
    navigate({ to: redirect });
  };

  return (
    <AppShell>
      <BreadcrumbJsonLd name="登录" path="/login" />
      <PageHeader
        eyebrow="账号"
        title="登录对脉名鉴"
        desc="登录后可看完整 10 个起名方案：逐字解读、五格音律、生肖契合，以及亲友投票。"
      />

      {/* 登录墙的收益说明：此前这里只写登录方式，用户不知道登录换来什么 */}
      <ul className="ink-in d1 mt-6 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {[
          ["完整 10 个方案", "免登只有 3 个方向预览"],
          ["逐字解读与音律", "五行、五格、生肖契合"],
          ["免填手机号 · 送 5 点", "微信扫码 3 秒登录，网页与小程序同账号"],
        ].map(([title, sub]) => (
          <li key={title} className="rounded-xl bg-white px-4 py-3">
            <p className="text-xs font-semibold text-ink">{title}</p>
            <p className="mt-0.5 text-xs text-ink-faint">{sub}</p>
          </li>
        ))}
      </ul>

      <div role="group" aria-label="登录方式" className="ink-in d1 mt-7 flex rounded-xl bg-paper-2 p-1">
        {(qrEnv === "desktop" || qrEnv === "wechat-h5"
          ? ([
              ["wechat", qrEnv === "wechat-h5" ? "微信一键登录" : "微信扫码"],
              ["phone", "手机验证码"],
            ] as [Tab, string][])
          : ([
              ["phone", "手机验证码"],
              ["wechat", "微信扫码"],
            ] as [Tab, string][])
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            aria-pressed={tab === k}
            className={`flex-1 rounded-lg py-2.5 text-sm font-medium transition-colors ${
              tab === k ? "bg-ink text-paper" : "text-ink-soft"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "phone" ? (
        <section className="ink-in d2 mt-4 space-y-3 rounded-2xl bg-white p-5">
          <Field label="手机号">
            <input
              className={inputCls}
              inputMode="numeric"
              maxLength={11}
              placeholder="中国大陆手机号"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
            />
          </Field>
          <Field label="图形验证码">
            <div className="flex items-center gap-3">
              <input
                className={inputCls}
                placeholder="输入图中字符"
                value={captchaInput}
                onChange={(e) => setCaptchaInput(e.target.value)}
              />
              <button
                type="button"
                onClick={loadCaptcha}
                aria-label={captchaImg ? "图形验证码，点击刷新" : "重新加载图形验证码"}
                className="grid h-10 w-28 shrink-0 place-items-center overflow-hidden rounded-lg bg-paper-3"
              >
                {captchaImg ? (
                  <img src={captchaImg} alt="" className="h-full w-full object-contain" />
                ) : (
                  <span className="text-xs text-ink-faint">加载中…</span>
                )}
              </button>
            </div>
          </Field>
          <Field label="短信验证码">
            <div className="flex items-center gap-3">
              <input
                className={inputCls}
                inputMode="numeric"
                maxLength={6}
                placeholder="6 位验证码"
                value={smsCode}
                onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, ""))}
              />
              <button
                disabled={countdown > 0 || sending}
                onClick={sendCode}
                className="h-10 w-24 shrink-0 rounded-xl bg-paper-3 text-xs font-medium text-ink transition-colors hover:bg-vermilion-wash disabled:text-ink-faint"
              >
                {countdown > 0 ? `${countdown}s 后重发` : sending ? "发送中…" : "发送验证码"}
              </button>
            </div>
          </Field>
          {err ? <p role="alert" className="text-xs text-vermilion-deep">{err}</p> : null}
          <button
            disabled={logging}
            onClick={phoneLogin}
            className="w-full rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper transition-transform active:scale-[0.99] disabled:opacity-60"
          >
            {logging ? "登录中…" : "登录"}
          </button>
          <p className="text-center text-xs text-ink-faint">未注册的手机号，验证通过后将自动创建账号</p>
        </section>
      ) : (
        <section className="ink-in d2 mt-4 rounded-2xl bg-white p-5">
          <p className="text-sm leading-relaxed text-ink-soft">{QR_HINT[qrEnv]}</p>
          {qrEnv === "wechat-h5" ? (
            <div className="mt-4">
              <button
                disabled={oauthBusy}
                onClick={wechatOneClickLogin}
                className="w-full rounded-xl bg-vermilion py-3 text-sm font-semibold text-paper transition-transform active:scale-[0.99] disabled:opacity-60"
              >
                {oauthBusy ? "跳转微信授权中…" : "微信一键登录"}
              </button>
              {oauthErr ? <p role="alert" className="mt-2 text-xs text-vermilion-deep">{oauthErr}</p> : null}
              <p className="mt-3 text-center text-xs text-ink-faint">或长按下方二维码，在小程序内确认登录</p>
            </div>
          ) : null}
          <div className="mt-4 flex flex-col items-center gap-3">
            {qr ? (
              <img src={qr} alt="微信登录二维码" className="w-48 rounded-xl" />
            ) : (
              <div className="grid size-48 place-items-center rounded-xl bg-paper-3 text-xs text-ink-faint">
                {qrLoading || qrWaiting ? "二维码生成中…" : "点击下方按钮生成二维码"}
              </div>
            )}
            {qrWaiting && qr ? (
              <p className="text-xs text-ink-faint">微信扫一扫 3 秒登录 · 无需填手机号</p>
            ) : null}
            {qrErr ? <p role="alert" className="text-xs text-vermilion-deep">{qrErr}</p> : null}
            <button
              disabled={qrLoading}
              onClick={() => {
                autoQrRef.current = true;
                void createTicket();
              }}
              className={
                qr
                  ? "rounded-xl bg-paper-3 px-6 py-2 text-xs font-medium text-ink transition-colors hover:bg-vermilion-wash disabled:opacity-60"
                  : "rounded-xl bg-vermilion px-6 py-2.5 text-sm font-semibold text-paper disabled:opacity-60"
              }
            >
              {qrLoading ? "生成中…" : qr ? "刷新二维码" : "生成登录二维码"}
            </button>
          </div>
        </section>
      )}

      <p className="mt-6 text-center text-xs text-ink-faint">
        登录遇到问题？<Link to="/help" className="text-vermilion-deep underline underline-offset-2">查看帮助中心</Link>
      </p>
    </AppShell>
  );
}

export interface LoginResponse {
  jwtToken: string;
  userId: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  tokenBalance?: number | null;
  hasBazi?: boolean | null;
}
