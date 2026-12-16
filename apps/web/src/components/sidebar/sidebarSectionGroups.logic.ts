import type { ThreadGroup } from "@t3tools/contracts";

import { arrangeSectionThreads } from "./sidebarSectionArrangement.logic";
import {
  countSectionLampTones,
  resolveSectionLamp,
  SECTION_LAMP_TONES,
  type SectionLamp,
  type SectionLampTone,
} from "./sidebarSectionLamp.logic";

/** A native group's heading inside a permanent section. */
export interface SectionGroupHeading<T> {
  readonly group: ThreadGroup;
  /** Every member the section lists, in its order. */
  readonly members: readonly T[];
  readonly collapsed: boolean;
  /** The collapsed group's light for the members it hides; null while open. */
  readonly lamp: SectionLamp | null;
}

export type SectionRow<T> =
  | { readonly kind: "thread"; readonly thread: T; readonly groupId: string | null }
  | { readonly kind: "group"; readonly heading: SectionGroupHeading<T> };

type Unit<T> =
  | { readonly kind: "thread"; readonly thread: T }
  | { readonly kind: "group"; readonly group: ThreadGroup; readonly members: T[] };

/** The row id of a group heading in a section; never a thread key nor an upstream `group:` row. */
export function sectionGroupRowId(sectionId: string, groupId: string) {
  return `section-group:${sectionId}:${groupId}`;
}

const GROUP_DROP_SEPARATOR = "#group:";

/** The drop target of a group heading: its section, and the group the drop joins. */
export function sectionGroupDropTarget(sectionId: string, groupId: string) {
  return `${sectionId}${GROUP_DROP_SEPARATOR}${groupId}`;
}

export function parseSectionDropTarget(target: string) {
  const at = target.lastIndexOf(GROUP_DROP_SEPARATOR);
  return at === -1
    ? { sectionId: target, groupId: null }
    : { sectionId: target.slice(0, at), groupId: target.slice(at + GROUP_DROP_SEPARATOR.length) };
}

function mostUrgentTone(tones: readonly (SectionLampTone | null)[]): SectionLampTone | null {
  let best: SectionLampTone | null = null;
  for (const tone of tones) {
    if (tone === null) continue;
    if (best === null || SECTION_LAMP_TONES.indexOf(tone) < SECTION_LAMP_TONES.indexOf(best)) {
      best = tone;
    }
  }
  return best;
}

/**
 * An open section's rows with its native groups kept together under a heading. A group takes
 * the place of its first member and counts as one row toward the limit; it floats as its most
 * urgent member would. A collapsed group shows only the open chat among its members.
 */
export function arrangeSectionGroupRows<
  T extends { readonly group?: ThreadGroup | null | undefined },
>(input: {
  /** The section's chats in display order. */
  readonly threads: readonly T[];
  readonly keyOf: (thread: T) => string;
  readonly toneOf: (thread: T) => SectionLampTone | null;
  readonly isPinned: (thread: T) => boolean;
  readonly routeThreadKey: string | null;
  readonly limit: number;
  readonly isGroupCollapsed: (groupId: string) => boolean;
  /** A group with the section's own id stands for the section itself and gets no heading. */
  readonly sectionId?: string;
}) {
  const units: Unit<T>[] = [];
  const groupUnits = new Map<string, Extract<Unit<T>, { kind: "group" }>>();
  let routeUnit: Unit<T> | null = null;
  for (const thread of input.threads) {
    const group = thread.group != null && thread.group.id !== input.sectionId ? thread.group : null;
    let unit: Unit<T>;
    if (group === null) {
      unit = { kind: "thread", thread };
      units.push(unit);
    } else {
      const existing = groupUnits.get(group.id);
      if (existing) {
        existing.members.push(thread);
        unit = existing;
      } else {
        const created = { kind: "group" as const, group, members: [thread] };
        groupUnits.set(group.id, created);
        units.push(created);
        unit = created;
      }
    }
    if (input.routeThreadKey !== null && input.keyOf(thread) === input.routeThreadKey) {
      routeUnit = unit;
    }
  }
  const unitKey = (unit: Unit<T>) =>
    unit.kind === "thread" ? input.keyOf(unit.thread) : `group:${unit.group.id}`;
  const arranged = arrangeSectionThreads({
    threads: units,
    keyOf: unitKey,
    toneOf: (unit) =>
      unit.kind === "thread"
        ? input.toneOf(unit.thread)
        : mostUrgentTone(unit.members.map(input.toneOf)),
    isPinned: (unit) =>
      unit.kind === "thread"
        ? input.isPinned(unit.thread)
        : unit.members.some((member) => input.isPinned(member)),
    routeThreadKey: routeUnit === null ? null : unitKey(routeUnit),
    limit: input.limit,
  });
  const rows: SectionRow<T>[] = [];
  const threads: T[] = [];
  for (const unit of arranged.threads) {
    if (unit.kind === "thread") {
      rows.push({ kind: "thread", thread: unit.thread, groupId: null });
      threads.push(unit.thread);
      continue;
    }
    const collapsed = input.isGroupCollapsed(unit.group.id);
    const shown = collapsed
      ? unit.members.filter((member) => input.keyOf(member) === input.routeThreadKey)
      : unit.members;
    const hidden = collapsed ? unit.members.filter((member) => !shown.includes(member)) : [];
    rows.push({
      kind: "group",
      heading: {
        // The heading may miss the icon when the member that holds it is not listed first.
        group: unit.members.find((member) => member.group?.icon)?.group ?? unit.group,
        members: unit.members,
        collapsed,
        lamp:
          hidden.length === 0
            ? null
            : resolveSectionLamp(countSectionLampTones(hidden.map(input.toneOf))),
      },
    });
    for (const member of shown) {
      rows.push({ kind: "thread", thread: member, groupId: unit.group.id });
      threads.push(member);
    }
  }
  return { rows, threads, foldedCount: arranged.foldedCount };
}
