import { createFileRoute, redirect } from "@tanstack/react-router";

// Atlas has one conversation, so every way of starting a new thread lands back on it.
export const Route = createFileRoute("/_chat/draft/$draftId")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
