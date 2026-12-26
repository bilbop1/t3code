import { lazy, Suspense, useState } from "react";
import { T } from "gt-react";
import { Grid2X2 } from "lucide-react";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";

const Atlas = lazy(() => import("./Atlas"));
export function AtlasLauncher() {
  const id = usePrimaryEnvironmentId();
  const [visible, setVisible] = useState(false);
  const allowed = useEnvironmentScope(id, AuthOrchestrationReadScope);
  if (!id || !allowed) return null;
  return (
    <>
      <button
        className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs text-sidebar-foreground hover:bg-accent"
        onClick={() => setVisible(true)}
      >
        <Grid2X2 size={15} />
        <T>Intent Atlas</T>
      </button>
      {visible && (
        <Suspense
          fallback={
            <span>
              <T>Opening atlas…</T>
            </span>
          }
        >
          <Atlas key={id} environmentId={id} close={() => setVisible(false)} />
        </Suspense>
      )}
    </>
  );
}
