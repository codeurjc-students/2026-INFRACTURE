import "@testing-library/jest-dom/vitest";
import { cleanup, configure, getConfig } from "@testing-library/react";
import {
  unstable_IdlePriority as IdlePriority,
  unstable_scheduleCallback as scheduleCallback,
} from "scheduler";
import { afterEach } from "vitest";
import { FakeEventSource } from "./event-source-mock";

// findBy and waitFor return as soon as the DOM changes, before React runs the effects of that change: moving
// the focus, drawing the canvas nodes or asking for more data. On a busy machine the next line of the test ran
// first. React's own queue runs an idle task last, so waiting for one leaves nothing pending.
const { asyncWrapper } = getConfig();
configure({
  asyncWrapper: (wait) =>
    asyncWrapper(async () => {
      const result = await wait();
      await new Promise<void>((done) => {
        scheduleCallback(IdlePriority, done);
      });
      return result;
    }),
});

afterEach(() => {
  cleanup();
  FakeEventSource.reset();
});
