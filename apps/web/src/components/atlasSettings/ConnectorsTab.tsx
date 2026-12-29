import { T } from "gt-react";
import { PlugIcon } from "lucide-react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { AgentMailConnector } from "./AgentMailConnector";
import { SettingsTabHeader } from "./SettingsTabHeader";
import { TrustedContacts } from "./TrustedContacts";

export function ConnectorsTab() {
  const environmentId = usePrimaryEnvironmentId();
  return (
    <div className="flex w-full max-w-lg flex-col gap-4">
      <SettingsTabHeader
        icon={PlugIcon}
        title={<T>Connectors</T>}
        description={<T>Connect Atlas to other services, and choose who it trusts.</T>}
      />
      {environmentId === null ? null : (
        <>
          <AgentMailConnector environmentId={environmentId} />
          <TrustedContacts environmentId={environmentId} />
        </>
      )}
    </div>
  );
}
