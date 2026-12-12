/**
 * Mounts the whole app at a route, the way main.tsx does but with a
 * MemoryRouter. This is the only test file that knows how the app root is
 * composed; tests themselves interact through the UI only.
 */
import { Profiler, type ReactNode } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll } from "vitest";
import App from "@/app/App";
import { lazyChunks } from "@/app/lazyChunks";

// Load the app's on-demand modules once per test file, before its first test.
// A cold route compiles in 0.3 s, and in over 1 s on a busy machine: that came
// out of the first findBy*'s 1 s budget and made it flaky. React.lazy still
// suspends as in the app; it just resolves at once. (Registers for every file
// that imports renderApp, i.e. every file that mounts the app.)
beforeAll(async () => {
  await Promise.all(Object.values(lazyChunks).map((load) => load()));
});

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
        <App />
      </MemoryRouter>
    </Profiler>
  );
  return render(tree);
};
