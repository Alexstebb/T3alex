import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef, ServerProvider } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import * as Option from "effect/Option";
import { msg, useMessages } from "gt-react";

import { composerTargetKey, useComposerDraftStore } from "../../../composerDraftStore";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { usePrimarySettings } from "../../../hooks/useSettings";
import { useThreadRouteRef } from "../../../hooks/useThreadRouteTarget";
import { resolveAppModelSelectionForInstance } from "../../../modelSelection";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useQuietThreadShell } from "../../../state/entities";
import { environmentPresentations } from "../../../state/presentation";
import { environmentThreadDetails } from "../../../state/threads";
import { cancelHeldComposerSend } from "../../chat/preparingComposerImages";
import { toastManager } from "../../ui/toast";
import {
  DEFAULT_FORK_USAGE_PREFS,
  FORK_USAGE_PREFS_KEY,
  ForkUsagePrefsSchema,
  providerHeadroom,
  providerWarnings,
  suggestAlternative,
  type AutoSwitchThread,
} from "./forkUsage.logic";

// Browser storage, per device: the fork keeps contracts untouched, so this is not in client settings.
export function useForkUsagePrefs() {
  return useLocalStorage(FORK_USAGE_PREFS_KEY, DEFAULT_FORK_USAGE_PREFS, ForkUsagePrefsSchema);
}

/** Re-evaluates on provider pushes and once a minute, so passed resets stop warning. */
export function useUsageNow(): number {
  return Date.parse(`${useNowMinute()}:00Z`);
}

export function useUsagePresentations() {
  return useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
}

/** True when any usable provider on any environment is low or exhausted. */
export function useForkUsageWarning(): boolean {
  const [prefs] = useForkUsagePrefs();
  const presentations = useUsagePresentations();
  const now = useUsageNow();
  for (const presentation of presentations.values()) {
    const providers = presentation.serverConfig?.providers ?? [];
    if (providerWarnings(providers, now, prefs.warnAtRemaining).length > 0) return true;
  }
  return false;
}

function readProjection(ref: ScopedThreadRef) {
  return Option.getOrNull(appAtomRegistry.get(environmentThreadDetails.stateAtom(ref)).data);
}

export function autoSwitchThreadState(
  ref: ScopedThreadRef,
  shell: EnvironmentThreadShell,
): AutoSwitchThread {
  const draft = useComposerDraftStore.getState().draftsByThreadKey[scopedThreadKey(ref)];
  const status = shell.latestRun?.status;
  return {
    working:
      threadRuntimeIsActive(shell.runtime) ||
      shell.runtime?.activeRunId != null ||
      status === "running" ||
      status === "waiting" ||
      shell.remoteWorking === true,
    queuedOrStarting: status === "preparing" || status === "queued" || status === "starting",
    waitingOnUser: shell.hasPendingApprovals || shell.hasPendingUserInput,
    supportsProviderHandoff: threadSupportsProviderHandoff(readProjection(ref)),
    hasExplicitPick: draft?.modelSelectionExplicit === true,
  };
}

/** The routed chat, its provider and that provider's headroom, or null off a chat. */
export function useActiveChatUsage() {
  const [prefs] = useForkUsagePrefs();
  const ref = useThreadRouteRef();
  const shell = useQuietThreadShell(ref);
  const presentations = useUsagePresentations();
  const now = useUsageNow();
  if (ref === null || shell === null) return null;
  const providers = presentations.get(ref.environmentId)?.serverConfig?.providers ?? [];
  const instanceId = shell.runtime?.providerInstanceId ?? shell.providerInstanceId;
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  const headroom = providerHeadroom(
    provider,
    now,
    prefs.warnAtRemaining,
    shell.modelSelection.model,
  );
  return {
    ref,
    shell,
    provider,
    providers,
    headroom,
    now,
    prefs,
    alternative: suggestAlternative(providers, provider, now, prefs.warnAtRemaining),
  };
}

/**
 * Puts the alternative in the chat's composer as an explicit pick, as the model picker does.
 * T3 then hands the conversation off natively when the user sends; nothing is sent here, and
 * a running or queued turn keeps the model it started with.
 */
export function useSwitchChatProvider() {
  const m = useMessages();
  const settings = usePrimarySettings();
  return (
    ref: ScopedThreadRef,
    target: ServerProvider,
    providers: readonly ServerProvider[],
    options?: { readonly automatic?: boolean },
  ): boolean => {
    if (!threadSupportsProviderHandoff(readProjection(ref))) {
      if (!options?.automatic) {
        toastManager.add({
          type: "warning",
          title: m(msg("Start a new chat to switch providers")),
          description: m(
            msg("This thread does not support switching providers after it has started."),
          ),
        });
      }
      return false;
    }
    const model = resolveAppModelSelectionForInstance(target.instanceId, settings, providers, null);
    if (model === null) {
      if (!options?.automatic) {
        toastManager.add({
          type: "error",
          title: m(
            msg`No model available on ${{ provider: target.displayName ?? target.instanceId }}`,
          ),
        });
      }
      return false;
    }
    cancelHeldComposerSend(composerTargetKey(ref));
    useComposerDraftStore
      .getState()
      .setModelSelection(ref, createModelSelection(target.instanceId, model), {
        explicit: true,
        replaceOptions: true,
      });
    toastManager.add({
      type: "info",
      title: options?.automatic
        ? m(
            msg`Usage rule: next message goes to ${{ provider: target.displayName ?? target.instanceId }}`,
          )
        : m(msg`Next message goes to ${{ provider: target.displayName ?? target.instanceId }}`),
      description: m(
        msg(
          "T3 hands the conversation over when you send. Nothing was sent, and you can change the model in the composer.",
        ),
      ),
    });
    return true;
  };
}
