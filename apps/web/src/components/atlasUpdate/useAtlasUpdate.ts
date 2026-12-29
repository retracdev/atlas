import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** Atlas's version and updates, live. Null until the server has said. */
export function useAtlasUpdateState(environmentId: EnvironmentId | null) {
  return useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.atlasUpdate({ environmentId, input: {} }),
  ).data;
}

export function useAtlasUpdateAllowed(environmentId: EnvironmentId) {
  return useAtomValue(serverEnvironment.startAtlasUpdate.permissionAtom(environmentId));
}

/** Looks for a new version, or installs one. Each resolves to whether it worked; failures toast. */
export function useAtlasUpdateCommands(environmentId: EnvironmentId) {
  const m = useMessages();
  const [pending, setPending] = useState(false);
  const runCheck = useAtomCommand(serverEnvironment.checkAtlasUpdate, { reportFailure: false });
  const runStart = useAtomCommand(serverEnvironment.startAtlasUpdate, { reportFailure: false });

  const settle = async (
    run: () => ReturnType<typeof runCheck> | ReturnType<typeof runStart>,
    failureTitle: string,
  ): Promise<boolean> => {
    setPending(true);
    const result = await run();
    setPending(false);
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: failureTitle,
        description:
          error instanceof Error ? (errorDisplayMessage(error, m) ?? undefined) : undefined,
      });
    }
    return false;
  };

  return {
    pending,
    check: () =>
      settle(() => runCheck({ environmentId, input: {} }), m(msg("Could not check for updates"))),
    start: (version: string) =>
      settle(
        () => runStart({ environmentId, input: { version } }),
        m(msg("Could not update Atlas")),
      ),
  };
}
