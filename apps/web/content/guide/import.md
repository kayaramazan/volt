---
title: Import and export
description: Bring collections in from Postman, Insomnia, OpenAPI, cURL or HAR, and export them again.
order: 20
section: Basics
---

Chita detects the format for you, so you never choose a source type. You can import from a file or from pasted text. Files are read locally and nothing is uploaded.

## Import a file or pasted content

1. Open **Import**. Either click the Import (upload) icon at the top of the sidebar, choose **Import…** in the command palette (⌘K), or use the **Import** card on the Welcome page.
2. Drop a file on the dialog, or pick one with the file chooser. Alternatively paste text into **Or paste content**, for example a `curl` command.
3. Chita shows **Detected:** with the format it found. If it says "Not recognized yet", check the content.
4. Click **Import**. A summary tells you how many requests were imported into how many collections, with any warnings.

![Import dialog with a cURL command pasted and the detected format shown](import-1-dark.png)

## Supported formats

| Format | What you can import |
|---|---|
| Postman v2.0 and v2.1 | Collections and environments |
| Insomnia v4 | Workspaces, folders, requests and environments |
| OpenAPI 3.x and Swagger 2.0 | JSON or YAML specs |
| cURL | A pasted command (for example "Copy as cURL" from browser dev tools) |
| HAR | A browser "Save all as HAR" file |

## What carries over

- **Postman:** nested folders, collection, folder and request auth, variables, descriptions, every body mode, disabled headers and params, saved examples and item order. Postman scripts are imported and run, because Chita supports the `pm` API (see [Scripts](/guide/scripts/)). Collection-level scripts are skipped, and you get a warning.
- **Insomnia:** folders, requests, environments and request scripts. A method Chita does not support is imported as GET, with a warning.
- **OpenAPI:** operations become requests, grouped into folders by their first tag. Parameters become headers and query params, and a path parameter becomes a `:name` segment. Request body schemas become example bodies. Security schemes become auth (bearer, basic, API key, OAuth 2.0). The first server URL becomes a `baseUrl` collection variable. If the spec has no server, you get a warning to set `{{baseUrl}}` yourself. OAuth 2.0 implicit flow is imported as a bearer token.
- **cURL:** method, headers, body (including form uploads), basic auth, cookies, and multi-line commands. File contents referenced with `@file` are not read, and you get a warning.
- **HAR:** each entry becomes a request, grouped in one folder. Static assets such as images, fonts and CSS are left out.

> **Tip** Read the warnings in the import summary. They list anything Chita had to skip or change.

## Export a collection

1. Open the **More actions** menu on a collection in the sidebar and choose **Export…**.
2. Pick a **Format**: **Postman Collection v2.1**, **Insomnia v4**, **OpenAPI 3.0** or **Markdown documentation**.
3. Save the file. The Postman and Insomnia exports can be imported back into Chita.

## Good to know

- Import creates a new collection for what you bring in. Your existing collections are not changed.
- After an OpenAPI import, you can point every request at another host by defining `baseUrl` in an environment. See [Environments and variables](/guide/variables/).
