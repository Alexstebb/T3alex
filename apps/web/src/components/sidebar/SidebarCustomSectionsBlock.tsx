import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  parseScopedThreadKey,
  scopedProjectKey,
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
  resolveProjectPathForDispatch,
} from "@t3tools/client-runtime/state/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuItem,
  type ThreadGroup,
  type ContextMenuSource,
  type EnvironmentId,
  type LocalApi,
} from "@t3tools/contracts";
import { isAbsolutePath } from "@t3tools/shared/path";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages, part, plural } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { cloneElement, isValidElement, useState, type ComponentProps, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { newProjectId, randomUUID } from "~/lib/utils";
import { useComposerDraftStore, type DraftId } from "../../composerDraftStore";
import { isElectron } from "../../env";
import type { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { readLocalApi } from "../../localApi";
import {
  readEnvironmentThreadGroupsEnabled,
  readThreadShell,
  useProjects,
  waitForProject,
} from "../../state/entities";
import {
  readEnvironment,
  useConnectedEnvironmentIds,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useAtomCommand } from "../../state/use-atom-command";
import { getEnvironmentBrowsePlatform } from "../CommandPalette.logic";
import type { SidebarSection } from "../Sidebar.logic";
import { useSidebarMobile } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { openThreadGroupDialog, useSetThreadGroups } from "../ThreadGroupDialog";
import {
  SidebarCustomSectionHeader,
  SidebarSectionFolderDialog,
  SidebarSectionNameDialog,
} from "./SidebarCustomSection";
import type { SidebarDraftBlock } from "./SidebarDraftBlock";
import { SidebarSectionGroupHeading } from "./SidebarSectionGroupHeading";
import {
  parseSectionDropTarget,
  sectionGroupDropTarget,
  sectionGroupRowId,
} from "./sidebarSectionGroups.logic";
import {
  closeSectionFolderDialog,
  customSectionAtPoint,
  linkSidebarSectionProject,
  moveThreadsToSidebarSection,
  openSectionFolderDialog,
  setSidebarSectionChatProject,
  setSidebarSections,
  showFewerSectionRows,
  showMoreSectionRows,
  sidebarSectionChatProject,
  sidebarSectionRowId,
  toggleSidebarSectionGroup,
  UNSORTED_SECTION_DROP_TARGET,
  useSectionFolderDialogRequest,
  useSidebarSectionThreads,
  useStartSidebarSectionChat,
  type CustomSectionThreads,
  type CustomSidebarSection,
  type SidebarSectionDragRole,
  type SidebarSectionFolderMode,
  type SidebarSectionIndex,
} from "./sidebarSections";
import { SECTION_ROW_PAGE_COUNT } from "./sidebarSectionArrangement.logic";
import {
  isReadClearableTone,
  resumableLimitedThreads,
  resumeAtResetTarget,
} from "./sidebarSectionLamp.logic";
import { useMarkThreadsRead } from "./useMarkThreadsRead";
import { useResumeAtReset } from "./useResumeAtReset";

type SectionMenuAction = `section:${string}`;
type SidebarDraftBlockProps = ComponentProps<typeof SidebarDraftBlock>;

const NO_DRAFT_IDS: readonly DraftId[] = [];

function isSectionMenuAction(action: string): action is SectionMenuAction {
  return action.startsWith("section:");
}

function threadShellKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/** Whether every one of these chats' machines can change their thread groups now. */
function canChangeGroups(threads: readonly Pick<EnvironmentThreadShell, "environmentId">[]) {
  return (
    threads.length > 0 &&
    threads.every(
      (thread) =>
        readEnvironmentThreadGroupsEnabled(thread.environmentId) &&
        readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
    )
  );
}

/**
 * Everything the sidebar needs for custom sections: dialogs, menu entries, drag and drop,
 * drafts per section and the rows under the active placeholder.
 */
export function useSidebarCustomSections(input: {
  readonly sectionIndex: SidebarSectionIndex;
  readonly threads: CustomSectionThreads;
  readonly draftIds: readonly DraftId[];
  readonly newThreadContext: Pick<
    ReturnType<typeof useHandleNewThread>,
    "handleNewThread" | "defaultProjectRef"
  >;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
}) {
  const { sectionIndex, threads, draftIds, newThreadContext } = input;
  const { sections } = sectionIndex;
  const gt = useGT();
  const messages = useMessages();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const projects = useProjects();
  const folderRequest = useSectionFolderDialogRequest();
  const folderSection =
    folderRequest === null
      ? null
      : (sections.find((section) => section.id === folderRequest.sectionId) ?? null);
  const [nameDialog, setNameDialog] = useState<{
    section: CustomSidebarSection | null;
    threadKeys: readonly string[];
  } | null>(null);
  const startChatInSection = useStartSidebarSectionChat(newThreadContext.handleNewThread);
  const navigate = useNavigate();
  const markThreadsRead = useMarkThreadsRead();
  const resumeAtReset = useResumeAtReset();
  const { toneOf } = sectionIndex.display;
  useSidebarSectionThreads(sections, input.connectedEnvironmentIds);
  const draftSectionIds = useComposerDraftStore(
    useShallow((store) =>
      draftIds.map((draftId) => {
        const session = store.draftThreadsByThreadKey[draftId];
        return session
          ? sectionIndex.forThread(
              session.environmentId,
              session.threadId,
              session.projectId,
              session.group?.id,
              threads.sectionIdByGroup,
            )
          : null;
      }),
    ),
  );
  const unassignedDraftIds = draftSectionIds.every((sectionId) => sectionId === null)
    ? draftIds
    : draftIds.filter((_, index) => draftSectionIds[index] === null);
  const sectionDraftIds = new Map<string, DraftId[]>();
  for (const [index, sectionId] of draftSectionIds.entries()) {
    const draftId = draftIds[index];
    if (sectionId === null || draftId === undefined) continue;
    const group = sectionDraftIds.get(sectionId);
    if (group) group.push(draftId);
    else sectionDraftIds.set(sectionId, [draftId]);
  }
  const hasSections = sections.length > 0;
  const { sectionIdByThread, renderedThreadKeys } = threads;
  const setThreadGroups = useSetThreadGroups();
  const groupsById = new Map<string, ThreadGroup>(
    threads.groups.flatMap(({ rows }) =>
      rows.flatMap((row) =>
        row.kind === "group" ? [[row.heading.group.id, row.heading.group]] : [],
      ),
    ),
  );
  const joinGroup = (threadKeys: readonly string[], group: ThreadGroup) => {
    const joining = threadKeys.flatMap((key) => {
      const ref = parseScopedThreadKey(key);
      const thread = ref === null ? null : readThreadShell(ref);
      return thread === null || thread.group?.id === group.id ? [] : [thread];
    });
    if (joining.length === 0) return;
    if (!canChangeGroups(joining)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not add to ${{ group: group.name }}`,
          description: gt`Thread groups are off or unavailable on this connection. The chats stay in the section.`,
        }),
      );
      return;
    }
    void setThreadGroups(joining.map((thread) => ({ thread, group })));
  };

  const menuItem = (threadKeys: readonly string[]): ContextMenuItem<SectionMenuAction> => ({
    id: "section:menu",
    label: gt`Move to section`,
    icon: "folder-tree",
    children: [
      ...sections.map((section) => ({
        id: `section:${section.id}` as const,
        label: section.name,
        checked: threadKeys.every((key) => sectionIdByThread.get(key) === section.id),
      })),
      { id: "section:new", label: gt`New section`, separatorBefore: sections.length > 0 },
      ...(threadKeys.some((key) => sectionIdByThread.has(key))
        ? [{ id: "section:clear" as const, label: gt`Remove from section` }]
        : []),
    ],
  });
  const applyMenuAction = (action: SectionMenuAction, threadKeys: readonly string[]) => {
    if (action === "section:new") {
      setNameDialog({ section: null, threadKeys });
    } else {
      const sectionId = action === "section:clear" ? null : action.slice("section:".length);
      setSidebarSections((current) =>
        moveThreadsToSidebarSection(current, threadKeys, sectionId, sectionIdByThread),
      );
    }
  };
  const saveSectionName = (name: string) => {
    if (nameDialog === null) return;
    const { section, threadKeys } = nameDialog;
    if (section === null) {
      const id = randomUUID();
      setSidebarSections((current) =>
        moveThreadsToSidebarSection(
          [...current, { id, name, collapsed: false, threadKeys: [] }],
          threadKeys,
          id,
        ),
      );
    } else {
      setSidebarSections((current) =>
        current.map((item) => (item.id === section.id ? { ...item, name } : item)),
      );
    }
    setNameDialog(null);
  };
  const reorderSection = (id: string, direction: -1 | 1) => {
    setSidebarSections((current) => {
      const index = current.findIndex((section) => section.id === id);
      const neighbor = current[index + direction];
      const section = current[index];
      if (!neighbor || !section) return current;
      return current.with(index, neighbor).with(index + direction, section);
    });
  };
  const startChat = (section: CustomSidebarSection) => {
    if (isMobile) setOpenMobile(false);
    void startChatInSection(section, newThreadContext.defaultProjectRef).catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not start a chat in this section`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    });
  };
  // A row that only a section can take skips the built-in shelf drop. Group headings
  // (`group:<section>:<id>`) are never thread keys but reorder through the built-in drop.
  const ownsRowDrag = (activeKey: string, draggableThreadKeys: ReadonlySet<string>) =>
    !activeKey.startsWith("group:") &&
    (renderedThreadKeys.has(activeKey) || !draggableThreadKeys.has(activeKey));

  return {
    sectionIndex,
    hasSections,
    unassignedDraftIds,
    renderedThreadKeys,
    layoutKey: threads.layoutKey,
    folderDialog:
      folderSection === null || folderRequest === null
        ? null
        : { section: folderSection, mode: folderRequest.mode },
    nameDialog,
    closeNameDialog: () => setNameDialog(null),
    saveSectionName,
    openNewSection: () => setNameDialog({ section: null, threadKeys: [] }),
    dragRole: (threadKey: string): SidebarSectionDragRole | undefined =>
      hasSections ? (renderedThreadKeys.has(threadKey) ? "member" : "row") : undefined,
    ownsRowDrag,
    // Section drops and rows only a section can take don't project the built-in shelf order.
    isContextDrag: (
      drag: { readonly activeKey: string; readonly targetCustomSectionId: string | null } | null,
      draggableThreadKeys: ReadonlySet<string>,
    ) =>
      drag !== null &&
      (ownsRowDrag(drag.activeKey, draggableThreadKeys) || drag.targetCustomSectionId !== null),
    dropTargetAt: (list: HTMLElement | null, point: { readonly x: number; readonly y: number }) =>
      hasSections ? customSectionAtPoint(list, point, sectionIdByThread) : null,
    dropThreads: (threadKeys: readonly string[], target: string) => {
      const { sectionId, groupId } = parseSectionDropTarget(target);
      const destination = sectionId === UNSORTED_SECTION_DROP_TARGET ? null : sectionId;
      const moving =
        destination === null ? threadKeys.filter((key) => sectionIdByThread.has(key)) : threadKeys;
      setSidebarSections((current) =>
        moveThreadsToSidebarSection(current, moving, destination, sectionIdByThread),
      );
      const group = groupId === null ? undefined : groupsById.get(groupId);
      if (group !== undefined) joinGroup(moving, group);
    },
    /**
     * Wraps a context menu so it offers "Move to section" (first, or before `insertBefore`)
     * and handles that pick itself, resolving null as a dismissed menu does.
     */
    threadMenu: (
      contextMenu: Pick<LocalApi["contextMenu"], "show">,
      threadKeys: readonly string[],
      insertBefore?: string,
    ) => ({
      show: async <T extends string>(
        items: readonly ContextMenuItem<T>[],
        position?: { x: number; y: number },
        source?: ContextMenuSource,
      ): Promise<T | null> => {
        const found =
          insertBefore === undefined ? 0 : items.findIndex((item) => item.id === insertBefore);
        const at = found === -1 ? items.length : found;
        const clicked = await contextMenu.show<T | SectionMenuAction>(
          [...items.slice(0, at), menuItem(threadKeys), ...items.slice(at)],
          position,
          source,
        );
        if (clicked === null || !isSectionMenuAction(clicked)) return clicked as T | null;
        applyMenuAction(clicked, threadKeys);
        return null;
      },
    }),
    /**
     * The section headers with their drafts and rows. Section drafts reuse the props of the
     * main draft block (`draftBlock`) with their own draft ids.
     */
    renderSections: (
      renderThreadRow: (
        thread: EnvironmentThreadShell,
        section: SidebarSection,
        folderRow?: string,
        navigationParent?: string,
        sectionGroupMember?: { readonly last: boolean },
      ) => ReactNode,
      draftBlock: ReactNode,
      dropTargetId: string | null,
    ): ReactNode[] => {
      const rows: ReactNode[] = [];
      const connected = new Set(input.connectedEnvironmentIds);
      for (const [index, group] of threads.groups.entries()) {
        const { section } = group;
        const target = sidebarSectionChatProject(section, (ref) => {
          const key = scopedProjectKey(ref);
          return (
            projects.find(
              (project) =>
                scopedProjectKey(scopeProjectRef(project.environmentId, project.id)) === key,
            ) ?? null
          );
        });
        const unread = [...group.threads, ...group.hiddenThreads].filter((thread) =>
          isReadClearableTone(toneOf(thread)),
        );
        const resumable = resumableLimitedThreads(group.hiddenThreads, toneOf);
        rows.push(
          <SidebarCustomSectionHeader
            key={section.id}
            section={section}
            isDropTarget={dropTargetId === section.id}
            lamp={group.lamp}
            lampEntries={group.hiddenThreads.flatMap((thread) => {
              const tone = toneOf(thread);
              const resume = resumable.includes(thread) ? resumeAtResetTarget(thread) : null;
              return tone === null
                ? []
                : [
                    {
                      key: threadShellKey(thread),
                      tone,
                      title: thread.title,
                      resume:
                        resume === null
                          ? undefined
                          : { resetAt: resume.resetAt, run: () => resumeAtReset([thread]) },
                      onOpen: () => {
                        if (isMobile) setOpenMobile(false);
                        void navigate({
                          to: "/$environmentId/$threadId",
                          params: buildThreadRouteParams(
                            scopeThreadRef(thread.environmentId, thread.id),
                          ),
                        });
                      },
                    },
                  ];
            })}
            onMarkAllRead={unread.length > 0 ? () => markThreadsRead(unread) : undefined}
            onResumeAll={resumable.length > 1 ? () => resumeAtReset(resumable) : undefined}
            folderName={target?.available ? target.project?.title : undefined}
            // Projects of an environment that is not connected yet are unknown, not missing.
            folderMissing={
              target !== null &&
              !target.available &&
              (target.ref === null || connected.has(target.ref.environmentId))
            }
            canMoveUp={index > 0}
            canMoveDown={index < threads.groups.length - 1}
            onToggle={() =>
              setSidebarSections((current) =>
                current.map((item) =>
                  item.id === section.id ? { ...item, collapsed: !item.collapsed } : item,
                ),
              )
            }
            onRename={() => setNameDialog({ section, threadKeys: [] })}
            onNewChat={() => startChat(section)}
            onLinkFolder={() => openSectionFolderDialog(section.id, "link")}
            onChooseChatFolder={() => openSectionFolderDialog(section.id, "chat")}
            onClearChatFolder={() =>
              setSidebarSections((current) =>
                setSidebarSectionChatProject(current, section.id, undefined),
              )
            }
            onUnlinkFolder={() =>
              setSidebarSections((current) =>
                linkSidebarSectionProject(current, section.id, undefined),
              )
            }
            onMove={(direction) => reorderSection(section.id, direction)}
            onRemove={() =>
              setSidebarSections((current) => current.filter((item) => item.id !== section.id))
            }
          />,
        );
        if (!section.collapsed && isValidElement<SidebarDraftBlockProps>(draftBlock)) {
          rows.push(
            cloneElement(draftBlock, {
              key: `drafts:${section.id}`,
              draftIds: sectionDraftIds.get(section.id) ?? NO_DRAFT_IDS,
              navigationParent: sidebarSectionRowId(section.id),
            }),
          );
        }
        for (const [index, row] of group.rows.entries()) {
          if (row.kind === "thread") {
            const next = group.rows[index + 1];
            rows.push(
              renderThreadRow(
                row.thread,
                threads.sectionByThreadKey.get(threadShellKey(row.thread))!,
                sidebarSectionRowId(section.id),
                row.groupId === null ? undefined : sectionGroupRowId(section.id, row.groupId),
                row.groupId === null
                  ? undefined
                  : { last: next?.kind !== "thread" || next.groupId !== row.groupId },
              ),
            );
            continue;
          }
          const { heading } = row;
          const { members } = heading;
          const groupable = canChangeGroups(members);
          // A new chat joins the group in the project of its most recent member.
          const newChatHome = members.find(
            (member) =>
              connected.has(member.environmentId) &&
              readEnvironmentThreadGroupsEnabled(member.environmentId) &&
              readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          );
          rows.push(
            <SidebarSectionGroupHeading
              key={sectionGroupRowId(section.id, heading.group.id)}
              sectionId={section.id}
              group={heading.group}
              count={members.length}
              collapsed={heading.collapsed}
              lamp={heading.lamp}
              isDropTarget={dropTargetId === sectionGroupDropTarget(section.id, heading.group.id)}
              onToggle={() => toggleSidebarSectionGroup(section.id, heading.group.id)}
              onNewChat={
                newChatHome === undefined
                  ? undefined
                  : () => {
                      if (isMobile) setOpenMobile(false);
                      void newThreadContext
                        .handleNewThread(
                          scopeProjectRef(newChatHome.environmentId, newChatHome.projectId),
                          { group: heading.group },
                        )
                        .catch((error: unknown) => {
                          toastManager.add(
                            stackedThreadToast({
                              type: "error",
                              title: gt`Could not start a chat in this group`,
                              description:
                                thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                            }),
                          );
                        });
                    }
              }
              onRename={
                groupable
                  ? () =>
                      openThreadGroupDialog({
                        kind: "rename",
                        group: heading.group,
                        threads: members,
                      })
                  : undefined
              }
              onUngroup={
                groupable
                  ? () =>
                      openThreadGroupDialog({
                        kind: "dissolve",
                        group: heading.group,
                        threads: members,
                      })
                  : undefined
              }
              onMoveOut={() =>
                setSidebarSections((current) =>
                  moveThreadsToSidebarSection(
                    current,
                    members.map(threadShellKey),
                    null,
                    sectionIdByThread,
                  ),
                )
              }
            />,
          );
        }
        const moreRow = (kind: "more" | "less") => (
          <li key={`${kind}:${section.id}`} className="list-none">
            <button
              type="button"
              data-sidebar-row={`${sidebarSectionRowId(section.id)}:${kind}`}
              data-sidebar-parent={sidebarSectionRowId(section.id)}
              onClick={() =>
                kind === "more" ? showMoreSectionRows(section.id) : showFewerSectionRows(section.id)
              }
              className="flex h-7 w-full cursor-pointer items-center gap-2.5 rounded-md px-(--sidebar-row-content-inset) text-left text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {/* Plus means "add", so revealing more uses a chevron, as the settled shelf does. */}
              {kind === "more" ? (
                <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
              ) : (
                <ChevronUpIcon aria-hidden className="size-3.5 shrink-0" />
              )}
              {kind === "more"
                ? gt`${plural({ count: Math.min(group.foldedCount, SECTION_ROW_PAGE_COUNT) }, { one: part`Show ${{ count: Math.min(group.foldedCount, SECTION_ROW_PAGE_COUNT) }} more`, other: part`Show ${{ count: Math.min(group.foldedCount, SECTION_ROW_PAGE_COUNT) }} more` })}`
                : gt`Show less`}
            </button>
          </li>
        );
        if (group.foldedCount > 0) rows.push(moreRow("more"));
        if (group.unfolded) rows.push(moreRow("less"));
      }
      return rows;
    },
  };
}

type SidebarCustomSectionsModel = ReturnType<typeof useSidebarCustomSections>;

export function SidebarCustomSectionDialogs({
  sections,
}: {
  sections: SidebarCustomSectionsModel;
}) {
  return (
    <>
      {sections.folderDialog ? (
        <SectionFolderDialog
          key={`${sections.folderDialog.section.id}:${sections.folderDialog.mode}`}
          section={sections.folderDialog.section}
          mode={sections.folderDialog.mode}
          sections={sections.sectionIndex.sections}
          onClose={closeSectionFolderDialog}
        />
      ) : null}
      {sections.nameDialog ? (
        <SidebarSectionNameDialog
          section={sections.nameDialog.section}
          onClose={sections.closeNameDialog}
          onSave={sections.saveSectionName}
        />
      ) : null}
    </>
  );
}

function SectionFolderDialog(props: {
  section: CustomSidebarSection;
  mode: SidebarSectionFolderMode;
  sections: readonly CustomSidebarSection[];
  onClose: () => void;
}) {
  const { section, sections, mode } = props;
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const createSectionProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const currentKey = mode === "link" ? section.projectKey : section.chatProjectKey;
  const currentProject =
    currentKey === undefined
      ? undefined
      : projects.find(
          (project) =>
            scopedProjectKey(scopeProjectRef(project.environmentId, project.id)) === currentKey,
        );
  const linkFolder = async (path: string) => {
    const environmentId = primaryEnvironmentId;
    if (environmentId === null) {
      return gt`The selected environment is not connected.`;
    }
    const platform = getEnvironmentBrowsePlatform(
      readEnvironment(environmentId)?.serverConfig?.environment.platform.os,
    );
    const workspaceRoot = resolveProjectPathForDispatch(path, null, platform);
    if (!isAbsolutePath(workspaceRoot)) return gt`Enter an absolute folder path.`;
    const existing = findProjectByPath(
      projects.filter((project) => project.environmentId === environmentId),
      workspaceRoot,
    );
    if (existing?.archivedAt != null) return gt`Restore the project before linking it.`;
    const projectId = existing?.id ?? newProjectId();
    const projectKey = scopedProjectKey(scopeProjectRef(environmentId, projectId));
    if (
      mode === "link" &&
      sections.some((item) => item.id !== section.id && item.projectKey === projectKey)
    ) {
      return gt`This project is already linked to a section.`;
    }
    if (!existing) {
      if (!connectedEnvironmentIds.includes(environmentId)) {
        return gt`The selected environment is not connected.`;
      }
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        return gt`This connection cannot add projects.`;
      }
      const result = await createSectionProject({
        environmentId,
        input: {
          projectId,
          title: inferProjectTitleFromPath(workspaceRoot),
          workspaceRoot,
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: null,
        },
      });
      if (result._tag === "Failure") {
        return (
          thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
          gt`Could not link the folder.`
        );
      }
      await waitForProject(scopeProjectRef(environmentId, projectId));
    }
    setSidebarSections((current) =>
      mode === "link"
        ? linkSidebarSectionProject(current, section.id, projectKey)
        : setSidebarSectionChatProject(current, section.id, projectKey),
    );
    return null;
  };
  return (
    <SidebarSectionFolderDialog
      initialPath={currentProject?.archivedAt == null ? (currentProject?.workspaceRoot ?? "") : ""}
      mode={mode}
      {...(isElectron
        ? { onBrowse: async () => (await readLocalApi()?.dialogs.pickFolder()) ?? null }
        : {})}
      onClose={props.onClose}
      onLink={linkFolder}
    />
  );
}
