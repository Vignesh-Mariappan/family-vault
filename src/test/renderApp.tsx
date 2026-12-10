/**
 * Mounts the whole app at a route, the way main.tsx does but with a
 * MemoryRouter. This is the only test file that knows how the app root is
 * composed; tests themselves interact through the UI only.
 */
import { Profiler, type ReactNode } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "@/App";
import { FamilyProvider } from "@/context/FamilyContext";

export const commits = { count: 0, duration: 0 };

export const renderApp = (path = "/") => {
  commits.count = 0;
  commits.duration = 0;
  const tree: ReactNode = (
    <Profiler
      id="app"
      onRender={(_id, _phase, actualDuration) => {
        commits.count++;
        commits.duration += actualDuration;
      }}
    >
      <MemoryRouter initialEntries={[path]}>
        <FamilyProvider>
          <App />
        </FamilyProvider>
      </MemoryRouter>
    </Profiler>
  );
  return render(tree);
};
