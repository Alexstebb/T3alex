import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";

import { useThreadActions } from "../../../hooks/useThreadActions";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { readThreadShell } from "../../../state/entities";

export interface ArchiveOutcome {
  readonly archived: ReadonlyArray<string>;
  /** Changed since the preview (a new reply, opened, pinned…) and left alone. */
  readonly skipped: number;
  readonly failed: number;
}

/**
 * Archives through T3's own archive action, one chat at a time, so the standard Undo notice
 * groups the batch. Each chat is checked again against its latest state just before.
 */
export function useCleanupArchiver() {
  const { archiveThread, unarchiveThread } = useThreadActions();

  const archive = async (
    keys: ReadonlyArray<string>,
    stillEligible: (shell: EnvironmentThreadShell) => boolean,
  ): Promise<ArchiveOutcome> => {
    const archived: string[] = [];
    let skipped = 0;
    let failed = 0;
    for (const key of keys) {
      const ref = parseScopedThreadKey(key);
      const shell = ref === null ? null : readThreadShell(ref);
      if (ref === null || shell === null || !stillEligible(shell)) {
        skipped++;
        continue;
      }
      const result = await archiveThread(scopeThreadRef(ref.environmentId, ref.threadId));
      if (result._tag === "Success") archived.push(key);
      else failed++;
    }
    return { archived, skipped, failed };
  };

  const restore = async (keys: ReadonlyArray<string>) => {
    const restored: string[] = [];
    let failed = 0;
    for (const key of keys) {
      const ref = parseScopedThreadKey(key);
      if (ref === null) {
        failed++;
        continue;
      }
      const result = await unarchiveThread(ref);
      if (result._tag === "Success") restored.push(key);
      else failed++;
    }
    return { restored, failed };
  };

  return { archive, restore };
}
