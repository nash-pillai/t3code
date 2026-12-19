// oxlint-disable effecttsgo/node-builtin-import -- Exercises the generated files against a real temporary directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";

import { expect, it, vi } from "vite-plus/test";

import { writeGoogleSignInExtension } from "./GoogleSignInExtension.ts";

it("rewrites only the Google sign-in user agent using Chromium's extension pipeline", async () => {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-google-sign-in-"));
  try {
    const electronUserAgent = 'Native "Electron" UA';
    await writeGoogleSignInExtension(directory, electronUserAgent);
    const addListener = vi.fn<
      (
        handler: (input: { requestHeaders?: Array<{ name: string; value: string }> }) => {
          requestHeaders: Array<{ name: string; value: string }>;
        },
        filter: { urls: Array<string> },
        options: Array<string>,
      ) => void
    >();
    NodeVM.runInNewContext(
      await NodeFSP.readFile(NodePath.join(directory, "background.js"), "utf8"),
      {
        chrome: { webRequest: { onBeforeSendHeaders: { addListener } } },
      },
    );
    expect(addListener).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
      { urls: ["https://accounts.google.com/*"] },
      ["blocking", "requestHeaders", "extraHeaders"],
    );
    const handler = addListener.mock.calls[0]![0];
    expect(
      handler({
        requestHeaders: [
          { name: "user-agent", value: "Chrome UA" },
          { name: "Accept", value: "text/html" },
        ],
      }).requestHeaders,
    ).toEqual([
      { name: "Accept", value: "text/html" },
      { name: "User-Agent", value: electronUserAgent },
    ]);
    expect(handler({}).requestHeaders).toEqual([{ name: "User-Agent", value: electronUserAgent }]);
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true });
  }
});
