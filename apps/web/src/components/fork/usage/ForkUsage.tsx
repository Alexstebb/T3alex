import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { ServerProvider } from "@t3tools/contracts";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { GaugeIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useComposerDraftStore } from "../../../composerDraftStore";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import { LimitWindows } from "../../usage/UsageLimits";
import { Alert, AlertDescription, AlertTitle } from "../../ui/alert";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Switch } from "../../ui/switch";
import {
  autoSwitchAllowed,
  FORK_USAGE_WARN_LEVELS,
  providerHeadroom,
  type HeadroomStatus,
  type ProviderHeadroom,
  warningKey,
} from "./forkUsage.logic";
import {
  autoSwitchThreadState,
  useActiveChatUsage,
  useForkUsagePrefs,
  useSwitchChatProvider,
  useUsageNow,
  useUsagePresentations,
} from "./useForkUsage";

export { useForkUsageWarning } from "./useForkUsage";

const providerName = (provider: ServerProvider) => provider.displayName ?? provider.instanceId;

function StatusBadge({ status }: { readonly status: HeadroomStatus }) {
  switch (status) {
    case "exhausted":
      return (
        <Badge variant="error" size="sm">
          <T>Limit reached</T>
        </Badge>
      );
    case "low":
      return (
        <Badge variant="warning" size="sm">
          <T>Running low</T>
        </Badge>
      );
    case "ok":
      return (
        <Badge variant="success" size="sm">
          <T>OK</T>
        </Badge>
      );
    case "unknown":
      return (
        <Badge variant="outline" size="sm">
          <T>No limit data</T>
        </Badge>
      );
  }
}

function useHeadroomLine() {
  const gt = useGT();
  const m = useMessages();
  return (headroom: ProviderHeadroom, now: number) => {
    if (headroom.window === null) return null;
    const resets = formatResetsIn(headroom.window, now, m);
    const left = gt`${{ remaining: headroom.remaining ?? 0 }}% left in ${{ window: headroom.window.label }}`;
    return resets === null ? left : `${left}, ${resets}`;
  };
}

/** Sidebar alert for the open chat when its provider runs low, plus the opt-in switch rule. */
export function ForkUsageMonitor() {
  const chat = useActiveChatUsage();
  const switchProvider = useSwitchChatProvider();
  const headroomLine = useHeadroomLine();
  const pendingPick = useComposerDraftStore((store) => {
    if (chat === null) return null;
    const draft = store.draftsByThreadKey[scopedThreadKey(chat.ref)];
    return draft?.modelSelectionExplicit === true ? (draft.activeProvider ?? null) : null;
  });
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const warning =
    chat !== null && (chat.headroom.status === "low" || chat.headroom.status === "exhausted");
  const key =
    chat === null
      ? null
      : warningKey(`${chat.ref.environmentId}:${chat.ref.threadId}`, chat.provider, chat.headroom);
  const ruleArmed = warning && chat.prefs.autoSwitch && chat.alternative !== null;

  const applyRule = useEffectEvent(() => {
    if (!ruleArmed || chat === null || key === null || autoApplied.has(key)) return;
    const thread = autoSwitchThreadState(chat.ref, chat.shell);
    if (!autoSwitchAllowed(chat.prefs, chat.headroom, thread, chat.alternative)) return;
    autoApplied.add(key);
    if (chat.alternative !== null) {
      switchProvider(chat.ref, chat.alternative.provider, chat.providers, { automatic: true });
    }
  });
  // Re-checked when the chat goes idle, so a busy chat is prepared once its turn ends.
  const runStatus = chat?.shell.latestRun?.status ?? null;
  const runtimeStatus = chat?.shell.runtime?.status ?? null;
  const ruleTrigger = ruleArmed ? `${key}\0${runStatus}\0${runtimeStatus}` : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the opt-in rule writes the composer draft store (outside React) once per chat and quota window
  useEffect(() => {
    if (ruleTrigger !== null) applyRule();
  }, [ruleTrigger]);

  if (!warning || key === null || dismissed.has(key)) return null;
  const alternative = chat.alternative;
  const pendingProvider =
    pendingPick === null || pendingPick === chat.provider.instanceId
      ? null
      : (chat.providers.find((entry) => entry.instanceId === pendingPick) ?? null);
  return (
    <Alert variant="warning" size="compact" className="mx-2 mb-2 w-auto">
      <GaugeIcon />
      <AlertTitle>
        {chat.headroom.status === "exhausted" ? (
          <T>
            <Var>{providerName(chat.provider)}</Var> has reached its limit
          </T>
        ) : (
          <T>
            <Var>{providerName(chat.provider)}</Var> is running low
          </T>
        )}
      </AlertTitle>
      <AlertDescription>
        <span>{headroomLine(chat.headroom, chat.now)}</span>
        {pendingProvider !== null ? (
          <span>
            <T>
              Next message goes to <Var>{providerName(pendingProvider)}</Var>.
            </T>
          </span>
        ) : alternative === null ? (
          <span>
            <T>No other signed-in provider has room right now.</T>
          </span>
        ) : null}
        <span className="flex flex-wrap items-center gap-2">
          {pendingProvider === null && alternative !== null ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => switchProvider(chat.ref, alternative.provider, chat.providers)}
            >
              <T>
                Continue on <Var>{providerName(alternative.provider)}</Var>
              </T>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setDismissed((current) => new Set(current).add(key))}
          >
            <XIcon />
            <T>Dismiss</T>
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}

const autoApplied = new Set<string>();

function ProviderRow({
  provider,
  now,
}: {
  readonly provider: ServerProvider;
  readonly now: number;
}) {
  const [prefs] = useForkUsagePrefs();
  const headroom = providerHeadroom(provider, now, prefs.warnAtRemaining);
  const windows = provider.usageLimits?.windows ?? [];
  const unavailable = provider.usageLimits?.unavailable?.message;
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <span className="flex items-center gap-2 text-sm">
        <span className="truncate font-medium">
          <Var>{providerName(provider)}</Var>
        </span>
        <StatusBadge status={headroom.status} />
      </span>
      {windows.length > 0 ? (
        <LimitWindows
          driver={provider.driver}
          accentColor={provider.accentColor}
          windows={windows}
          now={now}
          compact
        />
      ) : (
        <span className="text-muted-foreground text-xs">
          {unavailable ?? (
            <T>This provider does not report usage limits to T3, so there is no early warning.</T>
          )}
        </span>
      )}
    </li>
  );
}

/** Dashboard tab: live provider limits, warning level, the open chat's handoff and the rule. */
export function ForkUsage() {
  const gt = useGT();
  const [prefs, setPrefs] = useForkUsagePrefs();
  const presentations = useUsagePresentations();
  const now = useUsageNow();
  const chat = useActiveChatUsage();
  const switchProvider = useSwitchChatProvider();
  const headroomLine = useHeadroomLine();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.allSettled(
      Array.from(presentations, ([environmentId, presentation]) =>
        presentation.connection.phase === "connected" && presentation.serverConfig !== null
          ? refreshUsageLimits(environmentId, () =>
              refreshProviders({ environmentId, input: { limitsOnly: true, fresh: true } }),
            )
          : undefined,
      ),
    );
    setRefreshing(false);
  };

  const environments = [...presentations].flatMap(([environmentId, presentation]) => {
    const providers = (presentation.serverConfig?.providers ?? []).filter(
      (provider) => provider.enabled && provider.installed,
    );
    return providers.length === 0
      ? []
      : [{ environmentId, label: presentation.entry.target.label, providers }];
  });

  return (
    <div className="flex flex-col gap-4 p-3 text-sm">
      <div className="flex items-center gap-2">
        <h2 className="font-medium">
          <T>Usage and handoff</T>
        </h2>
        <Button
          size="xs"
          variant="ghost"
          className="ms-auto"
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshCwIcon />
          {refreshing ? gt`Refreshing…` : gt`Refresh`}
        </Button>
      </div>

      {chat === null ? null : (
        <section className="flex flex-col gap-2 rounded-lg border p-3">
          <span className="flex items-center gap-2">
            <span className="text-muted-foreground text-xs">
              <T>This chat</T>
            </span>
            <span className="font-medium">
              <Var>{providerName(chat.provider)}</Var>
            </span>
            <StatusBadge status={chat.headroom.status} />
          </span>
          {chat.headroom.window === null ? null : (
            <span className="text-muted-foreground text-xs">
              {headroomLine(chat.headroom, chat.now)}
            </span>
          )}
          {chat.alternative === null ? (
            <span className="text-muted-foreground text-xs">
              <T>No other signed-in provider on this machine has room to take over.</T>
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant={chat.headroom.status === "ok" ? "outline" : "default"}
                onClick={() =>
                  chat.alternative &&
                  switchProvider(chat.ref, chat.alternative.provider, chat.providers)
                }
              >
                <T>
                  Continue on <Var>{providerName(chat.alternative.provider)}</Var>
                </T>
              </Button>
              <span className="text-muted-foreground text-xs">
                <T>Takes effect on your next message, with the conversation carried over.</T>
              </span>
            </span>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-lg border p-3">
        <label className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <T>Warn when a limit has this much left</T>
          </span>
          <Select
            value={String(prefs.warnAtRemaining)}
            onValueChange={(value) => {
              const level = FORK_USAGE_WARN_LEVELS.find((entry) => String(entry) === value);
              if (level !== undefined) setPrefs({ ...prefs, warnAtRemaining: level });
            }}
          >
            <SelectTrigger size="sm" className="w-24" aria-label={gt`Warning level`}>
              <SelectValue>{`${prefs.warnAtRemaining}%`}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {FORK_USAGE_WARN_LEVELS.map((level) => (
                <SelectItem key={level} value={String(level)}>{`${level}%`}</SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </label>
        <label className="flex items-start gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <T>Prepare the switch automatically</T>
            <span className="text-muted-foreground text-xs">
              <T>
                Off by default. When the open chat&apos;s provider passes the warning level and the
                chat is idle, its next message is set to the suggested provider. Nothing is sent
                until you send it, a model you picked yourself is never replaced, and running or
                queued turns keep their model.
              </T>
            </span>
          </span>
          <Switch
            checked={prefs.autoSwitch}
            onCheckedChange={(checked) => setPrefs({ ...prefs, autoSwitch: checked })}
            aria-label={gt`Prepare the switch automatically`}
          />
        </label>
      </section>

      {environments.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          <T>No connected machine reports providers yet.</T>
        </p>
      ) : (
        environments.map((environment) => (
          <section key={environment.environmentId} className="flex flex-col">
            {environments.length > 1 ? (
              <h3 className="text-muted-foreground text-xs">
                <Var>{environment.label}</Var>
              </h3>
            ) : null}
            <ul className="divide-y">
              {environment.providers.map((provider) => (
                <ProviderRow key={provider.instanceId} provider={provider} now={now} />
              ))}
            </ul>
          </section>
        ))
      )}

      <p className="text-muted-foreground text-xs">
        <T>
          Figures come from what each provider reports to T3 (the same data as Usage → Limits) and
          update when T3 polls or you refresh. Providers without limit data get no early warning,
          only T3&apos;s own notice when a limit stops a turn. Switching uses T3&apos;s built-in
          handoff, which only some providers support.
        </T>
      </p>
    </div>
  );
}
