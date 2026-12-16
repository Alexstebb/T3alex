import { T, plural, part, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { useNowMinute } from "../../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "../../../timestampFormat";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Switch } from "../../ui/switch";
import {
  CLEANUP_PROTECTION_REASONS,
  DAY_MS,
  evaluateCleanupCandidate,
  selectCleanupCandidates,
  type CleanupContext,
  type CleanupProtectionReason,
} from "./cleanupEligibility";
import {
  appendAutoArchiveLog,
  clampRuleDays,
  removeFromAutoArchiveLog,
  selectAutoArchiveTargets,
  setAutoRuleDays,
  setAutoRuleEnabled,
  useAutoArchiveLog,
  useCleanupSettings,
  useManualCleanupOptions,
  type AutoRuleName,
  type CleanupSettings,
} from "./cleanupSettings";
import { useCleanupArchiver, type ArchiveOutcome } from "./useCleanupArchiver";
import { useCleanupData } from "./useCleanupData";

const IDLE_CHOICES = ["1", "7", "30", "90"] as const;
type IdleChoice = (typeof IDLE_CHOICES)[number];

function useReasonLabel() {
  const gt = useGT();
  return (reason: CleanupProtectionReason): string => {
    switch (reason) {
      case "archived":
        return gt`Already archived`;
      case "uncertain":
        return gt`Not fully loaded or offline`;
      case "active":
        return gt`Open right now`;
      case "running":
        return gt`Running or waiting on its own work`;
      case "limitStopped":
        return gt`Stopped on a usage limit`;
      case "backgroundLeftover":
        return gt`Still lists background commands or monitors`;
      case "needsYou":
        return gt`Waiting for your answer or approval`;
      case "unread":
        return gt`Unread`;
      case "pinned":
        return gt`Pinned`;
      case "followUp":
        return gt`Has a follow-up label`;
      case "scheduled":
        return gt`Used by a scheduled task`;
      case "linked":
        return gt`Linked to other chats, agents, issues or PRs`;
      case "grouped":
        return gt`In a section or group`;
      case "snoozed":
        return gt`Snoozed`;
      case "keptActive":
        return gt`Kept active by you`;
      case "notFinished":
        return gt`Last run did not finish`;
      case "tooRecent":
        return gt`Active too recently`;
    }
  };
}

/** The cleanup tab: preview finished chats, archive them with Undo, and opt into automation. */
export function ForkCleanup() {
  const gt = useGT();
  const messages = useMessages();
  const id = useId();
  const reasonLabel = useReasonLabel();
  const data = useCleanupData();
  const { archive } = useCleanupArchiver();
  const [idleDays, setIdleDays] = useState<IdleChoice>("7");
  const [options, setOptions] = useManualCleanupOptions();
  // Plain rows start ticked and opted-in rows start unticked; each set holds the exceptions.
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(() => new Set());
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ArchiveOutcome | null>(null);

  const minIdleMs = Number(idleDays) * DAY_MS;
  const context: CleanupContext = {
    ...data.context,
    minIdleMs,
    waive: { unread: options.includeUnread, grouped: options.includeSectioned },
  };
  const { eligible, protectedCounts } = selectCleanupCandidates(data.threads, context);
  const isSelected = ({ key, waived }: (typeof eligible)[number]) =>
    waived.length === 0 ? !deselected.has(key) : ticked.has(key);
  const selectedKeys = eligible.filter(isSelected).map(({ key }) => key);
  const allSelected = selectedKeys.length === eligible.length && eligible.length > 0;
  // "Archive all" stays with chats that qualify on their own; opted-in ones need a tick.
  const plainKeys = eligible.filter(({ waived }) => waived.length === 0).map(({ key }) => key);
  const optedInCount = eligible.length - plainKeys.length;

  const runArchive = (keys: ReadonlyArray<string>) => {
    if (keys.length === 0 || busy) return;
    setBusy(true);
    setOutcome(null);
    const recheck = context;
    void archive(keys, (shell) => evaluateCleanupCandidate(shell, recheck).eligible)
      .then((outcome) => {
        setOutcome(outcome);
        setDeselected(new Set());
        setTicked(new Set());
      })
      .finally(() => setBusy(false));
  };

  const toggle = (key: string, optedIn: boolean, checked: boolean) => {
    const update = (current: ReadonlySet<string>, add: boolean) => {
      const next = new Set(current);
      if (add) next.add(key);
      else next.delete(key);
      return next;
    };
    if (optedIn) setTicked((current) => update(current, checked));
    else setDeselected((current) => update(current, !checked));
  };
  const selectAll = (checked: boolean) => {
    setDeselected(checked ? new Set() : new Set(plainKeys));
    setTicked(
      checked
        ? new Set(eligible.filter(({ waived }) => waived.length > 0).map(({ key }) => key))
        : new Set(),
    );
  };
  const waiverLabel = (key: string, waiver: "unread" | "grouped", groupName?: string) =>
    waiver === "unread"
      ? gt`Unread`
      : (data.sectionNameByThread.get(key) ?? groupName ?? gt`In a section or group`);

  const protectedTotal = Object.values(protectedCounts).reduce((sum, n) => sum + (n ?? 0), 0);

  return (
    <div className="flex flex-col gap-6" data-testid="fork-cleanup">
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-medium text-sm">
            <T>Archive finished chats</T>
          </h2>
          <p className="text-muted-foreground text-xs">
            <T>
              By default only one-off chats you have read and that finished cleanly are offered.
              Archiving can be undone right away, and archived chats stay under Settings → Archived
              threads.
            </T>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`${id}-idle`}>
            <T>Quiet for at least</T>
          </Label>
          <Select
            value={idleDays}
            items={{
              "1": gt`1 day`,
              "7": gt`7 days`,
              "30": gt`30 days`,
              "90": gt`90 days`,
            }}
            onValueChange={(value) => {
              if (IDLE_CHOICES.includes(value as IdleChoice)) setIdleDays(value as IdleChoice);
            }}
          >
            <SelectTrigger id={`${id}-idle`} className="w-28" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {IDLE_CHOICES.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {gt`${plural({ count: Number(choice) }, { one: part`${{ count: Number(choice) }} day`, other: part`${{ count: Number(choice) }} days` })}`}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        <div className="flex flex-col gap-2">
          {(
            [
              ["includeUnread", gt`Include unread chats`],
              ["includeSectioned", gt`Include chats in sections and groups`],
            ] as const
          ).map(([name, label]) => (
            <div key={name} className="flex items-center gap-2">
              <Switch
                id={`${id}-${name}`}
                checked={options[name]}
                onCheckedChange={(checked) =>
                  setOptions((current) => ({ ...current, [name]: checked }))
                }
              />
              <Label htmlFor={`${id}-${name}`}>{label}</Label>
            </div>
          ))}
          {optedInCount > 0 ? (
            <p className="text-muted-foreground text-xs">
              <T>
                Chats these switches add are marked and start unticked. Tick the ones you want;
                Archive all eligible leaves them out.
              </T>
            </p>
          ) : null}
        </div>

        {!data.complete ? (
          <p className="text-muted-foreground text-xs" role="status">
            <T>Loading chats… Nothing is offered until everything has loaded.</T>
          </p>
        ) : eligible.length === 0 ? (
          <p className="text-muted-foreground text-xs" role="status">
            <T>No chats to clean up right now.</T>
          </p>
        ) : (
          <>
            <div className="flex items-center gap-2 text-xs">
              <Checkbox
                aria-label={gt`Select all`}
                checked={allSelected}
                indeterminate={!allSelected && selectedKeys.length > 0}
                onCheckedChange={(checked) => selectAll(checked)}
              />
              <span>
                {gt`${{ selected: selectedKeys.length }} of ${{ total: eligible.length }} selected`}
              </span>
            </div>
            <ul className="flex max-h-80 flex-col overflow-y-auto rounded-md border">
              {eligible.map((candidate) => {
                const { key, thread, waived } = candidate;
                const checkboxId = `${id}-${key}`;
                return (
                  <li
                    key={key}
                    className="flex items-center gap-2 border-b px-2 py-1.5 last:border-b-0"
                  >
                    <Checkbox
                      id={checkboxId}
                      checked={isSelected(candidate)}
                      onCheckedChange={(checked) => toggle(key, waived.length > 0, checked)}
                    />
                    <label htmlFor={checkboxId} className="min-w-0 flex-1 truncate text-sm">
                      {thread.title}
                    </label>
                    {waived.map((waiver) => (
                      <span
                        key={waiver}
                        data-cleanup-waiver={waiver}
                        className="max-w-[35%] shrink truncate rounded-sm bg-muted px-1.5 py-0.5 text-muted-foreground text-xs"
                      >
                        {waiverLabel(key, waiver, thread.group?.name)}
                      </span>
                    ))}
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {formatRelativeTimeLabel(thread.updatedAt, data.context.nowMs, messages)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy || selectedKeys.length === 0}
                onClick={() => runArchive(selectedKeys)}
              >
                {gt`Archive selected (${{ count: selectedKeys.length }})`}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || plainKeys.length === 0}
                onClick={() => runArchive(plainKeys)}
              >
                {gt`Archive all eligible (${{ count: plainKeys.length }})`}
              </Button>
            </div>
          </>
        )}

        {outcome !== null && (
          <p className="text-muted-foreground text-xs" role="status">
            {gt`Archived ${{ archived: outcome.archived.length }}. Skipped ${{ skipped: outcome.skipped }} that changed. Failed ${{ failed: outcome.failed }}.`}
          </p>
        )}

        {data.complete && (protectedTotal > 0 || data.unavailableEnvironmentCount > 0) && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              {gt`${{ count: protectedTotal }} chats are protected`}
            </summary>
            <ul className="mt-2 flex flex-col gap-1 pl-4">
              {CLEANUP_PROTECTION_REASONS.filter(
                (reason) => (protectedCounts[reason] ?? 0) > 0,
              ).map((reason) => (
                <li key={reason} className="flex justify-between gap-4">
                  <span>{reasonLabel(reason)}</span>
                  <span className="tabular-nums">{protectedCounts[reason]}</span>
                </li>
              ))}
              {data.unavailableEnvironmentCount > 0 && (
                <li className="text-muted-foreground">
                  {gt`${{ count: data.unavailableEnvironmentCount }} environments are offline or still loading; their chats are left alone.`}
                </li>
              )}
            </ul>
          </details>
        )}
      </section>

      <AutoArchiveSettings />
    </div>
  );
}

function AutoArchiveSettings() {
  const gt = useGT();
  const messages = useMessages();
  const id = useId();
  const [settings, setSettings] = useCleanupSettings();
  const [log] = useAutoArchiveLog();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const { restore } = useCleanupArchiver();
  const [restoring, setRestoring] = useState(false);

  const update = (next: (current: CleanupSettings) => CleanupSettings) => setSettings(next);
  const toggleRule = (rule: AutoRuleName, enabled: boolean) =>
    update((current) => setAutoRuleEnabled(current, rule, enabled, new Date().toISOString()));
  const changeDays = (rule: AutoRuleName, value: string) => {
    const days = Number(value);
    if (Number.isFinite(days)) update((current) => setAutoRuleDays(current, rule, days));
  };

  const restoreKeys = (keys: ReadonlyArray<string>) => {
    if (restoring || keys.length === 0) return;
    setRestoring(true);
    void restore(keys)
      .then(({ restored }) => removeFromAutoArchiveLog(new Set(restored)))
      .finally(() => setRestoring(false));
  };

  const rules: ReadonlyArray<{ name: AutoRuleName; label: string; help: string }> = [
    {
      name: "oldChats",
      label: gt`Archive old finished chats automatically`,
      help: gt`Covers only chats that go quiet after you turn this on, once they have been quiet for the number of days below.`,
    },
    {
      name: "newChatLifetime",
      label: gt`Give new chats a lifetime`,
      help: gt`Covers only chats started after you turn this on. They are archived when they reach this age and are finished and read.`,
    },
  ];

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="font-medium text-sm">
          <T>Automatic archiving</T>
        </h2>
        <p className="text-muted-foreground text-xs">
          <T>
            Off by default and stored on this device only. The same protections apply as above. It
            never reaches back to chats from before you switched it on, archives at most 10 chats at
            a time, and lists everything it archived here so you can restore it.
          </T>
        </p>
      </div>
      {rules.map(({ name, label, help }) => (
        <div key={name} className="flex flex-col gap-2 rounded-md border p-3">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${id}-${name}`}>{label}</Label>
            <Switch
              id={`${id}-${name}`}
              checked={settings[name].enabled}
              onCheckedChange={(checked) => toggleRule(name, checked)}
            />
          </div>
          <p className="text-muted-foreground text-xs">{help}</p>
          <div className="flex items-center gap-2">
            <Label htmlFor={`${id}-${name}-days`}>
              <T>Days</T>
            </Label>
            <input
              id={`${id}-${name}-days`}
              className="w-20 rounded-md border bg-background px-2 py-1 text-sm"
              type="number"
              min={1}
              max={365}
              value={clampRuleDays(settings[name].days)}
              onChange={(event) => changeDays(name, event.target.value)}
            />
          </div>
          {settings[name].enabled && settings[name].since !== null && (
            <p className="text-muted-foreground text-xs">
              {gt`On since ${{ when: formatRelativeTimeLabel(settings[name].since, nowMs, messages) }}`}
            </p>
          )}
        </div>
      ))}

      {log.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-medium text-xs">
              <T>Archived automatically</T>
            </h3>
            <Button
              size="xs"
              variant="outline"
              disabled={restoring}
              onClick={() => restoreKeys(log.map((entry) => entry.threadKey))}
            >
              <T>Restore all</T>
            </Button>
          </div>
          <ul className="flex max-h-60 flex-col overflow-y-auto rounded-md border">
            {log.map((entry) => (
              <li
                key={`${entry.threadKey}-${entry.archivedAt}`}
                className="flex items-center gap-2 border-b px-2 py-1.5 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-sm">{entry.title}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  {formatRelativeTimeLabel(entry.archivedAt, nowMs, messages)}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={restoring}
                  onClick={() => restoreKeys([entry.threadKey])}
                >
                  <T>Restore</T>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Waits this long after start so live state (runs, visits, schedules) has settled. */
const AUTO_START_DELAY_MS = 3 * 60 * 1000;
const AUTO_PASS_INTERVAL_MS = 15 * 60 * 1000;
const AUTO_TICK_MS = 60 * 1000;

/** Mount once at app level. Does nothing, and subscribes to nothing, until a rule is on. */
export function ForkAutoArchive() {
  const [settings] = useCleanupSettings();
  if (!settings.oldChats.enabled && !settings.newChatLifetime.enabled) return null;
  return <AutoArchiveRunner settings={settings} />;
}

function AutoArchiveRunner({ settings }: { settings: CleanupSettings }) {
  const data = useCleanupData();
  const { archive } = useCleanupArchiver();
  const mountedAt = useRef<number | null>(null);
  const lastPassAt = useRef(0);
  const running = useRef(false);

  const pass = useEffectEvent(() => {
    const now = Date.now();
    if (mountedAt.current === null) mountedAt.current = now;
    if (!data.complete || running.current) return;
    if (now - mountedAt.current < AUTO_START_DELAY_MS) return;
    if (now - lastPassAt.current < AUTO_PASS_INTERVAL_MS) return;
    lastPassAt.current = now;
    const targets = selectAutoArchiveTargets(data.threads, data.context, settings);
    if (targets.length === 0) return;
    const byKey = new Map(targets.map((target) => [target.key, target]));
    running.current = true;
    void archive(
      targets.map(({ key }) => key),
      (shell) =>
        selectAutoArchiveTargets([shell], { ...data.context, nowMs: Date.now() }, settings).length >
        0,
    )
      .then(({ archived }) => {
        const archivedAt = new Date().toISOString();
        appendAutoArchiveLog(
          archived.flatMap((key) => {
            const target = byKey.get(key);
            return target
              ? [{ threadKey: key, title: target.thread.title, archivedAt, rule: target.rule }]
              : [];
          }),
        );
      })
      .finally(() => {
        running.current = false;
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer that archives against live server state
  useEffect(() => {
    pass();
    const timer = setInterval(pass, AUTO_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  return null;
}
