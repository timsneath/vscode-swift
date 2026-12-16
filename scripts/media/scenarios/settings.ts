//===----------------------------------------------------------------------===//
//
// This source file is part of the VS Code Swift open source project
//
// Copyright (c) 2026 the VS Code Swift project authors
// Licensed under Apache License v2.0
//
// See LICENSE.txt for license information
// See CONTRIBUTORS.txt for the list of VS Code Swift project authors
//
// SPDX-License-Identifier: Apache-2.0
//
//===----------------------------------------------------------------------===//
import { captureRecording } from "../capture";
import { Scenario } from "./scenario";

/**
 * Opening Settings, going to the Swift extension's settings under Extensions in the table of
 * contents, and scrolling through them.
 */
export const settings: Scenario = {
    name: "settings",
    asset: "assets/walkthrough/images/settings.gif",
    async run({ page, workbench, output }) {
        await workbench.parkPointer();

        await captureRecording(page, output, async () => {
            await page.waitForTimeout(1000);
            await workbench.runCommand("Preferences: Open Settings (UI)", "open settings ui");
            // Settings can open in a tab or in a floating window, depending on
            // workbench.editor.useModal, so look for its contents rather than its tab.
            const contents = page.locator(".settings-editor .settings-toc-container");
            await contents.waitFor({ state: "visible" });
            await page.waitForTimeout(800);
            const extensions = contents.getByRole("treeitem", { name: /^Extensions\b/ });
            if ((await extensions.getAttribute("aria-expanded")) !== "true") {
                await workbench.click(extensions);
            }
            await page.waitForTimeout(600);
            // Extensions are listed alphabetically, and the list only draws the rows on screen,
            // so scroll down to Swift first.
            const swift = contents.getByRole("treeitem", { name: /^Swift\b/ });
            await workbench.scrollUntilVisible(contents, swift);
            await page.waitForTimeout(400);
            await workbench.click(swift);
            await page
                .locator(".settings-tree-container .setting-item-title", { hasText: "Swift:" })
                .first()
                .waitFor({ state: "visible" });
            await page.waitForTimeout(1500);
            await workbench.scroll(page.locator(".settings-tree-container"), 1500, 15);
            await page.waitForTimeout(1500);
        });
    },
};
