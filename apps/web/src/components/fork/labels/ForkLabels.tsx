import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  CalendarClockIcon,
  CodeXmlIcon,
  FlameIcon,
  PencilIcon,
  SendIcon,
  TagIcon,
  UserRoundIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useQuietThreadShell,
  useQuietThreadShells,
} from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import {
  addLocalDays,
  customForkLabels,
  FORK_LABEL_CUSTOM_MAX_LENGTH,
  FORK_LABEL_PRESETS,
  forkDueState,
  isForkLabelPreset,
  isLocalDate,
  selectForkDashboardRows,
  staleForkLabelKeys,
  toLocalDate,
  type ForkDueFilter,
  type ForkDueState,
  type ForkLabelPresetId,
  type ForkStatusFilter,
} from "./forkLabels.logic";
import {
  clearForkLabel,
  closeForkLabelEditor,
  openForkLabelEditor,
  removeForkLabels,
  setForkLabel,
  useForkLabelEditorRequest,
  useForkLabelFields,
  useForkLabels,
} from "./forkLabelsStore";

export { openForkLabelEditor, useForkLabels };

type GT = ReturnType<typeof useGT>;

const PRESET_STYLE: Record<ForkLabelPresetId, { icon: LucideIcon; tone: string }> = {
  urgent: { icon: FlameIcon, tone: "text-red-600 dark:text-red-400" },
  "ready-to-send": { icon: SendIcon, tone: "text-emerald-600 dark:text-emerald-400" },
  "follow-up": { icon: CalendarClockIcon, tone: "text-violet-600 dark:text-violet-400" },
  "waiting-customer": { icon: UserRoundIcon, tone: "text-amber-600 dark:text-amber-400" },
  "waiting-developer": { icon: CodeXmlIcon, tone: "text-sky-600 dark:text-sky-400" },
};
const CUSTOM_STYLE = { icon: TagIcon, tone: "text-muted-foreground" };

function statusStyle(status: string) {
  return isForkLabelPreset(status) ? PRESET_STYLE[status] : CUSTOM_STYLE;
}

function presetLabel(id: ForkLabelPresetId, gt: GT): string {
  switch (id) {
    case "urgent":
      return gt({ context: "thread follow-up status" })`Urgent`;
    case "ready-to-send":
      return gt({ context: "thread follow-up status" })`Ready to send`;
    case "follow-up":
      return gt({ context: "thread follow-up status" })`Follow up later`;
    case "waiting-customer":
      return gt({ context: "thread follow-up status" })`Waiting on customer`;
    case "waiting-developer":
      return gt({ context: "thread follow-up status" })`Waiting on developer`;
  }
}

function statusLabel(status: string, gt: GT): string {
  return isForkLabelPreset(status) ? presetLabel(status, gt) : status;
}

/** The local calendar day, refreshed with the minute clock so it rolls over at midnight. */
function useLocalToday(): string {
  const nowMinute = useNowMinute();
  return toLocalDate(new Date(Date.parse(`${nowMinute}Z`)));
}

const DUE_TONE: Record<ForkDueState, string> = {
  overdue: "text-destructive-foreground",
  today: "text-warning-foreground",
  soon: "text-secondary-label",
  later: "text-secondary-label",
  none: "text-secondary-label",
};

function formatDue(due: string, today: string, gt: GT, locale: string | undefined): string {
  if (due === today) return gt({ context: "follow-up date" })`Today`;
  if (due === addLocalDays(today, 1)) return gt({ context: "follow-up date" })`Tomorrow`;
  const [year, month, day] = due.split("-").map(Number);
  const date = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  return date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(due.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}

function StatusIcon(props: { status: string; className?: string }) {
  const style = statusStyle(props.status);
  const Icon = style.icon;
  return <Icon aria-hidden className={cn("size-3 shrink-0", style.tone, props.className)} />;
}

/**
 * Subtle sidebar badge: the status icon, tinted, with a small date when one is set. It stays
 * non-interactive so clicks, drags and the context menu keep going to the row.
 */
export function ForkLabelBadge(props: { threadKey: string }) {
  const { status, due } = useForkLabelFields(props.threadKey);
  if (status === null) return null;
  return <ForkLabelBadgeContent status={status} due={due} />;
}

function ForkLabelBadgeContent(props: { status: string; due: string | null }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const today = useLocalToday();
  const label = statusLabel(props.status, gt);
  const dueState = forkDueState(props.due ?? undefined, today);
  const dueText = props.due ? formatDue(props.due, today, gt, locale) : null;
  const description = dueText ? `${label} · ${dueText}` : label;
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={description}
          data-testid="fork-label-badge"
          className="inline-flex shrink-0 items-center gap-0.5 text-3xs leading-none"
        />
      }
      side="top"
      label={description}
    >
      <StatusIcon status={props.status} />
      {dueText && (dueState === "overdue" || dueState === "today") ? (
        <span className={cn("tabular-nums", DUE_TONE[dueState])}>{dueText}</span>
      ) : null}
    </SharedTooltipTrigger>
  );
}

const STATUS_FILTERS: ReadonlyArray<ForkStatusFilter> = [
  "all",
  ...FORK_LABEL_PRESETS.map((preset) => preset.id),
  "custom",
];

function statusFilterLabel(filter: ForkStatusFilter, gt: GT): string {
  if (filter === "all") return gt({ context: "status filter" })`All statuses`;
  if (filter === "custom") return gt({ context: "status filter" })`Custom labels`;
  return presetLabel(filter, gt);
}

/** Dashboard of labeled threads, filterable by status, due date and text. */
export function ForkLabels() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigate = useNavigate();
  const labels = useForkLabels();
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const today = useLocalToday();
  const [status, setStatus] = useState<ForkStatusFilter>("all");
  const [due, setDue] = useState<ForkDueFilter>("any");
  const [query, setQuery] = useState("");

  const threads = shells.map((shell) => ({
    key: scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)),
    environmentId: shell.environmentId as string,
    archived: shell.archivedAt !== null,
    title: shell.title,
    shell,
  }));
  const stale = bootstrapped ? staleForkLabelKeys(labels, threads) : [];
  const staleSignature = stale.join("\n");
  // Deleted threads leave labels behind; drop them once every environment has loaded.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps browser-stored labels in step with the threads environments report, pruning deleted ones.
  useEffect(() => {
    if (staleSignature !== "") removeForkLabels(staleSignature.split("\n"));
  }, [staleSignature]);

  const rows = selectForkDashboardRows(labels, threads, { status, due, query, today });
  const projectTitle = (environmentId: string, projectId: string) =>
    projects.find((p) => p.environmentId === environmentId && p.id === projectId)?.title ?? null;
  const filtersActive = status !== "all" || due !== "any" || query.trim() !== "";

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="fork-labels-dashboard">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <div className="min-w-40 flex-1">
          <Input
            size="compact"
            type="search"
            placeholder={gt`Filter by title or label`}
            aria-label={gt`Filter by title or label`}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
        <Select
          value={status}
          items={Object.fromEntries(STATUS_FILTERS.map((f) => [f, statusFilterLabel(f, gt)]))}
          onValueChange={(value) => {
            if (value !== null && STATUS_FILTERS.includes(value as ForkStatusFilter))
              setStatus(value as ForkStatusFilter);
          }}
        >
          <SelectTrigger size="sm" className="w-auto min-w-36" aria-label={gt`Status`}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {STATUS_FILTERS.map((filter) => (
              <SelectItem key={filter} value={filter}>
                {statusFilterLabel(filter, gt)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <ToggleGroup
          aria-label={gt`Follow-up date`}
          value={[due]}
          onValueChange={(next) => {
            const value = next[0];
            setDue(
              value === "overdue" || value === "today" || value === "week" || value === "none"
                ? value
                : "any",
            );
          }}
        >
          <Toggle value="any">
            <T context="due filter">Any date</T>
          </Toggle>
          <Toggle value="overdue">
            <T context="due filter">Overdue</T>
          </Toggle>
          <Toggle value="today">
            <T context="due filter">Due today</T>
          </Toggle>
          <Toggle value="week">
            <T context="due filter">This week</T>
          </Toggle>
          <Toggle value="none">
            <T context="due filter">No date</T>
          </Toggle>
        </ToggleGroup>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-muted-foreground text-sm">
            {filtersActive ? (
              <T>No labeled threads match these filters.</T>
            ) : (
              <T>No labeled threads. Right-click a thread to set a status.</T>
            )}
          </p>
        ) : (
          <ul className="divide-y" aria-label={gt`Labeled threads`}>
            {rows.map((row) => {
              const ref = scopeThreadRef(row.thread.shell.environmentId, row.thread.shell.id);
              const project = projectTitle(row.thread.environmentId, row.thread.shell.projectId);
              return (
                <li
                  key={row.key}
                  className="group/fork-label flex items-center gap-2 px-3 py-1.5 hover:bg-accent/50"
                >
                  <span
                    className={cn(
                      "inline-flex w-40 shrink-0 items-center gap-1.5 truncate text-xs",
                      statusStyle(row.label.status).tone,
                    )}
                  >
                    <StatusIcon status={row.label.status} className="size-3.5" />
                    <span className="truncate">{statusLabel(row.label.status, gt)}</span>
                  </span>
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() =>
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(ref),
                      })
                    }
                  >
                    <span className="truncate">{row.thread.title}</span>
                    {project ? (
                      <span className="ms-2 text-muted-foreground text-xs">{project}</span>
                    ) : null}
                  </button>
                  <span
                    className={cn(
                      "w-20 shrink-0 text-end text-xs tabular-nums",
                      DUE_TONE[row.dueState],
                    )}
                  >
                    {row.label.due ? formatDue(row.label.due, today, gt, locale) : null}
                  </span>
                  <span className="flex shrink-0 items-center opacity-60 group-hover/fork-label:opacity-100 focus-within:opacity-100">
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Edit label`}
                      title={gt`Edit label`}
                      onClick={() => openForkLabelEditor(row.key)}
                    >
                      <PencilIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Clear label`}
                      title={gt`Clear label`}
                      onClick={() => clearForkLabel(row.key)}
                    >
                      <XIcon />
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Mount once. Opens for the thread passed to `openForkLabelEditor`. */
export function ForkLabelEditor() {
  const threadKey = useForkLabelEditorRequest((state) => state.threadKey);
  if (threadKey === null) return null;
  return <ForkLabelEditorDialog key={threadKey} threadKey={threadKey} />;
}

function ForkLabelEditorDialog(props: { threadKey: string }) {
  const gt = useGT();
  const id = useId();
  const labels = useForkLabels();
  const today = useLocalToday();
  const existing = labels[props.threadKey];
  const shell = useQuietThreadShell(parseScopedThreadKey(props.threadKey));
  const [choice, setChoice] = useState<ForkLabelPresetId | "custom">(() =>
    existing === undefined
      ? "follow-up"
      : isForkLabelPreset(existing.status)
        ? existing.status
        : "custom",
  );
  const [custom, setCustom] = useState(() =>
    existing && !isForkLabelPreset(existing.status) ? existing.status : "",
  );
  const [due, setDue] = useState(existing?.due ?? "");
  const suggestions = customForkLabels(labels)
    .filter((label) => label !== custom)
    .slice(0, 6);
  const status = choice === "custom" ? custom.trim() : choice;
  const dueValid = due === "" || isLocalDate(due);
  const canSave = status !== "" && dueValid;

  const save = () => {
    if (!canSave) return;
    setForkLabel(props.threadKey, { status, due: due === "" ? null : due });
    closeForkLabelEditor();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeForkLabelEditor();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Thread status</T>
            </DialogTitle>
            <DialogDescription>
              <span className="block truncate">
                {shell?.title ?? <T>Set a status and an optional follow-up date.</T>}
              </span>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div
                role="radiogroup"
                aria-label={gt`Status`}
                className="grid grid-cols-1 gap-1 sm:grid-cols-2"
              >
                {FORK_LABEL_PRESETS.map((preset) => (
                  <StatusOption
                    key={preset.id}
                    selected={choice === preset.id}
                    onSelect={() => setChoice(preset.id)}
                    status={preset.id}
                    label={presetLabel(preset.id, gt)}
                  />
                ))}
                <StatusOption
                  selected={choice === "custom"}
                  onSelect={() => setChoice("custom")}
                  status=""
                  label={gt`Custom label`}
                />
              </div>
              {choice === "custom" ? (
                <div className="flex flex-col gap-2">
                  <Input
                    size="sm"
                    autoFocus
                    aria-label={gt`Custom label`}
                    placeholder={gt`Label name`}
                    maxLength={FORK_LABEL_CUSTOM_MAX_LENGTH}
                    value={custom}
                    onChange={(event) => setCustom(event.currentTarget.value)}
                  />
                  {suggestions.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {suggestions.map((suggestion) => (
                        <Button
                          key={suggestion}
                          type="button"
                          size="xs-pill"
                          variant="outline"
                          onClick={() => setCustom(suggestion)}
                        >
                          <TagIcon />
                          {suggestion}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-due`}>
                  <T>Follow-up date</T>
                </Label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input
                    nativeInput
                    id={`${id}-due`}
                    type="date"
                    size="sm"
                    className="w-auto"
                    value={due}
                    onChange={(event) => setDue(event.currentTarget.value)}
                  />
                  <Button type="button" size="xs" variant="outline" onClick={() => setDue(today)}>
                    <T context="follow-up date">Today</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setDue(addLocalDays(today, 1))}
                  >
                    <T context="follow-up date">Tomorrow</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setDue(addLocalDays(today, 7))}
                  >
                    <T context="follow-up date">In a week</T>
                  </Button>
                  {due !== "" ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost-muted"
                      onClick={() => setDue("")}
                    >
                      <T context="follow-up date">No date</T>
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            {existing ? (
              <Button
                type="button"
                variant="destructive-outline"
                className="sm:mr-auto"
                onClick={() => {
                  clearForkLabel(props.threadKey);
                  closeForkLabelEditor();
                }}
              >
                <T>Clear label</T>
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={closeForkLabelEditor}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!canSave}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function StatusOption(props: {
  selected: boolean;
  onSelect: () => void;
  status: string;
  label: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.selected}
      onClick={props.onSelect}
      className={cn(
        "flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-start text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.selected
          ? "border-primary/60 bg-primary/8 text-foreground"
          : "border-transparent text-secondary-label hover:bg-accent",
      )}
    >
      <StatusIcon status={props.status} className="size-3.5" />
      <span className="truncate">{props.label}</span>
    </button>
  );
}
