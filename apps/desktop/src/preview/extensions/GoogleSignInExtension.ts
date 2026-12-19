// oxlint-disable effecttsgo/node-builtin-import -- The imperative extension host writes unpacked extension files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export const GOOGLE_SIGN_IN_ORIGIN = "https://accounts.google.com/";

/** Keep the upstream Google sign-in identity inside the extension request pipeline. */
export async function writeGoogleSignInExtension(
  directory: string,
  electronUserAgent: string,
): Promise<void> {
  const filter = { urls: [GOOGLE_SIGN_IN_ORIGIN + "*"] };
  const manifest = {
    name: "T3 Code Google sign-in compatibility",
    version: "1.0.0",
    manifest_version: 2,
    permissions: ["webRequest", "webRequestBlocking", ...filter.urls],
    background: { scripts: ["background.js"] },
  };
  const background = `chrome.webRequest.onBeforeSendHeaders.addListener(
    ({ requestHeaders = [] }) => ({
      requestHeaders: [
        ...requestHeaders.filter(({ name }) => name.toLowerCase() !== "user-agent"),
        { name: "User-Agent", value: ${JSON.stringify(electronUserAgent)} },
      ],
    }),
    ${JSON.stringify(filter)},
    ["blocking", "requestHeaders", "extraHeaders"],
  );`;
  await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
  await Promise.all([
    NodeFSP.writeFile(NodePath.join(directory, "manifest.json"), JSON.stringify(manifest)),
    NodeFSP.writeFile(NodePath.join(directory, "background.js"), background),
  ]);
}
