# Browser extensions

The desktop preview browser can run compatible Chrome extensions.

Open **Settings → Browser → Extensions → Add extension**. Choose **From a
browser on this computer** to copy an extension you already use in Chrome, Edge, Brave, Arc or
another Chromium browser, or **From the Chrome Web Store** and paste the extension's store link.
Extensions with a toolbar button appear next to the preview's address bar; click one to open
its popup.

Extensions run in every browser profile except Incognito. Each profile keeps its own extension
data, so sign in to an extension once per profile. Turning an extension off or removing it
applies to every profile.

Compatibility depends on the Chrome APIs an extension uses. Extension context-menu
items, keyboard shortcuts, and side panels are unavailable.

## 1Password

Sign in to the 1Password extension with your account details the first time you open it.
Desktop unlock also requires 1Password to trust the browser executable. On macOS
that requires a code-signed app in Applications. On Linux the executable must be
root-owned and approved in 1Password's custom browser list.

## Content blockers

Import classic uBlock Origin from an existing Chromium browser profile to block
requests in direct desktop previews. While uBlock is enabled, Electron uses the
extension's request filtering in place of T3 Code's header fixes for sites such as
Teams. Disable uBlock in Settings → Browser → Extensions to restore those fixes.

Previews connected through the remote loopback tunnel use T3 Code's request hooks
for localhost routing. uBlock Origin Lite installs from the Chrome Web Store,
but its bundled rules did not block requests in desktop preview tests.
