import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "../src/App.tsx";

test("renders the title and protocol version", () => {
  const html = renderToString(<App />);
  expect(html).toContain("Verify a COA");
  expect(html).toContain("Protocol v<!-- -->1");
});
