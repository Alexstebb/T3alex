import { ForkAutoArchive } from "../cleanup/ForkCleanup";
import { ForkLabelEditor } from "../labels/ForkLabels";
import { ForkUsageMonitor, useForkUsageWarning } from "../usage/ForkUsage";
import { collectNeedsYou, collectWorking, latestLongRunCompletion } from "./forkHome.logic";
import { ForkHomeSidebarBar } from "./ForkHomeSidebarBar";
import { ForkHomeSignals } from "./ForkHomeSignals";
import { ForkNeedsYouSection } from "./ForkNeedsYouSection";
import { useHomeThreadInput, useNeedsYou } from "./useForkHome";

/** Local fork: the row under the sidebar search (Sentralbord, Dashboard). */
export function ForkHomeSidebarHeader() {
  return <ForkHomeSidebarBar needsYouCount={useNeedsYou().length} />;
}

/**
 * Local fork: the top of the sidebar list. "Needs you", the cat's `<html>` signals, and the
 * fork features that mount once: usage alerts, auto-archive and the status editor.
 */
export function ForkHomeSidebarTop({ searching }: { searching: boolean }) {
  const input = useHomeThreadInput();
  const needsYou = collectNeedsYou(input);
  const working = collectWorking(input);
  const usageWarning = useForkUsageWarning();
  return (
    <>
      <ForkHomeSignals
        needsYouCount={needsYou.length}
        workingCount={working.length}
        usageWarning={usageWarning}
        longRunCompletedAt={latestLongRunCompletion(input)}
      />
      <ForkAutoArchive />
      <ForkLabelEditor />
      {searching ? null : (
        <>
          <ForkUsageMonitor />
          <ForkNeedsYouSection entries={needsYou} />
        </>
      )}
    </>
  );
}
