import { createFileRoute, redirect } from "@tanstack/react-router";

// New-thread prompt links have no thread to start in Atlas; they open the one conversation.
export const Route = createFileRoute("/_chat/new")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
