---
title: HTTP requests and responses
description: Build requests with params, headers, bodies and auth, read responses, save examples and generate code.
order: 30
section: Requests
---

This page covers everything you do in the request editor and the response viewer. It applies to the Free plan and up, and works offline.

## Build a request

The first row holds the request name and, at its right, who edited it last, the teammates viewing it and **Comments** (these three appear only in a team workspace with collaboration). The request bar below holds the method, the URL and **Send (⌘↵)**. Below it are tabs:

- **Params:** query parameters as key/value rows. While the table is empty, a hint reminds you that typing `?key=value` in the URL fills it. They stay in sync with the URL. If your URL contains path segments like `/users/:id`, a **Path variables** table appears so you can fill in `id`.
- **Headers:** header rows, plus an **Inherited headers** list showing headers that come from parent folders (see [Collections](/guide/collections/)). A header of the same name on the request overrides the inherited one.
- **Body:** choose **None**, **Raw**, **GraphQL**, **Form data**, **URL-encoded** or **Binary**. Raw bodies can be **JSON**, **XML**, **HTML**, **JavaScript** or **Text**. Form data rows can be **Text** or **File**. Binary sends a file from disk.
- **Auth:** see below.
- **Scripts:** **Pre-request** and **Post-response** scripts. See [Scripts](/guide/scripts/).
- **Settings:** see below.

Use `{{name}}` anywhere in the URL, headers, body or auth to insert a variable. Unresolved variables are highlighted in red. See [Environments and variables](/guide/variables/).

## Set up authentication

Open the **Auth** tab and choose a type:

- **Inherit from parent** uses the nearest folder's auth. Under the type picker, Chita shows what it currently resolves to.
- **No auth**
- **Bearer token** takes a **Token**.
- **Basic auth** takes a **Username** and **Password**.
- **API key** takes a **Key** and **Value**, and **Add to** either **Header** or **Query string**.
- **OAuth 2.0** with a **Grant type** of **Authorization code (PKCE)**, **Client credentials** or **Password**. Fill in the **Token URL**, **Client ID**, **Client secret** and **Scope**. Authorization code also needs the **Authorize URL** and **Redirect URI**. **Header prefix** sets the word before the token.

![Auth tab with OAuth 2.0 selected and the grant type, token URL and client fields](requests-1-dark.png)

> **Note** OAuth 2.0 implicit flow and device flow are not available.

## Per-request settings

The **Settings** tab has three options:

- **Automatically follow redirects.** Turn it off to see 3xx responses as they are. Chita follows up to 10 hops.
- **Verify TLS certificates.** Turn it off to accept self-signed or expired certificates, for example on a local dev server.
- **Request timeout**, in milliseconds. `0` means no timeout.

These apply to every request you send from this machine and are not synced.

## Proxy and cookies

Open **Settings** and choose **Network**. Both settings belong to this device and are never synced.

**Proxy**

- **Use the system proxy** (the default) follows the proxy settings of your computer, including its exceptions and automatic configuration.
- **Custom proxy** sends requests through the server you enter, as `host:port` or an `http://` or `https://` URL. Add a username and password if the proxy asks for them; the password is stored in your OS keychain. Under **Connect directly to**, list the hosts that should skip the proxy. A domain also covers its sub-domains.
- **No proxy** always connects directly.

The proxy is used for HTTP and GraphQL requests. gRPC, WebSocket and sync connect directly, and SOCKS proxies are not supported.

**Cookies**

With **Keep cookies and send them with later requests** on (the default), Chita stores the cookies a server sets and sends them back to that server, like a browser. A login that answers with a redirect and a cookie works without copying the cookie by hand. A `Cookie` header you type on a request wins over a stored cookie of the same name.

The list below the switch shows the stored cookies by domain. Remove one cookie, one domain, or use **Clear all**.

## Read the response

The response viewer has these tabs:

- **Body** with **Pretty**, **Raw** and **Preview** views. Preview is available for HTML and SVG responses. Images display inline.
- **Headers** and **Cookies** with counts.
- **Timing**, a breakdown of **DNS**, **TCP**, **TLS**, **TTFB**, **Download** and **Total**.
- **Tests**, with the results of `pm.test` assertions and the script **Console** output.

![Response Timing tab showing DNS, TCP, TLS, TTFB, Download and Total](requests-2-dark.png)

Above the body you can:

- **Copy** the body as displayed.
- **Save** the body to a file.
- **Save as example** to store this request together with its response (see below).
- **Transform…** the body with a plugin (see [MCP and plugins](/guide/mcp-and-plugins/)). It appears only when a loaded plugin matches the response's content type.

### Large responses

Responses over 1 MiB are shown as plain text to keep the app fast. A strip reads "Large response (…). Shown as plain text to stay fast." Click **Format anyway** to pretty-print, and the strip then reads "Formatting enabled for this response." with a **Plain text** button to switch back. If formatting fails, Chita keeps the plain text. Very large responses are not shown at all. Use **Save** to write them to a file.

## Move the response

The response sits below the request by default. Click the panel icon at the top right of the response (**Show response on the right** / **Show response at the bottom**), or choose the same entry in the command palette (⌘K), to put it beside the request instead. Chita remembers the choice and the panel sizes for each layout.

## Save an example

Click **Save as example** (tooltip: "Save this request + response as an example") to keep the current request and response as a named example. Examples appear under the request in the sidebar. While you edit one, a bar says **Editing example** with a **Back to request** button. You can also choose **Add example** in the request's **More actions** menu and give it a name such as "Successful login (200)".

## Generate code

Click the code button next to Save (tooltip: "Generate code snippet for this request"). Pick a language and copy the snippet:

- cURL
- JavaScript · fetch
- Node.js · fetch
- JavaScript · axios
- Python · requests
- Go · net/http
- Java · OkHttp
- PHP · curl
- Ruby · Net::HTTP

The snippet reflects your current edits and the active environment. Secret variable values are replaced with a placeholder, so they never land in copied code.

![Code snippet dialog with the language picker and a generated cURL command](requests-3-dark.png)

## Good to know

- You can send a request without saving it. **Save (⌘S)** only keeps your edits.
- Send always uses the current draft, including unsaved changes.
- Every send is recorded in [History](/guide/history/) on this machine.
