import { ATLAS_THREAD_ID } from "@t3tools/contracts";
import { Navigate, createFileRoute } from "@tanstack/react-router";

import { HostedEmptyState } from "../components/HostedEmptyState";
import { useEnvironments, usePrimaryEnvironment } from "../state/environments";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <AtlasConversationRedirect />;
}

/** Atlas has one conversation, created by the server at startup; launching the app opens it. */
function AtlasConversationRedirect() {
  const primary = usePrimaryEnvironment();
  if (primary === null) return null;
  return (
    <Navigate
      to="/$environmentId/$threadId"
      params={{ environmentId: primary.environmentId, threadId: ATLAS_THREAD_ID }}
      replace
    />
  );
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
