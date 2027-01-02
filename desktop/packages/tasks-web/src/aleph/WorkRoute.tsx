import { useCanGoBack, useLocation, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { readCapture, dropCapture } from "../../../../apps/web/src/lib/alephCapture.ts";
import { useGT } from "gt-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { alephAgentName, type Bot } from "@t3tools/tasks-contracts/v1";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useBots, botPage } from "../bots/botData.tsx";
import { AlephStarter } from "../bots/AlephStarter.tsx";
import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { useWorkTabs, workPage } from "./WorkTabs.tsx";
import WorkCenter from "./WorkCenter.tsx";

// Use the same product router as Tasks and Bots. An agent conversation is always a
// real thread, so attachments, provider choices and drafts stay with the native chat.
export default function WorkRoute() {
  const primary = usePrimaryEnvironmentId();
  const activation = useLocation({ select: (l) => l.state.alephTabActivation ?? 0 });
  const search = useLocation({ select: (l) => l.search as Record<string, unknown> });
  const environmentId =
    typeof search.environment === "string" && search.environment
      ? EnvironmentId.make(search.environment)
      : primary;
  const session = useEnvironmentSessionId(environmentId ?? null);
  return environmentId ? (
    <WorkRouteContent
      key={JSON.stringify([
        environmentId,
        session,
        search.view,
        search.capture,
        search.desktop,
        search.deskProject,
        search.followCase,
        activation,
      ])}
      environmentId={environmentId}
      view={search.view}
      focusProject={typeof search.deskProject === "string" ? search.deskProject : undefined}
      follow={
        search.view === "workspaces" &&
        typeof search.followCase === "string" &&
        typeof search.deskProject === "string"
          ? { id: search.followCase, project: search.deskProject }
          : undefined
      }
      desktop={
        search.view === "screens" &&
        typeof search.desktop === "string" &&
        typeof search.deskProject === "string"
          ? { id: search.desktop, project: search.deskProject }
          : undefined
      }
      token={typeof search.capture === "string" ? search.capture : ""}
    />
  ) : null;
}

function WorkRouteContent({
  environmentId,
  view,
  focusProject,
  follow,
  token,
  desktop,
}: {
  environmentId: EnvironmentId;
  view: unknown;
  focusProject: string | undefined;
  follow: { id: string; project: string } | undefined;
  token: string;
  desktop: { id: string; project: string } | undefined;
}) {
  const [capture] = useState(() => readCapture(token));
  const gt = useGT();
  const { bots, loaded, failed } = useBots(environmentId);
  const directory = useMemo(
    () =>
      import.meta.env.VITE_ALEPH_DISTRIBUTION === "1"
        ? bots.map((bot) => {
            const name = alephAgentName(bot);
            return name === bot.agent.name ? bot : { ...bot, agent: { ...bot.agent, name } };
          })
        : bots,
    [bots],
  );
  const tabs = useWorkTabs();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();
  const close = () => {
    if (token) dropCapture(token);
    if (canGoBack) window.history.back();
    else void navigate({ to: "/" });
  };
  const chat = (bot: Bot) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId: bot.threadId },
    });
  if (!loaded || failed)
    return (
      <WorkspaceViewLayout title={gt`Work center`} onNavigateBack={close}>
        <p className="py-6 text-sm text-muted-foreground">
          {failed ? gt`Couldn't load bots.` : gt`Loading…`}
        </p>
      </WorkspaceViewLayout>
    );
  if (view === "setup")
    return (
      <AlephStarter
        focusProject={focusProject}
        environmentId={environmentId}
        onChat={chat}
        onClose={close}
      />
    );
  const page = tabs.find((t) => t.key === view)?.key ?? "inbox";
  return (
    <WorkCenter
      initial={page}
      focusProject={focusProject}
      follow={follow}
      desktop={desktop}
      capture={capture?.environmentId === environmentId && page === "workspaces" ? capture : null}
      environmentId={environmentId}
      bots={directory}
      close={close}
      chat={chat}
      settings={(bot) => void navigate(botPage(environmentId, { bot: bot.agent.id }))}
      create={() => void navigate(botPage(environmentId))}
      changeTab={(key, project) => void navigate(workPage(environmentId, key, project))}
    />
  );
}
