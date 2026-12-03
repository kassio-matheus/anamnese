import { createContext, useContext, useEffect, useState } from "react";

const interval = 2500;
const initial = { patients: "0", visits: "0", settings: "0", name: null };

export const WorkspaceSync = createContext(initial);

export function useWorkspaceRevision(resources = []) {
  const versions = useContext(WorkspaceSync);
  return resources.map((resource) => versions[resource]).join(":");
}

export function useWorkspaceSync(orgId, call) {
  const [sync, setSync] = useState(null);

  useEffect(() => {
    if (!orgId) return;
    let stopped = false;
    let timer;
    let active;

    async function check() {
      clearTimeout(timer);
      if (stopped || active || document.hidden) return;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      active = controller;
      try {
        const versions = await call("/sync", { signal: controller.signal });
        if (!stopped)
          setSync((previous) =>
            previous?.orgId === orgId &&
            Object.keys(initial).every(
              (key) => previous.versions[key] === versions[key],
            )
              ? previous
              : { orgId, versions },
          );
      } catch {
        // A temporary connection failure is retried without clearing the current data.
      } finally {
        clearTimeout(timeout);
        active = null;
        if (!stopped && !document.hidden) timer = setTimeout(check, interval);
      }
    }

    function onVisibility() {
      if (document.hidden) clearTimeout(timer);
      else check();
    }
    check();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", check);
    return () => {
      stopped = true;
      clearTimeout(timer);
      active?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", check);
    };
  }, [orgId, call]);

  return sync?.orgId === orgId && sync ? sync.versions : initial;
}
