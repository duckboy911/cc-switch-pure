import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/hover-tip";
import {
  dshApi,
  type DshAccountStatus,
  type DshLoginStart,
  type DshWallet,
} from "@/lib/api/dsh";
import { settingsApi } from "@/lib/api/settings";
import { copyText } from "@/lib/clipboard";
import { extractErrorMessage } from "@/utils/errorUtils";
import { ProviderIconBox } from "@/components/ProviderIconBox";
import { resolveProviderIcon } from "@/utils/providerIcon";
import { CardChipBadge } from "./ProviderCard";
import type { CardChip } from "./presentation";

export const DSH_ACCOUNT_STATUS_KEY = ["dsh-account-status"] as const;

export function useDshAccountStatus(enabled = true) {
  return useQuery({
    queryKey: DSH_ACCOUNT_STATUS_KEY,
    queryFn: dshApi.accountStatus,
    staleTime: 60_000,
    enabled,
  });
}

const CURRENCY_SYMBOL: Record<string, string> = { CNY: "¥", USD: "$" };

function formatWallet({ currency, balance }: DshWallet): string {
  const amount = Number(balance);
  const text = Number.isFinite(amount) ? amount.toFixed(2) : balance;
  const symbol = CURRENCY_SYMBOL[currency];
  return symbol ? `${symbol}${text}` : `${text} ${currency}`;
}

export function accountName(
  status: DshAccountStatus,
  fallback: string,
): string {
  return status.profile?.name ?? status.profile?.contact ?? fallback;
}

const POLL_INTERVAL_MS = 2_000;

/**
 * 浏览器登录：后端起本机回调、向平台登记，这里打开授权页并轮询，直到登录写进共用的凭据文件。
 */
export function useDshLogin(onSignedIn: () => void) {
  const { t } = useTranslation();
  const [flow, setFlow] = useState<DshLoginStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flowRef = useRef<DshLoginStart | null>(null);
  flowRef.current = flow;

  const openAuthUrl = useCallback(
    async (url: string) => {
      try {
        await settingsApi.openExternal(url);
      } catch {
        try {
          await copyText(url);
          toast.info(
            t("dsh.account.linkCopied", {
              defaultValue: "已复制授权链接，请在浏览器中打开",
            }),
          );
        } catch {
          // User can still copy via the button below
        }
      }
    },
    [t],
  );

  const start = useCallback(async () => {
    setError(null);
    setStarting(true);
    try {
      const next = await dshApi.loginStart();
      setFlow(next);
      void openAuthUrl(next.authUrl);
    } catch (e) {
      setFlow(null);
      setError(extractErrorMessage(e) || t("dsh.account.signInFailed"));
    } finally {
      setStarting(false);
    }
  }, [openAuthUrl, t]);

  const cancel = useCallback(() => {
    const current = flowRef.current;
    if (current) void dshApi.loginCancel(current.flowId).catch(() => {});
    setFlow(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (!flow || error) return;
    const timer = window.setInterval(() => {
      dshApi
        .loginPoll(flow.flowId)
        .then((done) => {
          if (!done || flowRef.current?.flowId !== flow.flowId) return;
          setFlow(null);
          toast.success(t("dsh.account.signedIn"));
          onSignedIn();
        })
        .catch((e) =>
          setError(extractErrorMessage(e) || t("dsh.account.signInFailed")),
        );
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [flow, error, onSignedIn, t]);

  useEffect(
    () => () => {
      const current = flowRef.current;
      if (current) void dshApi.loginCancel(current.flowId).catch(() => {});
    },
    [],
  );

  return {
    start,
    cancel,
    openAuthUrl,
    flow,
    starting,
    polling: Boolean(flow) && !error,
    error,
  };
}

/**
 * DeepSeek Harness 官方账号登录条：支持浏览器 OAuth 登录、重新打开/复制授权链接、取消与重试。
 * 可嵌入供应商列表页和新增弹窗的「DeepSeek 官方账号」预设页。
 */
export function DshAccountBanner({
  onSignedIn,
}: {
  onSignedIn?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const handleSignedIn = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: DSH_ACCOUNT_STATUS_KEY });
    onSignedIn?.();
  }, [onSignedIn, queryClient]);

  const { start, cancel, openAuthUrl, flow, starting, polling, error } =
    useDshLogin(handleSignedIn);

  const handleCopyUrl = async (url: string) => {
    try {
      await copyText(url);
      toast.success(t("common.copied", { defaultValue: "已复制" }));
    } catch {
      toast.error(t("common.copyFailed", { defaultValue: "复制失败" }));
    }
  };

  return (
    <div className="rounded-panel border border-border bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ProviderIconBox
            icon={resolveProviderIcon("dsh", "deepseek")}
            name="DeepSeek"
            className="bg-white text-neutral-900"
            fallbackClassName="bg-transparent text-neutral-600"
          />
          <div className="min-w-0">
            <div className="text-strong text-fg-1">
              {t("dsh.account.presetName", { defaultValue: "DeepSeek 账号" })}
            </div>
            <div className="mt-0.5 text-caption text-fg-2">
              {polling
                ? t("dsh.account.waitingBrowser", {
                    defaultValue: "请在浏览器中完成 DeepSeek 账号授权…",
                  })
                : t("dsh.account.empty", {
                    defaultValue:
                      "登录 DeepSeek 账号以使用官方模型（与 DeepSeek Harness 共用凭据）",
                  })}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {polling && flow ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => void openAuthUrl(flow.authUrl)}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {t("common.open", { defaultValue: "打开授权页" })}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => void handleCopyUrl(flow.authUrl)}
              >
                <Copy className="h-3.5 w-3.5" />
                {t("common.copy", { defaultValue: "复制链接" })}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8"
                onClick={cancel}
              >
                {t("common.cancel", { defaultValue: "取消" })}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5"
              disabled={starting}
              onClick={() => void start()}
            >
              {starting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogIn className="h-3.5 w-3.5" />
              )}
              {t("dsh.account.signIn", { defaultValue: "登录 DeepSeek 账号" })}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-control bg-danger-soft px-3 py-2 text-caption text-danger-text"
        >
          <span className="min-w-0 truncate">{error}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 px-2 text-xs"
            onClick={() => void start()}
          >
            {t("common.retry", { defaultValue: "重试" })}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * DeepSeek Harness 供应商页「已添加」里的官方账号卡：登录了才有。
 * 支持刷新余额、过期重登和退出登录。
 */
export function DshAccountCard({
  status,
  isFetching = false,
  onRefresh,
}: {
  status: DshAccountStatus;
  isFetching?: boolean;
  onRefresh?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  const refreshStatus = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: DSH_ACCOUNT_STATUS_KEY });
    onRefresh?.();
  }, [onRefresh, queryClient]);

  const { start, cancel, starting, polling } = useDshLogin(refreshStatus);

  const signOut = useMutation({
    mutationFn: dshApi.accountSignOut,
    onSuccess: async () => {
      setConfirmSignOut(false);
      await queryClient.invalidateQueries({ queryKey: DSH_ACCOUNT_STATUS_KEY });
    },
    onError: (error) =>
      toast.error(t("dsh.account.signOutFailed"), {
        description: extractErrorMessage(error) || undefined,
      }),
  });

  const name = accountName(status, t("dsh.account.unnamed"));
  const chips: CardChip[] = [
    {
      key: "official",
      label: t("providerCard.chip.official"),
      tone: "outline",
    },
  ];
  if (status.expired) {
    chips.push({
      key: "expired",
      label: t("dsh.account.expiredChip"),
      tone: "warning",
      title: t("dsh.account.expired"),
    });
  }
  const balance = status.wallets.map(formatWallet).join(" · ");
  const bonus = status.bonusWallets.map(formatWallet).join(" · ");

  return (
    <>
      <div
        data-tour="provider-card"
        className="group relative rounded-panel border border-border bg-surface transition-[border-color,box-shadow,background-color] duration-150 hover:border-border-strong hover:shadow-v7-sm"
      >
        <div className="flex min-h-[58px] items-center gap-3 py-2.5 pe-3 ps-2">
          <span className="w-4 shrink-0" />
          <ProviderIconBox
            icon={resolveProviderIcon("dsh", "deepseek")}
            name={name}
            className="bg-white text-neutral-900"
            fallbackClassName="bg-transparent text-neutral-600"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <h3
                className="m-0 min-w-0 truncate text-strong text-fg-1"
                title={name}
              >
                {name}
              </h3>
              {chips.map((chip) => (
                <CardChipBadge key={chip.key} chip={chip} />
              ))}
            </div>
            <div className="mt-0.5 truncate text-caption text-fg-2">
              {status.expired
                ? t("dsh.account.expired")
                : t("dsh.account.cardSubtitle")}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!status.error && !status.expired && (balance || bonus) && (
              <div className="flex flex-col items-end text-caption tabular-nums">
                {balance && (
                  <span className="max-w-[208px] truncate text-fg-1">
                    {t("dsh.account.balance", { amount: balance })}
                  </span>
                )}
                {bonus && (
                  <span className="max-w-[208px] truncate text-fg-2">
                    {t("dsh.account.bonus", { amount: bonus })}
                  </span>
                )}
              </div>
            )}
            {status.expired && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1"
                disabled={starting}
                onClick={() => (polling ? cancel() : void start())}
              >
                {starting || polling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogIn className="h-3.5 w-3.5" />
                )}
                {polling
                  ? t("common.cancel", { defaultValue: "取消" })
                  : t("dsh.account.signIn", { defaultValue: "重新登录" })}
              </Button>
            )}
            <HoverTip content={t("common.refresh", { defaultValue: "刷新" })}>
              <Button
                type="button"
                variant="quiet"
                size="icon-compact"
                aria-label={t("common.refresh", { defaultValue: "刷新" })}
                disabled={isFetching}
                onClick={refreshStatus}
              >
                <RefreshCw
                  className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`}
                  strokeWidth={1.5}
                />
              </Button>
            </HoverTip>
            <HoverTip content={t("dsh.account.signOut")}>
              <Button
                type="button"
                variant="quiet"
                size="icon-compact"
                aria-label={t("dsh.account.signOut")}
                disabled={signOut.isPending}
                onClick={() => setConfirmSignOut(true)}
              >
                <LogOut className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            </HoverTip>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={confirmSignOut}
        title={t("dsh.account.signOut")}
        message={t("dsh.account.signOutConfirm", { name })}
        pending={signOut.isPending}
        confirmText={t("dsh.account.signOut")}
        onConfirm={() => signOut.mutate()}
        onCancel={() => setConfirmSignOut(false)}
      />
    </>
  );
}
