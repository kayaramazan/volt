# Writing guide pages

One Markdown file per page in `apps/web/content/guide/`. The file name is the URL: `getting-started.md` is `/guide/getting-started/`. This README is not published.

## Front matter

```
---
title: Getting started
description: One sentence for search results and the index.
order: 10
section: Basics
plan: Business
---
```

- `title`, `description`: required.
- `order`: number. Pages sort by `order`, then file name. Sections appear in the order of their first page.
- `section`: sidebar group name. Pages with the same text share a group.
- `plan`: optional. Shows a plan badge under the title (for example `Pro` or `Business`).

## Writing

- Use `##` and `###` for headings. They get anchors and appear in "On this page". The page title is the `#` heading, so do not add another one.
- Code blocks, tables, lists and links are standard Markdown.
- Link other pages with a root path: `[Share links](/guide/share-links/)`.
- Raw HTML is shown as text, never rendered.

## Callouts

A blockquote that starts with a bold keyword: `Note`, `Tip`, `Warning` or `Important`.

```
> **Note** Collections sync only when you are signed in.
```

## Plan badge in text

`{plan: Business}` renders as an inline badge. It is not applied inside code.

## Images

Put files in `apps/web/public/guide/` and reference them by file name: `![Send a request](send-request.png)`.

For a light and a dark variant, add both `send-request-light.png` and `send-request-dark.png` (no plain `send-request.png` needed). The page then switches with the visitor's colour scheme. With only a plain file, that file is used. Allowed: png, jpg, webp, gif, svg. A missing file renders as its alt text, so always write meaningful alt text.
