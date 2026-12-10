---
title: Share links, public docs, fork and merge
description: Point teammates to an item, publish a documentation page, and fork a collection into another workspace.
order: 400
section: Sharing
---

Chita has three ways to share work. They differ in who can see it.

| | Who can open it | Plan |
|---|---|---|
| Share link | People who already have access to the workspace | Every plan |
| Public docs page | Anyone with the web address | Pro and Business |
| Fork and merge | Members of the target workspace | Business |

## Share link

1. Right-click a synced request or folder and choose **Copy link**. Chita says "Link copied."
2. Send it to a teammate. The link has a `volt://item/...` form, plus an HTTPS form that opens Chita from a browser.

A share link only points to an item. It **grants no access** and never runs or edits anything. If the person is not a member of the workspace, it opens nothing. If the item is not synced yet, **Copy link** is disabled: "Sync this workspace to share links."

## Publish documentation

{plan: Pro} Pro includes 5 published pages. Business includes 50.

![Collection documentation dialog with the public page section](sharing-1-dark.png)

1. Right-click a collection and choose **Documentation**.
2. In the **Public page** section choose **Preview and publish**. Chita shows what will appear, for example "12 requests in 3 folders".
3. Choose **Publish** and confirm. The **Public page URL** appears. Use **Copy link** or **Open**.


What the page shows: request names, methods, URLs, descriptions, and parameter and header names. It never shows auth settings, secret values, environment values, scripts, history or comments. Request bodies and saved examples are **off by default**; turn on **Include request bodies and saved examples** to add them. Values of secret-looking headers and parameters are always hidden. If the text contains the value of one of your secret variables, Chita warns you before publishing.

The page is a snapshot. Changes appear after you choose **Update page**. To remove it, choose **Unpublish**; the link stops working. Pages are not indexed by search engines, but anyone with the address can read them.

In a team workspace only an owner can publish. Publishing needs a connection.

### What happens if

- **You downgrade below Pro:** published pages go offline and their link stops working. The owner sees "This page is offline because of your plan" in the dialog and gets a notification. Publishing again after you upgrade brings the page back.
- **You reach the page limit:** Chita says "Your plan has no room for another public page."

## Fork a collection

{plan: Business} Fork and merge need Business on both workspaces.

A fork copies a collection into another team workspace, so a group can work on its own version and later merge changes back.

1. Right-click the collection and choose **Fork…**.
2. Under **Target workspace** pick a team workspace.
3. Choose **Fork**. Chita says "Forked into …".

Rules:

- The target must be a team workspace of the same company where you can edit. You cannot fork into a personal workspace.
- Viewers of the source may fork. They need the Editor role in the target.
- Secret values and environments are not copied. Enter secrets on your device after the fork.
- A fork copies at most 2,000 items, and a source can have 20 forks.

## Merge changes


1. Right-click the forked collection (it shows the badge "Fork of another collection") and choose **Merge…**.
2. Pick the **Direction**: **Pull updates from the original** or **Merge this fork into the original**. Merging into the original needs the Editor role there.
3. Choose **Review changes**. The list under **Changes to merge** is grouped as Conflicts, Added, Changed and Deleted. "Before is the source, After is the fork."
4. For each conflict choose **Fork** or **Source**. **Merge** stays disabled until every conflict has a choice.
5. Choose **Merge**.

Good to know:

- A merge is all or nothing. If anything fails, nothing changes.
- A merge covers up to 500 items. For a bigger one, choose **Merge a subfolder**.
- If either side changed after you reviewed, Chita says "Something changed since this preview. Nothing was merged." Choose **Refresh preview** and review again.
- If your own edits could not be sent first, wait for the sync and try again.
- There is no review or merge-request step. A merge applies as soon as you confirm.

If a merge times out, Chita says it "may or may not have finished"; refresh the preview to see what is left.
